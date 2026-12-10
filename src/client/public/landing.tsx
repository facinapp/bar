/** Página do bar: nome, cardápio com preço e o que mais existir (endereço, telefone, horário). */
import { mensagemErro, type Categoria, type Loja, type Produto } from "../api";
import { formatBRL } from "../../shared/format";
import { useResource } from "../use-resource";
import { AsyncBody } from "../components/ui/async-body";
import { LojaBloco } from "./loja-bloco";

export function Landing() {
  const loja = useResource<Loja>("/api/public/loja");
  const cardapio = useResource<{ produtos: Produto[]; categorias: Categoria[] }>("/api/public/cardapio");
  const produtos = cardapio.data?.produtos ?? [];
  const categorias = cardapio.data?.categorias ?? [];
  const erro = loja.erro && cardapio.erro ? mensagemErro(cardapio.erro) : cardapio.erro;

  return (
    <div class="shell" style={{ background: "linear-gradient(180deg, #E3F1EA 0%, #F4F1EA 220px)" }}>
      <LojaBloco loja={loja.data} />
      <a href="/pedir" class="btn-primary" style={{ margin: "18px 0" }}>
        Fazer um pedido
      </a>
      <AsyncBody
        loading={cardapio.loading}
        erro={erro}
        onRetry={() => { loja.retry(); cardapio.retry(); }}
        empty={!cardapio.loading && !erro && produtos.length === 0}
        emptyTitle="Cardápio em preparação"
        emptyText="Os pratos e as bebidas aparecem aqui assim que o bar publicar."
      >
        {categorias.map((cat) => {
          const itens = produtos.filter((p) => p.categoria_id === cat.id);
          if (!itens.length) return null;
          return (
            <section key={cat.id} style={{ marginTop: 22 }}>
              <h2 class="heading" style={{ margin: "0 0 4px" }}>{cat.nome}</h2>
              {itens.map((produto) => (
                <div key={produto.id} class="menu-line">
                  <div>
                    <p class="row-title" style={{ margin: 0 }}>{produto.name}</p>
                    {produto.description ? <p class="caption" style={{ margin: "4px 0 0" }}>{produto.description}</p> : null}
                  </div>
                  <p class="money">{formatBRL(produto.price)}</p>
                </div>
              ))}
            </section>
          );
        })}
      </AsyncBody>
      <footer class="site-foot">
        <p style={{ margin: 0 }}>Cardápio, mesas e comandas no celular.</p>
        <p style={{ margin: "8px 0 0" }}>
          <a href="/privacidade">Política de Privacidade</a>
          {" · "}
          <a href="/painel">Entrar</a>
        </p>
      </footer>
    </div>
  );
}
