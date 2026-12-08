'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { RecordedAudio } from './useMicRecorder'
import { beginLiveTurn, cancelLiveTurn, endLiveTurn, pushLivePcm } from '../lib/lessonSocket'

function downsample(input: Float32Array, inRate: number, outRate: number) {
  if (inRate === outRate) return input
  const ratio = inRate / outRate
  const length = Math.floor(input.length / ratio)
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.min(input.length, Math.floor((i + 1) * ratio))
    let sum = 0
    let count = 0
    for (let j = start; j < end; j++) {
      sum += input[j]
      count += 1
    }
    out[i] = count ? sum / count : 0
  }
  return out
}

function floatTo16(input: Float32Array) {
  const out = new Int16Array(input.length)
  for (let i = 0; i < input.length; i++) {
    const sample = Math.max(-1, Math.min(1, input[i]))
    out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
  }
  return out
}

function concatInt16(left: Int16Array, right: Int16Array) {
  const out = new Int16Array(left.length + right.length)
  out.set(left, 0)
  out.set(right, left.length)
  return out
}

let sharedAudio: AudioContext | null = null

/** Call from the tap that starts or resumes a lesson so the phone unlocks audio capture. */
export function prepareLessonAudio() {
  if (typeof window === 'undefined') return null
  const Ctx =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  if (!sharedAudio || sharedAudio.state === 'closed') sharedAudio = new Ctx()
  if (sharedAudio.state === 'suspended') void sharedAudio.resume()
  return sharedAudio
}

function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return ''
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || ''
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  const chunk = 0x800
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

async function blobToBase64(blob: Blob): Promise<string> {
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()))
}

function wavFromPcm(parts: Int16Array[]) {
  let total = 0
  for (const part of parts) total += part.length
  if (total < 1600) return null
  const pcm = new Int16Array(total)
  let offset = 0
  for (const part of parts) {
    pcm.set(part, offset)
    offset += part.length
  }
  const buffer = new ArrayBuffer(44 + pcm.byteLength)
  const view = new DataView(buffer)
  const write = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i))
  }
  write(0, 'RIFF')
  view.setUint32(4, 36 + pcm.byteLength, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  write(36, 'data')
  view.setUint32(40, pcm.byteLength, true)
  new Int16Array(buffer, 44).set(pcm)
  return new Blob([buffer], { type: 'audio/wav' })
}

async function transcodeToWav(blob: Blob) {
  if (!blob.size) return null
  const ctx = prepareLessonAudio()
  if (!ctx) return null
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume()
    } catch {
      return null
    }
  }
  try {
    const decoded = await ctx.decodeAudioData((await blob.arrayBuffer()).slice(0))
    const channel = decoded.getChannelData(0)
    return wavFromPcm([floatTo16(downsample(channel, decoded.sampleRate, 16000))])
  } catch {
    return null
  }
}

export interface LessonListenOptions {
  onActivity?: () => void
}

/**
 * Records one lesson turn as a single audio file.
 * Voice activity is measured from the mic so silence can end the turn.
 * Words are not guessed in the browser.
 */
