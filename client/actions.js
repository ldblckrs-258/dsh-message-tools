import { createElement as h } from 'react'
import { IconEditOutlineRegular, IconRefreshOutlineRegular, Toast, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { InlineEditor } from './editor.js'

const RewindIcon = () => h('svg', {
  width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2,
  strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
}, h('path', { d: 'M5.5 3 2.5 6l3 3M2.5 6H10a3.5 3.5 0 0 1 0 7H6' }))

const Action = ({ label, icon, disabled, onClick }) => h(Tooltip, { label, side: 'bottom' },
  h('button', { type: 'button', className: 'message-tools-action', 'aria-label': label, disabled, onClick }, h(icon)))

function useOffered({ sessionId, useAccess, useSessions }) {
  const allowed = useAccess('session/fork')
  const origin = useSessions(sessions => sessions.byId[sessionId]?.origin)
  return allowed && origin !== 'subagent' && origin !== 'side'
}

export function SentActions(props) {
  const { sessionId, messageId, rerun, rewind, edit, draft, close, save, saveAndRerun, useEditors, useRestarting, t } = props
  const target = useEditors(editors => editors[messageId])
  const disabled = useRestarting(ids => ids.has(sessionId))
  if (!useOffered(props)) return null
  if (target !== undefined) {
    return h(InlineEditor, {
      target, t,
      draft: (key, text) => { draft(messageId, key, text) },
      close: () => { close(messageId) },
      save: edits => save(messageId, edits),
      saveAndRerun: blocks => saveAndRerun(messageId, blocks),
    })
  }
  return [
    h(Action, { key: 'rerun', label: t('rerun'), icon: IconRefreshOutlineRegular, disabled, onClick: () => { rerun(messageId) } }),
    h(Action, { key: 'rewind', label: t('rewind'), icon: RewindIcon, disabled, onClick: () => { rewind(messageId) } }),
    h(Action, { key: 'edit', label: t('edit'), icon: IconEditOutlineRegular, disabled, onClick: () => { edit(messageId) } }),
  ]
}

export function ReplyAction(props) {
  const { messageId, edit, t } = props
  if (!useOffered(props)) return null
  return h(Action, { label: t('editReply'), icon: IconEditOutlineRegular, onClick: () => { edit(messageId) } })
}

export function Notice({ useNotice, dismiss, t }) {
  const notice = useNotice(value => value)
  return notice === null ? null : h(Toast, { key: notice.serial, text: t(notice.key), onDone: dismiss })
}
