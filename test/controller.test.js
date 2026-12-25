import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

// DSH supplies this package to the page; its npm copy lacks its own dependencies.
const STORE = `data:text/javascript,${encodeURIComponent(`export function createSnapshotStore(value) {
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    set(next) { value = next; for (const listener of [...listeners]) listener() },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}`)}`
registerHooks({
  resolve: (specifier, context, next) => specifier === '@deepseek-ai/dsh-client-store' ? { url: STORE, shortCircuit: true } : next(specifier, context),
})
const { createSnapshotStore } = await import(STORE)
const { MessageTools } = await import('../client/controller.js')

const row = (id, mainView = 0) => ({ id, retainedBy: { mainView } })
const rows = (...list) => ({ byId: Object.fromEntries(list.map(item => [item.id, item])) })
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

function mount(answers, loaded = Promise.resolve()) {
  const list = createSnapshotStore(rows(row('source', 1)))
  const opened = []
  const calls = []
  const steps = []
  const tools = new MessageTools({
    logger: { warn() {} },
    sessions: { list, retain: id => ({ ready: loaded.then(() => { steps.push(`loaded ${id}`) }), release() {} }) },
    uiWorkspace: { openSession: (id) => { opened.push(id); steps.push(`opened ${id}`) } },
    connection: { rpc: { call: async (_channel, method, payload) => {
      calls.push([method, payload])
      steps.push(method)
      return answers[method]
    } } },
  })
  return { tools, list, opened, calls, steps }
}
const restarted = { restart: { ok: true, value: { sessionId: 'child' } }, finish: { ok: true, value: { sourceArchived: true } } }
const refused = code => ({ ok: false, error: { code, message: code } })

test('the new conversation opens once the page knows it', async () => {
  const { tools, list, opened } = mount(restarted)
  const done = tools.restartOrNotify('source', { messageId: 'm', run: true })
  await settle()
  assert.deepEqual(opened, [])
  list.set(rows(row('source'), row('child')))
  await done
  assert.deepEqual(opened, ['child'])
  assert.equal(tools.restarting.getSnapshot().size, 0)
})

test('a restart does not pull the user away from a conversation they opened meanwhile', async () => {
  const { tools, list, opened } = mount(restarted)
  const done = tools.restartOrNotify('source', { messageId: 'm', run: true })
  await settle()
  list.set(rows(row('source'), row('child'), row('other', 1)))
  await done
  assert.deepEqual(opened, [])
})

test('a refused restart says why and lets the user try again', async () => {
  const { tools } = mount({ restart: refused('message-tools/busy') })
  await tools.restartOrNotify('source', { messageId: 'm', run: false })
  assert.equal(tools.notice.getSnapshot().key, 'error.busy')
  assert.equal(tools.restarting.getSnapshot().size, 0)
})

test('the user learns that the previous conversation is still there when archiving it failed', async () => {
  const { tools, list } = mount({ ...restarted, finish: { ok: true, value: { sourceArchived: false } } })
  list.set(rows(row('source', 1), row('child')))
  await tools.restartOrNotify('source', { messageId: 'm', run: false })
  assert.equal(tools.notice.getSnapshot().key, 'notArchived')
})

test('a failed save keeps the editor open, so the typed text is not lost', async () => {
  const { tools, calls } = mount({ read: { ok: true, value: [{ messageId: 'm' }] }, edit: refused('gateway/internal') })
  await tools.open('source', 'm')
  tools.draft('m', 'm:0', 'typed')
  assert.equal(await tools.save('m', [{ messageId: 'm', blocks: [{ index: 0, text: 'typed' }] }]), 'error.failed')
  assert.deepEqual(tools.editors.getSnapshot().m.drafts, { 'm:0': 'typed' })
  assert.deepEqual(calls.at(-1), ['edit', { sessionId: 'source', edits: [{ messageId: 'm', blocks: [{ index: 0, text: 'typed' }] }] }])
})

test('opening or closing another editor keeps the text typed in the first one', async () => {
  const { tools } = mount({ read: { ok: true, value: [{ messageId: 'any' }] } })
  await tools.open('source', 'first')
  tools.draft('first', 'first:0', 'typed')
  await tools.open('source', 'second')
  tools.close('second')
  assert.deepEqual(Object.keys(tools.editors.getSnapshot()), ['first'])
  assert.equal(tools.editors.getSnapshot().first.drafts['first:0'], 'typed')
})

test('the page loads and opens the new conversation before the source is archived, so it never shows an empty one', async () => {
  let load
  const { tools, list, steps } = mount(restarted, new Promise((resolve) => { load = resolve }))
  list.set(rows(row('source', 1), row('child')))
  const done = tools.restartOrNotify('source', { messageId: 'm', run: true })
  await settle()
  assert.deepEqual(steps, ['restart'])
  load()
  await done
  assert.deepEqual(steps, ['restart', 'loaded child', 'opened child', 'finish'])
})
