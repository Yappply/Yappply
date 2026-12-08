import { useCallback, useEffect, useRef, useState } from 'react'
import { authHeaders, directApiUrl } from '../lib/api'
import { getPracticeContext } from '../lib/practiceContext'
import { synthesizeLucySpeech } from '../lib/lucyVoice'

function pickBrowserVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (!voices.length) return null
  const english = voices.filter((v) => v.lang.toLowerCase().startsWith('en'))
  const pool = english.length ? english : voices
  return (
    pool.find((v) => /Microsoft (Aria|Jenny|Zira)/i.test(v.name) && !/Online/i.test(v.name)) ??
    pool.find((v) => /Google US English/i.test(v.name)) ??
    pool.find((v) => /en-US/i.test(v.lang)) ??
    pool[0]
  )
}

/**
 * Gemini TTS (Aoede) for warm, clear Lucy.
 * Browser voice only as emergency fallback.
 */
export function useLucyVoice() {
  const [speaking, setSpeaking] = useState(false)
  const [supported] = useState(typeof window !== 'undefined')
  const generationRef = useRef(0)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const browserVoiceRef = useRef<SpeechSynthesisVoice | null>(null)
  const pcmSourcesRef = useRef<AudioBufferSourceNode[]>([])
  const streamAbortRef = useRef<AbortController | null>(null)

  const stopPcm = useCallback(() => {
    streamAbortRef.current?.abort()
    streamAbortRef.current = null
    for (const source of pcmSourcesRef.current) {
      try {
        source.stop()
      } catch {
        /* already stopped */
      }
    }
    pcmSourcesRef.current = []
  }, [])

  const cleanupHtmlAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.onended = null
      audioRef.current.onerror = null
      audioRef.current.pause()
      audioRef.current.src = ''
      audioRef.current = null
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
  }, [])

  const closeAudioCtx = useCallback(() => {
    const ctx = audioCtxRef.current
    audioCtxRef.current = null
    if (!ctx || ctx.state === 'closed') return
    try {
      void ctx.close()
    } catch {
      /* already closed */
    }
  }, [])

  useEffect(() => {
    if (window.speechSynthesis) {
      const load = () => {
        browserVoiceRef.current = pickBrowserVoice(window.speechSynthesis.getVoices())
      }
      load()
      window.speechSynthesis.addEventListener('voiceschanged', load)
      return () => {
        generationRef.current += 1
        cleanupHtmlAudio()
        stopPcm()
        window.speechSynthesis.cancel()
        window.speechSynthesis.removeEventListener('voiceschanged', load)
        closeAudioCtx()
      }
    }
    return () => {
      generationRef.current += 1
      cleanupHtmlAudio()
      stopPcm()
      closeAudioCtx()
    }
  }, [cleanupHtmlAudio, closeAudioCtx, stopPcm])

  const cancel = useCallback(() => {
    generationRef.current += 1
    cleanupHtmlAudio()
    stopPcm()
    window.speechSynthesis?.cancel()
    setSpeaking(false)
  }, [cleanupHtmlAudio, stopPcm])

  const unlock = useCallback(async () => {
    const Ctx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (Ctx) {
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new Ctx()
      }
      if (audioCtxRef.current.state === 'suspended') await audioCtxRef.current.resume()
      const ctx = audioCtxRef.current
      const buffer = ctx.createBuffer(1, 1, 22050)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      source.start(0)
    }
    if (window.speechSynthesis) {
      browserVoiceRef.current = pickBrowserVoice(window.speechSynthesis.getVoices())
    }
  }, [])

  const speakBrowser = useCallback((text: string, generation: number) => {
    return new Promise<void>((resolve, reject) => {
      if (!window.speechSynthesis) {
        reject(new Error('No browser voice'))
        return
      }
      window.speechSynthesis.cancel()
      const utter = new SpeechSynthesisUtterance(text)
      // Slightly slower for beginners
      utter.rate = 0.95
      utter.pitch = 1.05
      utter.volume = 1
      utter.lang = browserVoiceRef.current?.lang || 'en-US'
      if (browserVoiceRef.current) utter.voice = browserVoiceRef.current

      let started = false
      const t = window.setTimeout(() => {
        if (!started) {
          window.speechSynthesis.cancel()
          reject(new Error('Browser voice timeout'))
        }
      }, 3000)

      utter.onstart = () => {
        started = true
        window.clearTimeout(t)
        if (generationRef.current === generation) setSpeaking(true)
      }
      utter.onend = () => {
        window.clearTimeout(t)
        if (generationRef.current === generation) setSpeaking(false)
        if (started) resolve()
        else reject(new Error('Browser voice silent'))
      }
      utter.onerror = () => {
        window.clearTimeout(t)
        if (generationRef.current === generation) setSpeaking(false)
        reject(new Error('Browser voice error'))
      }
      window.speechSynthesis.speak(utter)
    })
  }, [])

  const speak = useCallback(
    async (text: string) => {
      const clean = text.trim()
      if (!clean) return

      generationRef.current += 1
      const generation = generationRef.current
      cleanupHtmlAudio()
      stopPcm()
      window.speechSynthesis?.cancel()
      setSpeaking(true)

      try {
        if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
          await audioCtxRef.current.resume()
        }

        const streamed = await playPcmStream(clean, generation, () => generationRef.current === generation, {
          audioCtxRef,
          pcmSourcesRef,
          streamAbortRef,
        })
        if (generationRef.current !== generation) return
        if (streamed) return

        const blob = await synthesizeLucySpeech(clean)
        if (generationRef.current !== generation) return

        const url = URL.createObjectURL(blob)
        objectUrlRef.current = url
        const audio = new Audio(url)
        audio.playbackRate = 1
        audio.preload = 'auto'
        audioRef.current = audio

        await new Promise<void>((resolve, reject) => {
          audio.onended = () => resolve()
          audio.onerror = () => reject(new Error('Audio playback failed'))
          void audio.play().catch(reject)
        })
      } catch (err) {
        console.warn('Gemini TTS failed, using browser voice', err)
        if (generationRef.current !== generation) return
        await speakBrowser(clean, generation)
      } finally {
        if (generationRef.current === generation) {
          cleanupHtmlAudio()
          setSpeaking(false)
        }
      }
    },
    [cleanupHtmlAudio, speakBrowser, stopPcm],
  )

  return { supported, speaking, speak, cancel, unlock }
}

