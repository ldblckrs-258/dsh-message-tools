import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { locate, withText } from './edits.js'
import { MessageToolsError } from './errors.js'
import { EDIT_RECORD } from './protocol.js'

export async function agentOf(ctx, sessionId) {
  const result = await ctx.sessionController.resolveAgent(sessionId)
  if ('error' in result) throw result.error
  return result.agent
}

const titleOf = (ctx, session) => ctx.sessionProjections.getProjections(session, ['title']).values.title
const planOf = (ctx, session) => ctx.sessionProjections.getProjections(session, ['plan']).values.plan

const PERMISSION_EVENTS = ['permission/preset', 'sandbox/mode', 'approval/policy']

/** DSH logs these settings in the conversation, so a cut drops every change made after it. */
function keepSettings(ctx, session, events, child) {
  const selected = ctx.agents.get(session.id).model.current()
  if (selected !== undefined) child.model.select(selected)
  for (const type of PERMISSION_EVENTS) {
    const last = events.findLast(event => event.type === type)
    if (last?.seq >= child.session.inheritedEventCount) child.session.append(type, last.data)
  }
  const plan = planOf(ctx, session)
  if (plan === undefined) return
  // A switch made during a turn is pending, and is only logged at the next step.
  const active = plan.active !== plan.pending
  const kept = planOf(ctx, child.session)
  if (kept.active !== active || kept.pending) child.session.append('plan/mode', { active })
}

async function forkBefore(ctx, session, events, target) {
  const plan = cut => () => ({
    cut,
    // No `parentSession`: dsh-session-menu deletes every session that names a deleted one there, not only subagents.
    meta: { origin: 'rewind' },
    beforePresetMount: (_ctx, agent) => { agent.inbox.clear() },
    // An edit record sits at the end of the log, so a cut can drop edits of messages it keeps.
    afterPresetMount: (_ctx, agent) => {
      const kept = agent.session.inheritedEventCount
      for (const event of events) {
        if (event.type === EDIT_RECORD && event.seq >= kept && event.data.messageSeq < kept) {
          appendPluginRecord(agent.session, EDIT_RECORD, event.data)
        }
      }
      keepSettings(ctx, session, events, agent)
    },
  })
  try {
    return await ctx.sessionController.forkSession(session.id, plan({ kind: 'message-before', messageId: target.data.id }))
  } catch (error) {
    // `message-before` needs a completed turn first; the opening message instead keeps the settings logged before its turn.
    const turnStart = events.findLast(event => event.seq < target.seq && event.type === 'turn/start')
    if (error?.code !== 'session/fork-unavailable' || !(turnStart?.seq > 0)) throw error
    return ctx.sessionController.forkSession(session.id, plan({ kind: 'exact', seq: turnStart.seq - 1 }))
  }
}

function send(agent, content) {
  const message = createUserMessage({ content, source: { kind: 'user' } })
  agent.followup(message)
  return message.id
}

/** Resolves once the log holds the message, or once the turn ended without it. */
async function sendAndWait(ctx, agent, content) {
  let stop
  const logged = new Promise((resolve) => {
    let messageId
    stop = ctx.on('session/event', (session, event) => {
      if (session === agent.session && event.type === 'user/message' && event.data.id === messageId) resolve()
    })
    messageId = send(agent, content)
  })
  await Promise.race([logged, agent.whenIdle()])
  stop()
}

/** Creates the continuing Session. The source stays unarchived, because the page still shows it. */
export async function prepareRestart(ctx, session, { messageId, run, blocks = [] }) {
  if (session.header.origin === 'subagent' || session.header.origin === 'side') {
    throw new MessageToolsError('unsupported', 'Subagent and side conversations cannot be restarted.')
  }
  const events = await session.readEvents()
  const { event } = locate(events, messageId)
  if (event.type !== 'user/message') throw new MessageToolsError('unavailable', 'Only a sent message can be restarted.')
  const { content } = withText(session.deriveEventMessage(event), blocks)
  if (content.every(block => block.type === 'text' && block.text.trim() === '')) {
    throw new MessageToolsError('empty', 'Edited text cannot be empty.')
  }
  const title = titleOf(ctx, session)

  const { sessionId } = await forkBefore(ctx, session, events, event)
  const child = ctx.agents.get(sessionId)
  if (title && titleOf(ctx, child.session) && titleOf(ctx, child.session) !== title) {
    await ctx.sessionController.rename({ sessionId, title }).catch((error) => {
      ctx.logger.warn(`message-tools: "${sessionId}" keeps its inherited title: ${String(error)}`)
    })
  }
  if (!run) return { sessionId, sourceId: session.id }

  // Sending now lets the page open a conversation that already shows the message. Work beyond the source's own turn
  // can wake the source again until it is archived, so the message then waits for `finishRestart`.
  const activity = await ctx.waterfall('workspace/session-activity', { sessionId: session.id }, () => Promise.resolve([]))
  if (activity.some(({ kind }) => kind !== 'turn')) return { sessionId, sourceId: session.id, content }
  const source = ctx.agents.get(session.id)
  source.cancel({ kind: 'user' })
  await source.whenIdle()
  await sendAndWait(ctx, child, content)
  return { sessionId, sourceId: session.id }
}

export async function finishRestart(ctx, { sessionId, sourceId, content }) {
  // The source stops before the child runs, so the two never change the workspace at the same time.
  const sourceArchived = await ctx.workspaceRegistry.archiveSession(sourceId, { stopActivity: true }).then(() => true, (error) => {
    ctx.logger.warn(`message-tools: "${sourceId}" was not archived: ${String(error)}`)
    return false
  })
  if (content !== undefined) send(await agentOf(ctx, sessionId), content)
  return { sourceArchived }
}
