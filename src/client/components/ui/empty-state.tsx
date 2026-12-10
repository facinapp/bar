/** Estado vazio com orientação e uma ação, quando a lista não tem o que mostrar. */
export function EmptyState(props: { title: string; text: string; action?: string; onAction?: () => void }) {
  return (
    <div class="empty">
      <div class="empty-mark" aria-hidden="true" />
      <p class="heading" style={{ margin: "14px 0 0" }}>{props.title}</p>
      <p class="caption" style={{ margin: "6px 0 0", lineHeight: 1.45 }}>{props.text}</p>
      {props.action && props.onAction && (
        <button type="button" class="btn-primary" style={{ marginTop: 16 }} onClick={props.onAction}>
          {props.action}
        </button>
      )}
    </div>
  );
}
