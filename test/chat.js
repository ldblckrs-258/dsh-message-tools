import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { Context } from '@deepseek-ai/cordis'

const nodeRequire = createRequire(import.meta.url)

/** Stands in for every page service and UI package that the Conversation definitions never read. */
const anything = new Proxy(function anything() {}, {
  get: (_target, key) => key === Symbol.toPrimitive ? () => '' : key === 'then' || key === Symbol.iterator ? undefined : anything,
  apply: () => anything,
  construct: () => anything,
})

const PLATFORM = {
  '@deepseek-ai/cordis': nodeRequire('@deepseek-ai/cordis'),
  react: nodeRequire('react'),
  '@deepseek-ai/dsh-client-store': new Proxy({}, {
    get: (_target, key) => key === 'notifySubscribers' ? (listeners) => { for (const listener of [...listeners]) listener() } : anything,
  }),
}

async function publishedClient(name) {
  const source = await readFile(new URL(`../node_modules/${name}/lib/client.js`, import.meta.url), 'utf8')
  let client
  const window = { __ModuleLoader__: { load: ({ factory }) => {
    client = factory(id => PLATFORM[id] ?? anything)
  } } }
  new Function('window', 'document', source)(window, anything)
  return client
}

/** Chat's own published Definitions over one event window, assembled the way the page does. */
export async function mountChat(t) {
  const { ConversationNodeAssembler, UiConversation } = await publishedClient('@deepseek-ai/dsh-client-ui-conversation')
  const chat = await publishedClient('@deepseek-ai/dsh-client-ui-chat')
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const uiConversation = new UiConversation(ctx, anything)
  const { events, views } = uiConversation
  chat.apply(new Proxy({}, { get: (_target, key) => key === 'uiConversation' ? uiConversation : anything }))
  const assembler = new ConversationNodeAssembler(events, views)
  let rebuild = false
  events.subscribe(() => {
    if (rebuild) return
    rebuild = true
    queueMicrotask(() => {
      rebuild = false
      assembler.rebuildRegistry()
    })
  })
  return {
    ctx,
    show: (window) => { assembler.replaceWindow(window.map(event => ({ type: 'event', event })), false); assembler.activateTarget('chat') },
    append: event => assembler.append({ type: 'event', event }),
    async nodes(kind) {
      await new Promise(resolve => setTimeout(resolve, 0))
      assembler.flush()
      return [...assembler.snapshot('chat').nodes.values()].filter(node => node.kind === kind)
    },
  }
}
