import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mountStack, spoken } from './stack.js'

async function conversation(t) {
  const stack = await mountStack(t)
  const agent = await stack.start('chat')
  const ids = []
  for (const number of [1, 2, 3]) ids.push(await stack.say(agent, `question ${number}`))
  return { stack, agent, ids }
}

const childOf = async (stack, result) => {
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const agent = stack.ctx.agents.get(result.value.sessionId)
  await agent.whenIdle()
  return agent
}
const historyOf = agent => spoken(agent.session.deriveMessages())

test('rewind continues before the message without running anything, and archives the source', async (t) => {
  const { stack, ids } = await conversation(t)
  const requests = stack.llm.requests.length
  const result = await stack.restart({ sessionId: 'chat', messageId: ids[1], run: false })
  const child = await childOf(stack, result)
  assert.deepEqual(historyOf(child), ['question 1', 'thinking 1 | reply 1'])
  assert.equal(stack.llm.requests.length, requests)
  assert.deepEqual(stack.archived, ['chat'])
  assert.equal(result.value.sourceArchived, true)
  assert.equal(child.session.header.origin, 'rewind')
})

test('rerun sends the same message again from the point before it', async (t) => {
  const { stack, ids } = await conversation(t)
  const child = await childOf(stack, await stack.restart({ sessionId: 'chat', messageId: ids[1], run: true }))
  assert.deepEqual(historyOf(child), ['question 1', 'thinking 1 | reply 1', 'question 2', 'thinking 4 | reply 4'])
})

test('edit and rerun sends the new text and keeps the attached file', async (t) => {
  const stack = await mountStack(t)
  const agent = await stack.start('chat')
  await stack.say(agent, 'question 1')
  const file = { type: 'file', attachment: { attachmentId: 'a'.repeat(64), name: 'notes.txt', bytes: 5 } }
  const messageId = await stack.say(agent, 'read this', [file])
  const child = await childOf(stack, await stack.restart({ sessionId: 'chat', messageId, run: true, blocks: [{ index: 0, text: 'summarize this' }] }))
  const sent = child.session.deriveMessages().findLast(message => message.role === 'user')
  assert.deepEqual(sent.content, [{ type: 'text', text: 'summarize this' }, file])
  assert.notEqual(sent.id, messageId)
})

test('the first message can be rewound and rerun', async (t) => {
  const { stack, ids } = await conversation(t)
  const child = await childOf(stack, await stack.restart({ sessionId: 'chat', messageId: ids[0], run: true, blocks: [{ index: 0, text: 'better question' }] }))
  assert.deepEqual(historyOf(child), ['better question', 'thinking 4 | reply 4'])
})

test('a restart keeps in-place edits of the messages before it, although they were logged after it', async (t) => {
  const { stack, ids } = await conversation(t)
  await stack.call('edit', { sessionId: 'chat', edits: [{ messageId: ids[0], blocks: [{ index: 0, text: 'EDITED' }] }] })
  const child = await childOf(stack, await stack.restart({ sessionId: 'chat', messageId: ids[2], run: false }))
  assert.deepEqual(historyOf(child), ['EDITED', 'thinking 1 | reply 1', 'question 2', 'thinking 2 | reply 2'])
})

test('rerunning a message edited in place sends its edited text', async (t) => {
  const { stack, ids } = await conversation(t)
  await stack.call('edit', { sessionId: 'chat', edits: [{ messageId: ids[2], blocks: [{ index: 0, text: 'EDITED' }] }] })
  const child = await childOf(stack, await stack.restart({ sessionId: 'chat', messageId: ids[2], run: true }))
  assert.equal(historyOf(child).at(-2), 'EDITED')
})

test('input queued in the source never runs in the child', async (t) => {
  const { stack, agent, ids } = await conversation(t)
  stack.llm.hang = true
  const running = stack.say(agent, 'question 4')
  await new Promise(resolve => setTimeout(resolve, 20))
  void stack.say(agent, 'queued question')
  stack.llm.hang = false
  const child = await childOf(stack, await stack.restart({ sessionId: 'chat', messageId: ids[2], run: true }))
  await running
  assert.deepEqual(historyOf(child).slice(-2, -1), ['question 3'])
  assert.equal(child.inbox.nextTurn.length, 0)
})

test('a failed archive is reported and the child still continues', async (t) => {
  const { stack, ids } = await conversation(t)
  stack.archive.fail = true
  const result = await stack.restart({ sessionId: 'chat', messageId: ids[1], run: true })
  assert.equal(result.value.sourceArchived, false)
  assert.equal(historyOf(await childOf(stack, result)).at(-2), 'question 2')
})

test('one conversation restarts once at a time', async (t) => {
  const { stack, ids } = await conversation(t)
  const request = { sessionId: 'chat', messageId: ids[1], run: false }
  const results = await Promise.all([stack.call('restart', request), stack.call('restart', request)])
  assert.deepEqual(results.map(result => result.ok), [true, false])
  assert.equal(results[1].error.code, 'message-tools/busy')
})

test('a side conversation is refused, because its parent conversation manages it', async (t) => {
  const stack = await mountStack(t)
  const agent = await stack.start('side', { origin: 'side' })
  const messageId = await stack.say(agent, 'question 1')
  const result = await stack.call('restart', { sessionId: 'side', messageId, run: false })
  assert.equal(result.error.code, 'message-tools/unsupported')
  assert.deepEqual(stack.archived, [])
})

