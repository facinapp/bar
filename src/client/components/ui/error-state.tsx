export function ErrorState(props: { message: string; onRetry: () => void }) {
  return (
    <div class="error-box" role="alert">
      <p style={{ margin: 0, fontWeight: 600 }}>Não deu para carregar</p>
      <p class="caption" style={{ margin: "6px 0 0" }}>{props.message}</p>
      <button type="button" class="btn-primary" style={{ marginTop: 16 }} onClick={props.onRetry}>
        Tentar de novo
      </button>
    </div>
  );
}
