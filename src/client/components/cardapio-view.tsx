import { formatBRL } from "../../shared/format";
import type { Categoria, Produto } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function CardapioView(props: { go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ produtos: Produto[]; categorias: Categoria[] }>("/api/owner/produtos");
  const produtos = data?.produtos ?? [];
  const categorias = data?.categorias ?? [];
  return (
    <div class="shell">
      <ScreenHeader
        title="Cardápio"
        subtitle="O que o bar vende"
        onBack={() => props.go({ id: "menu" })}
        action={<button type="button" class="text-action" onClick={() => props.go({ id: "produto", produtoId: null })}>Novo</button>}
      />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && produtos.length === 0}
        emptyTitle="Cardápio vazio"
        emptyText="Cadastre o primeiro produto com nome e preço. Ele aparece para quem pede no celular."
        emptyAction="Cadastrar produto"
        onEmpty={() => props.go({ id: "produto", produtoId: null })}
      >
        {categorias.map((cat) => {
          const itens = produtos.filter((p) => p.categoria_id === cat.id);
          if (!itens.length) return null;
          return (
            <section key={cat.id} style={{ marginTop: 8 }}>
              <h2 class="heading">{cat.nome}</h2>
              {itens.map((produto) => (
                <button key={produto.id} type="button" class="list-row" onClick={() => props.go({ id: "produto", produtoId: produto.id })}>
                  <span style={{ flex: 1, textAlign: "left" }}>
                    <span class="row-title">{produto.name}</span>
                    <span class="caption row-meta">{produto.ativo === 0 ? "Fora do cardápio" : `Estoque ${produto.stock}`}</span>
                  </span>
                  <span class="money">{formatBRL(produto.price)}</span>
                </button>
              ))}
            </section>
          );
        })}
        {produtos.some((p) => !categorias.some((c) => c.id === p.categoria_id)) && (
          <section style={{ marginTop: 8 }}>
            <h2 class="heading">Sem categoria</h2>
            {produtos.filter((p) => !categorias.some((c) => c.id === p.categoria_id)).map((produto) => (
              <button key={produto.id} type="button" class="list-row" onClick={() => props.go({ id: "produto", produtoId: produto.id })}>
                <span class="row-title" style={{ flex: 1, textAlign: "left" }}>{produto.name}</span>
                <span class="money">{formatBRL(produto.price)}</span>
              </button>
            ))}
          </section>
        )}
      </AsyncBody>
    </div>
  );
}
