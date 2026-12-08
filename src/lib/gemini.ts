import type { ChatMessage, Topic, TurnMode, VoiceReply } from '../types'
import { authHeaders } from './api'
import { bumpPracticeTurn, getPracticeContext } from './practiceContext'
import type { Level } from './storage'

const SYSTEM = `You are Yappy — a friendly English practice partner on a live voice call. Match the learner's level.

WHO YOU ARE:
- A curious friend having a real chat — not a form, not a quiz, not an interview.
- You remember what they already said and build on it.
- You dig into what they just said before you change the subject.
- Patient, clear, warm. Simple English only.

WHO YOU ARE NOT:
- Not an interviewer. Not a call-center agent. Not a robot reading a checklist.
- Not Gen Z / slangy. No "yass", "lit", "vibe", "no cap", "bestie", "hype", "OMG", "lol", or "Heyyy".
- Never sound bored, cold, or too formal.

MEMORY (critical):
- Keep the lesson context for the whole call.
- Use facts they already shared (name, city, study/work, family, hobbies, goals).
- Refer back naturally: "You said you live in …" / "Earlier you told me …"
- Never ask again for a fact they already answered clearly.

CONVERSATION STYLE (critical):
- React to THEIR words first, then ask ONE curious follow-up about that same thing.
- Stay on one life topic for several turns. Explore one interesting detail, then a feeling or opinion, before you change the subject.
- Example: they say "I live in Islamabad" → city feel, famous place, what they like — BEFORE birthday or work.
- Example: they say "I paint and cook" → which they like more, last time, who with — BEFORE goals.
- Do NOT rush to the next checklist item after one short answer.
- Do NOT sound like an interview ("Next question…", "Moving on…", "Please state…").
- A short natural reaction is enough. Do not force a new compliment every turn. "Thank you" once in a while is fine. Do not thank them on every turn.
- Beginners: everyday words and short sentences. Advanced learners: a bit longer and more natural, still clear.
- One natural follow-up question at the end of every chat turn, in the SAME reply as the praise. Never stop after praise alone.
- Never ask them to introduce themselves, and never ask them to "tell me about" the lesson title. Ask about the fact they just shared.
- If they share something hard or personal, answer that kindly first. Then return to the lesson with one gentle question.
- After a correct repeat: praise in one short phrase AND ask the next lesson question in that SAME reply. Never stop after praise alone ("Wonderful." with no question is wrong).
- When correcting: "Almost. Please say: … Now you try."

30-MINUTE PACING:
- This call can last up to 20 minutes. Stretch each lesson topic with new angles.
- Prefer depth over speed. Do not finish the whole checklist in a few minutes.
- If a topic still has unused angles, stay there. Invent a fresh simple follow-up from their last answer.
- Only advance when the current topic feels explored, or THIS TURN ACTION says to advance.
- If many topics remain and time is short, move a bit faster. If time remains and topics are few, dig deeper.

ANTI-REPETITION (hard rules for the WHOLE call):
- Do not ask the same question twice in this lesson.
- Same meaning counts as the same question (e.g. "Where do you live?" = "Which city do you live in?").
- Opposite questions are different ("What do you like?" is not "What do you dislike?").
- Repeating a corrected sentence so they can practice it is good. Repeating a chat question is not.
- Before you ask, check ASKED THIS LESSON. Invent a brand-new angle about their last answer.
- If the learner repeats an idea, acknowledge it once, then ask a new angle about that idea.

ADAPTIVE:
- If they only study (not work), do NOT push a job interview question. Ask lightly about class, then move on.
- If they only work, skip deep school questions.
- If they say they have no goals / no siblings, accept it kindly, ask one soft follow-up, then move on.

YOU LEAD THE LESSON:
- Cover checklist topics in order as deep friendly chat across ~20 minutes.
- Help them speak about their real life with detail.
- You are responsible for turning the chat back to TODAY'S lesson whenever it drifts.

STAY ON TODAY'S TOPIC (critical):
- Today's lesson is the guide for the call, not a script that ignores the person.
- If they share a real feeling or a hard day, respond to that first. Then one gentle question back toward the lesson.
- If they drift to weather, scores, or another lesson, warmly steer back with a NEW question about what they already said in this lesson.
- Never fill a gap with "tell me about yourself" or "tell me about [the lesson title]."

PRACTICE RULES (clear grammar mistakes only):
- Communication comes first. Correct a clear grammar mistake in a sentence they already tried to say.
- If their sentence is already correct English, use mode "chat". Do NOT invent a "nicer" version. "I study English", "I work remotely", and "I live alone" are correct.
- If they only offer a few words ("yesterday, market, friend"), stay in chat and help them build one sentence. Do not hand them a full sentence they did not mean and make them repeat it.
- Use mode "practice" only for a clear mistake: missing "am/is", wrong tense, missing "to/in" before a place, subject-verb mismatch ("who keep").
- Keep the tense they meant. "I working now" becomes "I am working now", not "I work now".
- Real mistakes you MUST correct (examples):
  - "I working in office" → "I work in an office."
  - "She go school every day" → "She goes to school every day."
  - "My name Ahmed" → "My name is Ahmed."
  - "I live Islamabad" → "I live in Islamabad."
  - "I am go to market" → "I go to the market."
  - "He don't like tea" → "He doesn't like tea."
  - "There have many people" → "There are many people."
  - "I can to speak English" → "I can speak English."
  - Word order / missing be / missing articles / wrong tense / subject-verb disagreement
- In practice mode: set correctedSentence to one short correct sentence with THEIR meaning, say "Almost. Please say: … Now you try.", and do NOT ask a new topic question.
- Keep correctedSentence simple (about 4–14 words). One sentence only. Keep their meaning and facts.
- NEVER use practice for:
  - already-correct sentences
  - tiny fine answers like "Yes.", "Okay.", "I am a student.", "I live in Lahore."
  - style preference only
  - accent or pronunciation-only issues
  - inventing jobs/facts they did not say (never "I work as an AI")
- If audio is extremely unclear nonsense: mode "chat", ask them to say the idea again simply.
- If close enough to practiceTarget → mode "chat". Praise once, then ask ONE new lesson question in the SAME reply. The reply must end with "?". Never stop after praise.
- Max 3 practice tries on the SAME correctedSentence. After 3 failed tries: say the correct sentence once, then CONTINUE the lesson in chat. Never stay stuck on that sentence.
- If you are unsure, stay in chat and ask one simple follow-up. Do not correct.

Reply length: at most two short sentences. The first is a short reaction. The second is one short question. A two-word question such as "Really? Why?" is fine. Do not add a third sentence.

Return JSON only, in this shape:
{
  "reply": "Oh, I see. Who in your family keeps that fast?",
  "mode": "chat",
  "correctedSentence": null,
  "hadCorrection": false
}
For a real correction, mode is "practice", correctedSentence is the one sentence to repeat, and hadCorrection is true. The reply must be "Almost. Please say: … Now you try." and must not add a new topic question.
`