export function useLessonMic() {
  const [supported, setSupported] = useState(false)
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const mimeRef = useRef('')
  const resolveRef = useRef<((audio: RecordedAudio | null) => void) | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const meterRef = useRef<number | null>(null)
  const onActivityRef = useRef<(() => void) | null>(null)
  const voicedFramesRef = useRef(0)
  const generationRef = useRef(0)
  const liveIdRef = useRef(0)
  const pcmQueueRef = useRef<ArrayBuffer[]>([])
  const pendingPcmRef = useRef<Int16Array>(new Int16Array(0))
  const capturedRef = useRef<Int16Array[]>([])

  const rememberPcm = (slice: Int16Array) => {
    if (slice.length) capturedRef.current.push(slice)
  }

  const flushPcm = useCallback((force = false) => {
    const frame = 1600
    let pending = pendingPcmRef.current
    while (pending.length >= frame) {
      const slice = pending.slice(0, frame)
      pending = pending.slice(frame)
      rememberPcm(slice)
      const id = liveIdRef.current
      if (id) pushLivePcm(id, slice.buffer)
      else pcmQueueRef.current.push(slice.buffer.slice(0))
    }
    if (force && pending.length) {
      const tail = pending.slice()
      rememberPcm(tail)
      const id = liveIdRef.current
      if (id) pushLivePcm(id, tail.buffer)
      else pcmQueueRef.current.push(tail.buffer.slice(0))
      pending = new Int16Array(0)
    }
    pendingPcmRef.current = pending
  }, [])

  const pushFloat = useCallback(
    (samples: Float32Array, sampleRate: number) => {
      const pcm = floatTo16(downsample(samples, sampleRate, 16000))
      pendingPcmRef.current = concatInt16(pendingPcmRef.current, pcm)
      flushPcm(false)
    },
    [flushPcm],
  )

  const releaseStream = useCallback(() => {
    if (meterRef.current) {
      window.cancelAnimationFrame(meterRef.current)
      meterRef.current = null
    }
    const ctx = audioCtxRef.current
    audioCtxRef.current = null
    if (ctx && ctx !== sharedAudio && ctx.state !== 'closed') {
      void ctx.close().catch(() => {})
    }
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
  }, [])

  useEffect(() => {
    setSupported(
      typeof navigator !== 'undefined' &&
        Boolean(navigator.mediaDevices?.getUserMedia) &&
        typeof MediaRecorder !== 'undefined',
    )
    return () => {
      resolveRef.current = null
      try {
        recorderRef.current?.stop()
      } catch {
        /* ignore */
      }
      releaseStream()
    }
  }, [releaseStream])

  const finish = useCallback(
    (audio: RecordedAudio | null) => {
      const resolve = resolveRef.current
      resolveRef.current = null
      recorderRef.current = null
      setListening(false)
      releaseStream()
      resolve?.(audio)
    },
    [releaseStream],
  )

  const start = useCallback(
    (options: LessonListenOptions = {}): Promise<RecordedAudio | null> => {
      setError(null)
      onActivityRef.current = options.onActivity || null
      voicedFramesRef.current = 0

      if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setError('Microphone recording is not supported in this browser. Try Chrome or Edge.')
        return Promise.resolve(null)
      }

      return new Promise((resolve) => {
        const generation = generationRef.current + 1
        generationRef.current = generation
        resolveRef.current = resolve
        if (liveIdRef.current) cancelLiveTurn(liveIdRef.current)
        liveIdRef.current = 0
        pcmQueueRef.current = []
        pendingPcmRef.current = new Int16Array(0)
        capturedRef.current = []
        prepareLessonAudio()
        void beginLiveTurn().then((id) => {
          if (!id || generation !== generationRef.current) {
            if (id) cancelLiveTurn(id)
            return
          }
          liveIdRef.current = id
          for (const chunk of pcmQueueRef.current) pushLivePcm(id, chunk)
          pcmQueueRef.current = []
        })
        void (async () => {
          try {
            releaseStream()
            const stream = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
            })
            if (generation !== generationRef.current) {
              stream.getTracks().forEach((track) => track.stop())
              return
            }
            streamRef.current = stream
            chunksRef.current = []
            const mimeType = pickMimeType()
            mimeRef.current = mimeType
            const recorder = mimeType
              ? new MediaRecorder(stream, { mimeType })
              : new MediaRecorder(stream)
            recorderRef.current = recorder

            recorder.ondataavailable = (ev) => {
              if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data)
            }
            recorder.onerror = () => {
              setError('Microphone recording failed. Check mic permissions and try again.')
              chunksRef.current = []
              finish(null)
            }
            recorder.onstop = () => {
              flushPcm(true)
              const type = mimeRef.current.split(';')[0] || recorder.mimeType || 'audio/webm'
              const container = new Blob(chunksRef.current, { type })
              chunksRef.current = []
              const captured = wavFromPcm(capturedRef.current.splice(0))
              void (async () => {
                const wav = captured || (await transcodeToWav(container))
                const chosen = wav || container
                if (!chosen.size) {
                  finish(null)
                  return
                }
                const base64 = await blobToBase64(chosen)
                finish({
                  blob: chosen,
                  mimeType: wav ? 'audio/wav' : type,
                  base64,
                })
              })().catch(() => finish(null))
            }

            const ctx = prepareLessonAudio() || new AudioContext()
            if (ctx.state === 'suspended') void ctx.resume()
            audioCtxRef.current = ctx
            const source = ctx.createMediaStreamSource(stream)
            const analyser = ctx.createAnalyser()
            analyser.fftSize = 1024
            source.connect(analyser)
            const samples = new Uint8Array(analyser.fftSize)
            const watch = () => {
              if (!recorderRef.current || recorderRef.current.state === 'inactive') return
              analyser.getByteTimeDomainData(samples)
              let energy = 0
              for (let i = 0; i < samples.length; i++) {
                const delta = samples[i] - 128
                energy += delta * delta
              }
              const rms = Math.sqrt(energy / samples.length)
              if (rms > 10) {
                voicedFramesRef.current += 1
                if (voicedFramesRef.current >= 3) onActivityRef.current?.()
              } else {
                voicedFramesRef.current = 0
              }
              meterRef.current = window.requestAnimationFrame(watch)
            }
            meterRef.current = window.requestAnimationFrame(watch)
            void attachPcmCapture(ctx, source, (samples) => {
              if (generation !== generationRef.current) return
              pushFloat(samples, ctx.sampleRate)
            })

            // One complete file. A timeslice splits WebM and the transcriber hears only the start.
            if (generation !== generationRef.current) {
              stream.getTracks().forEach((track) => track.stop())
              return
            }
            recorder.start()
            setListening(true)
          } catch {
            setError('Microphone permission blocked. Allow mic access and try again.')
            finish(null)
          }
        })()
      })
    },
    [finish, flushPcm, pushFloat, releaseStream],
  )

  const endLive = useCallback(() => {
    flushPcm(true)
    const id = liveIdRef.current
    liveIdRef.current = 0
    if (!id) return Promise.resolve(null)
    return endLiveTurn(id)
  }, [flushPcm])

  const stop = useCallback(() => {
    generationRef.current += 1
    const recorder = recorderRef.current
    if (!recorder || recorder.state === 'inactive') {
      finish(null)
      return
    }
    try {
      recorder.stop()
    } catch {
      finish(null)
    }
  }, [finish])

  const abort = useCallback(() => {
    const id = liveIdRef.current
    liveIdRef.current = 0
    if (id) cancelLiveTurn(id)
    generationRef.current += 1
    chunksRef.current = []
    const recorder = recorderRef.current
    recorderRef.current = null
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null
      recorder.ondataavailable = null
      try {
        recorder.stop()
      } catch {
        /* ignore */
      }
    }
    finish(null)
  }, [finish])

  return { supported, listening, error, start, stop, abort, endLive }
}

