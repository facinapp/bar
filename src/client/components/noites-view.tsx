import { useState } from "preact/hooks";
import { formatBRL } from "../../shared/format";
import { api, mensagemErro, type PlanoResumo } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

interface Noite {
  dia: string;
  fechamentos: number;
  total: number;
}
interface ProdutoNoite {
  nome: string;
  quantidade: number;
  total: number;
}
interface Relatorio {
  de: string;
  ate: string;
  fechamentos: number;
  total: number;
  ticket_medio: number;
  noites: Noite[];
  produtos: ProdutoNoite[];
}

export function NoitesView(props: { go: (screen: Screen) => void }) {
  const plano = useResource<PlanoResumo>("/api/owner/plano");
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [relatorio, setRelatorio] = useState<Relatorio | null>(null);
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);

  async function carregar(e?: Event) {
    e?.preventDefault();
    setErro("");
    setBusy(true);
    try {
      const qs = de && ate ? `?de=${de}&ate=${ate}` : "";
      setRelatorio(await api<Relatorio>("GET", `/api/owner/relatorio${qs}`));
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  const liberado = plano.data?.recursos.relatorios === true;

  return (
    <div class="shell">
      <ScreenHeader title="Noites" subtitle="Período, produtos e ticket" onBack={() => props.go({ id: "menu" })} />
      <AsyncBody loading={plano.loading} erro={plano.erro} onRetry={plano.retry}>
        {!liberado && (
          <div class="plano-card plano-bloqueado">
            <p class="heading" style={{ marginTop: 0 }}>Noites no plano pago</p>
            <p style={{ margin: "8px 0 0", lineHeight: 1.45 }}>
              No grátis a noite inteira continua no caixa do dia. O comparativo de noites, os produtos mais vendidos e o ticket médio entram no plano pago.
            </p>
            <button type="button" class="btn-primary" style={{ marginTop: 14 }} onClick={() => props.go({ id: "plano" })}>
              Ver o plano
            </button>
          </div>
        )}
        {liberado && (
          <>
            <form onSubmit={carregar}>
              <label class="label" for="de">De</label>
              <input id="de" class="field" type="date" value={de} onInput={(ev) => setDe((ev.target as HTMLInputElement).value)} />
              <label class="label" for="ate" style={{ marginTop: 12 }}>Até</label>
              <input id="ate" class="field" type="date" value={ate} onInput={(ev) => setAte((ev.target as HTMLInputElement).value)} />
              <button type="submit" class="btn-secondary" style={{ marginTop: 12 }} disabled={busy}>
                {busy ? "Buscando…" : "Ver o período"}
              </button>
            </form>
            {erro && <p class="form-erro" role="alert">{erro}</p>}
            {!relatorio && !erro && (
              <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={busy} onClick={() => carregar()}>
                Ver este mês
              </button>
            )}
            {relatorio && (
              <div style={{ marginTop: 18 }}>
                <p class="stat">{formatBRL(relatorio.ticket_medio)}</p>
                <p class="caption">Ticket médio · {relatorio.fechamentos} fechamentos · {formatBRL(relatorio.total)}</p>
                <h2 class="heading" style={{ marginTop: 18 }}>Noites</h2>
                {relatorio.noites.length === 0 ? <p class="caption">Nenhum fechamento neste período.</p> : (
                  <ul class="plain-list">
                    {relatorio.noites.map((noite) => (
                      <li key={noite.dia}>
                        <span>{noite.dia} · {noite.fechamentos}</span>
                        <span class="money">{formatBRL(noite.total)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <h2 class="heading" style={{ marginTop: 18 }}>Mais vendidos</h2>
                {relatorio.produtos.length === 0 ? <p class="caption">Sem itens neste período.</p> : (
                  <ul class="plain-list">
                    {relatorio.produtos.map((item) => (
                      <li key={item.nome}>
                        <span>{item.nome} · {item.quantidade}</span>
                        <span class="money">{formatBRL(item.total)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </AsyncBody>
    </div>
  );
}