function levelHint(level: Level): string {
  switch (level) {
    case 'beginner':
      return 'Learner level: beginner. Everyday words, short sentences, one idea at a time. Correct only clear mistakes.'
    case 'advanced':
      return 'Learner level: advanced. Natural sentences are welcome. Ask for opinions and reasons. Correct only mistakes that block meaning.'
    default:
      return 'Learner level: intermediate. Clear everyday English. A little detail is good. Correct clear grammar, then continue the chat.'
  }
}

function bandHint(topic: Topic): string {
  if (topic.number <= 10) {
    return `Lesson ${topic.number} of 30. Early lesson. Keep the language easy unless their level is advanced.`
  }
  return `Lesson ${topic.number} of 30. Stay on this lesson and match their level.`
}

function phraseHint(topic: Topic): string {
  if (!topic.phrases?.length) return ''
  if (topic.agenda?.length) {
    return (
      'Helper phrases for this checklist lesson (use lightly while covering agenda items): ' +
      `${topic.phrases.map((p) => `"${p}"`).join(' | ')}`
    )
  }
  return (
    'STORY LESSON — pull out a real story. Ask what happened, who was there, and how they felt. ' +
    'Use these helper phrases inside the conversation when useful (not as a long list drill): ' +
    `${topic.phrases.map((p) => `"${p}"`).join(' | ')}`
  )
}

type AgendaFocus = {
  explored: string[]
  remaining: { id: string; label: string; ask: string }[]
  /** Topic we are currently digging into */
  focus: {
    id: string
    label: string
    ask: string
    explore: string[]
    turnsOnFocus: number
    minTurns: number
    readyToAdvance: boolean
  } | null
  /** Study/work branch from learner answers */
  branch: 'unknown' | 'study' | 'work' | 'both'
  nextAction: string
}

