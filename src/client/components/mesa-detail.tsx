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
            <QrDaMesa mesa={mesa} onTrocado={mesas.retry} />
          </>
        )}
      </AsyncBody>
    </div>
  );
}

/**
 * Link do QR da mesa: o cardápio aberto por ele lança pedido só nesta mesa.
 * Imprima o QR com este link. Se o QR foi fotografado ou levado, gere um
 * código novo: o antigo para de lançar na hora.
 */
function QrDaMesa(props: { mesa: Mesa; onTrocado: () => void }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const link = props.mesa.link_qr ? `${window.location.origin}${props.mesa.link_qr}` : "";

  async function copiar() {
    setMsg("");
    try {
      await navigator.clipboard.writeText(link);
      setMsg("Link copiado.");
    } catch {
      setMsg("Não consegui copiar. Selecione o link e copie.");
    }
  }

  async function trocar() {
    if (!window.confirm("Gerar um código novo? O QR impresso desta mesa para de funcionar.")) return;
    setMsg("");
    setBusy(true);
    try {
      await api("POST", `/api/owner/mesas/${props.mesa.id}/codigo`, {});
      setMsg("Código novo gerado. Imprima o QR de novo.");
      props.onTrocado();
    } catch (err) {
      setMsg(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  if (!link) return null;
  return (
    <div class="card" style={{ marginTop: 18 }}>
      <p class="row-title" style={{ margin: 0 }}>QR da mesa</p>
      <p class="caption" style={{ margin: "6px 0 0" }}>
        Imprima o QR com este link. Pedido pelo celular só entra na comanda desta mesa com ele.
      </p>
      <p class="font-mono caption" style={{ margin: "8px 0 0", wordBreak: "break-all" }}>{link}</p>
      {msg && <p class="caption" role="status">{msg}</p>}
      <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
        <button type="button" class="btn-secondary" onClick={copiar}>Copiar link</button>
        <button type="button" class="btn-ghost" disabled={busy} onClick={trocar}>
          {busy ? "Gerando…" : "Gerar código novo"}
        </button>
      </div>
    </div>
  );
}
