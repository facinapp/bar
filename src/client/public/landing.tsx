/** Landing do bar — cardápio e entrada do pedido. */
import { useEffect, useState } from "preact/hooks";
import { api, type Produto, type Categoria } from "../api";
import { formatBRL } from "../../shared/format";

export function Landing() {
  const [nome, setNome] = useState("Bar Piloto");
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [erro, setErro] = useState("");

  useEffect(() => {
    api<{ nome: string }>("GET", "/api/public/loja")
      .then((d) => setNome(d.nome || "Bar Piloto"))
      .catch(() => {});
    api<{ produtos: Produto[]; categorias: Categoria[] }>("GET", "/api/public/cardapio")
      .then((d) => {
        setProdutos(d.produtos);
        setCategorias(d.categorias);
      })
      .catch((e) => setErro(e.message));
  }, []);

  return (
    <div class="shell" style={{ background: "linear-gradient(180deg, #E3F1EA 0%, #F4F1EA 220px)" }}>
      <header style={{ padding: "24px 0 8px" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 28, color: "#12663D", letterSpacing: "-0.02em" }}>facin.app</p>
        <h1 class="display" style={{ margin: "12px 0 8px" }}>{nome}</h1>
        <p style={{ margin: 0, color: "#4A4640", fontSize: 16 }}>
          Cardápio no celular. Escolha os itens, diga a mesa e mande o pedido.
        </p>
      </header>

      <a href="/pedir" class="btn-primary" style={{ margin: "20px 0" }}>
        Fazer um pedido
      </a>

      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}

      {categorias.map((cat) => {
        const itens = produtos.filter((p) => p.categoria_id === cat.id);
        if (itens.length === 0) return null;
        return (
          <section key={cat.id} style={{ marginTop: 28 }}>
            <h2 class="heading" style={{ margin: "0 0 12px" }}>{cat.nome}</h2>
            {itens.map((p) => (
              <div key={p.id} style={{
                display: "flex", justifyContent: "space-between", gap: 12,
                padding: "14px 0", borderBottom: "1px solid #D4CEC2",
              }}>
                <div>
                  <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
                  {p.description && (
                    <p class="caption" style={{ margin: "4px 0 0" }}>{p.description}</p>
                  )}
                </div>
                <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>
                  {formatBRL(p.price)}
                </p>
              </div>
            ))}
          </section>
        );
      })}

      <footer style={{ marginTop: 40, paddingTop: 16, borderTop: "1px solid #D4CEC2", color: "#57534C", fontSize: 14 }}>
        <p style={{ margin: 0 }}>bar.facin.app é a plataforma de vendas e comandas para bares e restaurantes.</p>
        <p style={{ margin: "8px 0 0" }}>
          <a href="/privacidade" style={{ color: "#12663D" }}>Política de Privacidade</a>
          {" · "}
          <a href="/painel" style={{ color: "#12663D" }}>Painel do dono</a>
        </p>
      </footer>
    </div>
  );
}