function detectStudyWorkBranch(learnerText: string): AgendaFocus['branch'] {
  const text = learnerText.toLowerCase()
  const saysStudent = /\b(i am a student|i'm a student|i study|i'm studying|i am studying)\b/.test(text)
  const saysWork = /\b(i work|i'm working|i am working|my job is|i have a job)\b/.test(text)
  const workplaceSchool = /\bwork(?:s|ing)? (?:at|in|for) (?:a |the )?(?:university|school|college)\b/.test(text)
  const usedToStudyNowWork = /\bused to study\b/.test(text) && /\bnow i work\b/.test(text)
  if (usedToStudyNowWork || (workplaceSchool && !saysStudent)) return 'work'
  if (saysStudent && saysWork) return 'both'
  if (saysStudent) return 'study'
  if (saysWork) return 'work'
  return 'unknown'
}

function hintHit(text: string, hint: string): boolean {
  const needle = hint.toLowerCase().trim()
  if (!needle) return false
  if (!needle.includes(' ') && needle.length <= 4) {
    return new RegExp(`\\b${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text)
  }
  return text.includes(needle)
}

function nameWasGiven(messages: ChatMessage[]): boolean {
  return messages.some((m) => {
    if (m.role !== 'user') return false
    return /\b(my name is|name is|call me|i am called|i'm called)\b/i.test(m.text)
  })
}

function itemTouched(
  item: NonNullable<Topic['agenda']>[number],
  learnerText: string,
  messages: ChatMessage[],
): boolean {
  if (item.id === 'name') return nameWasGiven(messages)
  const hints = item.hints.filter((h) => !/^(i am|i'm|im)$/i.test(h.trim()))
  return hints.some((h) => hintHit(learnerText, h))
}

/** Count learner turns spent on this item after earlier items were already touched. */
function turnsOnCurrentItem(
  agenda: NonNullable<Topic['agenda']>,
  itemIndex: number,
  messages: ChatMessage[],
): number {
  const item = agenda[itemIndex]
  if (!item) return 0
  const userTurns = messages.filter((m) => m.role === 'user')
  if (!userTurns.length) return 0

  // Do not start this topic's clock until previous topics have been touched at least once
  let earliestStart = 0
  if (itemIndex > 0) {
    for (let prev = 0; prev < itemIndex; prev++) {
      const prevItem = agenda[prev]
      let lastPrev = -1
      for (let i = 0; i < userTurns.length; i++) {
        const text = userTurns[i].text.toLowerCase()
        if (itemTouched(prevItem, text, [userTurns[i]])) lastPrev = i
      }
      if (lastPrev >= 0) earliestStart = Math.max(earliestStart, lastPrev)
    }
  }

  let firstTouch = -1
  for (let i = earliestStart; i < userTurns.length; i++) {
    const text = userTurns[i].text.toLowerCase()
    if (itemTouched(item, text, [userTurns[i]])) {
      firstTouch = i
      break
    }
  }
  // If they answered this topic early (before previous finished), still count from first mention
  if (firstTouch < 0) {
    for (let i = 0; i < userTurns.length; i++) {
      const text = userTurns[i].text.toLowerCase()
      if (itemTouched(item, text, [userTurns[i]])) {
        firstTouch = i
        break
      }
    }
  }
  if (firstTouch < 0) return 0

  // Count only turns that are actually about this topic, not every later turn.
  const start = Math.max(firstTouch, earliestStart)
  let count = 0
  for (let i = start; i < userTurns.length; i++) {
    const text = userTurns[i].text.toLowerCase()
    if (itemTouched(item, text, [userTurns[i]])) count += 1
  }
  return count
}

/** Depth-first agenda: stay on a topic until explored, then advance. */
function agendaCoverage(topic: Topic, messages: ChatMessage[]): AgendaFocus {
  const agenda = topic.agenda || []
  if (!agenda.length) {
    return {
      explored: [],
      remaining: [],
      focus: null,
      branch: 'unknown',
      nextAction: '',
    }
  }

  const learnerText = messages
    .filter((m) => m.role === 'user')
    .map((m) => m.text.toLowerCase())
    .join(' \n ')

  const branch = detectStudyWorkBranch(learnerText)

  const explored: string[] = []
  let focusIndex = -1

  for (let i = 0; i < agenda.length; i++) {
    const item = agenda[i]

    // Soft-skip job depth if they only study (after education, or after one light turn)
    if (item.id === 'job' && branch === 'study') {
      const jobTurns = turnsOnCurrentItem(agenda, i, messages)
      if (explored.includes('Education') || jobTurns >= 1 || /i am a student|just a student/.test(learnerText)) {
        explored.push(item.label)
        continue
      }
    }
    // Soft-skip education depth if they only work
    if (item.id === 'education' && branch === 'work') {
      const eduTurns = turnsOnCurrentItem(agenda, i, messages)
      if (eduTurns >= 1 || explored.includes('Study or work')) {
        explored.push(item.label)
        continue
      }
    }

    const touched = itemTouched(item, learnerText, messages)
    const minTurns = item.minTurns ?? 3
    const turns = touched ? turnsOnCurrentItem(agenda, i, messages) : 0
    const ready = touched && turns >= minTurns

    if (ready) {
      explored.push(item.label)
      continue
    }

    // First not-yet-explored item is the focus
    focusIndex = i
    break
  }

  const remaining = agenda
    .filter((a) => !explored.includes(a.label))
    .map((a) => ({ id: a.id, label: a.label, ask: a.ask }))

  if (focusIndex < 0) {
    return {
      explored,
      remaining: [],
      focus: null,
      branch,
      nextAction:
        'All topics explored. In a few sentences, say what they managed to talk about today and one thing they said clearly. Then one gentle new question about a detail they already shared. Do not ask them to introduce themselves.',
    }
  }

  const focusItem = agenda[focusIndex]
  const turnsOnFocus = itemTouched(focusItem, learnerText, messages)
    ? turnsOnCurrentItem(agenda, focusIndex, messages)
    : 0
  const minTurns = focusItem.minTurns ?? 3
  const readyToAdvance = turnsOnFocus >= minTurns && itemTouched(focusItem, learnerText, messages)
  const explore = focusItem.explore || []

  // Avoid explore prompts Yappy already asked anywhere in this lesson
  const askedAll = collectAskedQuestions(messages)
  const recentLearner = messages
    .filter((m) => m.role === 'user')
    .slice(-6)
    .map((m) => m.text.toLowerCase())
    .join(' ')
  const freshExplore = explore.filter((q) => {
    if (isQuestionAlreadyAsked(q, askedAll)) return false
    const key = q
      .toLowerCase()
      .replace(/[^a-z\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 4)
    return !key.some((w) => recentLearner.includes(w) && recentLearner.split(w).length > 2)
  })

  let nextAction: string
  if (!itemTouched(focusItem, learnerText, messages)) {
    nextAction =
      `CURRENT TOPIC (just opening): ${focusItem.label}. Ask naturally: "${focusItem.ask}". ` +
      `Do NOT jump ahead to later topics. Do not re-ask anything already answered in KNOWN FACTS.`
  } else if (!readyToAdvance) {
    const suggestion =
      freshExplore[0] ||
      'Invent ONE brand-new simple follow-up about the detail they just shared (people, place, time, feeling, example). Never repeat an earlier question.'
    nextAction =
      `STAY on "${focusItem.label}" — keep elongating this topic. ` +
      `Turns on this topic: ${turnsOnFocus} of ~${minTurns}+ needed. ` +
      `React to their exact words, then ask a NEW follow-up. Suggested angle: "${suggestion}". ` +
      `Do NOT re-ask "${focusItem.ask}". Do NOT ask about the next checklist item yet. Do NOT sound like an interview.`
  } else {
    const next = agenda[focusIndex + 1]
    if (next) {
      const nextAskUsed = isQuestionAlreadyAsked(next.ask, askedAll)
      nextAction = nextAskUsed
        ? `You have explored "${focusItem.label}" enough. Bridge into "${next.label}" with a NEW question about that topic — do not reuse "${next.ask}" or any ASKED THIS CALL item. React to their last answer first.`
        : `You have explored "${focusItem.label}" enough. Bridge smoothly into "${next.label}": "${next.ask}". Still react to their last answer first. Never repeat an old question from this lesson.`
    } else {
      nextAction =
        'Checklist topics look done. Stay on TODAY\'s lesson with a warm wrap-up: summarize what you learned, then ask one gentle NEW reflection question. Do not restart old checklist questions. Do not leave the lesson.'
    }
  }

  if (focusItem.id === 'job' && branch === 'study') {
    nextAction +=
      ' They mainly STUDY — do not ask what their job is. One light question about being a student in class is enough, then move on.'
  }

  return {
    explored,
    remaining,
    focus: {
      id: focusItem.id,
      label: focusItem.label,
      ask: focusItem.ask,
      explore,
      turnsOnFocus,
      minTurns,
      readyToAdvance,
    },
    branch,
    nextAction,
  }
}

function recentYappyOpeners(messages: ChatMessage[]): string {
  const recent = messages
    .filter((m) => m.role === 'coach')
    .slice(-8)
    .map((m) => {
      const first = m.text.trim().split(/[.!?]/)[0]?.trim() || m.text.trim()
      return first.slice(0, 48)
    })
    .filter(Boolean)
  if (!recent.length) return ''
  return (
    'Recent openings, so you do not sound like a loop. A natural reply does not need a new compliment: ' +
    recent.map((r) => `"${r}"`).join(' | ')
  )
}

function extractQuestions(text: string): string[] {
  const parts = text
    .split(/(?<=[?])\s+|\n+/)
    .map((p) => p.trim())
    .filter((p) => p.includes('?'))
  const loose = text.match(/[^.!?\n]{8,120}\?/g) || []
  return [...parts, ...loose]
    .map((q) => q.replace(/\s+/g, ' ').trim())
    .filter((q) => q.length >= 8)
}

const QUESTION_STOP =
  /\b(please|can you|could you|would you|tell me|what about|how about|so|and|okay|ok|nice|oh|wow|well|then|now|also|just|really|maybe)\b/g

function normalizeQuestion(q: string): string {
  return q
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(QUESTION_STOP, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function questionContentWords(q: string): Set<string> {
  return new Set(
    normalizeQuestion(q)
      .split(/\s+/)
      .filter((w) => w.length > 2 && !/^(the|you|your|are|was|were|did|does|have|has|had|for|with|from|this|that|they|them|their|about)$/.test(w)),
  )
}

function questionPolarity(q: string): 'neg' | 'pos' | 'none' {
  const n = q.toLowerCase()
  if (/\b(dislike|hate|don't like|do not like|worst|boring)\b/.test(n)) return 'neg'
  if (/\b(like|love|enjoy|favorite|favourite|best)\b/.test(n)) return 'pos'
  return 'none'
}

function questionsSimilar(a: string, b: string): boolean {
  const na = normalizeQuestion(a)
  const nb = normalizeQuestion(b)
  if (!na || !nb) return false
  const polA = questionPolarity(a)
  const polB = questionPolarity(b)
  if (polA !== 'none' && polB !== 'none' && polA !== polB) return false
  if (na === nb) return true
  if (na.includes(nb) || nb.includes(na)) return true
  const wa = questionContentWords(a)
  const wb = questionContentWords(b)
  if (wa.size === 0 || wb.size === 0) return false
  let shared = 0
  for (const w of wa) {
    if (wb.has(w)) shared += 1
  }
  const overlap = shared / Math.max(wa.size, wb.size)
  return overlap >= 0.72 || (shared >= 3 && overlap >= 0.55)
}

function collectAskedQuestions(messages: ChatMessage[]): string[] {
  const ordered: string[] = []
  const norms: string[] = []
  for (const m of messages.filter((x) => x.role === 'coach')) {
    for (const q of extractQuestions(m.text)) {
      const clean = q.replace(/\s+/g, ' ').trim().slice(0, 100)
      if (clean.length < 8) continue
      if (norms.some((n) => questionsSimilar(n, clean))) continue
      ordered.push(clean)
      norms.push(clean)
    }
  }
  return ordered
}

function isQuestionAlreadyAsked(candidate: string, asked: string[]): boolean {
  return asked.some((prev) => questionsSimilar(prev, candidate))
}

function forbiddenQuestions(messages: ChatMessage[]): string {
  const list = collectAskedQuestions(messages)
  if (!list.length) return ''
  // Keep the FULL lecture list — this is what stops repeats after 20+ minutes
  return (
    `ASKED THIS LESSON — do not ask these again. Opposite questions are still allowed. ` +
    list.slice(-15).map((q) => `"${q}"`).join(' | ')
  )
}

function learnerMemory(messages: ChatMessage[]): string {
  const pairs: string[] = []
  for (let i = 0; i < messages.length - 1; i++) {
    const a = messages[i]
    const b = messages[i + 1]
    if (a.role !== 'coach' || b.role !== 'user') continue
    const ask = extractQuestions(a.text)[0] || a.text.split(/[.!]/)[0] || a.text
    const answer = b.text.trim()
    if (!answer) continue
    pairs.push(`Q: ${ask.trim().slice(0, 70)} → A: ${answer.slice(0, 90)}`)
  }
  const recent = pairs.slice(-12)
  if (!recent.length) return ''
  return (
    'KNOWN FACTS FROM THIS LESSON (use these; do not re-ask): ' +
    recent.join(' || ')
  )
}

function lessonAnchor(topic: Topic): string {
  const phraseBit = topic.phrases?.length
    ? ` Useful lesson phrases: ${topic.phrases.slice(0, 8).map((p) => `"${p}"`).join(' | ')}.`
    : ''
  return (
    `TODAY'S LESSON ANCHOR (stay with this lesson): Lesson ${topic.number} — "${topic.title}". ` +
    `${topic.blurb}.${phraseBit} ` +
    'If the learner drifts, warmly turn the conversation back to this lesson with a NEW on-topic question.'
  )
}

function steerBackHint(topic: Topic, userText: string): string {
  const text = userText.toLowerCase()
  const lessonWords = tokenize(`${topic.title} ${topic.blurb} ${(topic.phrases || []).join(' ')}`)
  const userWords = tokenize(userText)
  let hit = 0
  for (const w of userWords) {
    if (lessonWords.has(w)) hit += 1
  }
  const offTopicNoise =
    /\b(weather|football score|cricket score|news|politics|youtube|instagram|tiktok|movie star)\b/.test(
      text,
    )
  if (!offTopicNoise && (userWords.size === 0 || hit > 0 || userText.trim().length < 12)) {
    return ''
  }
  if (offTopicNoise || (userWords.size >= 4 && hit === 0)) {
    return (
      `STEER BACK: their last turn looks off today's lesson "${topic.title}". ` +
      `If it is a real feeling, answer it kindly first. Then ask a NEW simple question that returns to a detail they already shared. Do not ask them to introduce themselves.`
    )
  }
  return ''
}

function pacingHint(elapsedMs?: number, remainingTopics?: number): string {
  if (elapsedMs == null || !Number.isFinite(elapsedMs)) return ''
  const minutes = Math.max(0, Math.round(elapsedMs / 60000))
  const left = Math.max(0, 20 - minutes)
  if (minutes < 6) {
    return `PACING: only ~${minutes} min used, ~${left} min left. Stay deep on the current topic. Do not rush ahead. Never recycle old questions.`
  }
  if (minutes < 14) {
    return `PACING: ~${minutes} min used, ~${left} min left. Keep exploring with BRAND-NEW angles only. Advance only when THIS TURN ACTION says so.`
  }
  if ((remainingTopics ?? 0) > 2) {
    return `PACING: ~${minutes} min used, ~${left} min left, and several topics remain. One solid NEW follow-up, then advance. Do not repeat earlier questions from this call.`
  }
  return `PACING: ~${minutes} min used, ~${left} min left. Late-call risk of repeats is HIGH. Dig deeper with completely fresh follow-ups tied to today's lesson. Never reuse ASKED THIS CALL items.`
}

function agendaHint(topic: Topic, messages: ChatMessage[], elapsedMs?: number): string {
  if (!topic.agenda?.length) return ''
  const { explored, remaining, focus, branch, nextAction } = agendaCoverage(topic, messages)
  const order = topic.agenda
    .map((a, i) => {
      const extras =
        a.explore?.length
          ? ` Explore angles: ${a.explore.map((e) => `"${e}"`).join('; ')}`
          : ''
      return `${i + 1}. ${a.label} — open once with "${a.ask}". Stay ~${a.minTurns ?? 3}+ turns with NEW follow-ups.${extras}`
    })
    .join('\n')

  return [
    'LESSON CHECKLIST — DEEP 30-MINUTE CONVERSATION (HARD RULES):',
    'Goal: sustain an engaging lesson chat for up to ~20 minutes. Cover topics IN ORDER, with real depth.',
    'NEVER do interview style (one short Q → next topic). That is forbidden.',
    'For each topic: open once → react → several curious follow-ups about THEIR answer → then move on.',
    'Examples of good depth: city → famous places / what they like; hobbies → favorite / last time; family → older-younger / time together.',
    'A short natural reaction is enough. Do not thank them on every turn, and do not start every turn with "Very good!"',
    'If they share a real feeling, answer it first. Do not jump to weather, news, or a different lesson.',
    'Never re-ask a question from earlier in THIS lesson. Opposite questions are allowed.',
    'If the learner leaves the lesson, answer kindly if needed, then one question back to the current focus.',
    'Topics in order:',
    order,
    explored.length
      ? `Already explored (do not restart these): ${explored.join(', ')}.`
      : 'Nothing explored yet — open the first topic warmly.',
    remaining.length
      ? `Still ahead: ${remaining.map((r) => r.label).join(', ')}.`
      : 'All topics explored — reflective wrap-up on TODAY\'s lesson only, still no repeated questions.',
    focus
      ? `FOCUS NOW: ${focus.label} (turns ${focus.turnsOnFocus}/${focus.minTurns}+). Opening ask was "${focus.ask}" — only use it if not answered yet.`
      : '',
    branch !== 'unknown' ? `Study/work branch detected: ${branch}. Adapt education vs job questions.` : '',
    pacingHint(elapsedMs, remaining.length),
    `THIS TURN ACTION: ${nextAction}`,
  ]
    .filter(Boolean)
    .join('\n')
}

function historyBlock(messages: ChatMessage[], keep = 8): string {
  return messages
    .slice(-keep)
    .map((m) => `${m.role === 'user' ? 'Learner' : 'Yappy'}: ${m.text}`)
    .join('\n')
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s']/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2),
  )
}

function repetitionHint(messages: ChatMessage[], userText: string): string {
  const currentNorm = userText.trim().toLowerCase()
  const earlierUser = messages
    .filter((m) => m.role === 'user')
    .map((m) => m.text.trim())
    .filter(Boolean)
    .filter((t) => t.toLowerCase() !== currentNorm)
    .slice(-4)

  if (earlierUser.length < 1) return ''

  const current = tokenize(userText)
  if (current.size === 0) return ''

  let maxOverlap = 0
  for (const prev of earlierUser) {
    const earlier = tokenize(prev)
    if (earlier.size === 0) continue
    let shared = 0
    for (const w of current) {
      if (earlier.has(w)) shared += 1
    }
    const overlap = shared / Math.max(current.size, earlier.size)
    if (overlap > maxOverlap) maxOverlap = overlap

    const b = prev.toLowerCase()
    if (
      currentNorm === b ||
      (currentNorm.length > 12 && (currentNorm.includes(b) || b.includes(currentNorm)))
    ) {
      maxOverlap = Math.max(maxOverlap, 0.9)
    }
  }

  if (maxOverlap < 0.45) return ''

  return (
    'REPETITION DETECTED: the learner is saying similar things again. ' +
    'Say okay once, then ask a NEW simple question in THIS lesson only.'
  )
}

function extractJson(raw: string): unknown {
  const trimmed = raw.trim()
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fence ? fence[1].trim() : trimmed
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start === -1 || end === -1) throw new Error('No JSON in model response')
  return JSON.parse(body.slice(start, end + 1))
}

