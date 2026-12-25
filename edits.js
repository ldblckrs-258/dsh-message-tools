import { freezeMessage } from '@deepseek-ai/dsh-llm'
import { deriveEventMessage } from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { MessageToolsError } from './errors.js'
import { EDIT_RECORD } from './protocol.js'

const isIndex = value => Number.isSafeInteger(value) && value >= 0
const isBlockEdit = block => isIndex(block?.index) && typeof block.text === 'string'
const isEditable = block => block?.type === 'text' || block?.type === 'reasoning'

const isEdit = data => isIndex(data?.messageSeq) && typeof data.messageId === 'string'
  && Array.isArray(data.blocks) && data.blocks.every(isBlockEdit)

const fits = (message, blocks) => blocks.every(block => isEditable(message.content[block.index]))

export function withText(message, blocks) {
  const content = message.content.map((block, index) => {
    const edit = blocks.findLast(candidate => candidate.index === index)
    return edit === undefined ? block : { ...block, text: edit.text }
  })
  if (message.role !== 'assistant') return freezeMessage({ ...message, content })
  // Provider signatures in replayState cover the original thinking and fail verification against edited text.
  const { replayState: _replayState, ...source } = message.source
  return freezeMessage({ ...message, content, source })
}

export const editProjection = {
  type: EDIT_RECORD,
  // An unusable record is skipped: throwing here would make the whole Session impossible to open.
  project(event, context) {
    const edit = event.data
    if (!isEdit(edit) || !context.nodes.includes(edit.messageSeq)) return new Map()
    const source = context.events[edit.messageSeq - context.baseSeq]
    const message = source === undefined ? null : deriveEventMessage(source, context.messages)
    if (message?.id !== edit.messageId || !fits(message, edit.blocks)) return new Map()
    return new Map([[edit.messageSeq, withText(message, edit.blocks)]])
  },
}

const messageIdOf = event => event.type === 'user/message' ? event.data.id
  : event.type === 'assistant/message' ? event.data.message.id : undefined

const unavailable = () => new MessageToolsError('unavailable', 'This message is no longer part of what the model sees.')

export function locate(events, messageId) {
  const event = events.find(candidate => candidate.surfaceOp === 'append' && messageIdOf(candidate) === messageId)
  const step = event && events.findLast(candidate => candidate.seq < event.seq && candidate.type === 'step/start')
  if (step === undefined) throw unavailable()
  return { event, turn: step.data.turn, step: step.data.step }
}

const isVisible = (session, event) => session.surface.nodes.includes(event.seq)

export async function readEditable(session, messageId) {
  const events = await session.readEvents()
  const { event, turn } = locate(events, messageId)
  const targets = event.type === 'user/message' ? [event]
    : events.filter(candidate => candidate.type === 'assistant/message' && candidate.surfaceOp === 'append' && candidate.data.turn === turn)
  const messages = targets.filter(target => isVisible(session, target)).flatMap((target) => {
    const message = session.deriveEventMessage(target)
    const blocks = (message?.content ?? []).flatMap((block, index) =>
      isEditable(block) && block.text.trim() !== '' ? [{ index, type: block.type, text: block.text }] : [])
    return blocks.length === 0 ? [] : [{ messageId: message.id, role: message.role, step: target.data.step, blocks }]
  })
  if (messages.length === 0) throw unavailable()
  return messages
}

export async function appendEdits(session, edits) {
  const events = await session.readEvents()
  const records = edits.map(({ messageId, blocks }) => {
    const { event, turn, step } = locate(events, messageId)
    const message = isVisible(session, event) ? session.deriveEventMessage(event) : null
    if (message === null || !blocks.every(isBlockEdit) || !fits(message, blocks)) throw unavailable()
    if (blocks.some(block => block.text.trim() === '')) throw new MessageToolsError('empty', 'Edited text cannot be empty.')
    return { event, data: { messageSeq: event.seq, messageId, turn, step, blocks: blocks.map(({ index, text }) => ({ index, text })) } }
  })
  for (const { event, data } of records) {
    appendPluginRecord(session, EDIT_RECORD, data)
    const { content } = session.deriveEventMessage(event)
    if (!data.blocks.every(({ index, text }) => content[index].text === text)) {
      throw new MessageToolsError('failed', 'This DSH version did not apply the edit to the model history.')
    }
  }
}
