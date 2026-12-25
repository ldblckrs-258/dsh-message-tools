import { Notice, ReplyAction, SentActions } from './actions.js'
import { MessageTools } from './controller.js'
import { showEdits } from './display.js'
import { ReplyEditor } from './editor.js'
import { en, NS, zh } from './locales.js'
import { styles } from './styles.js'

export const inject = ['connection', 'locale', 'sessions', 'slots', 'uiConversation', 'uiWorkspace']

export function apply(ctx) {
  const tools = new MessageTools(ctx)
  ctx.effect(() => () => { tools.dispose() }, 'message-tools: requests')
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'message-tools: dictionaries')
  ctx.effect(() => {
    const element = document.createElement('style')
    element.textContent = styles
    document.head.append(element)
    return () => { element.remove() }
  }, 'message-tools: styles')
  showEdits(ctx)

  const editing = {
    draft: (messageId, key, text) => { tools.draft(messageId, key, text) },
    close: (messageId) => { tools.close(messageId) },
    save: (messageId, edits) => tools.save(messageId, edits),
  }

  ctx.slots.inject('conversation.chat.user-actions', () => ctx.slots.register({
    name: 'conversation.chat.user-actions', id: 'message-tools', order: 90, locale: NS,
    inject: sessionId => ({
      hooks: { editors: tools.editors, restarting: tools.restarting },
      ...editing,
      saveAndRerun: (messageId, blocks) => tools.saveAndRerun(messageId, blocks),
      rerun: (messageId) => { void tools.restartOrNotify(sessionId, { messageId, run: true }) },
      rewind: (messageId) => { void tools.restartOrNotify(sessionId, { messageId, run: false }) },
      edit: (messageId) => { void tools.open(sessionId, messageId) },
    }),
  }, SentActions))
  ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
    name: 'conversation.chat.assistant-actions', id: 'message-tools', order: 90, locale: NS,
    inject: sessionId => ({ edit: (messageId) => { void tools.open(sessionId, messageId) } }),
  }, ReplyAction))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'message-tools.editor', locale: NS,
    inject: () => ({ hooks: { editors: tools.editors }, ...editing }),
  }, ReplyEditor))
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'message-tools.notice', locale: NS,
    inject: () => ({ hooks: { notice: tools.notice }, dismiss: () => { tools.notice.set(null) } }),
  }, Notice))
}
