import { useState } from "preact/hooks";
import { formatBRL } from "../../shared/format";
import { api, mensagemErro, type Produto } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function BalcaoView(props: { go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ produtos: Produto[] }>("/api/owner/produtos");
  const produtos = (data?.produtos ?? []).filter((p) => p.ativo !== 0);
  const [cart, setCart] = useState<Record<number, number>>({});
  const [pagamento, setPagamento] = useState("dinheiro");
  const [falha, setFalha] = useState("");
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);
  const total = produtos.reduce((sum, p) => sum + p.price * (cart[p.id] ?? 0), 0);

  function add(id: number, delta: number) {
    setCart((prev) => {
      const next = { ...prev, [id]: Math.max(0, (prev[id] ?? 0) + delta) };
      if (next[id] === 0) delete next[id];
      return next;
    });
  }

  async function fechar() {
    const itens = Object.entries(cart).filter(([, q]) => q > 0).map(([id, q]) => ({ produto_id: Number(id), quantidade: q }));
    if (!itens.length) { setFalha("Escolha os produtos."); return; }
    setFalha("");
    setOk("");
    setBusy(true);
    try {
      await api("POST", "/api/owner/vendas/balcao", { itens, forma_pagamento: pagamento });
      setCart({});
      setOk("Venda fechada e lançada no caixa.");
      retry();
    } catch (err) {
      setFalha(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="shell">
      <ScreenHeader title="Balcão" subtitle="Venda sem mesa" onBack={() => props.go({ id: "menu" })} />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && produtos.length === 0}
        emptyTitle="Nada à venda"
        emptyText="Cadastre um produto no cardápio para vender no balcão."
        emptyAction="Ir ao cardápio"
        onEmpty={() => props.go({ id: "cardapio" })}
      >
        {produtos.map((produto) => (
          <div key={produto.id} class="qty-row">
            <span>
              <span class="row-title">{produto.name}</span>
              <span class="caption row-meta">{formatBRL(produto.price)}</span>
            </span>
            <span class="qty">
              <button type="button" class="icon-btn" aria-label="Menos" onClick={() => add(produto.id, -1)}>−</button>
              <span class="money">{cart[produto.id] ?? 0}</span>
              <button type="button" class="icon-btn" aria-label="Mais" onClick={() => add(produto.id, 1)}>+</button>
            </span>
          </div>
        ))}
        <label class="label" for="pag" style={{ marginTop: 18 }}>Pagamento</label>
        <select id="pag" class="field" value={pagamento} onChange={(e) => setPagamento((e.target as HTMLSelectElement).value)}>
          <option value="dinheiro">Dinheiro</option>
          <option value="pix">Pix</option>
          <option value="cartao">Cartão</option>
        </select>
        <p class="money money-lg" style={{ marginTop: 14 }}>{formatBRL(total)}</p>
        {falha && <p class="form-erro" role="alert">{falha}</p>}
        {ok && <p class="form-ok">{ok}</p>}
        <button type="button" class="btn-primary" disabled={busy || total <= 0} onClick={fechar}>
          {busy ? "Fechando…" : "Fechar venda"}
        </button>
      </AsyncBody>
    </div>
  );
}
