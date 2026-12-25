import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { EDIT_RECORD } from '../protocol.js'
import { mountStack, spoken, temporaryRoot } from './stack.js'

const assistantIn = async (stack, id, turn) =>
  (await stack.events(id)).find(event => event.type === 'assistant/message' && event.data.turn === turn).data.message

test('the next request carries edited user text, reply, and thinking, while later messages and the log stay', async (t) => {
  const stack = await mountStack(t)
  const agent = await stack.start('chat')
  const first = await stack.say(agent, 'question 1')
  await stack.say(agent, 'question 2')
  const reply = await assistantIn(stack, 'chat', 1)
  const logged = await stack.events('chat')

  const result = await stack.call('edit', { sessionId: 'chat', edits: [
    { messageId: first, blocks: [{ index: 0, text: 'QUESTION' }] },
    { messageId: reply.id, blocks: [{ index: 0, text: 'THINKING' }, { index: 1, text: 'REPLY' }] },
  ] })

  assert.deepEqual(result, { ok: true, value: null })
  await stack.say(agent, 'question 3')
  const sent = stack.llm.requests.at(-1).messages
  assert.deepEqual(spoken(sent), ['QUESTION', 'THINKING | REPLY', 'question 2', 'thinking 2 | reply 2', 'question 3'])
  assert.deepEqual((await stack.events('chat')).slice(0, logged.length), logged)
})

test('an edited reply loses the provider signature that covered its original thinking', async (t) => {
  const stack = await mountStack(t)
  const agent = await stack.start('chat')
  await stack.say(agent, 'question 1')
  await stack.say(agent, 'question 2')
  const reply = await assistantIn(stack, 'chat', 1)
  await stack.call('edit', { sessionId: 'chat', edits: [{ messageId: reply.id, blocks: [{ index: 0, text: 'THINKING' }] }] })
  await stack.say(agent, 'question 3')
  const [edited, untouched] = stack.llm.requests.at(-1).messages.filter(message => message.role === 'assistant')
  assert.equal(edited.source.replayState, undefined)
  assert.equal(untouched.source.replayState.blocks[0].signature, 'signed')
})

test('edits survive a DSH restart, and a DSH without the plugin still opens the conversation', async (t) => {
  const root = await temporaryRoot(t)
  const before = await mountStack(t, { root })
  const agent = await before.start('chat')
  const first = await before.say(agent, 'original')
  await before.call('edit', { sessionId: 'chat', edits: [{ messageId: first, blocks: [{ index: 0, text: 'edited' }] }] })
  await before.close()

  const after = await mountStack(t, { root })
  const read = await after.call('read', { sessionId: 'chat', messageId: first })
  assert.equal(read.value?.[0].blocks[0].text, 'edited', JSON.stringify(read.error))
  await after.close()

  const without = await mountStack(t, { root, plugin: false })
  const resumed = await without.ctx.sessionController.resolveAgent('chat')
  assert.deepEqual(spoken(resumed.agent.session.deriveMessages()), ['original', 'thinking 1 | reply 1'])
})

test('a damaged edit record is ignored instead of locking the conversation', async (t) => {
  const root = await temporaryRoot(t)
  const before = await mountStack(t, { root })
  const agent = await before.start('chat')
  const first = await before.say(agent, 'original')
  const { seq } = (await before.events('chat')).find(event => event.type === 'user/message' && event.data.id === first)
  for (const data of [null, { messageSeq: 9999, messageId: first, blocks: [] },
    { messageSeq: seq, messageId: 'someone else', blocks: [{ index: 0, text: 'x' }] },
    { messageSeq: seq, messageId: first, blocks: [{ index: 7, text: 'x' }] }]) {
    appendPluginRecord(agent.session, EDIT_RECORD, data)
  }
  await before.close()
  const after = await mountStack(t, { root })
  const read = await after.call('read', { sessionId: 'chat', messageId: first })
  assert.equal(read.value?.[0].blocks[0].text, 'original', JSON.stringify(read.error))
})

test('reading a reply offers every editable part of its turn', async (t) => {
  const stack = await mountStack(t)
  const agent = await stack.start('chat')
  await stack.say(agent, 'question 1')
  const reply = await assistantIn(stack, 'chat', 1)
  const read = await stack.call('read', { sessionId: 'chat', messageId: reply.id })
  assert.deepEqual(read.value, [{ messageId: reply.id, role: 'assistant', step: 1, blocks: [
    { index: 0, type: 'reasoning', text: 'thinking 1' }, { index: 1, type: 'text', text: 'reply 1' },
  ] }])
})

test('refused edits write nothing', async (t) => {
  const stack = await mountStack(t)
  const agent = await stack.start('chat')
  const first = await stack.say(agent, 'question 1')
  const edit = (messageId, text) => stack.call('edit', { sessionId: 'chat', edits: [
    { messageId: first, blocks: [{ index: 0, text: 'valid' }] }, { messageId, blocks: [{ index: 0, text }] },
  ] })
  const length = (await stack.events('chat')).length

  assert.equal((await edit(first, '  ')).error.code, 'message-tools/empty')
  assert.equal((await edit('missing', 'x')).error.code, 'message-tools/unavailable')
  assert.equal((await stack.call('edit', { sessionId: 'chat', edits: [] }, { principal: { kind: 'guest' } })).error.code, 'message-tools/forbidden')
  stack.llm.hang = true
  const running = stack.say(agent, 'question 2')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal((await edit(first, 'x')).error.code, 'message-tools/busy')
  agent.cancel({ kind: 'user' })
  await running
  assert.equal((await stack.events('chat')).slice(length).some(event => event.type === EDIT_RECORD), false)
})

test('a message replaced by a compaction summary cannot be edited, because the model no longer sees it', async (t) => {
  const stack = await mountStack(t)
  const agent = await stack.start('chat')
  const first = await stack.say(agent, 'question 1')
  const { seq } = (await stack.events('chat')).find(event => event.type === 'user/message' && event.data.id === first)
  agent.session.append('user/message', { ...agent.session.deriveMessages().find(message => message.id === first), id: 'summary' },
    { surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq] })
  const result = await stack.call('read', { sessionId: 'chat', messageId: first })
  assert.equal(result.error.code, 'message-tools/unavailable')
})

test('a conversation that was open when the plugin was installed can be edited', async (t) => {
  const stack = await mountStack(t, { plugin: false })
  const agent = await stack.start('chat')
  const first = await stack.say(agent, 'question 1')
  await stack.install()
  const result = await stack.call('edit', { sessionId: 'chat', edits: [{ messageId: first, blocks: [{ index: 0, text: 'QUESTION' }] }] })
  assert.deepEqual(result, { ok: true, value: null })
  await stack.say(agent, 'question 2')
  assert.equal(spoken(stack.llm.requests.at(-1).messages)[0], 'QUESTION')
})
