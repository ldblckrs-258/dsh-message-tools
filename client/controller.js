import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { CHANNEL } from '../protocol.js'

const KNOWN_ERRORS = new Set(['busy', 'unavailable', 'unsupported', 'empty'])

function errorKey({ code }) {
  const reason = code.replace('message-tools/', '')
  return `error.${KNOWN_ERRORS.has(reason) ? reason : 'failed'}`
}

export class MessageTools {
  /** Open editors by message id, holding the typed text because Chat may unmount a row while its editor is open. */
  editors = createSnapshotStore({})
  notice = createSnapshotStore(null)
  restarting = createSnapshotStore(new Set())
  lifetime = new AbortController()
  serial = 0

  constructor(ctx) {
    this.ctx = ctx
  }

  dispose() {
    this.lifetime.abort()
  }

  notify(key) {
    this.notice.set({ serial: ++this.serial, key })
  }

  async call(method, payload) {
    const result = await this.ctx.connection.rpc.call(CHANNEL, method, payload, this.lifetime.signal)
      .catch(error => ({ ok: false, error: { code: 'transport', message: String(error) } }))
    if (!result.ok && !this.lifetime.signal.aborted) this.ctx.logger.warn(`message-tools: ${method} failed: ${result.error.message}`)
    return result
  }

  async open(sessionId, messageId) {
    const result = await this.call('read', { sessionId, messageId })
    if (result.ok) this.editors.set({ ...this.editors.getSnapshot(), [messageId]: { sessionId, messageId, messages: result.value, drafts: {} } })
    else this.notify(errorKey(result.error))
  }

  draft(messageId, key, text) {
    const editors = this.editors.getSnapshot()
    const editor = editors[messageId]
    this.editors.set({ ...editors, [messageId]: { ...editor, drafts: { ...editor.drafts, [key]: text } } })
  }

  close(messageId) {
    const { [messageId]: _closed, ...editors } = this.editors.getSnapshot()
    this.editors.set(editors)
  }

  async save(messageId, edits) {
    const { sessionId } = this.editors.getSnapshot()[messageId]
    const result = await this.call('edit', { sessionId, edits })
    if (!result.ok) return errorKey(result.error)
    this.close(messageId)
  }

  async saveAndRerun(messageId, blocks) {
    const { sessionId } = this.editors.getSnapshot()[messageId]
    const error = await this.restart(sessionId, { messageId, run: true, blocks })
    if (error === undefined) this.close(messageId)
    return error
  }

  async restartOrNotify(sessionId, request) {
    const error = await this.restart(sessionId, request)
    if (error !== undefined) this.notify(error)
  }

  async restart(sessionId, request) {
    if (this.restarting.getSnapshot().has(sessionId)) return 'error.busy'
    this.restarting.set(new Set([...this.restarting.getSnapshot(), sessionId]))
    try {
      const result = await this.call('restart', { sessionId, ...request })
      if (!result.ok) return errorKey(result.error)
      const child = result.value.sessionId
      await this.show(sessionId, child)
      const finished = await this.call('finish', { sessionId: child })
      if (!finished.ok) return errorKey(finished.error)
      if (!finished.value.sourceArchived) this.notify('notArchived')
    } finally {
      this.restarting.set(new Set([...this.restarting.getSnapshot()].filter(id => id !== sessionId)))
    }
  }

  async show(sourceId, childId) {
    const { list } = this.ctx.sessions
    const { signal } = this.lifetime
    // The Host announces the new Session on another stream, which may arrive after this response.
    await new Promise((resolve) => {
      const check = () => {
        if (list.getSnapshot().byId[childId] === undefined && !signal.aborted) return
        unsubscribe()
        signal.removeEventListener('abort', check)
        resolve()
      }
      const unsubscribe = list.subscribe(check)
      signal.addEventListener('abort', check)
      check()
    })
    if (signal.aborted) return
    // Loading the history first lets the page switch without an empty conversation in between.
    const reference = this.ctx.sessions.retain(childId, { source: 'messageTools', facets: { conversation: true }, signal })
    try {
      await reference.ready
      const viewed = Object.values(list.getSnapshot().byId).find(row => (row.retainedBy.mainView ?? 0) > 0)?.id
      if (viewed === undefined || viewed === sourceId) this.ctx.uiWorkspace.openSession(childId)
    } finally {
      reference.release()
    }
  }
}
