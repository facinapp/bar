import { formatBRL } from "../../shared/format";
import type { Comanda } from "../api";
import { ondePedido, statusClass, statusLabel } from "../labels";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function ComandasView(props: { go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ comandas: Comanda[] }>("/api/owner/comandas?status=aberta");
  const lista = data?.comandas ?? [];
  return (
    <div class="shell">
      <ScreenHeader title="Comandas" subtitle="Contas abertas nas mesas" onBack={() => props.go({ id: "menu" })} />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && lista.length === 0}
        emptyTitle="Nenhuma comanda aberta"
        emptyText="Abra uma comanda numa mesa livre. O pedido do cliente também abre a conta sozinho."
        emptyAction="Ver mesas"
        onEmpty={() => props.go({ id: "mesas" })}
      >
        <div class="stack">
          {lista.map((comanda) => (
            <button key={comanda.id} type="button" class="card card-btn" onClick={() => props.go({ id: "comanda", comandaId: comanda.id })}>
              <span class="row-spread">
                <span>
                  <span class="row-title">{comanda.identifier}</span>
                  <span class="caption row-meta">
                    {ondePedido("mesa", comanda.mesa_numero)} · {comanda.cliente_name || "Sem cliente"}
                  </span>
                </span>
                <span class="money">{formatBRL(comanda.total)}</span>
              </span>
              <span class={statusClass(comanda.status)} style={{ display: "inline-block", marginTop: 10 }}>{statusLabel(comanda.status)}</span>
            </button>
          ))}
        </div>
      </AsyncBody>
    </div>
  );
}
