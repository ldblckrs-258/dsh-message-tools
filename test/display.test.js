import assert from 'node:assert/strict'
import { test } from 'node:test'
import { showEdits } from '../client/display.js'
import { EDIT_RECORD } from '../protocol.js'
import { mountChat } from './chat.js'

const event = (seq, type, data, extra) => ({ seq, time: 1_700_000_000_000 + seq, type, data, ...extra })
const surface = { surfaceOp: 'append' }
const turn = (number, seq) => [
  event(seq, 'turn/start', { turn: number }),
  event(seq + 1, 'step/start', { turn: number, step: 1 }),
  event(seq + 2, 'user/message', { id: `user-${number}`, role: 'user', content: [{ type: 'text', text: `question ${number}` }], source: { kind: 'user' } }, surface),
  event(seq + 3, 'assistant/message', { turn: number, step: 1, stream: [], message: {
    id: `reply-${number}`, role: 'assistant', source: { kind: 'model', provider: 'mock', model: 'mock' },
    content: [{ type: 'reasoning', text: `thinking ${number}` }, { type: 'text', text: `answer ${number}` }],
  } }, surface),
  event(seq + 4, 'step/end', { turn: number, step: 1 }),
  event(seq + 5, 'turn/end', { turn: number, reason: { kind: 'completed' } }),
]
const edit = (seq, number, messageId, blocks) => event(seq, EDIT_RECORD, { messageSeq: 0, messageId, turn: number, step: 1, blocks }, { ignorable: true })

const install = chat => chat.ctx.plugin({ inject: ['uiConversation'], apply: showEdits })
const shown = async (chat) => {
  const texts = blocks => blocks.map(block => block.text).join(' | ')
  return {
    user: (await chat.nodes('user')).map(node => texts(node.data.content)),
    reply: (await chat.nodes('assistant-step')).map(node => texts(node.data.blocks)),
    copied: (await chat.nodes('turn-tail')).map(node => texts(node.data.closing.finalNode.blocks)),
  }
}

test('Chat shows an edit as soon as it is saved, only on the edited message', async (t) => {
  const chat = await mountChat(t)
  await install(chat)
  chat.show([...turn(1, 0), ...turn(2, 6)])
  assert.deepEqual((await shown(chat)).user, ['question 1', 'question 2'])
  chat.append(edit(12, 1, 'user-1', [{ index: 0, text: 'QUESTION' }]))
  chat.append(edit(13, 1, 'reply-1', [{ index: 0, text: 'THINKING' }]))
  chat.append(edit(14, 1, 'reply-1', [{ index: 1, text: 'ANSWER' }]))
  assert.deepEqual(await shown(chat), {
    user: ['QUESTION', 'question 2'],
    reply: ['THINKING | ANSWER', 'thinking 2 | answer 2'],
    copied: ['THINKING | ANSWER', 'thinking 2 | answer 2'],
  })
})

test('Chat shows earlier edits when a conversation is opened again', async (t) => {
  const chat = await mountChat(t)
  await install(chat)
  chat.show([...turn(1, 0), edit(6, 1, 'user-1', [{ index: 0, text: 'first' }]), edit(7, 1, 'user-1', [{ index: 0, text: 'latest' }])])
  assert.deepEqual((await shown(chat)).user, ['latest'])
})

test('a damaged edit record leaves the conversation readable', async (t) => {
  const chat = await mountChat(t)
  await install(chat)
  chat.show([...turn(1, 0), event(6, EDIT_RECORD, {}, { ignorable: true }), event(7, EDIT_RECORD, { turn: 1, step: 1, blocks: 3 }, { ignorable: true })])
  assert.deepEqual((await shown(chat)).user, ['question 1'])
})

test('unloading the plugin gives Chat its own drawing back', async (t) => {
  const chat = await mountChat(t)
  const plugin = await install(chat)
  chat.show([...turn(1, 0), edit(6, 1, 'user-1', [{ index: 0, text: 'edited' }])])
  assert.deepEqual((await shown(chat)).user, ['edited'])
  await plugin.dispose()
  assert.deepEqual((await shown(chat)).user, ['question 1'])
})
