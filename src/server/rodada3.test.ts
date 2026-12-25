import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { hashPin } from "./core/cripto.ts";
import { bindDatabase, type Database } from "./db.ts";
import { configurarThelinkpays } from "./lib/thelinkpays.ts";
import { lerPlano } from "./lib/plg.ts";

// Rodada 3 da revisão independente: id do Google plantado, PIN novo de 6 a
// 8 dígitos, código do QR por mesa, código de pedido com sufixo aleatório,
// limites que só contam pedido válido, troca de endereço atômica e o
// thelinkpays fora do ar sem martelar a cada visita.

const SUPORTE = "suporte-rodada3-0123456789";

function setup(envExtra: Record<string, unknown> = {}, embrulhar?: (db: Database) => Database) {
  const { db: cru, sqlite } = makeTestDb();
  const db = embrulhar ? embrulhar(cru) : cru;
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: SUPORTE, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite };
}

/**
 * No D1 as instruções de dois pedidos se intercalam; no SQLite dos testes,
 * quase nunca. A barreira segura a primeira instrução que casa com `re` até
 * dois pedidos chegarem nela, então os dois já passaram pelas conferências.
 */
function setupComBarreira(re: RegExp, envExtra: Record<string, unknown> = {}) {
  let armada = false;
  let esperando: Array<() => void> = [];
  const base = setup(envExtra, (db) => ({
    ...db,
    async run(sql: string, params: unknown[] = []) {
      if (armada && re.test(sql)) {
        await new Promise<void>((solta) => {
          esperando.push(solta);
          if (esperando.length === 2) { esperando.forEach((f) => f()); esperando = []; armada = false; }
        });
      }
      return db.run(sql, params);
    },
  }));
  return { ...base, armar: () => { armada = true; } };
}