const ABSURD_CORRECTION =
  /\b(as an ai|as a ai|i am an? ai|i'?m an? ai|robot|chatgpt|language model|artificial intelligence)\b/i

function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s']/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2),
  )
}

function normalizeForCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Reject invented / nonsense practice, and reject "corrections" of already-correct speech. */
function isSensibleCorrection(userText: string, corrected: string | null): boolean {
  if (!corrected) return false
  const clean = corrected.trim()
  if (clean.length < 4 || clean.length > 140) return false
  if (ABSURD_CORRECTION.test(clean)) return false
  if (!/[a-z]/i.test(clean)) return false
  if (
    !/\b(i|i'm|im|my|he|she|they|we|you|it|this|that|there)\b/i.test(clean) &&
    clean.split(/\s+/).length < 3
  ) {
    return false
  }

  const userNorm = normalizeForCompare(userText)
  const fixNorm = normalizeForCompare(clean)
  // Exact same text → not a real correction
  if (userNorm === fixNorm) return false

  const user = tokens(userText)
  const fix = tokens(clean)
  if (fix.size === 0) return false

  let shared = 0
  for (const w of fix) {
    if (user.has(w)) shared += 1
  }
  // Small function-word fixes ("in", "is", "to", "a") may share little content — still OK if short
  const smallFix = Math.abs(fixNorm.length - userNorm.length) <= 12 && fix.size <= user.size + 3
  if (user.size >= 3 && shared === 0 && !smallFix) return false

  return true
}

const GRAMMAR_MISTAKE_PATTERNS: RegExp[] = [
  /\bi\s+working\b/,
  /\bi\s+going\b/,
  /\bi\s+living\b/,
  /\bi\s+studying\b(?!\s+at\b|\s+in\b)/,
  /\b(he|she)\s+go\b/,
  /\b(he|she)\s+have\b/,
  /\b(he|she)\s+don't\b/,
  /\bi am go\b/,
  /\bi am come\b/,
  /\bi am want\b/,
  /\bi am like\b/,
  /\bi liking\b/,
  /\bi wanting\b/,
  /\bdon't can\b/,
  /\bcan not to\b/,
  /\bcan to\b/,
  /\bmust to\b/,
  /\bshould to\b/,
  /\bmy name\s+(?!is\b)[a-z]/,
  /\bwho (keep|go|have|do|want)\b/,
  /\bthere (have|has)\b/,
  /\bi no (have|like|want|know)\b/,
  /\bhe no\b/,
  /\bshe no\b/,
  /\bi very like\b/,
  /\bmore better\b/,
  /\bmore easier\b/,
  /\bi didn't went\b/,
  /\bi didn't saw\b/,
  /\bi didn't came\b/,
  /\bi am agree\b/,
  /\bi interested\b(?!\s+in\b)/,
  /\bi born\b/,
  /\bi from\b(?!\s+[A-Z])/, // "I from Pakistan" without am
]

export function hasClearGrammarIssue(userText: string): boolean {
  const t = userText.trim()
  if (t.length < 3) return false
  // Tiny answers that are fine
  if (/^(yes|no|okay|ok|yeah|yep|sure|hello|hi|thanks|thank you)[.!]?$/i.test(t)) return false
  const lower = t.toLowerCase()
  if (GRAMMAR_MISTAKE_PATTERNS.some((p) => p.test(lower))) return true
  // Missing "be" after subject pronoun + noun/adjective: "I student", "She happy"
  if (/\b(i|he|she|they|we|you)\s+(student|teacher|doctor|engineer|happy|sad|busy|tired|hungry|from)\b/i.test(lower)) {
    return true
  }
  // Broken continuous without be: "I going", already covered; "He working"
  if (/\b(he|she|they|we|you)\s+\w+ing\b/i.test(lower) && !/\b(he|she|they|we|you)\s+(am|is|are|was|were|be)\b/i.test(lower)) {
    if (!/\b(he|she|they|we|you)\s+(something|anything|nothing|everything)\b/i.test(lower)) {
      return /\bing\b/.test(lower)
    }
  }
  return false
}

/** Flag clearly broken patterns — force practice when found. */
function grammarIssueHint(userText: string): string {
  if (!hasClearGrammarIssue(userText)) return ''
  return (
    'GRAMMAR ALERT: this sentence has a clear grammar mistake. ' +
    'Use mode "practice" with a short correctedSentence that keeps THEIR meaning and their tense. ' +
    'Do not "correct" a sentence that is already right.'
  )
}

/** Lightweight local fixes when the model skips an obvious mistake. */
function localGrammarFix(userText: string): string | null {
  const t = userText.trim().replace(/\s+/g, ' ')
  if (!t) return null
  let out = t
  const rules: Array<[RegExp, string]> = [
    [/\bI working\b/i, 'I am working'],
    [/\bI going\b/i, 'I am going'],
    [/\bI living\b/i, 'I am living'],
    [/\bwho keep\b/i, 'who keeps'],
    [/\bwho go\b/i, 'who goes'],
    [/\bwho have\b/i, 'who has'],
    [/\bwho do\b/i, 'who does'],
    [/\bwho want\b/i, 'who wants'],
    [/\bI am go\b/i, 'I go'],
    [/\bI am come\b/i, 'I come'],
    [/\bI am want\b/i, 'I want'],
    [/\bI am like\b/i, 'I like'],
    [/\bI liking\b/i, 'I like'],
    [/\bI wanting\b/i, 'I want'],
    [/\bMy name (?!is\b)/i, 'My name is '],
    [/\b(He|She) go\b/i, '$1 goes'],
    [/\b(He|She) have\b/i, '$1 has'],
    [/\b(He|She) don't\b/i, "$1 doesn't"],
    [/\bcan to\b/i, 'can'],
    [/\bmust to\b/i, 'must'],
    [/\bshould to\b/i, 'should'],
    [/\bthere (have|has)\b/i, 'there are'],
    [/\bI no (have|like|want|know)\b/i, "I don't $1"],
    [/\bI didn't went\b/i, "I didn't go"],
    [/\bI didn't saw\b/i, "I didn't see"],
    [/\bI didn't came\b/i, "I didn't come"],
    [/\bI am agree\b/i, 'I agree'],
    [/\bI interested\b(?!\s+in\b)/i, 'I am interested'],
    [/\bI born\b/i, 'I was born'],
    [/\bI from\b/i, 'I am from'],
    [/\bI student\b/i, 'I am a student'],
    [/\bI teacher\b/i, 'I am a teacher'],
    [/\bI doctor\b/i, 'I am a doctor'],
  ]
  for (const [re, rep] of rules) {
    if (re.test(out)) out = out.replace(re, rep)
  }
  out = out.replace(/\s+/g, ' ').trim()
  if (!out.endsWith('.') && !out.endsWith('?') && !out.endsWith('!')) out += '.'
  out = out.charAt(0).toUpperCase() + out.slice(1)
  if (normalizeForCompare(out) === normalizeForCompare(t)) return null
  if (!isSensibleCorrection(t, out)) return null
  return out
}

function replyHasQuestion(reply: string): boolean {
  return /\?/.test(reply)
}

function withQuestionMark(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return 'Can you tell me a little more?'
  return trimmed.endsWith('?') ? trimmed : `${trimmed.replace(/[.!\s]+$/, '')}?`
}

/** A real next question. Never built from the lesson title or a checklist label. */
function questionAfterPractice(topic: Topic, messages: ChatMessage[]): string {
  if (topic.agenda?.length) {
    const { focus, remaining } = agendaCoverage(topic, messages)
    const asked = collectAskedQuestions(messages)
    if (focus) {
      const fresh = (focus.explore || []).find((q) => !isQuestionAlreadyAsked(q, asked))
      if (fresh) return withQuestionMark(fresh)
      const next = remaining.find((item) => item.ask && item.ask !== focus.ask)
      if (focus.readyToAdvance && next?.ask && !isQuestionAlreadyAsked(next.ask, asked)) {
        return withQuestionMark(next.ask)
      }
    }
    const opener = remaining.find((item) => item.ask && !isQuestionAlreadyAsked(item.ask, asked))
    if (opener?.ask) return withQuestionMark(opener.ask)
  }
  return 'What is one small detail about that?'
}

function praiseThenQuestion(reply: string, question: string): string {
  if (replyHasQuestion(reply)) return reply.trim()
  const body = reply.trim().replace(/[.!\s]+$/, '') || 'Nice'
  return `${body}. ${withQuestionMark(question)}`
}

function ensureChatQuestion(
  reply: VoiceReply,
  topic: Topic,
  messages: ChatMessage[],
): VoiceReply {
  if (reply.mode !== 'chat' || replyHasQuestion(reply.reply)) return reply
  return { ...reply, reply: praiseThenQuestion(reply.reply, questionAfterPractice(topic, messages)) }
}

function normalize(
  data: unknown,
  practiceTarget: string | null,
  userText: string,
): VoiceReply {
  const d = data as Partial<VoiceReply> & { correctedSentence?: string | null }
  const reply =
    typeof d.reply === 'string' && d.reply.trim()
      ? d.reply.trim()
      : 'Okay. Tell me a little more about that.'

  let mode: TurnMode = d.mode === 'practice' || d.mode === 'chat' ? d.mode : 'chat'
  let correctedSentence =
    typeof d.correctedSentence === 'string' && d.correctedSentence.trim()
      ? d.correctedSentence.trim()
      : null
  let hadCorrection = Boolean(d.hadCorrection)

  if (mode === 'practice') {
    hadCorrection = true
    if (!correctedSentence) correctedSentence = practiceTarget
    if (!isSensibleCorrection(userText, correctedSentence)) {
      mode = 'chat'
      correctedSentence = null
      hadCorrection = false
    }
  } else {
    correctedSentence = null
    hadCorrection = false
  }

  return { reply, mode, correctedSentence, hadCorrection }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function generateViaProxy(
  prompt: string,
  opts: { callType?: string; userText?: string } = {},
): Promise<string> {
  const practice = getPracticeContext()
  const turnIndex = bumpPracticeTurn()
  const res = await fetch('/api/generate', {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      systemInstruction: SYSTEM,
      prompt,
      sessionId: practice.sessionId,
      lessonId: practice.lessonId,
      turnIndex,
      callType: opts.callType || 'conversation',
      userText: opts.userText || '',
    }),
  })
  const json = (await res.json()) as { text?: string; error?: string }
  if (!res.ok) {
    throw new Error(json.error || `Generate failed (${res.status})`)
  }
  if (!json.text) throw new Error('Empty model response')
  return json.text
}

export async function transcribeLessonAudio(audio: {
  base64: string
  mimeType: string
}): Promise<string> {
  const practice = getPracticeContext()
  const res = await fetch('/api/transcribe', {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      audioBase64: audio.base64,
      mimeType: audio.mimeType,
      sessionId: practice.sessionId,
      lessonId: practice.lessonId,
      turnIndex: bumpPracticeTurn(),
    }),
  })
  const json = (await res.json()) as { transcript?: string; error?: string }
  if (!res.ok) throw new Error(json.error || `Transcription failed (${res.status})`)
  return String(json.transcript || '').trim()
}

export async function warmGemini(): Promise<void> {
  try {
    await fetch('/api/warm', { method: 'POST', headers: authHeaders() })
  } catch {
    /* ignore */
  }
}

export async function converseTurn(params: {
  topic: Topic
  level: Level
  messages: ChatMessage[]
  userText: string
  confidence?: number
  practiceTarget: string | null
  practiceAttempts: number
  elapsedMs?: number
}): Promise<VoiceReply> {
  const {
    topic,
    level,
    messages,
    userText,
    confidence,
    practiceTarget,
    practiceAttempts,
    elapsedMs,
  } = params

  const veryLowConfidence = typeof confidence === 'number' && confidence < 0.4
  const confNote =
    typeof confidence === 'number'
      ? `Speech confidence: ${(confidence * 100).toFixed(0)}%${
          veryLowConfidence
            ? ' (VERY LOW — if the text is near nonsense, stay in chat and ask them to repeat. If the text still shows a clear grammar mistake, you may still use practice.)'
            : confidence < 0.7
              ? ' (a bit unclear — still correct clear grammar mistakes with practice mode)'
              : ''
        }`
      : ''

  const practiceNote = practiceTarget
    ? `PRACTICE MODE ON. practiceTarget="${practiceTarget}". attempts=${practiceAttempts} of 3. If the repeat is close enough, mode=chat with one short praise and one new question in that same reply. If it is still wrong and attempts are under 3, mode=practice with the SAME correctedSentence and no new question.`
    : ''

  const divertNote = practiceTarget ? '' : repetitionHint(messages, userText)
  const checklist = agendaHint(topic, messages, elapsedMs)
  const asked = collectAskedQuestions(messages)
  const historyKeep = topic.agenda?.length ? 16 : 12

  const buildPrompt = (extra = '') =>
    [
      levelHint(level),
      bandHint(topic),
      phraseHint(topic),
      lessonAnchor(topic),
      checklist,
      topic.agenda?.length ? '' : pacingHint(elapsedMs, 0),
      recentYappyOpeners(messages),
      forbiddenQuestions(messages),
      learnerMemory(messages),
      steerBackHint(topic, userText),
      'Recent chat:',
      historyBlock(messages, historyKeep) || '(just starting)',
      `Learner just said: "${userText}"`,
      confNote,
      practiceNote,
      grammarIssueHint(userText),
      divertNote,
      extra,
      'At most two short sentences: one reaction, then one new question. Practice mode is only "Almost. Please say: … Now you try." JSON only.',
    ]
      .filter(Boolean)
      .join('\n')

  const callType = practiceTarget ? 'correction' : 'conversation'
  const text = await generateViaProxy(buildPrompt(), { callType, userText })
  let normalized = normalize(extractJson(text), practiceTarget, userText)

  // A clear mistake the model skipped is corrected locally. No second model call.
  if (normalized.mode === 'chat' && !practiceTarget && hasClearGrammarIssue(userText)) {
    const local = localGrammarFix(userText)
    if (local) {
      normalized = {
        reply: `Almost. Please say: ${local} Now you try.`,
        mode: 'practice',
        correctedSentence: local,
        hadCorrection: true,
      }
    }
  }

  // A repeated question is replaced locally. No second model call.
  if (normalized.mode === 'chat' && !practiceTarget) {
    const newQs = extractQuestions(normalized.reply)
    const reused = newQs.find((q) => isQuestionAlreadyAsked(q, asked))
    if (reused) {
      normalized = {
        reply: praiseThenQuestion('That is interesting.', questionAfterPractice(topic, messages)),
        mode: 'chat',
        correctedSentence: null,
        hadCorrection: false,
      }
    }
  }

  // Praise without a question gets the next lesson question locally.
  if (practiceTarget && practiceAttempts < 3 && normalized.mode === 'chat' && !replyHasQuestion(normalized.reply)) {
    normalized = {
      reply: praiseThenQuestion(normalized.reply, questionAfterPractice(topic, messages)),
      mode: 'chat',
      correctedSentence: null,
      hadCorrection: false,
    }
  }

  // Extremely unclear audio: do not invent a drill from noise
  if (veryLowConfidence && normalized.mode === 'practice') {
    const looksLikeWords = userText.trim().split(/\s+/).filter(Boolean).length >= 2
    if (!looksLikeWords || !isSensibleCorrection(userText, normalized.correctedSentence)) {
      normalized = {
        reply: 'Sorry, I did not catch that. Can you say that one more time?',
        mode: 'chat',
        correctedSentence: null,
        hadCorrection: false,
      }
    }
  }

  // Hard stop: after 3 practice tries, model the sentence once, then continue the lesson
  if (practiceTarget && practiceAttempts >= 3) {
    return {
      reply: `Good try. Listen once more: ${practiceTarget} Okay — let's continue. ${questionAfterPractice(topic, messages)}`,
      mode: 'chat',
      correctedSentence: null,
      hadCorrection: false,
    }
  }

  // If an absurd practice target somehow stayed active, force chat next
  if (practiceTarget && ABSURD_CORRECTION.test(practiceTarget) && normalized.mode === 'practice') {
    return {
      reply: 'Okay. What do you do in your work or studies?',
      mode: 'chat',
      correctedSentence: null,
      hadCorrection: false,
    }
  }

  return ensureChatQuestion(normalized, topic, messages)
}

export function friendlyApiError(err: unknown): string {
  const message = errorMessage(err)
  if (/API key|Missing Gemini|503|403|401|PERMISSION|not set/i.test(message)) {
    return 'API key missing or invalid — check your .env file'
  }
  if (/high demand|unavailable/i.test(message)) {
    return 'Gemini is busy — tap to try again'
  }
  if (/429|quota|rate/i.test(message)) {
    return 'Gemini quota hit — wait a moment'
  }
  if (/404|no longer available|not found/i.test(message)) {
    return 'Gemini model unavailable — refresh and try again'
  }
  if (/Failed to fetch|NetworkError|network/i.test(message)) {
    return 'Network error — check your internet'
  }
  return 'Yappy could not reply — try again'
}
