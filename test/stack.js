import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import RemoteAccessService from '@deepseek-ai/dsh-api-remote-access'
import SessionController from '@deepseek-ai/dsh-api-session-controller'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionQueryEngine from '@deepseek-ai/dsh-session-query'
import * as messageTools from '../index.js'

const MODEL = { provider: 'mock', model: 'mock' }
const OWNER = { principal: { kind: 'owner' } }

class Replies extends LlmAdapter {
  requests = []
  hang = false

  resolveModel(provider, model) {
    return Promise.resolve({ provider, id: model, name: model })
  }

  async * stream(options) {
    this.requests.push(options)
    this.onRequest?.()
    const number = this.requests.length
    if (this.hang) {
      await new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
      })
    }
    const blocks = [{ type: 'reasoning', text: `thinking ${number}` }, { type: 'text', text: `reply ${number}` }]
    for (const [index, block] of blocks.entries()) {
      yield { type: 'block-start', index, blockType: block.type }
      yield { type: `${block.type}-delta`, index, text: block.text }
      yield { type: 'block-end', index, block }
    }
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
    yield { type: 'finish', reason: { kind: 'stop' }, replayState: { response: { id: number }, blocks: [{ signature: 'signed' }, {}] } }
  }
}

class PointQuery extends SessionQueryEngine {
  initialize() { return this[Service.init]() }
  searchSessions() { return Promise.reject(new Error('unused')) }
  searchEvents() { return Promise.reject(new Error('unused')) }
}

const unchecked = { parse: value => value }

/** Stands in for dsh-plan-mode: a switch made during a turn is `pending` until `plan/mode` is logged. */
const planProjection = {
  key: 'plan',
  stateVersion: 1,
  stateSchema: unchecked,
  init: () => ({ active: false, pending: false }),
  apply: (state, event) => {
    if (event.type === 'plan/mode') return { active: event.data.active, pending: false }
    if (event.type !== 'command/run' || event.data.name !== 'plan') return state
    return { ...state, pending: (event.data.args !== 'off') !== state.active }
  },
  wire: { viewSchema: unchecked, view: state => state },
}

export async function temporaryRoot(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-message-tools-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

export async function mountStack(t, { root, plugin = true } = {}) {
  root ??= await temporaryRoot(t)
  const ctx = new Context()
  const close = () => ctx.fiber.dispose()
  t.after(close)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
  const harness = await mountAgentLoopTestHarness(ctx)
  const llm = new Replies()
  ctx.llm.registerAdapter(['mock'], llm)
  await new PointQuery(ctx).initialize()
  await ctx.sessionProjections.register(planProjection)

  const noop = () => () => {}
  const archived = []
  const archive = { fail: false }
  ctx.provide('typert', { lookups: { configure: noop }, contexts: { configureHost: noop }, resources: { register: noop } })
  ctx.provide('typertGateway', {})
  ctx.provide('attachments', {
    imageLimits: { maxImageBytes: 1, maxImagesPerMessage: 1, maxMessageImageBytes: 1, maxImagePixels: 1, maxImageDimension: 1, mediaTypes: ['image/png'] },
    fileHostPath: () => undefined,
  })
  ctx.provide('fileUploads', { registerAgentResolver: noop })
  ctx.provide('agentDefaultModel', { currentSelection: () => MODEL, saveSelection: async () => {} })
  ctx.provide('workspaceRegistry', {
    list: () => [],
    archivedSessionIds: archived,
    archiveSession: async (sessionId, options) => {
      if (archive.fail) throw new Error('archive refused')
      archived.push(sessionId)
      if (options.stopActivity) ctx.agents.get(sessionId)?.cancel({ kind: 'user' })
    },
  })
  new RemoteAccessService(ctx)
  let handle
  ctx.provide('webServer', {})
  ctx.provide('connection', { rpc: { handle: (_channel, handler) => { handle = handler } } })
  await ctx.plugin(SessionController, {})
  if (plugin) await ctx.plugin(messageTools)

  const call = (method, payload, peer = OWNER) => handle(method, payload, new AbortController().signal, peer)
  return {
    ctx, llm, root, archived, archive, close, call,
    async restart(request) {
      const prepared = await call('restart', request)
      if (!prepared.ok) return prepared
      const finished = await call('finish', prepared.value)
      return finished.ok ? { ok: true, value: { ...prepared.value, ...finished.value } } : finished
    },
    install: () => ctx.plugin(messageTools),
    start: (id, meta) => harness.create(id, MODEL, { cwd: root, ...meta }),
    async say(agent, text, extra = []) {
      const message = createUserMessage({ content: [{ type: 'text', text }, ...extra], source: { kind: 'user' } })
      agent.followup(message)
      await agent.whenIdle()
      return message.id
    },
    async events(sessionId) { return ctx.sessions.get(sessionId).readEvents() },
  }
}

export const spoken = messages => messages.filter(message => message.role === 'user' || message.role === 'assistant')
  .map(message => message.content.map(block => block.text ?? block.type).join(' | '))