let contas = 0;
async function criarBar(req: ReturnType<typeof setup>["req"], nome: string) {
  const n = ++contas;
  const email = `r3dona${n}@bar.com`;
  const r = await req("POST", "/api/auth/cadastro", { email, senha: "senha123", nome_bar: nome }, { "cf-connecting-ip": `198.51.101.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

function googleFalso(t: { after: (fn: () => void) => void }, sub: string, email: string) {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "https://accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email, sub, name: "Pessoa",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
}

test("google: id plantado na conta da vítima + token verdadeiro do atacante (outro e-mail) → 409", async (t) => {
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarBar(req, "Bar Vitima Google");
  // O código antigo gravava o google_sub de um token sem assinatura em qualquer conta.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-atacante' WHERE email = ?").run(vitima.email);
  googleFalso(t, "sub-do-atacante", "atacante@gmail.com");
  const r = await req("POST", "/api/auth/google", { id_token: "token-verdadeiro-do-atacante" });
  assert.equal(r.status, 409);
  assert.equal(r.body.token, undefined);
  assert.equal(r.body.tenant, undefined);
});

test("google: sub e e-mail da própria conta entram (maiúsculas não importam)", async (t) => {
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const dona = await criarBar(req, "Bar Google Certo");
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-da-dona' WHERE email = ?").run(dona.email);
  googleFalso(t, "sub-da-dona", dona.email.toUpperCase());
  const r = await req("POST", "/api/auth/google", { id_token: "x" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.tenant, dona.tenant);
});

test("pin: PIN antigo de 4 dígitos ainda entra; bar só com Google não cria PIN pelo token", async () => {
  const { req, sqlite } = setup();
  const loja = await criarBar(req, "Bar Pin Antigo");
  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run(await hashPin("4321"), loja.tenant);
  const login = await req("POST", "/api/owner/login", { pin: "4321" }, { "x-facin-tenant": loja.tenant });
  assert.equal(login.status, 200);

  const soGoogle = await criarBar(req, "Bar So Google");
  sqlite.prepare("UPDATE tenant_contas SET senha_hash = '', google_sub = 'g-1' WHERE tenant_id = ?").run(soGoogle.tenant);
  const r = await req("POST", "/api/owner/setup", { pin: "123456" }, soGoogle.auth);
  assert.equal(r.status, 403);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(soGoogle.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "");
});

test("piloto: setup do default só com o segredo do suporte; sem segredo no Worker, 404", async () => {
  const semSegredo = setup({ FACIN_SUPORTE_TOKEN: undefined });
  assert.equal((await semSegredo.req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": "" })).status, 404);
  const { req } = setup();
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" })).status, 404);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": "quase-" + SUPORTE })).status, 404);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": SUPORTE })).status, 200);
  // Mesmo com outras contas no banco, o suporte ainda cria o do piloto (antes ficava trancado).
  const outro = setup();
  await criarBar(outro.req, "Bar Antes do Piloto");
  assert.equal((await outro.req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": SUPORTE })).status, 200);
});

test("mesa: sem o código do QR nada vai para a comanda; código errado conta no limite", async () => {
  const { req, sqlite } = setup();
  const loja = await criarBar(req, "Bar Mesa QR");
  const produto = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? AND stock >= 100 LIMIT 1").get(loja.tenant) as { id: number };
  const url = `/api/public/pedidos?tenant=${loja.tenant}`;
  const pedido = (over: Record<string, unknown> = {}) => ({
    nome: "Cliente Mesa", telefone: "(81) 96666-5555", tipo: "mesa", mesa_numero: 1,
    itens: [{ produto_id: produto.id, quantidade: 1 }], ...over,
  });
  // A cliente da mesa 1 tem comanda aberta pelo QR dela.
  const mesas = await req("GET", "/api/owner/mesas", undefined, loja.auth);
  const mesa1 = mesas.body.mesas.find((m: any) => m.numero === 1);
  assert.match(mesa1.codigo, /^[2-9A-HJ-NP-Z]{10}$/);
  assert.equal(mesa1.link_qr, `/p/${loja.tenant}?mesa=1&codigo=${mesa1.codigo}`);
  const dela = await req("POST", url, pedido({ mesa_codigo: mesa1.codigo }), { "cf-connecting-ip": "192.0.2.10" });
  assert.equal(dela.status, 201, JSON.stringify(dela.body));
  const total = () => (sqlite.prepare("SELECT total FROM comandas WHERE tenant_id = ? AND status = 'aberta'").get(loja.tenant) as { total: number }).total;
  const antes = total();
  // O anônimo só sabe o número da mesa: não lança nada.
  const ip = { "cf-connecting-ip": "192.0.2.11" };
  assert.equal((await req("POST", url, pedido(), ip)).status, 403);
  assert.equal((await req("POST", url, pedido({ mesa_codigo: "AAAAAAAAAA" }), ip)).status, 403);
  // Nem com o código de outra mesa.
  const mesa2 = mesas.body.mesas.find((m: any) => m.numero === 2);
  assert.equal((await req("POST", url, pedido({ mesa_codigo: mesa2.codigo }), ip)).status, 403);
  assert.equal(total(), antes, "a comanda alheia mudou");
  // O público não vê os códigos.
  const publico = await req("GET", `/api/public/mesas?tenant=${loja.tenant}`);
  assert.ok(!JSON.stringify(publico.body).includes(mesa1.codigo));
  // Palpite de código conta: 30 por hora por IP.
  for (let i = 0; i < 27; i++) await req("POST", url, pedido({ mesa_codigo: `CHUTE${i}` }), ip);
  assert.equal((await req("POST", url, pedido({ mesa_codigo: "CHUTEFINAL" }), ip)).status, 429);
  // Código novo: o QR velho para de lançar na hora.
  const novo = await req("POST", `/api/owner/mesas/${mesa1.id}/codigo`, {}, loja.auth);
  assert.equal(novo.status, 200);
  assert.notEqual(novo.body.codigo, mesa1.codigo);
  const outroIp = { "cf-connecting-ip": "192.0.2.12" };
  assert.equal((await req("POST", url, pedido({ mesa_codigo: mesa1.codigo }), outroIp)).status, 403);
  assert.equal((await req("POST", url, pedido({ mesa_codigo: novo.body.codigo.toLowerCase() }), outroIp)).status, 201);
  // Mesa de outro bar não troca de código.
  const vizinho = await criarBar(req, "Bar Mesa Vizinho");
  assert.equal((await req("POST", `/api/owner/mesas/${mesa1.id}/codigo`, {}, vizinho.auth)).status, 404);
});

test("mesa: mesa sem código (de antes da migração) ganha um no painel e não aceita pedido vazio", async () => {
  const { req, sqlite } = setup();
  const loja = await criarBar(req, "Bar Mesa Antiga");
  sqlite.prepare("UPDATE mesas SET codigo = '' WHERE tenant_id = ?").run(loja.tenant);
  const produto = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? AND stock >= 100 LIMIT 1").get(loja.tenant) as { id: number };
  const r = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, {
    nome: "Cliente", telefone: "(81) 96666-5555", tipo: "mesa", mesa_numero: 1, mesa_codigo: "",
    itens: [{ produto_id: produto.id, quantidade: 1 }],
  });
  assert.equal(r.status, 403);
  const mesas = await req("GET", "/api/owner/mesas", undefined, loja.auth);
  assert.ok(mesas.body.mesas.every((m: any) => /^[2-9A-HJ-NP-Z]{10}$/.test(m.codigo)));
});

test("código de pedido: sabendo o telefone e o próprio código, o do vizinho não aparece", async () => {
  const { req, sqlite } = setup();
  const loja = await criarBar(req, "Bar Codigo");
  const produto = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? AND stock >= 100 LIMIT 1").get(loja.tenant) as { id: number };
  const telefone = "(81) 93333-2222";
  const fazer = async (ip: string) => (await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, {
    nome: "Mesmo Telefone", telefone, tipo: "retirada", itens: [{ produto_id: produto.id, quantidade: 1 }],
  }, { "cf-connecting-ip": ip })).body.identifier as string;
  const meu = await fazer("192.0.2.30");
  const vizinho = await fazer("192.0.2.31");
  assert.match(meu, /^PED-\d+-[2-9A-HJ-NP-Z]{6}$/);
  const numero = (c: string) => Number(c.split("-")[1]);
  assert.equal(numero(vizinho), numero(meu) + 1);
  const consultar = (codigo: string) => req("GET",
    `/api/public/meus-pedidos?tenant=${loja.tenant}&identificador=${codigo}&telefone=${telefone}`, undefined, { "cf-connecting-ip": "192.0.2.32" });
  assert.equal((await consultar(meu)).body.pedidos.length, 1);
  // Número do vizinho com o sufixo do meu, ou sem sufixo: nada.
  const sufixo = meu.split("-")[2];
  const chutes = [`PED-${numero(meu) + 1}-${sufixo}`, `PED-${numero(meu) + 1}`, `PED-${numero(meu) + 1}-AAAAAA`];
  for (const chute of chutes) {
    const r = await consultar(chute);
    assert.ok(r.status === 400 || (r.status === 200 && r.body.pedidos.length === 0), `${chute}: ${JSON.stringify(r.body)}`);
  }
  // O dono continua vendo e mexendo no pedido de código antigo no painel.
  sqlite.prepare("INSERT INTO pedidos (tenant_id, identifier, tipo, status, total, origem) VALUES (?, 'PED-5', 'balcao', 'recebido', 1, 'balcao')").run(loja.tenant);
  const painel = await req("GET", "/api/owner/pedidos", undefined, loja.auth);
  assert.ok(painel.body.pedidos.some((p: any) => p.identifier === "PED-5"));
});

test("cadastro: erro de formulário não conta no limite de cadastro por IP", async () => {
  const { req } = setup();
  const ip = { "cf-connecting-ip": "203.0.113.77" };
  for (let i = 0; i < 8; i++) {
    assert.equal((await req("POST", "/api/auth/cadastro", { email: `x${i}@x.com`, senha: "123", nome_bar: "Bar" }, ip)).status, 400);
  }
  assert.equal((await req("POST", "/api/auth/cadastro", { email: "certo@x.com", senha: "senha123", nome_bar: "Bar Certo" }, ip)).status, 201);
});

test("slug: duas trocas ao mesmo tempo, só uma passa e nenhum bar fantasma nasce", async () => {
  const { req, sqlite, armar } = setupComBarreira(/^UPDATE tenants SET tenant_id/);
  const loja = await criarBar(req, "Bar Corrida Slug");
  armar();
  const r = await Promise.all(["endereco-um", "endereco-dois"].map((slug) =>
    req("POST", "/api/auth/slug", { slug }, loja.auth)));
  const status = r.map((x) => x.status).sort();
  assert.deepEqual(status, [200, 409], JSON.stringify(r.map((x) => x.body)));
  const vencedor = r.find((x) => x.status === 200)!.body.tenant as string;
  const perdedor = vencedor === "endereco-um" ? "endereco-dois" : "endereco-um";
  for (const tabela of ["tenants", "owner_auth", "tenant_contas", "produtos", "slugs_aposentados"]) {
    const coluna = tabela === "slugs_aposentados" ? "slug" : "tenant_id";
    const n = (sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE ${coluna} = ?`).get(perdedor) as { n: number }).n;
    assert.equal(n, 0, `${tabela} tem linha do endereço que perdeu`);
  }
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM produtos WHERE tenant_id = ?").get(vencedor) as { n: number }).n > 0, true);
});