test('the page is told to open the new conversation only when it already holds the message, and the source is still open', async (t) => {
  const { stack, ids } = await conversation(t)
  const { value } = await stack.call('restart', { sessionId: 'chat', messageId: ids[0], run: true, blocks: [{ index: 0, text: 'edited' }] })
  assert.equal(historyOf(stack.ctx.agents.get(value.sessionId))[0], 'edited')
  assert.deepEqual(stack.archived, [])
  assert.deepEqual(await stack.call('finish', value), { ok: true, value: { sourceArchived: true } })
})

test('a running reply stops before the new conversation calls the model', async (t) => {
  const { stack, agent, ids } = await conversation(t)
  stack.llm.hang = true
  const running = stack.say(agent, 'question 4')
  await new Promise(resolve => setTimeout(resolve, 20))
  stack.llm.hang = false
  let sourceStatus
  stack.llm.onRequest = () => { sourceStatus = agent.status }
  await stack.call('restart', { sessionId: 'chat', messageId: ids[1], run: true })
  await running
  assert.equal(sourceStatus, 'idle')
})

test('background work of the source stops before the new conversation runs, so both never change files together', async (t) => {
  const { stack, ids } = await conversation(t)
  stack.ctx.on('workspace/session-activity', async (_request, next) => [{ kind: 'job' }, ...await next()])
  const requests = stack.llm.requests.length
  const { value } = await stack.call('restart', { sessionId: 'chat', messageId: ids[1], run: true })
  assert.equal(stack.llm.requests.length, requests)
  await stack.call('finish', value)
  assert.deepEqual(stack.archived, ['chat'])
  assert.equal(historyOf(await childOf(stack, { ok: true, value })).at(-2), 'question 2')
})

test('a restart finishes only once, so a repeated request cannot send the message twice', async (t) => {
  const { stack, ids } = await conversation(t)
  const { value } = await stack.call('restart', { sessionId: 'chat', messageId: ids[1], run: true })
  await stack.call('finish', value)
  assert.equal((await stack.call('finish', value)).ok, false)
  assert.equal(historyOf(await childOf(stack, { ok: true, value })).filter(text => text === 'question 2').length, 1)
})

test('the new conversation does not name its source, so deleting the archived source cannot delete it too', async (t) => {
  const { stack, ids } = await conversation(t)
  for (const run of [true, false]) {
    const child = await childOf(stack, await stack.restart({ sessionId: 'chat', messageId: ids[1], run }))
    assert.equal(child.session.header.parentSession, undefined)
  }
})

test('a rerun and a rewind use the model selected now, not the one selected when the message was sent', async (t) => {
  const now = { provider: 'mock', model: 'other' }
  for (const position of [0, 1]) {
    for (const run of [true, false]) {
      const stack = await mountStack(t)
      const agent = await stack.start('chat')
      agent.model.select({ provider: 'mock', model: 'mock' })
      const ids = [await stack.say(agent, 'question 1'), await stack.say(agent, 'question 2')]
      agent.model.select(now)
      const child = await childOf(stack, await stack.restart({ sessionId: 'chat', messageId: ids[position], run }))
      assert.deepEqual(child.model.current(), now)
      if (run) assert.equal(stack.llm.requests.at(-1).model, 'other')
    }
  }
})

test('a rerun and a rewind keep the permissions chosen now, so a restart never widens access again', async (t) => {
  const permissions = session => ['sandbox/mode', 'approval/policy', 'permission/preset']
    .map(type => session.findLast(event => event.type === type)?.data)
  for (const position of [0, 1]) {
    for (const run of [true, false]) {
      const stack = await mountStack(t)
      const agent = await stack.start('chat')
      agent.session.append('permission/preset', { preset: 'full' })
      agent.session.append('sandbox/mode', { mode: 'danger-full-access' })
      agent.session.append('approval/policy', { policy: 'never' })
      const ids = [await stack.say(agent, 'question 1'), await stack.say(agent, 'question 2')]
      agent.session.append('sandbox/mode', { mode: 'read-only' })
      agent.session.append('approval/policy', { policy: 'ask' })
      let whenCalled
      stack.llm.onRequest = () => { whenCalled = stack.ctx.agents.list().find(({ id }) => id !== 'chat').session.readEvents() }
      const child = await childOf(stack, await stack.restart({ sessionId: 'chat', messageId: ids[position], run }))
      const expected = [{ mode: 'read-only' }, { policy: 'ask' }, { preset: 'full' }]
      assert.deepEqual(permissions(await child.session.readEvents()), expected)
      if (run) assert.deepEqual(permissions(await whenCalled), expected)
    }
  }
})

test('a rerun and a rewind keep plan mode as it is now, including a switch that waits for the next step', async (t) => {
  const switches = {
    entered: { kept: false, append: session => session.append('plan/mode', { active: true }), active: true },
    left: { kept: true, append: session => session.append('plan/mode', { active: false }), active: false },
    waiting: { kept: false, append: session => session.append('command/run', { commandId: 'c1', name: 'plan', args: '' }), active: true },
  }
  for (const [name, { kept, append, active }] of Object.entries(switches)) {
    for (const position of [0, 1]) {
      const stack = await mountStack(t)
      const agent = await stack.start('chat')
      if (kept) agent.session.append('plan/mode', { active: true })
      const ids = [await stack.say(agent, 'question 1'), await stack.say(agent, 'question 2')]
      append(agent.session)
      const child = await childOf(stack, await stack.restart({ sessionId: 'chat', messageId: ids[position], run: true }))
      const { plan } = stack.ctx.sessionProjections.getProjections(child.session, ['plan']).values
      assert.deepEqual(plan, { active, pending: false }, name)
    }
  }
})
