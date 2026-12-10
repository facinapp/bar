import { useState } from "preact/hooks";
import { formatBRL } from "../../shared/format";
import { api, mensagemErro, type CaixaDia } from "../api";
import { statusLabel } from "../labels";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { Card } from "./ui/card";
import { ScreenHeader } from "./ui/screen";

export function CaixaView(props: { go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<CaixaDia>("/api/owner/caixa");
  const [tipo, setTipo] = useState<"entrada" | "saida">("entrada");
  const [forma, setForma] = useState("dinheiro");
  const [valor, setValor] = useState("");
  const [descricao, setDescricao] = useState("");
  const [falha, setFalha] = useState("");
  const [busy, setBusy] = useState(false);
  const movimentos = data?.movimentos ?? [];
  const vazio = !loading && !erro && movimentos.length === 0;

  async function lancar(e: Event) {
    e.preventDefault();
    setFalha("");
    setBusy(true);
    try {
      await api("POST", "/api/owner/caixa/movimentos", {
        tipo,
        forma_pagamento: tipo === "entrada" ? forma : "",
        valor: Number(valor.replace(",", ".")),
        descricao,
      });
      setValor("");
      setDescricao("");
      retry();
    } catch (err) {
      setFalha(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  async function fecharDia() {
    setFalha("");
    setBusy(true);
    try {
      await api("POST", "/api/owner/caixa/fechar", {});
      retry();
    } catch (err) {
      setFalha(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="shell">
      <ScreenHeader title="Caixa" subtitle={data ? `${data.data} · ${statusLabel(data.status)}` : "O dia"} onBack={() => props.go({ id: "menu" })} />
      <AsyncBody loading={loading} erro={erro} onRetry={retry}>
        {data && (
          <>
            <Card>
              <p class="caption">Saldo</p>
              <p class="stat">{formatBRL(data.saldo)}</p>
              <p class="caption" style={{ marginTop: 8 }}>
                Entradas {formatBRL(data.total_entradas)} · Saídas {formatBRL(data.total_saidas)}
              </p>
              <p class="caption">
                Pix {formatBRL(data.por_forma.pix)} · Dinheiro {formatBRL(data.por_forma.dinheiro)} · Cartão {formatBRL(data.por_forma.cartao)}
              </p>
            </Card>
            <h2 class="heading" style={{ marginTop: 22 }}>Movimentos</h2>
            {vazio ? (
              <p class="caption" style={{ marginTop: 8 }}>Nada entrou nem saiu hoje. Lance o troco ou uma despesa aqui embaixo.</p>
            ) : (
              <ul class="plain-list">
                {movimentos.map((mov) => (
                  <li key={mov.id}>
                    <span>{mov.tipo === "saida" ? "Saída" : mov.tipo === "entrada" ? "Entrada" : "Venda"}{mov.descricao ? ` · ${mov.descricao}` : ""}</span>
                    <span class="money">{mov.tipo === "saida" ? "−" : ""}{formatBRL(mov.valor)}</span>
                  </li>
                ))}
              </ul>
            )}
            {data.status !== "fechado" && (
              <form onSubmit={lancar} style={{ marginTop: 18 }}>
                <h2 class="heading">Lançar</h2>
                <div class="segment" style={{ marginTop: 12 }}>
                  <button type="button" class={tipo === "entrada" ? "on" : ""} onClick={() => setTipo("entrada")}>Entrada</button>
                  <button type="button" class={tipo === "saida" ? "on" : ""} onClick={() => setTipo("saida")}>Saída</button>
                </div>
                {tipo === "entrada" && (
                  <>
                    <label class="label" for="forma" style={{ marginTop: 12 }}>Forma</label>
                    <select id="forma" class="field" value={forma} onChange={(e) => setForma((e.target as HTMLSelectElement).value)}>
                      <option value="dinheiro">Dinheiro</option>
                      <option value="pix">Pix</option>
                      <option value="cartao">Cartão</option>
                    </select>
                  </>
                )}
                <label class="label" for="valor" style={{ marginTop: 12 }}>Valor</label>
                <input id="valor" class="field" inputMode="decimal" value={valor} onInput={(e) => setValor((e.target as HTMLInputElement).value)} />
                <label class="label" for="desc" style={{ marginTop: 12 }}>Descrição</label>
                <input id="desc" class="field" value={descricao} onInput={(e) => setDescricao((e.target as HTMLInputElement).value)} />
                <button type="submit" class="btn-secondary" style={{ marginTop: 12 }} disabled={busy}>Lançar no caixa</button>
              </form>
            )}
            {falha && <p class="form-erro" role="alert">{falha}</p>}
            {data.status !== "fechado" && (
              <button type="button" class="btn-primary" style={{ marginTop: 18 }} disabled={busy} onClick={fecharDia}>
                Fechar o dia
              </button>
            )}
          </>
        )}
      </AsyncBody>
    </div>
  );
}
