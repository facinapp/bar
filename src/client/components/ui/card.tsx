import type { ComponentChildren } from "preact";

export function Card(props: { children: ComponentChildren; onClick?: () => void }) {
  if (props.onClick) {
    return (
      <button type="button" class="card card-btn" onClick={props.onClick}>
        {props.children}
      </button>
    );
  }
  return <div class="card">{props.children}</div>;
}
