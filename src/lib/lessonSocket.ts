import { getToken } from './api'
import { lessonLiveUrl } from './api'
import { getPracticeContext } from './practiceContext'

type ServerMessage = {
  type?: string
  turnId?: number
  text?: string
  fallback?: boolean
  message?: string
  code?: string
}

let socket: WebSocket | null = null
let authed: Promise<void> | null = null
let turnId = 0
let activeTurn = 0
let waiters = new Map<number, (text: string | null) => void>()

function clientTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

function rejectWaiter(id: number, value: string | null) {
  const waiter = waiters.get(id)
  if (!waiter) return
  waiters.delete(id)
  waiter(value)
}

function connect() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return socket
  }
  const token = getToken()
  if (!token) return null
  const next = new WebSocket(lessonLiveUrl())
  next.binaryType = 'arraybuffer'
  socket = next
  authed = new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Live hearing unavailable'))
    next.addEventListener('open', () => {
      next.send(JSON.stringify({ type: 'auth', token, timeZone: clientTimeZone() }))
    })
    next.addEventListener('message', (ev) => {
      if (typeof ev.data !== 'string') return
      let message: ServerMessage
      try {
        message = JSON.parse(ev.data) as ServerMessage
      } catch {
        return
      }
      if (message.type === 'ready') {
        resolve()
        return
      }
      if (message.type === 'error' && message.turnId == null) {
        fail()
        return
      }
      if (message.type === 'transcript' && message.turnId != null) {
        const text = message.fallback ? null : String(message.text || '').trim() || null
        rejectWaiter(message.turnId, text)
      }
      if (message.type === 'error' && message.turnId != null) {
        rejectWaiter(message.turnId, null)
      }
    })
    next.addEventListener('close', () => {
      if (socket !== next) return
      socket = null
      authed = null
      for (const id of [...waiters.keys()]) rejectWaiter(id, null)
      fail()
    })
    next.addEventListener('error', () => fail())
  })
  return next
}

export async function beginLiveTurn(): Promise<number | null> {
  const ws = connect()
  if (!ws || !authed) return null
  try {
    await authed
  } catch {
    return null
  }
  if (ws.readyState !== WebSocket.OPEN) return null
  turnId += 1
  const id = turnId
  activeTurn = id
  const practice = getPracticeContext()
  ws.send(
    JSON.stringify({
      type: 'start',
      turnId: id,
      sessionId: practice.sessionId,
      lessonId: practice.lessonId,
      turnIndex: practice.turnIndex,
    }),
  )
  return id
}

export function pushLivePcm(id: number, pcm: ArrayBuffer) {
  if (id !== activeTurn || !socket || socket.readyState !== WebSocket.OPEN || !pcm.byteLength) return
  socket.send(pcm)
}

export function endLiveTurn(id: number): Promise<string | null> {
  if (!socket || socket.readyState !== WebSocket.OPEN) return Promise.resolve(null)
  const result = new Promise<string | null>((resolve) => {
    waiters.set(id, resolve)
    window.setTimeout(() => rejectWaiter(id, null), 3500)
  })
  socket.send(JSON.stringify({ type: 'end', turnId: id }))
  return result
}

export function cancelLiveTurn(id: number) {
  activeTurn = 0
  rejectWaiter(id, null)
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'cancel', turnId: id }))
  }
}