test("slug: quem pagou no thelinkpays e não voltou ao painel não troca o endereço", async (t) => {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const account = new URL(String(input)).searchParams.get("account") ?? "";
    return new Response(JSON.stringify({ account, plan: "paid", state: "ACTIVE", validUntil: null, limits: null }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req } = setup({ THELINKPAYS_SECRET: "tlp_sk_rodada3_slug", THELINKPAYS_URL: "https://thelinkpays.test" });
  const loja = await criarBar(req, "Bar Pagou Agora");
  const r = await req("POST", "/api/auth/slug", { slug: "endereco-pago" }, loja.auth);
  assert.equal(r.status, 403);
});

test("thelinkpays fora do ar: a falha fica 60 s e o cardápio não chama de novo a cada visita", async (t) => {
  const { db, sqlite } = makeTestDb();
  bindDatabase(db);
  let chamadas = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    chamadas++;
    return new Response(JSON.stringify({ error: { code: "DOWN", message: "fora" } }), { status: 503, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; sqlite.close(); });
  configurarThelinkpays({ THELINKPAYS_SECRET: "tlp_sk_rodada3_falha", THELINKPAYS_URL: "https://thelinkpays.test" });
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano, origem) VALUES ('bar-pago', 'pago', 'thelinkpays')").run();
  assert.equal((await lerPlano("bar-pago")).plano, "pago");
  const depoisDaPrimeira = chamadas;
  assert.ok(depoisDaPrimeira >= 1);
  for (let i = 0; i < 5; i++) assert.equal((await lerPlano("bar-pago")).plano, "pago");
  assert.equal(chamadas, depoisDaPrimeira);
  configurarThelinkpays({});
});

