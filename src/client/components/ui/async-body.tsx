import type { ComponentChildren } from "preact";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { Skeleton } from "./skeleton";

export function AsyncBody(props: {
  loading: boolean;
  erro: string;
  onRetry: () => void;
  empty?: boolean;
  emptyTitle?: string;
  emptyText?: string;
  emptyAction?: string;
  onEmpty?: () => void;
  children: ComponentChildren;
}) {
  if (props.loading) return <Skeleton />;
  if (props.erro) return <ErrorState message={props.erro} onRetry={props.onRetry} />;
  if (props.empty) {
    return (
      <EmptyState
        title={props.emptyTitle || "Nada por aqui"}
        text={props.emptyText || "Quando houver registro, ele aparece nesta lista."}
        action={props.emptyAction}
        onAction={props.onEmpty}
      />
    );
  }
  return <>{props.children}</>;
}
