import { useState } from "preact/hooks";
import { formatBRL } from "../../shared/format";
import { api, mensagemErro, type Comanda, type LinhaItem, type Produto } from "../api";
import { ondePedido, statusLabel } from "../labels";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function ComandaDetail(props: { comandaId: number; go: (screen: Screen) => void }) {
  const detalhe = useResource<{ comanda: Comanda; itens: LinhaItem[] }>(`/api/owner/comandas/${props.comandaId}`);
  const produtos = useResource<{ produtos: Produto[] }>("/api/owner/produtos");
  const [produtoId, setProdutoId] = useState(0);
  const [qtd, setQtd] = useState(1);
  const [erro, setErro] = useState("");
  const [pix, setPix] = useState<{ total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const comanda = detalhe.data?.comanda;
  const aberta = comanda?.status === "aberta";

  async function lancar(e: Event) {
    e.preventDefault();
    if (!produtoId) { setErro("Escolha o produto."); return; }
    setErro("");
    setBusy(true);
    try {
      await api("POST", `/api/owner/comandas/${props.comandaId}/itens`, {
        itens: [{ produto_id: produtoId, quantidade: qtd }],
      });
      setQtd(1);
      detalhe.retry();
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  async function fechar(forma: string, pixConfirmado?: boolean) {
    setErro("");
    setBusy(true);
    try {
      const res = await api<{ precisa_confirmacao_pix?: boolean; total?: number }>(
        "POST",
        `/api/owner/comandas/${props.comandaId}/fechar`,
        { forma_pagamento: forma, pix_confirmado: pixConfirmado },
      );
      if (res.precisa_confirmacao_pix) {
        setPix({ total: res.total ?? comanda?.total ?? 0 });
        return;
      }
      setPix(null);
      detalhe.retry();
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="shell">
      <ScreenHeader
        title={comanda?.identifier || "Comanda"}
        subtitle={comanda ? `${ondePedido("mesa", comanda.mesa_numero)} · ${statusLabel(comanda.status)}` : "Conta da mesa"}
        onBack={() => props.go({ id: "comandas" })}
      />
      <AsyncBody loading={detalhe.loading} erro={detalhe.erro} onRetry={detalhe.retry}>
        {comanda && (
          <>
            <p class="money money-lg">{formatBRL(comanda.total)}</p>
            <p class="caption">
              Subtotal {formatBRL(comanda.subtotal)}
              {comanda.taxa_servico > 0 ? ` · Taxa ${formatBRL(comanda.taxa_servico)}` : ""}
              {comanda.cliente_name ? ` · ${comanda.cliente_name}` : ""}
            </p>
            <h2 class="heading" style={{ marginTop: 22 }}>Itens</h2>
            {(detalhe.data?.itens ?? []).length === 0 ? (
              <p class="caption" style={{ marginTop: 8 }}>Nenhum item lançado ainda.</p>
            ) : (
              <ul class="plain-list">
                {(detalhe.data?.itens ?? []).map((item) => (
                  <li key={item.id}>
                    <span>{item.quantidade}× {item.nome}</span>
                    <span class="money">{formatBRL(item.preco_unitario * item.quantidade)}</span>
                  </li>
                ))}
              </ul>
            )}
            {aberta && (
              <form onSubmit={lancar} style={{ marginTop: 18 }}>
                <label class="label" for="item">Lançar item</label>
                <select id="item" class="field" value={produtoId || ""} onChange={(e) => setProdutoId(Number((e.target as HTMLSelectElement).value))}>
                  <option value="">Escolha o produto</option>
                  {(produtos.data?.produtos ?? []).filter((p) => p.ativo !== 0).map((p) => (
                    <option key={p.id} value={p.id}>{p.name} · {formatBRL(p.price)}</option>
                  ))}
                </select>
                <label class="label" for="qtd" style={{ marginTop: 12 }}>Quantidade</label>
                <input id="qtd" class="field" type="number" min={1} value={qtd} onInput={(e) => setQtd(Math.max(1, Number((e.target as HTMLInputElement).value)))} />
                <button type="submit" class="btn-secondary" style={{ marginTop: 12 }} disabled={busy}>Lançar na comanda</button>
              </form>
            )}
            {erro && <p class="form-erro" role="alert">{erro}</p>}
            {pix && (
              <div class="card" style={{ marginTop: 16, background: "#FBF0D9" }}>
                <p style={{ margin: 0, fontWeight: 600 }}>Confirme o Pix de {formatBRL(pix.total)}</p>
                <p class="caption" style={{ marginTop: 6 }}>A conta só fecha depois que o valor cair.</p>
                <button type="button" class="btn-primary" style={{ marginTop: 12 }} disabled={busy} onClick={() => fechar("pix", true)}>
                  O Pix caiu
                </button>
              </div>
            )}
            {aberta && !pix && (
              <div class="pay-grid">
                <button type="button" class="btn-secondary" disabled={busy} onClick={() => fechar("pix")}>Pix</button>
                <button type="button" class="btn-secondary" disabled={busy} onClick={() => fechar("dinheiro")}>Dinheiro</button>
                <button type="button" class="btn-secondary" disabled={busy} onClick={() => fechar("cartao")}>Cartão</button>
              </div>
            )}
          </>
        )}
      </AsyncBody>
    </div>
  );
}