test("corrida: dois fechamentos da mesma comanda lançam a venda uma vez só no caixa", async () => {
  const { req, sqlite, armar } = setupComBarreira(/^\s*UPDATE comandas SET status = 'fechada'/);
  const loja = await criarBar(req, "Bar Fecha Duas");
  const mesa = sqlite.prepare("SELECT id FROM mesas WHERE tenant_id = ? ORDER BY numero LIMIT 1").get(loja.tenant) as { id: number };
  const produto = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? AND stock >= 100 LIMIT 1").get(loja.tenant) as { id: number };
  const aberta = await req("POST", "/api/owner/comandas", { mesa_id: mesa.id }, loja.auth);
  assert.equal(aberta.status, 201, JSON.stringify(aberta.body));
  const id = aberta.body.comanda.id as number;
  assert.equal((await req("POST", `/api/owner/comandas/${id}/itens`, { itens: [{ produto_id: produto.id, quantidade: 2 }] }, loja.auth)).status < 300, true);
  armar();
  const r = await Promise.all([1, 2].map(() => req("POST", `/api/owner/comandas/${id}/fechar`, { forma_pagamento: "dinheiro" }, loja.auth)));
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 400], JSON.stringify(r.map((x) => x.body)));
  const vendas = (sqlite.prepare("SELECT COUNT(*) as n FROM caixa_movimentos WHERE tenant_id = ? AND referencia_tipo = 'comanda' AND referencia_id = ?").get(loja.tenant, id) as { n: number }).n;
  assert.equal(vendas, 1);
});

test("corrida: dois cancelamentos do mesmo pedido devolvem o estoque uma vez só", async () => {
  const { req, sqlite, armar } = setupComBarreira(/^UPDATE pedidos SET status/);
  const loja = await criarBar(req, "Bar Cancela Duas");
  const produto = sqlite.prepare("SELECT id, stock FROM produtos WHERE tenant_id = ? AND stock >= 100 LIMIT 1").get(loja.tenant) as { id: number; stock: number };
  const pedido = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, {
    nome: "Cliente", telefone: "(81) 91234-5678", tipo: "retirada", itens: [{ produto_id: produto.id, quantidade: 3 }],
  });
  assert.equal(pedido.status, 201);
  const id = (sqlite.prepare("SELECT id FROM pedidos WHERE tenant_id = ? AND identifier = ?").get(loja.tenant, pedido.body.identifier) as { id: number }).id;
  armar();
  const r = await Promise.all([1, 2].map(() => req("POST", `/api/owner/pedidos/${id}/status`, { status: "cancelado" }, loja.auth)));
  assert.equal(r.filter((x) => x.status === 200).length, 1, JSON.stringify(r.map((x) => x.body)));
  const estoque = (sqlite.prepare("SELECT stock FROM produtos WHERE id = ?").get(produto.id) as { stock: number }).stock;
  assert.equal(estoque, produto.stock);
});
