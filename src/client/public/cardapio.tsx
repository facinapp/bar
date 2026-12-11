/** Pedido público em 3 passos: cardápio, mesa/retirada, confirmação. */
import { useEffect, useState } from "preact/hooks";
import { api, mensagemErro, type Produto, type Categoria, type Mesa, type Loja } from "../api";
import { formatBRL, formatPhoneBR, isValidPhoneBR } from "../../shared/format";
import { LojaBloco, MarcaFacin } from "./loja-bloco";

type Cart = Record<number, number>;

function tenantFromPath(): string | undefined {
  const m = /^\/p\/([a-z0-9][a-z0-9_-]{0,63})/i.exec(window.location.pathname);
  return m?.[1];
}

export function Cardapio(props: { slug?: string } = {}) {
  const tenant = props.slug || tenantFromPath();
  const [passo, setPasso] = useState(1);
  const [loja, setLoja] = useState<Loja | null>(null);
  const [nomeLoja, setNomeLoja] = useState("");
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [mesas, setMesas] = useState<Mesa[]>([]);
  const [cart, setCart] = useState<Cart>({});
  const [tipo, setTipo] = useState<"mesa" | "retirada">("mesa");
  const [mesaNumero, setMesaNumero] = useState<number>(0);
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [obs, setObs] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState<{ identifier: string; total: number } | null>(null);
  const [enviando, setEnviando] = useState(false);

  const withTenant = (path: string) =>
    tenant ? `${path}${path.includes("?") ? "&" : "?"}tenant=${encodeURIComponent(tenant)}` : path;

  useEffect(() => {
    api<Loja>("GET", withTenant("/api/public/loja"), undefined, tenant)
      .then((d) => { setLoja(d); setNomeLoja(d.nome || ""); }).catch(() => {});
    api<{ produtos: Produto[]; categorias: Categoria[] }>("GET", withTenant("/api/public/cardapio"), undefined, tenant)
      .then((d) => { setProdutos(d.produtos); setCategorias(d.categorias); })
      .catch((e) => setErro(mensagemErro(e)));
    api<{ mesas: Mesa[] }>("GET", withTenant("/api/public/mesas"), undefined, tenant)
      .then((d) => setMesas(d.mesas)).catch(() => {});
  }, []);

  const itensCart = Object.entries(cart)
    .filter(([, qtd]) => qtd > 0)
    .map(([id, qtd]) => {
      const p = produtos.find((x) => x.id === Number(id))!;
      return { produto: p, quantidade: qtd, total: p.price * qtd };
    });
  const subtotal = itensCart.reduce((s, i) => s + i.total, 0);

  function add(id: number, delta: number) {
    setCart((prev) => {
      const next = { ...prev };
      const v = (next[id] ?? 0) + delta;
      if (v <= 0) delete next[id];
      else next[id] = v;
      return next;
    });
  }

  async function enviar() {
    setErro("");
    if (!isValidPhoneBR(telefone)) {
      setErro("Telefone com DDD obrigatório.");
      return;
    }
    if (nome.trim().length < 2) {
      setErro("Informe o nome.");
      return;
    }
    if (tipo === "mesa" && !mesaNumero) {
      setErro("Escolha a mesa.");
      return;
    }
    setEnviando(true);
    try {
      const res = await api<{ identifier: string; total: number }>(
        "POST",
        withTenant("/api/public/pedidos"),
        {
          nome: nome.trim(),
          telefone,
          tipo,
          mesa_numero: tipo === "mesa" ? mesaNumero : undefined,
          observacoes: obs,
          itens: itensCart.map((i) => ({ produto_id: i.produto.id, quantidade: i.quantidade })),
        },
        tenant,
      );
      setOk({ identifier: res.identifier, total: res.total });
      setPasso(4);
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setEnviando(false);
    }
  }

  if (ok || passo === 4) {
    return (
      <div class="shell">
        <p style={{ margin: 0, fontWeight: 700, color: "#12663D" }}>facin.app</p>
        <h1 class="title" style={{ marginTop: 16 }}>Pedido enviado</h1>
        <p style={{ color: "#4A4640" }}>
          {ok?.identifier} · {formatBRL(ok?.total ?? 0)}
        </p>
        <p class="caption">O bar já recebeu. Acompanhe no balcão ou na mesa.</p>
        <a href={tenant ? `/p/${tenant}` : "/"} class="btn-secondary" style={{ marginTop: 24 }}>
          Voltar ao cardápio
        </a>
        <MarcaFacin visivel={loja?.marca !== false} />
      </div>
    );
  }

  return (
    <div class="shell">
      <LojaBloco loja={loja ?? (nomeLoja ? { nome: nomeLoja } : null)} marca={loja?.marca !== false} />
      <p class="caption">Passo {passo} de 3</p>
      {erro && <p style={{ color: "#8B1D1D", marginTop: 12 }}>{erro}</p>}

      {passo === 1 && (
        <>
          {categorias.map((cat) => {
            const itens = produtos.filter((p) => p.categoria_id === cat.id);
            if (!itens.length) return null;
            return (
              <section key={cat.id} style={{ marginTop: 24 }}>
                <h2 class="heading">{cat.nome}</h2>
                {itens.map((p) => (
                  <div key={p.id} style={{
                    display: "flex", justifyContent: "space-between", alignItems: "center",
                    gap: 12, padding: "12px 0", borderBottom: "1px solid #D4CEC2",
                  }}>
                    <div style={{ flex: 1 }}>
                      <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
                      <p class="font-mono caption" style={{ margin: "4px 0 0" }}>{formatBRL(p.price)}</p>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <button type="button" class="btn-secondary" style={{ width: 48, height: 48 }}
                        onClick={() => add(p.id, -1)} aria-label="Menos">−</button>
                      <span class="font-mono" style={{ minWidth: 20, textAlign: "center" }}>{cart[p.id] ?? 0}</span>
                      <button type="button" class="btn-secondary" style={{ width: 48, height: 48 }}
                        onClick={() => add(p.id, 1)} aria-label="Mais">+</button>
                    </div>
                  </div>
                ))}
              </section>
            );
          })}
          <div style={{ marginTop: 24 }}>
            <p class="font-mono" style={{ fontWeight: 700, marginBottom: 12 }}>{formatBRL(subtotal)}</p>
            <button type="button" class="btn-primary" disabled={itensCart.length === 0}
              onClick={() => { setErro(""); setPasso(2); }}>
              Continuar
            </button>
          </div>
        </>
      )}

      {passo === 2 && (
        <>
          <h2 class="heading" style={{ marginTop: 24 }}>Onde entregar</h2>
          <div style={{ display: "grid", gap: 12, marginTop: 16 }}>
            <button type="button" class={tipo === "mesa" ? "btn-primary" : "btn-secondary"}
              onClick={() => setTipo("mesa")}>Na mesa</button>
            <button type="button" class={tipo === "retirada" ? "btn-primary" : "btn-secondary"}
              onClick={() => setTipo("retirada")}>Retirada no balcão</button>
          </div>
          {tipo === "mesa" && (
            <div style={{ marginTop: 20 }}>
              <label class="label" for="mesa">Mesa</label>
              <select id="mesa" class="field" value={mesaNumero || ""}
                onChange={(e) => setMesaNumero(Number((e.target as HTMLSelectElement).value))}>
                <option value="">Escolha a mesa</option>
                {mesas.map((m) => (
                  <option key={m.id} value={m.numero}>Mesa {m.numero}</option>
                ))}
              </select>
            </div>
          )}
          <div style={{ display: "grid", gap: 12, marginTop: 24 }}>
            <button type="button" class="btn-primary"
              onClick={() => {
                if (tipo === "mesa" && !mesaNumero) { setErro("Escolha a mesa."); return; }
                setErro(""); setPasso(3);
              }}>
              Continuar
            </button>
            <button type="button" class="btn-secondary" onClick={() => setPasso(1)}>Voltar</button>
          </div>
        </>
      )}

      {passo === 3 && (
        <>
          <h2 class="heading" style={{ marginTop: 24 }}>Confirmar pedido</h2>
          <ul style={{ paddingLeft: 18, margin: "12px 0" }}>
            {itensCart.map((i) => (
              <li key={i.produto.id}>{i.quantidade}x {i.produto.name} · {formatBRL(i.total)}</li>
            ))}
          </ul>
          <p class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(subtotal)}</p>
          <p class="caption">{tipo === "mesa" ? `Mesa ${mesaNumero}` : "Retirada no balcão"}</p>
          <div style={{ marginTop: 16 }}>
            <label class="label" for="nome">Nome</label>
            <input id="nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" for="tel">Telefone com DDD</label>
            <input id="tel" class="field" inputMode="tel" value={telefone}
              onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" for="obs">Observação (opcional)</label>
            <input id="obs" class="field" value={obs} onInput={(e) => setObs((e.target as HTMLInputElement).value)} />
          </div>
          <div style={{ display: "grid", gap: 12, marginTop: 24 }}>
            <button type="button" class="btn-primary" disabled={enviando} onClick={enviar}>
              {enviando ? "Enviando…" : "Enviar pedido"}
            </button>
            <button type="button" class="btn-secondary" onClick={() => setPasso(2)}>Voltar</button>
          </div>
        </>
      )}
      <MarcaFacin visivel={loja?.marca !== false} />
    </div>
  );
}
