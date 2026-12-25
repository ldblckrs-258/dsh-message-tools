import { EDIT_RECORD } from '../protocol.js'

const KIND = 'message-tools-edits'

const editDefinition = onRecord => ({
  kind: KIND,
  match: {
    [EDIT_RECORD]: (event) => {
      if (!Array.isArray(event.data?.blocks)) return null
      onRecord(event)
      return { id: `${event.data.turn}:${event.data.step}`, role: 'start' }
    },
  },
  start: (_context, match) => merge({}, match.event.data),
  update: (context, match) => merge(context.state, match.event.data),
  buildLocationData: (context, scope) => {
    if (scope !== 'step' || context.state === undefined) return null
    const { turn, step } = context.matches[0].event.data
    return { kind: 'step', turn, step, key: KIND, value: context.state }
  },
})

function merge(state, { messageId, blocks }) {
  const texts = { ...state[messageId] }
  for (const { index, text } of blocks) texts[index] = text
  return { ...state, [messageId]: texts }
}

function textsOf(location, stepNumber, messageId) {
  if (location?.kind !== 'step' && location?.kind !== 'turn') return undefined
  const step = location.kind === 'step' ? location.step : location.turn.steps.find(candidate => candidate.step === stepNumber)
  return step?.data.get(KIND)?.[messageId]
}

const withTexts = (blocks, texts) => blocks.map((block, index) => texts[index] === undefined ? block : { ...block, text: texts[index] })

function showReply(reply, location) {
  const texts = textsOf(location, reply?.step, reply?.finalNode?.messageId)
  if (texts === undefined) return reply
  const blocks = withTexts(reply.blocks, texts)
  return { ...reply, blocks, finalNode: { ...reply.finalNode, blocks } }
}

const EDITED_DATA = {
  'input-message': ({ data, location }) => {
    const texts = textsOf(location, undefined, data.messageId)
    return texts === undefined ? data : { ...data, content: withTexts(data.content, texts) }
  },
  'assistant-step': ({ data, location }) => showReply(data, location),
  'turn-tail': ({ data, location }) => {
    const closing = showReply(data.closing, location)
    return closing === data.closing ? data : { ...data, closing }
  },
}

/**
 * Chat draws the original log, and DSH offers no extension point for replacing a settled message's text.
 * This wraps `buildViewNode` of the official Definitions and restores it when the plugin unloads.
 */
export function showEdits(ctx) {
  const { events } = ctx.uiConversation
  const wrapped = new Map()
  const seen = new WeakSet()
  let queued = false

  const wrap = () => {
    for (const definition of events.entries()) {
      const edited = EDITED_DATA[definition.kind]
      if (edited === undefined || wrapped.has(definition)) continue
      const { buildViewNode } = definition
      wrapped.set(definition, buildViewNode)
      definition.buildViewNode = (context) => {
        const node = buildViewNode.call(definition, context)
        if (node === null) return node
        const data = edited(node)
        return data === node.data ? node : { ...node, data }
      }
    }
  }

  // Appending a record redraws only its own Context; a registry change redraws the edited message as well.
  const redraw = (event) => {
    if (seen.has(event)) return
    seen.add(event)
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (wrapped.size < Object.keys(EDITED_DATA).length) ctx.logger.warn('message-tools: this DSH version draws messages differently, so Chat may show the original text of edited messages')
      events.register({ kind: `${KIND}-redraw`, match: {}, start: () => null, update: () => null })()
    })
  }

  ctx.effect(() => {
    wrap()
    const unsubscribe = events.subscribe(wrap)
    return () => {
      unsubscribe()
      for (const [definition, buildViewNode] of wrapped) definition.buildViewNode = buildViewNode
    }
  }, 'message-tools: edited message display')
  events.register(editDefinition(redraw))
}
