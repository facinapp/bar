import { useState } from "preact/hooks";
import { formatBRL } from "../../shared/format";
import { api, mensagemErro, type LinhaItem, type Pedido } from "../api";
import { ondePedido, statusClass, statusLabel } from "../labels";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

const PROXIMO: Record<string, { status: string; label: string }> = {
  recebido: { status: "em_preparo", label: "Em preparo" },
  em_preparo: { status: "pronto", label: "Pronto" },
  pronto: { status: "entregue", label: "Entregue" },
};

export function PedidoDetail(props: { pedidoId: number; go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ pedido: Pedido; itens: LinhaItem[] }>(`/api/owner/pedidos/${props.pedidoId}`);
  const [falha, setFalha] = useState("");
  const [busy, setBusy] = useState(false);
  const pedido = data?.pedido;
  const passo = pedido ? PROXIMO[pedido.status] : undefined;

  async function mudar(status: string) {
    setFalha("");
    setBusy(true);
    try {
      await api("POST", `/api/owner/pedidos/${props.pedidoId}/status`, { status });
      retry();
    } catch (err) {
      setFalha(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="shell">
      <ScreenHeader
        title={pedido?.identifier || "Pedido"}
        subtitle={pedido ? ondePedido(pedido.tipo, pedido.mesa_numero) : "Detalhe do pedido"}
        onBack={() => props.go({ id: "pedidos" })}
      />
      <AsyncBody loading={loading} erro={erro} onRetry={retry} empty={!loading && !erro && !pedido} emptyTitle="Pedido não encontrado" emptyText="Ele pode ter sido de outro bar ou já não existe.">
        {pedido && (
          <>
            <span class={statusClass(pedido.status)}>{statusLabel(pedido.status)}</span>
            <p class="money money-lg" style={{ marginTop: 12 }}>{formatBRL(pedido.total)}</p>
            <p class="caption">{pedido.cliente_name || "Sem cliente"}{pedido.cliente_phone ? ` · ${pedido.cliente_phone}` : ""}</p>
            <ul class="plain-list">
              {(data?.itens ?? []).map((item) => (
                <li key={item.id}>
                  <span>{item.quantidade}× {item.nome}</span>
                  <span class="money">{formatBRL(item.preco_unitario * item.quantidade)}</span>
                </li>
              ))}
            </ul>
            {falha && <p class="form-erro" role="alert">{falha}</p>}
            <div class="stack" style={{ marginTop: 18 }}>
              {passo && (
                <button type="button" class="btn-primary" disabled={busy} onClick={() => mudar(passo.status)}>{passo.label}</button>
              )}
              {["recebido", "em_preparo", "pronto"].includes(pedido.status) && (
                <button type="button" class="btn-secondary" disabled={busy} onClick={() => mudar("cancelado")}>Cancelar pedido</button>
              )}
            </div>
          </>
        )}
      </AsyncBody>
    </div>
  );
}
