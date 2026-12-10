import { formatBRL } from "../../shared/format";
import type { Mesa } from "../api";
import { statusClass, statusLabel } from "../labels";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function MesasView(props: { go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ mesas: Mesa[] }>("/api/owner/mesas");
  const mesas = data?.mesas ?? [];
  return (
    <div class="shell">
      <ScreenHeader title="Mesas" subtitle="Toque para abrir ou ver a conta" onBack={() => props.go({ id: "menu" })} />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && mesas.length === 0}
        emptyTitle="Nenhuma mesa cadastrada"
        emptyText="As mesas do salão aparecem aqui quando o bar já tem o mapa."
      >
        <div class="mesa-grid">
          {mesas.map((mesa) => (
            <button key={mesa.id} type="button" class={`mesa${mesa.status === "ocupada" ? " ocupada" : ""}`} onClick={() => props.go({ id: "mesa", mesaId: mesa.id })}>
              <span class="row-title">Mesa {mesa.numero}</span>
              <span class={statusClass(mesa.status)}>{statusLabel(mesa.status)}</span>
              {mesa.comanda_total != null && <span class="money">{formatBRL(mesa.comanda_total)}</span>}
            </button>
          ))}
        </div>
      </AsyncBody>
    </div>
  );
}
