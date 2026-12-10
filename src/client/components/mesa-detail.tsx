import { useState } from "preact/hooks";
import { formatBRL } from "../../shared/format";
import { api, mensagemErro, type Comanda, type Mesa } from "../api";
import { statusClass, statusLabel } from "../labels";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function MesaDetail(props: { mesaId: number; go: (screen: Screen) => void }) {
  const mesas = useResource<{ mesas: Mesa[] }>("/api/owner/mesas");
  const comandas = useResource<{ comandas: Comanda[] }>("/api/owner/comandas?status=aberta");
  const mesa = (mesas.data?.mesas ?? []).find((m) => m.id === props.mesaId);
  const comanda = (comandas.data?.comandas ?? []).find((c) => c.mesa_id === props.mesaId);
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);
  const loading = mesas.loading || comandas.loading;
  const falha = mesas.erro || comandas.erro;

  async function abrir() {
    setErro("");
    setBusy(true);
    try {
      const res = await api<{ comanda: { id: number } }>("POST", "/api/owner/comandas", { mesa_id: props.mesaId });
      props.go({ id: "comanda", comandaId: res.comanda.id });
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="shell">
      <ScreenHeader title={mesa ? `Mesa ${mesa.numero}` : "Mesa"} subtitle="Situação e comanda" onBack={() => props.go({ id: "mesas" })} />
      <AsyncBody
        loading={loading}
        erro={falha}
        onRetry={() => { mesas.retry(); comandas.retry(); }}
        empty={!loading && !falha && !mesa}
        emptyTitle="Mesa não encontrada"
        emptyText="Volte à lista e escolha outra mesa."
        emptyAction="Ver mesas"
        onEmpty={() => props.go({ id: "mesas" })}
      >
        {mesa && (
          <>
            <span class={statusClass(mesa.status)}>{statusLabel(mesa.status)}</span>
            {comanda ? (
              <div class="card" style={{ marginTop: 16 }}>
                <p class="row-title" style={{ margin: 0 }}>{comanda.identifier}</p>
                <p class="money" style={{ margin: "8px 0 0" }}>{formatBRL(comanda.total)}</p>
                <button type="button" class="btn-primary" style={{ marginTop: 14 }} onClick={() => props.go({ id: "comanda", comandaId: comanda.id })}>
                  Abrir a comanda
                </button>
              </div>
            ) : (
              <div style={{ marginTop: 18 }}>
                <p class="caption">Mesa livre. Abra a comanda para lançar o consumo.</p>
                {erro && <p class="form-erro" role="alert">{erro}</p>}
                <button type="button" class="btn-primary" style={{ marginTop: 12 }} disabled={busy} onClick={abrir}>
                  {busy ? "Abrindo…" : "Abrir comanda"}
                </button>
              </div>
            )}
          </>
        )}
      </AsyncBody>
    </div>
  );
}
