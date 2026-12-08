import { WebSocketServer, WebSocket } from 'ws'
import { User } from './models/User.mjs'
import { clientMeta } from './middleware/auth.mjs'
import jwt from 'jsonwebtoken'
import { resolveApiKey } from './geminiApi.mjs'
import { checkPracticeAllowed } from './lib/limits.mjs'
import { logUsageEvent } from './lib/logUsageEvent.mjs'
import { enforcePlanExpired } from './lib/planAccess.mjs'

const LIVE_MODEL = 'gemini-3.5-transcribe-live'
const LIVE_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'

async function userFromToken(token) {
  const secret = process.env.JWT_SECRET || 'speakora-dev-secret-change-me'
  const payload = jwt.verify(token, secret)
  const user = await User.findById(payload.sub).select('-passwordHash')
  if (!user) return { error: 'User not found' }
  if ((user.tokenVersion || 0) !== (payload.tv || 0)) return { error: 'Session expired. Please log in again.' }
  if (user.status === 'banned') return { error: 'This account has been banned' }
  if (user.role !== 'admin' && (await enforcePlanExpired(user))) {
    return { error: 'Your 30-day plan has ended. Ask an admin to renew your access.' }
  }
  if (user.status === 'suspended') return { error: 'This account is suspended. Contact an admin.' }
  return { user }
}

function sendJson(socket, payload) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload))
}

function geminiText(message) {
  const server = message.serverContent || message.server_content || {}
  const interim = server.interimInputTranscription || server.interim_input_transcription
  const finalText = server.inputTranscription || server.input_transcription
  return {
    interim: typeof interim?.text === 'string' ? interim.text : '',
    finalText: typeof finalText?.text === 'string' ? finalText.text : '',
    turnDone: Boolean(server.turnComplete || server.turn_complete || server.generationComplete || server.generation_complete),
  }
}

function openGemini(apiKey) {
  return new WebSocket(LIVE_URL, {
    headers: { 'x-goog-api-key': apiKey },
  })
}

/**
 * One browser socket for a lesson call.
 * Audio is forwarded to Gemini Live while the student is still speaking,
 * so the transcript is ready when they pause.
 */
