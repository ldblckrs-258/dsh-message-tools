import { createElement as h, useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'

const highlight = HighlightStyle.define([
  { tag: tags.heading, fontWeight: '600' },
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--dsw-alias-state-business-primary)' },
  { tag: [tags.processingInstruction, tags.quote, tags.contentSeparator], color: 'var(--dsw-alias-label-tertiary)' },
  { tag: tags.monospace, color: 'var(--dsw-alias-label-secondary)' },
])

const theme = EditorView.theme({
  '&': { color: 'var(--dsw-alias-label-primary)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { font: 'var(--dsw-font-markdown-code-block)' },
  '.cm-content': { padding: '12px', caretColor: 'var(--dsw-alias-label-primary)' },
})

function MarkdownInput({ initial, label, onChange }) {
  const host = useRef(null)
  const latest = useRef(onChange)
  latest.current = onChange
  useEffect(() => {
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: initial,
        extensions: [
          history(), keymap.of([...defaultKeymap, ...historyKeymap]), markdown(), syntaxHighlighting(highlight), theme,
          EditorView.lineWrapping, EditorView.contentAttributes.of({ 'aria-label': label }),
          EditorView.updateListener.of((update) => { if (update.docChanged) latest.current(update.state.doc.toString()) }),
        ],
      }),
    })
    view.focus()
    return () => { view.destroy() }
  }, [])
  return h('div', { ref: host, className: 'message-tools-input' })
}

const partsOf = ({ messages, drafts }) => messages.flatMap(({ messageId, step, blocks }) => blocks.map(({ index, type, text }) => {
  const key = `${messageId}:${index}`
  return { key, messageId, index, type, step, original: text, text: drafts[key] ?? text }
}))

function changesOf(parts) {
  const edits = new Map()
  for (const { messageId, index, original, text } of parts) {
    if (text !== original) edits.set(messageId, [...edits.get(messageId) ?? [], { index, text }])
  }
  return [...edits].map(([messageId, blocks]) => ({ messageId, blocks }))
}

function useSubmit() {
  const [state, setState] = useState({ pending: false, error: undefined })
  const submit = async (action) => {
    setState({ pending: true, error: undefined })
    const error = await action()
    if (error !== undefined) setState({ pending: false, error })
  }
  return [state, submit]
}

/** Edits a sent message where its bubble stands. DSH has no extension point there, so the editor joins the bubble's own container. */
export function InlineEditor({ target, draft, close, save, saveAndRerun, t }) {
  const anchor = useRef(null)
  const [container, setContainer] = useState(null)
  const [{ pending, error }, submit] = useSubmit()
  const parts = partsOf(target)
  const changes = changesOf(parts)

  useLayoutEffect(() => {
    let row = anchor.current
    while (row !== null && row.querySelector('[data-message-bubble]') === null) row = row.parentElement
    const stack = row?.querySelector('[data-message-bubble]').parentElement ?? anchor.current
    stack.setAttribute('data-message-tools-editing', '')
    setContainer(stack)
    return () => { stack.removeAttribute('data-message-tools-editing') }
  }, [])

  const editor = h('div', { className: 'message-tools-inline', role: 'group', 'aria-label': t('edit') },
    parts.map(part => h(MarkdownInput, {
      key: part.key, initial: part.text, label: t('editor.text'), onChange: (text) => { draft(part.key, text) },
    })),
    h('div', { className: 'message-tools-inline-actions' },
      h('span', { className: 'message-tools-status', role: 'alert' }, error && t(error)),
      h(Button, { variant: 'ghost', size: 'sm', disabled: pending, onClick: close }, t('cancel')),
      h(Button, {
        variant: 'outline', size: 'sm', disabled: pending || changes.length === 0, onClick: () => { void submit(() => save(changes)) },
      }, t('save')),
      h(Button, {
        variant: 'primary', size: 'sm', disabled: pending, onClick: () => { void submit(() => saveAndRerun(changes[0]?.blocks)) },
      }, t('saveAndRerun'))))
  return h('span', { ref: anchor }, container !== null && createPortal(editor, container))
}

function ReplyDialog({ target, draft, close, save, renderFactorySlot, t }) {
  const parts = partsOf(target)
  const changes = changesOf(parts)
  const [activeKey, setActiveKey] = useState((parts.findLast(part => part.type === 'text') ?? parts[0]).key)
  const [leaving, setLeaving] = useState(false)
  const [{ pending, error }, submit] = useSubmit()
  const active = parts.find(part => part.key === activeKey)
  const preview = useDeferredValue(active.text)

  const leave = () => {
    if (pending) return
    if (changes.length === 0) close()
    else setLeaving(true)
  }

  const footer = leaving
    ? [
        h('span', { key: 'question', className: 'message-tools-status', role: 'alert' }, t('discardQuestion')),
        h(Button, { key: 'keep', variant: 'outline', onClick: () => { setLeaving(false) } }, t('keepEditing')),
        h(Button, { key: 'discard', variant: 'primary', onClick: close }, t('discard')),
      ]
    : [
        h('span', { key: 'error', className: 'message-tools-status', role: 'alert' }, error && t(error)),
        h(Button, { key: 'cancel', variant: 'outline', disabled: pending, onClick: leave }, t('cancel')),
        h(Button, {
          key: 'save', variant: 'primary', disabled: pending || changes.length === 0, onClick: () => { void submit(() => save(changes)) },
        }, t('save')),
      ]

  return h(Modal, {
    open: true, onClose: leave, title: t('editor.reply'), closeLabel: t('close'), className: 'message-tools-dialog', footer,
  },
  parts.length > 1 && h('div', { className: 'message-tools-parts', role: 'group' }, parts.map(part => h('button', {
    key: part.key, type: 'button', 'aria-pressed': part.key === activeKey, onClick: () => { setActiveKey(part.key) },
  }, t(`part.${part.type}`, { step: String(part.step) })))),
  h('div', { className: 'message-tools-panes' },
    h(MarkdownInput, {
      key: activeKey, initial: active.text, label: t('editor.text'), onChange: (text) => { draft(activeKey, text) },
    }),
    h('div', { className: 'message-tools-preview', role: 'region', 'aria-label': t('editor.preview'), tabIndex: 0 },
      renderFactorySlot('conversation.chat.reasoning.content', { text: preview, running: false }))))
}

export function ReplyEditor({ useEditors, draft, close, save, ...props }) {
  const target = useEditors(editors => Object.values(editors).find(editor => editor.messages[0].role === 'assistant'))
  if (target === undefined) return null
  const { messageId } = target
  return h(ReplyDialog, {
    key: messageId, target, ...props,
    draft: (key, text) => { draft(messageId, key, text) },
    close: () => { close(messageId) },
    save: edits => save(messageId, edits),
  })
}