async function playPcmStream(
  text: string,
  _generation: number,
  isCurrent: () => boolean,
  handles: {
    audioCtxRef: { current: AudioContext | null }
    pcmSourcesRef: { current: AudioBufferSourceNode[] }
    streamAbortRef: { current: AbortController | null }
  },
): Promise<boolean> {
  const practice = getPracticeContext()
  const controller = new AbortController()
  handles.streamAbortRef.current = controller
  let res: Response
  try {
    res = await fetch(directApiUrl('/api/tts-stream'), {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      signal: controller.signal,
      body: JSON.stringify({
        text,
        sessionId: practice.sessionId,
        lessonId: practice.lessonId,
        turnIndex: practice.turnIndex,
      }),
    })
  } catch {
    return false
  }
  const mime = res.headers.get('Content-Type') || ''
  if (!res.ok || !res.body || !mime.includes('octet-stream')) return false

  const Ctx =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return false
  if (!handles.audioCtxRef.current || handles.audioCtxRef.current.state === 'closed') {
    handles.audioCtxRef.current = new Ctx()
  }
  const ctx = handles.audioCtxRef.current
  if (ctx.state === 'suspended') await ctx.resume()

  const reader = res.body.getReader()
  let pending = new Uint8Array(0)
  let next = ctx.currentTime + 0.05
  let started = false

  const playBytes = (bytes: Uint8Array) => {
    const even = bytes.byteLength - (bytes.byteLength % 2)
    if (even < 2) return
    const view = new DataView(bytes.buffer, bytes.byteOffset, even)
    const samples = even / 2
    const audioBuf = ctx.createBuffer(1, samples, 24000)
    const channel = audioBuf.getChannelData(0)
    for (let i = 0; i < samples; i++) channel[i] = view.getInt16(i * 2, true) / 32768
    const source = ctx.createBufferSource()
    source.buffer = audioBuf
    source.connect(ctx.destination)
    const startAt = Math.max(next, ctx.currentTime + 0.01)
    source.start(startAt)
    next = startAt + audioBuf.duration
    handles.pcmSourcesRef.current.push(source)
    started = true
  }

  try {
    while (isCurrent()) {
      const { done, value } = await reader.read()
      if (value?.byteLength) {
        const merged = new Uint8Array(pending.length + value.byteLength)
        merged.set(pending, 0)
        merged.set(value, pending.length)
        pending = merged
      }
      const min = done ? 2 : 2400
      while (pending.length >= min) {
        const size = done
          ? pending.length - (pending.length % 2)
          : Math.min(pending.length - (pending.length % 2), 9600)
        if (size < 2) break
        playBytes(pending.slice(0, size))
        pending = pending.slice(size)
        if (done) break
      }
      if (done) break
    }
  } catch {
    return started && isCurrent()
  }

  if (!isCurrent()) return false
  if (!started) return false
  const remain = Math.max(0, next - ctx.currentTime)
  await new Promise((resolve) => window.setTimeout(resolve, remain * 1000 + 40))
  return isCurrent()
}