export function attachLessonLive(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/api/lesson-live' })

  wss.on('connection', (socket, req) => {
    const meta = clientMeta(req)
    let user = null
    let timeZone = 'UTC'
    let turn = null
    let earlyAudio = []
    let queuedEnd = null

    const closeTurn = () => {
      clearTimeout(turn?.endTimer)
      if (turn?.gemini && turn.gemini.readyState === WebSocket.OPEN) {
        turn.gemini.close()
      }
      turn = null
    }

    const finishTurn = (text, fallback, failed = false) => {
      if (!turn || turn.finished) return
      clearTimeout(turn.endTimer)
      turn.finished = true
      const latencyMs = Date.now() - turn.started
      sendJson(socket, {
        type: 'transcript',
        turnId: turn.turnId,
        text: text || '',
        fallback: Boolean(fallback || !text),
      })
      void logUsageEvent({
        userId: user?._id,
        sessionId: turn.sessionId,
        lessonId: turn.lessonId,
        turnIndex: turn.turnIndex,
        callType: 'transcribe',
        model: LIVE_MODEL,
        usage: turn.usage || {},
        latencyMs,
        status: failed ? 'error' : 'ok',
        errorCode: failed ? 'transcribe_error' : '',
        userTextChars: (text || '').length,
        ...meta,
      })
      closeTurn()
    }

    const pump = () => {
      if (!turn?.ready || !turn.gemini || turn.gemini.readyState !== WebSocket.OPEN) return
      while (turn.queue.length) {
        const pcm = turn.queue.shift()
        turn.gemini.send(
          JSON.stringify({
            realtimeInput: {
              audio: {
                mimeType: 'audio/pcm;rate=16000',
                data: pcm.toString('base64'),
              },
            },
          }),
        )
      }
    }

    const beginGemini = (apiKey) => {
      const gemini = openGemini(apiKey)
      turn.gemini = gemini
      gemini.on('open', () => {
        gemini.send(
          JSON.stringify({
            setup: {
              model: `models/${LIVE_MODEL}`,
              generationConfig: { responseModalities: ['TEXT'] },
              inputAudioTranscription: {
                languageCodes: ['en-US'],
                mode: 'VERBATIM',
              },
            },
          }),
        )
      })
      gemini.on('message', (raw) => {
        if (!turn || turn.gemini !== gemini) return
        let message
        try {
          message = JSON.parse(raw.toString())
        } catch {
          return
        }
        if (message.error) {
          finishTurn('', true, true)
          return
        }
        if (message.setupComplete || message.setup_complete) {
          turn.ready = true
          pump()
          if (turn.ending && turn.gemini?.readyState === WebSocket.OPEN) {
            turn.gemini.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }))
          }
          return
        }
        if (message.usageMetadata || message.usage_metadata) {
          turn.usage = message.usageMetadata || message.usage_metadata
        }
        const heard = geminiText(message)
        if (heard.interim) turn.interim = heard.interim
        if (heard.finalText) turn.finals.push(heard.finalText)
        if (turn.ending && (heard.turnDone || heard.finalText)) {
          const text = turn.finals.join(' ').trim() || turn.interim.trim()
          if (text || heard.turnDone) finishTurn(text, !text)
        }
      })
      gemini.on('error', () => {
        if (turn && turn.gemini === gemini) finishTurn(turn.finals.join(' ').trim() || turn.interim.trim(), true)
      })
      gemini.on('close', () => {
        if (!turn || turn.gemini !== gemini || turn.finished) return
        const text = turn.finals.join(' ').trim() || turn.interim.trim()
        finishTurn(text, !text)
      })
    }

    socket.on('message', (raw, isBinary) => {
      if (isBinary) {
        const pcm = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
        if (!pcm.length || turn?.ending) return
        if (!turn) {
          earlyAudio.push(pcm)
          if (earlyAudio.length > 400) earlyAudio.splice(0, earlyAudio.length - 400)
          return
        }
        turn.queue.push(pcm)
        if (turn.queue.length > 400) turn.queue.splice(0, turn.queue.length - 400)
        pump()
        return
      }

      let message
      try {
        message = JSON.parse(raw.toString())
      } catch {
        return
      }

      if (message.type === 'auth') {
        void userFromToken(String(message.token || ''))
          .then((result) => {
            if (result.error || !result.user) {
              sendJson(socket, { type: 'error', message: result.error || 'Please log in' })
              socket.close()
              return
            }
            user = result.user
            timeZone = String(message.timeZone || 'UTC')
            sendJson(socket, { type: 'ready' })
          })
          .catch(() => {
            sendJson(socket, { type: 'error', message: 'Please log in' })
            socket.close()
          })
        return
      }

      if (!user) {
        sendJson(socket, { type: 'error', message: 'Please log in' })
        return
      }

      if (message.type === 'start') {
        closeTurn()
        const apiKey = resolveApiKey(process.env)
        if (!apiKey) {
          sendJson(socket, { type: 'transcript', turnId: message.turnId, text: '', fallback: true })
          return
        }
        void checkPracticeAllowed(user, {
          sessionId: message.sessionId || null,
          userText: '',
          kind: 'generate',
          timeZone,
        }).then((denied) => {
          if (denied) {
            sendJson(socket, {
              type: 'error',
              code: denied.code,
              message: denied.error,
              turnId: message.turnId,
            })
            return
          }
          turn = {
            turnId: message.turnId,
            sessionId: message.sessionId || null,
            lessonId: String(message.lessonId || ''),
            turnIndex: Number(message.turnIndex) || 0,
            queue: earlyAudio,
            finals: [],
            interim: '',
            ready: false,
            ending: false,
            finished: false,
            started: Date.now(),
            usage: {},
            gemini: null,
            endTimer: null,
          }
          earlyAudio = []
          beginGemini(apiKey)
          if (queuedEnd === turn.turnId) {
            queuedEnd = null
            turn.ending = true
            turn.endTimer = setTimeout(() => {
              if (!turn || turn.finished) return
              const text = turn.finals.join(' ').trim() || turn.interim.trim()
              finishTurn(text, !text)
            }, 2000)
          }
        })
        return
      }

      if (message.type === 'end') {
        if (!turn || turn.turnId !== message.turnId) {
          queuedEnd = message.turnId
          return
        }
        if (turn.ending) return
        turn.ending = true
        turn.endTimer = setTimeout(() => {
          if (!turn || turn.finished) return
          const text = turn.finals.join(' ').trim() || turn.interim.trim()
          finishTurn(text, !text)
        }, 2000)
        if (turn.ready && turn.gemini?.readyState === WebSocket.OPEN) {
          pump()
          turn.gemini.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }))
        }
        return
      }

      if (message.type === 'cancel') {
        closeTurn()
      }
    })

    socket.on('close', () => closeTurn())
  })
}
