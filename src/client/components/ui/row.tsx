import type { ComponentChildren } from "preact";

export function Row(props: { title: string; meta?: string; aside?: ComponentChildren; onClick?: () => void }) {
  const Tag = props.onClick ? "button" : "div";
  return (
    <Tag type={props.onClick ? "button" : undefined} class="list-row" onClick={props.onClick}>
      <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
        <span class="row-title">{props.title}</span>
        {props.meta && <span class="caption row-meta">{props.meta}</span>}
      </span>
      {props.aside && <span class="row-aside">{props.aside}</span>}
    </Tag>
  );
}
