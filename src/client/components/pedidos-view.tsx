import { formatBRL } from "../../shared/format";
import type { Pedido } from "../api";
import { ondePedido, statusClass, statusLabel } from "../labels";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function PedidosView(props: { go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ pedidos: Pedido[] }>("/api/owner/pedidos");
  const lista = (data?.pedidos ?? []).filter((p) => p.status !== "entregue" && p.status !== "cancelado");
  return (
    <div class="shell">
      <ScreenHeader title="Pedidos" subtitle="O que ainda está na casa" onBack={() => props.go({ id: "menu" })} />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && lista.length === 0}
        emptyTitle="Nenhum pedido aberto"
        emptyText="Quando alguém pedir no cardápio ou no balcão, o pedido aparece aqui para a cozinha."
        emptyAction="Vender no balcão"
        onEmpty={() => props.go({ id: "balcao" })}
      >
        <div class="stack">
          {lista.map((pedido) => (
            <button key={pedido.id} type="button" class="card card-btn" onClick={() => props.go({ id: "pedido", pedidoId: pedido.id })}>
              <span class="row-spread">
                <span>
                  <span class="row-title">{pedido.identifier}</span>
                  <span class="caption row-meta">{pedido.cliente_name || "Sem cliente"} · {ondePedido(pedido.tipo, pedido.mesa_numero)}</span>
                </span>
                <span class="money">{formatBRL(pedido.total)}</span>
              </span>
              <span class={statusClass(pedido.status)} style={{ display: "inline-block", marginTop: 10 }}>{statusLabel(pedido.status)}</span>
            </button>
          ))}
        </div>
      </AsyncBody>
    </div>
  );
}
