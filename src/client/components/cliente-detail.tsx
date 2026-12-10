import { formatBRL, formatPhoneBR } from "../../shared/format";
import type { Cliente, Comanda, Pedido } from "../api";
import { ondePedido, statusLabel } from "../labels";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function ClienteDetail(props: { clienteId: number; go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ cliente: Cliente; pedidos: Pedido[]; comandas: Comanda[] }>(`/api/owner/clientes/${props.clienteId}`);
  const cliente = data?.cliente;
  return (
    <div class="shell">
      <ScreenHeader
        title={cliente?.name || "Cliente"}
        subtitle={cliente ? formatPhoneBR(cliente.phone) : "Ficha"}
        onBack={() => props.go({ id: "clientes" })}
        action={cliente ? <button type="button" class="text-action" onClick={() => props.go({ id: "cliente-form", clienteId: cliente.id })}>Editar</button> : undefined}
      />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && !cliente}
        emptyTitle="Cliente não encontrado"
        emptyText="A ficha pode ter sido de outro bar."
        emptyAction="Ver clientes"
        onEmpty={() => props.go({ id: "clientes" })}
      >
        {cliente && (
          <>
            {cliente.nao_receber_whatsapp ? <p class="caption">Não quer receber WhatsApp.</p> : null}
            <h2 class="heading" style={{ marginTop: 18 }}>Pedidos</h2>
            {(data?.pedidos ?? []).length === 0 ? <p class="caption">Nenhum pedido nesta ficha.</p> : (
              <ul class="plain-list">
                {(data?.pedidos ?? []).map((pedido) => (
                  <li key={pedido.id}>
                    <button type="button" class="linkish" onClick={() => props.go({ id: "pedido", pedidoId: pedido.id })}>
                      {pedido.identifier} · {ondePedido(pedido.tipo, pedido.mesa_numero)} · {statusLabel(pedido.status)}
                    </button>
                    <span class="money">{formatBRL(pedido.total)}</span>
                  </li>
                ))}
              </ul>
            )}
            <h2 class="heading" style={{ marginTop: 18 }}>Comandas</h2>
            {(data?.comandas ?? []).length === 0 ? <p class="caption">Nenhuma comanda nesta ficha.</p> : (
              <ul class="plain-list">
                {(data?.comandas ?? []).map((comanda) => (
                  <li key={comanda.id}>
                    <button type="button" class="linkish" onClick={() => props.go({ id: "comanda", comandaId: comanda.id })}>
                      {comanda.identifier} · {statusLabel(comanda.status)}
                    </button>
                    <span class="money">{formatBRL(comanda.total)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </AsyncBody>
    </div>
  );
}
