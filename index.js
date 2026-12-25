import { appendEdits, editProjection, readEditable } from './edits.js'
import { MessageToolsError } from './errors.js'
import { CHANNEL } from './protocol.js'
import { agentOf, finishRestart, prepareRestart } from './restart.js'

export const name = 'message-tools'
export const inject = ['sessions']

function handlers(ctx) {
  const restarting = new Set()
  const prepared = new Map()
  return {
    async read({ sessionId, messageId }) {
      return readEditable((await agentOf(ctx, sessionId)).session, messageId)
    },
    async edit({ sessionId, edits }) {
      const agent = await agentOf(ctx, sessionId)
      if (agent.status !== 'idle') throw new MessageToolsError('busy', 'Wait for the current reply to finish, then edit again.')
      await agent.runMaintenance(() => appendEdits(agent.session, edits))
      return null
    },
    async restart({ sessionId, ...request }) {
      if (restarting.has(sessionId)) throw new MessageToolsError('busy', 'This conversation is already restarting.')
      restarting.add(sessionId)
      try {
        const restart = await prepareRestart(ctx, (await agentOf(ctx, sessionId)).session, request)
        prepared.set(restart.sessionId, restart)
        return { sessionId: restart.sessionId }
      } finally {
        restarting.delete(sessionId)
      }
    },
    /** Called once the page shows the new Session: archiving the source earlier would leave the page empty. */
    async finish({ sessionId }) {
      const restart = prepared.get(sessionId)
      if (restart === undefined) throw new MessageToolsError('unavailable', 'This conversation is not waiting to continue.')
      prepared.delete(sessionId)
      return finishRestart(ctx, restart)
    },
  }
}

export function apply(ctx) {
  // Registered without waiting for the Web services, so stored edits also apply where no page is served.
  ctx.sessions.registerMessageProjection(editProjection)
  ctx.inject(['agents', 'connection', 'sessionController', 'sessionProjections', 'webServer', 'workspaceRegistry'], (scope) => {
    const methods = handlers(scope)
    scope.connection.rpc.handle(CHANNEL, async (method, payload, _signal, peer) => {
      if (peer.principal.kind !== 'owner' || !Object.hasOwn(methods, method)) {
        return { ok: false, error: { code: 'message-tools/forbidden', message: 'Message tools need owner access.', details: {} } }
      }
      try {
        return { ok: true, value: await methods[method](payload) }
      } catch (error) {
        if (!(error instanceof MessageToolsError)) scope.logger.error(`message-tools: ${method} failed: ${error?.stack ?? String(error)}`)
        return { ok: false, error: { code: error?.code ?? 'message-tools/failed', message: error?.message ?? String(error), details: {} } }
      }
    })
  })
}
