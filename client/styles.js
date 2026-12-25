export const styles = `
.message-tools-action {
  display: inline-flex; align-items: center; justify-content: center; padding: 6px;
  width: calc(28px + var(--dsh-content-font-delta, 0px)); height: calc(28px + var(--dsh-content-font-delta, 0px));
  border: none; border-radius: var(--dsw-radius-sm); background: transparent;
  color: var(--dsw-alias-label-tertiary); cursor: pointer;
}
.message-tools-action svg {
  flex: none; width: calc(15px + var(--dsh-content-font-delta, 0px)); height: calc(15px + var(--dsh-content-font-delta, 0px));
}
@media (hover: hover) {
  .message-tools-action:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
}
.message-tools-action:disabled { cursor: default; opacity: 0.4; }
.message-tools-dialog.message-tools-dialog { width: min(880px, 100%); }
.message-tools-parts { display: flex; flex-wrap: wrap; gap: 4px; max-height: 96px; margin-bottom: 8px; overflow-y: auto; }
.message-tools-parts button {
  padding: 4px 10px; border: none; border-radius: var(--dsw-radius-sm); background: transparent;
  font: inherit; font-size: 13px; color: var(--dsw-alias-label-secondary); cursor: pointer;
}
.message-tools-parts button[aria-pressed="true"] { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.message-tools-panes { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
.message-tools-input, .message-tools-preview {
  min-height: 120px; max-height: min(50vh, 480px); overflow: auto;
  border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md);
}
.message-tools-input { background: var(--dsw-alias-bg-layer-3); }
.message-tools-preview { padding: 12px; }
.message-tools-status { flex: 1; align-self: center; font-size: 13px; color: var(--dsw-alias-label-secondary); }
@media (width <= 768px) {
  .message-tools-panes { grid-template-columns: minmax(0, 1fr); }
  .message-tools-panes > * { max-height: 28vh; }
}
[data-message-tools-editing] { width: 100%; }
[data-message-tools-editing] > [data-message-bubble] { display: none; }
.message-tools-inline { display: flex; flex-direction: column; gap: 8px; box-sizing: border-box; width: 100%; }
.message-tools-inline .message-tools-input { min-height: 0; max-height: 40vh; }
.message-tools-inline .message-tools-input .cm-scroller { font: inherit; font-size: var(--dsh-content-font-size, 14px); line-height: calc(22px + var(--dsh-content-font-delta, 0px)); }
.message-tools-inline-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
`
