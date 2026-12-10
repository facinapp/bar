export function Skeleton(props: { rows?: number } = {}) {
  const rows = props.rows ?? 3;
  return (
    <div class="skeleton-stack" aria-busy="true" aria-label="Carregando">
      {Array.from({ length: rows }, (_, i) => <div key={i} class="skeleton" />)}
    </div>
  );
}
