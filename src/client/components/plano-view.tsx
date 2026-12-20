import { useState } from "preact/hooks";
import { formatBRL } from "../../shared/format";
import { api, mensagemErro, type PlanoResumo } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";
import { AssinarThelinkpays, useThelinkpays } from "./assinar-thelinkpays";

function textoEstado(plano: PlanoResumo): string {
  if (plano.estado === "pago" && plano.origem === "thelinkpays") {
    return "Plano pago pela assinatura no thelinkpays. Fechamentos do mês sem teto.";
  }
  if (plano.estado === "pago") {
    return "Plano pago. Fechamentos do mês sem teto. A ativação foi manual, sem cobrança automática.";
  }
  if (plano.estado === "bloqueado") {
    return "O mês passou do teto. Comandas já abertas seguem até o fim. Comanda nova e venda nova de balcão voltam no próximo mês, ou no plano pago.";
  }
  if (plano.estado === "carencia") {
    return `A casa chegou em ${plano.teto} fechamentos. Nas próximas ${plano.horas_restantes} horas tudo continua igual. Depois, comanda nova e venda nova de balcão param até o mês virar.`;
  }
  if ((plano.faltam ?? 0) <= 20) {
    return `Faltam ${plano.faltam} fechamentos neste mês.`;
  }
  return "Cada comanda fechada e cada venda de balcão entra nesta conta. Abrir a mesa não conta.";
}

export function PlanoView(props: { go: (screen: Screen) => void }) {
  const tlp = useThelinkpays();
  const { data, erro, loading, retry, setData } = useResource<PlanoResumo>("/api/owner/plano");
  const [falha, setFalha] = useState("");
  const [busy, setBusy] = useState(false);

  async function definir(plano: "gratis" | "pago") {
    setFalha("");
    setBusy(true);
    try {
      const res = await api<{ plano: PlanoResumo }>("POST", "/api/owner/plano", { plano });
      setData(res.plano);
    } catch (err) {
      setFalha(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  const pct = data?.teto ? Math.min(100, Math.round((data.fechamentos / data.teto) * 100)) : 0;

  return (
    <div class="shell">
      <ScreenHeader title="Plano" subtitle="Fechamentos deste mês" onBack={() => props.go({ id: "menu" })} />
      <AsyncBody loading={loading} erro={erro} onRetry={retry}>
        {data && (
          <>
            <div class={`plano-card plano-${data.estado}`}>
              <p class="caption">{data.plano === "pago" ? "Plano pago" : "Plano grátis"}</p>
              <p class="stat">
                {data.fechamentos}
                {data.teto != null ? <span class="plano-teto"> de {data.teto}</span> : null}
              </p>
              {data.teto != null && (
                <div class="plano-trilha" aria-hidden="true">
                  <div class="plano-barra" style={{ width: `${pct}%` }} />
                </div>
              )}
              <p style={{ margin: "12px 0 0", lineHeight: 1.45 }}>{textoEstado(data)}</p>
            </div>

            <section class="card" style={{ marginTop: 16 }}>
              <h2 class="heading" style={{ marginTop: 0 }}>O que entra</h2>
              <p class="caption">
                No grátis, {data.plano === "gratis" ? data.usuarios_incluidos : 1} pessoa no painel.
                No pago, 3 pessoas: uma no caixa e duas no salão.
              </p>
              <p class="caption">
                Noites mais fortes, produtos mais vendidos e a lista Hora de voltar ficam no pago.
                O caixa do dia e as comandas abertas ficam sempre.
              </p>
              {data.plano === "gratis" ? (
                <button type="button" class="btn-secondary" style={{ marginTop: 12 }} onClick={() => props.go({ id: "noites" })}>
                  Ver noites
                </button>
              ) : (
                <button type="button" class="btn-secondary" style={{ marginTop: 12 }} onClick={() => props.go({ id: "noites" })}>
                  Abrir as noites
                </button>
              )}
            </section>

            {!tlp?.ligado && (<>
            <section class="card" style={{ marginTop: 12 }}>
              <h2 class="heading" style={{ marginTop: 0 }}>Proposta</h2>
              <p style={{ margin: "8px 0 0" }}>{formatBRL(data.proposta.pago_mensal)} por mês no plano pago.</p>
              <p class="caption">No ano, a proposta fica {formatBRL(data.proposta.pago_anual_por_mes)} por mês.</p>
              <p style={{ margin: "10px 0 0" }}>
                Plano equipe, proposta de {formatBRL(data.proposta.equipe_mensal)} por mês, com até {data.proposta.equipe_usuarios} pessoas no painel.
              </p>
              <p class="caption">{data.proposta.aviso}</p>
            </section>
            </>)}
<AssinarThelinkpays estado={tlp} />
            {falha && <p class="form-erro" role="alert">{falha}</p>}
            {!tlp?.ligado && (<>
            {data.plano === "gratis" ? (
              <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={busy} onClick={() => definir("pago")}>
                {busy ? "Salvando…" : "Ativar o plano pago"}
              </button>
            ) : (
              <button type="button" class="btn-secondary" style={{ marginTop: 16 }} disabled={busy} onClick={() => definir("gratis")}>
                {busy ? "Salvando…" : "Voltar ao grátis"}
              </button>
            )}
            <p class="caption" style={{ marginTop: 8 }}>A ativação é manual. Nada é cobrado daqui.</p>
            </>)}
          </>
        )}
      </AsyncBody>
    </div>
  );
}
