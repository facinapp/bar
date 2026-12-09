/** Painel do dono — hoje, comandas, pedidos, produtos, caixa e configs. */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken, type Pedido, type Comanda, type Produto, type Mesa, type Cliente, type FilaItem } from "./api";
import { LoginView } from "./components/login-view";
import { formatBRL, formatPhoneBR } from "../shared/format";

type Tab = "hoje" | "comandas" | "pedidos" | "mais";

const STATUS_LABEL: Record<string, string> = {
  recebido: "Recebido",
  em_preparo: "Em preparo",
  pronto: "Pronto",
  entregue: "Entregue",
  cancelado: "Cancelado",
  aberta: "Aberta",
  fechada: "Fechada",
  livre: "Livre",
  ocupada: "Ocupada",
};

export function App() {
  const [ready, setReady] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [hasPin, setHasPin] = useState(false);
  const [tab, setTab] = useState<Tab>("hoje");
  const [shopName, setShopName] = useState("Bar Piloto");
  const [resumo, setResumo] = useState<Record<string, any> | null>(null);
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [comandas, setComandas] = useState<Comanda[]>([]);
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [mesas, setMesas] = useState<Mesa[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [caixa, setCaixa] = useState<Record<string, any> | null>(null);
  const [settings, setSettings] = useState<Record<string, any> | null>(null);
  const [maisView, setMaisView] = useState<"menu" | "produtos" | "mesas" | "clientes" | "caixa" | "config" | "balcao" | "whatsapp" | "retorno">("menu");
  const [erro, setErro] = useState("");
  const [balcaoCart, setBalcaoCart] = useState<Record<number, number>>({});
  const [balcaoPagamento, setBalcaoPagamento] = useState("dinheiro");
  const [msgTitulo, setMsgTitulo] = useState("");
  const [msgTexto, setMsgTexto] = useState("");

  async function bootstrap() {
    setErro("");
    try {
      const status = await api<{ hasPin: boolean }>("GET", "/api/owner/status");
      setHasPin(status.hasPin);
      if (status.hasPin && !getToken()) {
        setNeedsLogin(true);
        setReady(true);
        return;
      }
      setNeedsLogin(false);
      await loadAll();
      setReady(true);
    } catch (e) {
      setErro((e as Error).message);
      setReady(true);
    }
  }

  async function loadAll() {
    const r = await api<Record<string, any>>("GET", "/api/owner/resumo");
    setResumo(r);
    setShopName(r.shopName || "Bar Piloto");
    const p = await api<{ pedidos: Pedido[] }>("GET", "/api/owner/pedidos");
    setPedidos(p.pedidos);
    const c = await api<{ comandas: Comanda[] }>("GET", "/api/owner/comandas?status=aberta");
    setComandas(c.comandas);
  }

  useEffect(() => { bootstrap(); }, []);

  async function loadMais(view: typeof maisView) {
    setMaisView(view);
    setErro("");
    try {
      if (view === "produtos") {
        const d = await api<{ produtos: Produto[] }>("GET", "/api/owner/produtos");
        setProdutos(d.produtos);
      } else if (view === "mesas") {
        const d = await api<{ mesas: Mesa[] }>("GET", "/api/owner/mesas");
        setMesas(d.mesas);
      } else if (view === "clientes") {
        const d = await api<{ clientes: Cliente[] }>("GET", "/api/owner/clientes");
        setClientes(d.clientes);
      } else if (view === "caixa") {
        setCaixa(await api("GET", "/api/owner/caixa"));
      } else if (view === "config") {
        setSettings(await api("GET", "/api/settings"));
      } else if (view === "balcao") {
        const d = await api<{ produtos: Produto[] }>("GET", "/api/owner/produtos");
        setProdutos(d.produtos.filter((p) => p.ativo !== 0));
      } else if (view === "whatsapp") {
        const d = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
        setFila(d.fila.filter((f) => f.status === "pendente"));
      } else if (view === "retorno") {
        const d = await api<{ lista: any[] }>("GET", "/api/owner/clientes/retorno");
        setClientes(d.lista as any);
      }
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function avancarPedido(id: number, status: string) {
    try {
      await api("POST", `/api/owner/pedidos/${id}/status`, { status });
      await loadAll();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function fecharComanda(id: number, forma: string) {
    try {
      const res = await api<any>("POST", `/api/owner/comandas/${id}/fechar`, {
        forma_pagamento: forma,
        pix_confirmado: forma === "pix" ? true : undefined,
      });
      if (res.precisa_confirmacao_pix) {
        const ok = confirm(
          `Total ${formatBRL(res.total)}. Confirme que o Pix caiu na conta para fechar.`,
        );
        if (!ok) return;
        await api("POST", `/api/owner/comandas/${id}/fechar`, {
          forma_pagamento: "pix",
          pix_confirmado: true,
        });
      }
      await loadAll();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function abrirComandaNaMesa(mesaId: number) {
    try {
      await api("POST", "/api/owner/comandas", { mesa_id: mesaId });
      await loadMais("mesas");
      await loadAll();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function venderBalcao() {
    const itens = Object.entries(balcaoCart)
      .filter(([, q]) => q > 0)
      .map(([id, q]) => ({ produto_id: Number(id), quantidade: q }));
    if (!itens.length) { setErro("Escolha os produtos."); return; }
    try {
      await api("POST", "/api/owner/vendas/balcao", {
        itens, forma_pagamento: balcaoPagamento,
      });
      setBalcaoCart({});
      setErro("");
      alert("Venda fechada.");
      await loadAll();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function salvarConfig() {
    if (!settings) return;
    try {
      await api("PUT", "/api/settings", settings);
      setErro("");
      alert("Configurações salvas.");
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function enviarMensagem() {
    try {
      await api("POST", "/api/mensagens", { titulo: msgTitulo, mensagem: msgTexto });
      setMsgTitulo("");
      setMsgTexto("");
      alert("Mensagens prontas na lista.");
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (!ready) {
    return <div class="shell"><p class="caption">Carregando…</p></div>;
  }

  if (needsLogin) {
    return (
      <LoginView
        hasPin={hasPin}
        onDone={() => { setNeedsLogin(false); bootstrap(); }}
      />
    );
  }

  return (
    <div style={{ minHeight: "100dvh", display: "flex", flexDirection: "column" }}>
      <div class="shell" style={{ flex: 1, paddingBottom: 88 }}>
        <header style={{ marginBottom: 20 }}>
          <p style={{ margin: 0, fontWeight: 700, color: "#12663D" }}>facin.app</p>
          <h1 class="title" style={{ margin: "8px 0 0" }}>{shopName}</h1>
        </header>
        {erro && <p style={{ color: "#8B1D1D", marginBottom: 12 }}>{erro}</p>}

        {tab === "hoje" && resumo && (
          <section>
            <h2 class="heading">Hoje</h2>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 12 }}>
              <div class="card">
                <p class="caption">Pedidos abertos</p>
                <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 700 }}>{resumo.pedidos_abertos}</p>
              </div>
              <div class="card">
                <p class="caption">Comandas abertas</p>
                <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 700 }}>{resumo.comandas_abertas}</p>
              </div>
              <div class="card" style={{ gridColumn: "1 / -1" }}>
                <p class="caption">Caixa do dia</p>
                <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 700 }}>{formatBRL(resumo.caixa_saldo)}</p>
                <p class="caption" style={{ marginTop: 8 }}>
                  Pix {formatBRL(resumo.caixa_por_forma?.pix ?? 0)} · Dinheiro {formatBRL(resumo.caixa_por_forma?.dinheiro ?? 0)} · Cartão {formatBRL(resumo.caixa_por_forma?.cartao ?? 0)}
                </p>
              </div>
            </div>
            {(resumo.estoque_baixo?.length ?? 0) > 0 && (
              <div style={{ marginTop: 20 }}>
                <h3 class="heading">Estoque baixo</h3>
                {resumo.estoque_baixo.map((p: any) => (
                  <p key={p.id} class="status-warn" style={{ display: "inline-block", margin: "8px 8px 0 0" }}>
                    {p.name}: {p.stock}
                  </p>
                ))}
              </div>
            )}
            {!hasPin && (
              <div class="card" style={{ marginTop: 20, background: "#E3F1EA", border: "none" }}>
                <p style={{ margin: 0, fontWeight: 600 }}>Modo piloto aberto</p>
                <p class="caption" style={{ margin: "6px 0 0" }}>Crie um PIN em Configurações quando for usar de verdade.</p>
                <button type="button" class="btn-secondary" style={{ marginTop: 12 }}
                  onClick={async () => {
                    const status = await api<{ hasPin: boolean }>("GET", "/api/owner/status");
                    setHasPin(status.hasPin);
                    setNeedsLogin(true);
                  }}>
                  Criar PIN
                </button>
              </div>
            )}
          </section>
        )}

        {tab === "comandas" && (
          <section>
            <h2 class="heading">Comandas abertas</h2>
            {comandas.length === 0 && <p class="caption" style={{ marginTop: 12 }}>Nenhuma comanda aberta.</p>}
            {comandas.map((co) => (
              <div key={co.id} class="card" style={{ marginTop: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <div>
                    <p style={{ margin: 0, fontWeight: 600 }}>{co.identifier}</p>
                    <p class="caption" style={{ margin: "4px 0 0" }}>
                      Mesa {co.mesa_numero ?? "—"} · {STATUS_LABEL[co.status] || co.status}
                    </p>
                  </div>
                  <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(co.total)}</p>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 12 }}>
                  <button type="button" class="btn-secondary" style={{ height: 48, fontSize: 13 }}
                    onClick={() => fecharComanda(co.id, "pix")}>Pix</button>
                  <button type="button" class="btn-secondary" style={{ height: 48, fontSize: 13 }}
                    onClick={() => fecharComanda(co.id, "dinheiro")}>Dinheiro</button>
                  <button type="button" class="btn-secondary" style={{ height: 48, fontSize: 13 }}
                    onClick={() => fecharComanda(co.id, "cartao")}>Cartão</button>
                </div>
              </div>
            ))}
          </section>
        )}

        {tab === "pedidos" && (
          <section>
            <h2 class="heading">Pedidos</h2>
            {pedidos.filter((p) => p.status !== "entregue" && p.status !== "cancelado").map((p) => (
              <div key={p.id} class="card" style={{ marginTop: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <div>
                    <p style={{ margin: 0, fontWeight: 600 }}>{p.identifier}</p>
                    <p class="caption" style={{ margin: "4px 0 0" }}>
                      {p.cliente_name || "Sem cliente"} · {p.tipo === "retirada" ? "Retirada" : p.tipo === "balcao" ? "Balcão" : `Mesa ${p.mesa_numero ?? "—"}`}
                    </p>
                    <span class={p.status === "pronto" ? "status-ok" : "status-warn"} style={{ display: "inline-block", marginTop: 8 }}>
                      {STATUS_LABEL[p.status] || p.status}
                    </span>
                  </div>
                  <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(p.total)}</p>
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                  {p.status === "recebido" && (
                    <button type="button" class="btn-secondary" style={{ height: 48, width: "auto", padding: "0 14px" }}
                      onClick={() => avancarPedido(p.id, "em_preparo")}>Em preparo</button>
                  )}
                  {p.status === "em_preparo" && (
                    <button type="button" class="btn-secondary" style={{ height: 48, width: "auto", padding: "0 14px" }}
                      onClick={() => avancarPedido(p.id, "pronto")}>Pronto</button>
                  )}
                  {p.status === "pronto" && (
                    <button type="button" class="btn-primary" style={{ height: 48, width: "auto", padding: "0 14px" }}
                      onClick={() => avancarPedido(p.id, "entregue")}>Entregue</button>
                  )}
                  {["recebido", "em_preparo", "pronto"].includes(p.status) && (
                    <button type="button" class="btn-secondary" style={{ height: 48, width: "auto", padding: "0 14px" }}
                      onClick={() => avancarPedido(p.id, "cancelado")}>Cancelar</button>
                  )}
                </div>
              </div>
            ))}
          </section>
        )}

        {tab === "mais" && (
          <section>
            {maisView === "menu" && (
              <>
                <h2 class="heading">Mais</h2>
                <div style={{ display: "grid", gap: 10, marginTop: 16 }}>
                  {[
                    ["balcao", "Venda no balcão"],
                    ["produtos", "Produtos"],
                    ["mesas", "Mesas"],
                    ["clientes", "Clientes"],
                    ["caixa", "Caixa do dia"],
                    ["whatsapp", "WhatsApp"],
                    ["retorno", "Hora de voltar"],
                    ["config", "Configurações"],
                  ].map(([id, label]) => (
                    <button key={id} type="button" class="btn-secondary"
                      onClick={() => loadMais(id as any)}>{label}</button>
                  ))}
                  <button type="button" class="btn-secondary" onClick={() => {
                    setToken(null);
                    setNeedsLogin(hasPin);
                    if (!hasPin) window.location.href = "/";
                    else bootstrap();
                  }}>Sair</button>
                </div>
              </>
            )}

            {maisView === "produtos" && (
              <>
                <button type="button" class="btn-secondary" style={{ marginBottom: 16 }} onClick={() => setMaisView("menu")}>Voltar</button>
                <h2 class="heading">Produtos</h2>
                {produtos.map((p) => (
                  <div key={p.id} style={{ display: "flex", justifyContent: "space-between", padding: "12px 0", borderBottom: "1px solid #D4CEC2" }}>
                    <div>
                      <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
                      <p class="caption" style={{ margin: "4px 0 0" }}>Estoque {p.stock}</p>
                    </div>
                    <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(p.price)}</p>
                  </div>
                ))}
              </>
            )}

            {maisView === "mesas" && (
              <>
                <button type="button" class="btn-secondary" style={{ marginBottom: 16 }} onClick={() => setMaisView("menu")}>Voltar</button>
                <h2 class="heading">Mesas</h2>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 12 }}>
                  {mesas.map((m) => (
                    <button key={m.id} type="button" class="card" style={{ textAlign: "left", cursor: "pointer", border: m.status === "ocupada" ? "1px solid #D6A146" : undefined }}
                      onClick={() => m.status === "livre" && abrirComandaNaMesa(m.id)}>
                      <p style={{ margin: 0, fontWeight: 600 }}>Mesa {m.numero}</p>
                      <p class="caption" style={{ margin: "4px 0 0" }}>{STATUS_LABEL[m.status] || m.status}</p>
                      {m.comanda_total != null && (
                        <p class="font-mono" style={{ margin: "6px 0 0", fontWeight: 700 }}>{formatBRL(m.comanda_total)}</p>
                      )}
                    </button>
                  ))}
                </div>
              </>
            )}

            {maisView === "clientes" && (
              <>
                <button type="button" class="btn-secondary" style={{ marginBottom: 16 }} onClick={() => setMaisView("menu")}>Voltar</button>
                <h2 class="heading">Clientes</h2>
                {clientes.map((cl) => (
                  <div key={cl.id} style={{ padding: "12px 0", borderBottom: "1px solid #D4CEC2" }}>
                    <p style={{ margin: 0, fontWeight: 600 }}>{cl.name}</p>
                    <p class="caption" style={{ margin: "4px 0 0" }}>{formatPhoneBR(cl.phone)}</p>
                  </div>
                ))}
              </>
            )}

            {maisView === "caixa" && caixa && (
              <>
                <button type="button" class="btn-secondary" style={{ marginBottom: 16 }} onClick={() => setMaisView("menu")}>Voltar</button>
                <h2 class="heading">Caixa do dia</h2>
                <p class="caption">{caixa.data} · {caixa.status === "fechado" ? "Fechado" : "Aberto"}</p>
                <p class="font-mono" style={{ fontSize: 28, fontWeight: 700, margin: "12px 0" }}>{formatBRL(caixa.saldo)}</p>
                <p class="caption">Pix {formatBRL(caixa.por_forma.pix)} · Dinheiro {formatBRL(caixa.por_forma.dinheiro)} · Cartão {formatBRL(caixa.por_forma.cartao)}</p>
                <p class="caption" style={{ marginTop: 8 }}>Entradas {formatBRL(caixa.total_entradas)} · Saídas {formatBRL(caixa.total_saidas)}</p>
                {caixa.status !== "fechado" && (
                  <button type="button" class="btn-primary" style={{ marginTop: 20 }}
                    onClick={async () => {
                      await api("POST", "/api/owner/caixa/fechar", {});
                      await loadMais("caixa");
                    }}>
                    Fechar o dia
                  </button>
                )}
              </>
            )}

            {maisView === "balcao" && (
              <>
                <button type="button" class="btn-secondary" style={{ marginBottom: 16 }} onClick={() => setMaisView("menu")}>Voltar</button>
                <h2 class="heading">Venda no balcão</h2>
                {produtos.map((p) => (
                  <div key={p.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderBottom: "1px solid #D4CEC2" }}>
                    <div>
                      <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
                      <p class="font-mono caption">{formatBRL(p.price)}</p>
                    </div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <button type="button" class="btn-secondary" style={{ width: 48, height: 48 }}
                        onClick={() => setBalcaoCart((c) => ({ ...c, [p.id]: Math.max(0, (c[p.id] ?? 0) - 1) }))}>−</button>
                      <span class="font-mono">{balcaoCart[p.id] ?? 0}</span>
                      <button type="button" class="btn-secondary" style={{ width: 48, height: 48 }}
                        onClick={() => setBalcaoCart((c) => ({ ...c, [p.id]: (c[p.id] ?? 0) + 1 }))}>+</button>
                    </div>
                  </div>
                ))}
                <label class="label" style={{ marginTop: 16 }}>Pagamento</label>
                <select class="field" value={balcaoPagamento} onChange={(e) => setBalcaoPagamento((e.target as HTMLSelectElement).value)}>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="pix">Pix</option>
                  <option value="cartao">Cartão</option>
                </select>
                <button type="button" class="btn-primary" style={{ marginTop: 16 }} onClick={venderBalcao}>Fechar venda</button>
              </>
            )}

            {maisView === "whatsapp" && (
              <>
                <button type="button" class="btn-secondary" style={{ marginBottom: 16 }} onClick={() => setMaisView("menu")}>Voltar</button>
                <h2 class="heading">WhatsApp</h2>
                <p class="caption">Confirmação de pedido. Um toque abre o wa.me no seu celular.</p>
                {fila.map((f) => (
                  <div key={f.id} class="card" style={{ marginTop: 12 }}>
                    <p style={{ margin: 0, fontWeight: 600 }}>{f.cliente_name} · {f.identifier}</p>
                    <p class="caption" style={{ margin: "8px 0", whiteSpace: "pre-wrap" }}>{f.mensagem}</p>
                    {f.whatsapp_link ? (
                      <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary"
                        onClick={() => api("POST", `/api/lembretes/${f.id}/enviado`).then(() => loadMais("whatsapp"))}>
                        Enviar no WhatsApp
                      </a>
                    ) : (
                      <p class="caption">Telefone inválido para wa.me.</p>
                    )}
                  </div>
                ))}
                <h3 class="heading" style={{ marginTop: 28 }}>Mensagem manual</h3>
                <label class="label" for="mt">Título</label>
                <input id="mt" class="field" value={msgTitulo} onInput={(e) => setMsgTitulo((e.target as HTMLInputElement).value)} />
                <label class="label" for="mx" style={{ marginTop: 12 }}>Mensagem (use {"{nome}"})</label>
                <input id="mx" class="field" value={msgTexto} onInput={(e) => setMsgTexto((e.target as HTMLInputElement).value)} />
                <button type="button" class="btn-secondary" style={{ marginTop: 12 }} onClick={enviarMensagem}>Preparar envios</button>
              </>
            )}

            {maisView === "retorno" && (
              <>
                <button type="button" class="btn-secondary" style={{ marginBottom: 16 }} onClick={() => setMaisView("menu")}>Voltar</button>
                <h2 class="heading">Hora de voltar</h2>
                {(clientes as any[]).length === 0 && <p class="caption" style={{ marginTop: 12 }}>Ninguém na lista agora.</p>}
                {(clientes as any[]).map((r) => (
                  <div key={r.cliente_id} class="card" style={{ marginTop: 12 }}>
                    <p style={{ margin: 0, fontWeight: 600 }}>{r.cliente_name}</p>
                    <p class="caption">{r.dias_sem_visita} dias sem consumo</p>
                    {r.whatsapp_link && (
                      <a href={r.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ marginTop: 12 }}>
                        Enviar no WhatsApp
                      </a>
                    )}
                  </div>
                ))}
              </>
            )}

            {maisView === "config" && settings && (
              <>
                <button type="button" class="btn-secondary" style={{ marginBottom: 16 }} onClick={() => setMaisView("menu")}>Voltar</button>
                <h2 class="heading">Configurações</h2>
                <label class="label" for="nome">Nome do bar</label>
                <input id="nome" class="field" value={settings.nome}
                  onInput={(e) => setSettings({ ...settings, nome: (e.target as HTMLInputElement).value })} />
                <label class="label" for="wa" style={{ marginTop: 12 }}>WhatsApp</label>
                <input id="wa" class="field" value={settings.whatsapp}
                  onInput={(e) => setSettings({ ...settings, whatsapp: formatPhoneBR((e.target as HTMLInputElement).value) })} />
                <label class="label" for="end" style={{ marginTop: 12 }}>Endereço</label>
                <input id="end" class="field" value={settings.endereco}
                  onInput={(e) => setSettings({ ...settings, endereco: (e.target as HTMLInputElement).value })} />
                <label style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 16 }}>
                  <input type="checkbox" checked={!!settings.taxa_servico_ativa}
                    onChange={(e) => setSettings({ ...settings, taxa_servico_ativa: (e.target as HTMLInputElement).checked })} />
                  Taxa de serviço
                </label>
                {settings.taxa_servico_ativa && (
                  <>
                    <label class="label" for="taxa" style={{ marginTop: 12 }}>Percentual</label>
                    <input id="taxa" class="field" type="number" min={0} max={100} value={settings.taxa_servico_percent}
                      onInput={(e) => setSettings({ ...settings, taxa_servico_percent: Number((e.target as HTMLInputElement).value) })} />
                  </>
                )}
                <label class="label" for="ret" style={{ marginTop: 12 }}>Dias para "Hora de voltar"</label>
                <input id="ret" class="field" type="number" min={1} value={settings.retorno_dias}
                  onInput={(e) => setSettings({ ...settings, retorno_dias: Number((e.target as HTMLInputElement).value) })} />
                <button type="button" class="btn-primary" style={{ marginTop: 20 }} onClick={salvarConfig}>Salvar</button>
              </>
            )}
          </section>
        )}
      </div>

      <nav class="bottom-nav">
        <button type="button" class={tab === "hoje" ? "active" : ""} onClick={() => { setTab("hoje"); loadAll(); }}>Hoje</button>
        <button type="button" class={tab === "comandas" ? "active" : ""} onClick={() => { setTab("comandas"); loadAll(); }}>Comandas</button>
        <button type="button" class={tab === "pedidos" ? "active" : ""} onClick={() => { setTab("pedidos"); loadAll(); }}>Pedidos</button>
        <button type="button" class={tab === "mais" ? "active" : ""} onClick={() => { setTab("mais"); setMaisView("menu"); }}>Mais</button>
      </nav>
    </div>
  );
}
