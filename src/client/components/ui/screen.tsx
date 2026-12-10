import type { ComponentChildren } from "preact";

export function ScreenHeader(props: {
  kicker?: string;
  title: string;
  subtitle?: string;
  onBack?: () => void;
  action?: ComponentChildren;
}) {
  return (
    <header class="screen-head">
      {props.onBack && (
        <button type="button" class="icon-btn" onClick={props.onBack} aria-label="Voltar">
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M12.5 4.5 7 10l5.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        {props.kicker && <p class="kicker">{props.kicker}</p>}
        <h1 class="title" style={{ margin: 0 }}>{props.title}</h1>
        {props.subtitle && <p class="caption" style={{ margin: "4px 0 0" }}>{props.subtitle}</p>}
      </div>
      {props.action}
    </header>
  );
}