async function attachPcmCapture(
  ctx: AudioContext,
  source: MediaStreamAudioSourceNode,
  onSamples: (samples: Float32Array) => void,
) {
  const worklet = URL.createObjectURL(
    new Blob(
      [
        `class PcmCapture extends AudioWorkletProcessor {
          process(inputs) {
            const channel = inputs[0] && inputs[0][0]
            if (channel) this.port.postMessage(channel)
            return true
          }
        }
        registerProcessor('pcm-capture', PcmCapture)`,
      ],
      { type: 'application/javascript' },
    ),
  )
  try {
    await ctx.audioWorklet.addModule(worklet)
    const node = new AudioWorkletNode(ctx, 'pcm-capture')
    const mute = ctx.createGain()
    mute.gain.value = 0
    source.connect(node)
    node.connect(mute)
    mute.connect(ctx.destination)
    node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
      if (ev.data) onSamples(ev.data)
    }
  } catch {
    const processor = ctx.createScriptProcessor(2048, 1, 1)
    const mute = ctx.createGain()
    mute.gain.value = 0
    source.connect(processor)
    processor.connect(mute)
    mute.connect(ctx.destination)
    processor.onaudioprocess = (ev) => {
      onSamples(new Float32Array(ev.inputBuffer.getChannelData(0)))
    }
  } finally {
    URL.revokeObjectURL(worklet)
  }
}
