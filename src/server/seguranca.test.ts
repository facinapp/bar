import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";
import { bindDatabase } from "./db.ts";
import { nextPedidoIdentifier, nextComandaIdentifier } from "./lib/identifiers.ts";

// Proteções antes da venda no thelinkpays: um estranho que se cadastra nunca
// alcança os dados de outro bar. Aqui o pedido vai SEM token automático:
// cada chamada leva só o que o teste passa (comoDono só quando pedido).

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  /** Pedido como dono do tenant do header/?tenant= (test-helpers.ts). */
  const dono = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    req(method, path, body, await comoDono(sqlite, path, headers));
  return { req, dono, sqlite };
}

let contas = 0;
async function criarBar(req: ReturnType<typeof setup>["req"], nome: string) {
  const n = ++contas;
  const email = `dona${n}@bar.com`;
  const r = await req("POST", "/api/auth/cadastro", {
    email, senha: "senha123", nome_bar: nome,
  }, { "cf-connecting-ip": `198.51.100.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

function jwtSemAssinatura(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;
}

test("google: token forjado com o e-mail da dona não entra; sem GOOGLE_CLIENT_ID, 503", async (t) => {
  const original = globalThis.fetch;
  // O Google recusa o token forjado (tokeninfo responde 400).
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });

  const desligado = setup();
  const semId = await desligado.req("POST", "/api/auth/google", { id_token: jwtSemAssinatura({ sub: "x", email: "a@b.com" }) });
  assert.equal(semId.status, 503);

  const { req } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarBar(req, "Bar da Vítima");
  const r = await req("POST", "/api/auth/google", { id_token: jwtSemAssinatura({ sub: "x", email: vitima.email }) });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
});

test("setup: PIN de outro bar dá 404; bar cadastrado sem token não ganha PIN", async () => {
  const { req, sqlite } = setup();
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": "bar-alheio" });
  assert.equal(naoExiste.status, 404);
  const vitima = await criarBar(req, "Bar Alvo");
  const ataque = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 401);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN do bar foi criado sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Com algum dono já no banco, o piloto `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "1234" });
  assert.equal(piloto.status, 404);
  // Logada, a dona cria o PIN, uma vez só.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "1357" }, vitima.auth)).status, 200);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "9999" }, vitima.auth)).status, 409);
});

test("guarda: sem token é 401 mesmo sem PIN; token de outro bar também", async () => {
  const { req } = setup();
  assert.equal((await req("GET", "/api/owner/resumo")).status, 401);
  assert.equal((await req("GET", "/api/settings")).status, 401);
  const a = await criarBar(req, "Bar A");
  const b = await criarBar(req, "Bar B");
  assert.equal((await req("GET", "/api/owner/clientes", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  const cruzado = await req("GET", "/api/owner/clientes", undefined, { authorization: b.auth.authorization, "x-facin-tenant": a.tenant });
  assert.equal(cruzado.status, 401);
  assert.equal((await req("GET", "/api/owner/clientes", undefined, a.auth)).status, 200);
});

test("limite: 5 PINs errados bloqueiam o 6º, até o certo; senha e cadastro também", async () => {
  const { req } = setup();
  assert.equal((await req("POST", "/api/owner/setup", { pin: "2468" })).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "2468" }, { "cf-connecting-ip": "203.0.113.10" });
  assert.equal(bloqueado.status, 429);

  const loja = await criarBar(req, "Bar Senha");
  for (let i = 0; i < 5; i++) {
    assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "errada99" })).status, 401);
  }
  assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "senha123" })).status, 429);

  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/cadastro", { email: `spam${i}@x.com`, senha: "senha123", nome_bar: `Spam ${i}` }, { "cf-connecting-ip": "203.0.113.50" });
    assert.equal(r.status, 201);
  }
  const sexto = await req("POST", "/api/auth/cadastro", { email: "spam9@x.com", senha: "senha123", nome_bar: "Spam 9" }, { "cf-connecting-ip": "203.0.113.50" });
  assert.equal(sexto.status, 429);
});

test("recuperar: o PIN de um bar não troca a senha de outro; erros têm limite", async () => {
  const { req } = setup();
  const atacante = await criarBar(req, "Bar do Atacante");
  const vitima = await criarBar(req, "Bar da Vítima");
  assert.equal((await req("POST", "/api/owner/setup", { pin: "1111" }, atacante.auth)).status, 200);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "8642" }, vitima.auth)).status, 200);
  // E-mail da vítima com o PIN do bar do atacante, pedido no bar do atacante.
  const cruzado = await req("POST", "/api/auth/recuperar",
    { email: vitima.email, pin: "1111", senha: "tomada1" }, { "x-facin-tenant": atacante.tenant });
  assert.equal(cruzado.status, 401);
  assert.equal(cruzado.body.token, undefined);
  assert.equal((await req("POST", "/api/auth/login", { email: vitima.email, senha: "senha123" })).status, 200);
  assert.equal((await req("POST", "/api/auth/login", { email: vitima.email, senha: "tomada1" })).status, 401);

  // Força bruta do PIN pela recuperação: o 6º pedido é 429, mesmo com o PIN certo.
  for (let i = 0; i < 4; i++) {
    const r = await req("POST", "/api/auth/recuperar",
      { email: vitima.email, pin: `000${i}`, senha: "tomada1" }, { "cf-connecting-ip": `203.0.113.${100 + i}` });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/auth/recuperar",
    { email: vitima.email, pin: "8642", senha: "nova1234" }, { "cf-connecting-ip": "203.0.113.200" });
  assert.equal(bloqueado.status, 429);
});

test("isolamento: cliente_id e atendente_id de outro bar são recusados e não vazam", async () => {
  const { req, sqlite } = setup();
  const a = await criarBar(req, "Bar Um");
  const b = await criarBar(req, "Bar Dois");
  for (const [t, nome, fone] of [[b.tenant, "Cliente Secreta", "(81) 95555-1212"], [a.tenant, "Cliente do Um", "(81) 94444-3434"]]) {
    sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES (?, ?, ?)").run(t, nome, fone);
  }
  const clienteB = sqlite.prepare("SELECT id, name, phone FROM clientes WHERE tenant_id = ? LIMIT 1").get(b.tenant) as { id: number; name: string; phone: string };
  sqlite.prepare("INSERT INTO atendentes (tenant_id, name, ativo) VALUES (?, 'Garçom do Dois', 1)").run(b.tenant);
  const atendenteB = sqlite.prepare("SELECT id FROM atendentes WHERE tenant_id = ? ORDER BY id DESC LIMIT 1").get(b.tenant) as { id: number };
  const mesaA = sqlite.prepare("SELECT id FROM mesas WHERE tenant_id = ? ORDER BY numero LIMIT 1").get(a.tenant) as { id: number };
  const produtoA = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? LIMIT 1").get(a.tenant) as { id: number };
  sqlite.prepare("INSERT INTO categorias (tenant_id, nome, ordem) VALUES (?, 'Só do Dois', 9)").run(b.tenant);
  const categoriaB = sqlite.prepare("SELECT id FROM categorias WHERE tenant_id = ? ORDER BY id DESC LIMIT 1").get(b.tenant) as { id: number };

  const balcao = await req("POST", "/api/owner/vendas/balcao", {
    itens: [{ produto_id: produtoA.id, quantidade: 1 }], forma_pagamento: "dinheiro", cliente_id: clienteB.id,
  }, a.auth);
  assert.equal(balcao.status, 400);
  const balcaoAtendente = await req("POST", "/api/owner/vendas/balcao", {
    itens: [{ produto_id: produtoA.id, quantidade: 1 }], forma_pagamento: "dinheiro", atendente_id: atendenteB.id,
  }, a.auth);
  assert.equal(balcaoAtendente.status, 400);
  const comanda = await req("POST", "/api/owner/comandas", { mesa_id: mesaA.id, cliente_id: clienteB.id }, a.auth);
  assert.equal(comanda.status, 400);
  const comandaAtendente = await req("POST", "/api/owner/comandas", { mesa_id: mesaA.id, atendente_id: atendenteB.id }, a.auth);
  assert.equal(comandaAtendente.status, 400);
  const produto = await req("POST", "/api/owner/produtos", { name: "Chopp", price: 10, categoria_id: categoriaB.id }, a.auth);
  assert.equal(produto.status, 400);
  const movimento = await req("POST", "/api/owner/caixa/movimentos", {
    tipo: "saida", valor: 5, descricao: "gelo", atendente_id: atendenteB.id,
  }, a.auth);
  assert.equal(movimento.status, 400);

  // Linha antiga gravada com cliente de outro bar: o JOIN não traz o nome.
  sqlite.prepare(
    "INSERT INTO pedidos (tenant_id, identifier, cliente_id, tipo, status, total, origem) VALUES (?, 'PED-LEGADO', ?, 'balcao', 'entregue', 10, 'balcao')",
  ).run(a.tenant, clienteB.id);
  const pedidos = await req("GET", "/api/owner/pedidos", undefined, a.auth);
  assert.equal(pedidos.status, 200);
  const texto = JSON.stringify(pedidos.body);
  assert.ok(!texto.includes(clienteB.name), "nome de cliente de outro bar vazou");
  assert.ok(!texto.includes(clienteB.phone), "telefone de cliente de outro bar vazou");

  // Ids do próprio bar continuam valendo.
  const clienteA = sqlite.prepare("SELECT id FROM clientes WHERE tenant_id = ? ORDER BY id DESC LIMIT 1").get(a.tenant) as { id: number };
  const ok = await req("POST", "/api/owner/vendas/balcao", {
    itens: [{ produto_id: produtoA.id, quantidade: 1 }], forma_pagamento: "dinheiro", cliente_id: clienteA.id,
  }, a.auth);
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
});

test("pix: bar sem chave não recebe o Pix do Worker; com chave, usa a dele", async () => {
  const { req, dono, sqlite } = setup({ FACIN_PIX_CHAVE: "piloto@facin.app", FACIN_PIX_NOME: "Piloto", FACIN_SHOP_NAME: "Bar Piloto" });
  const loja = await criarBar(req, "Bar Sem Pix");
  const publico = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.equal(publico.body.pix.configurado, false);
  assert.equal(publico.body.nome, "Bar Sem Pix");

  const mesa = sqlite.prepare("SELECT id FROM mesas WHERE tenant_id = ? ORDER BY numero LIMIT 1").get(loja.tenant) as { id: number };
  const produto = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? LIMIT 1").get(loja.tenant) as { id: number };
  const aberta = await req("POST", "/api/owner/comandas", { mesa_id: mesa.id }, loja.auth);
  assert.equal(aberta.status, 201, JSON.stringify(aberta.body));
  const id = aberta.body.comanda.id as number;
  await req("POST", `/api/owner/comandas/${id}/itens`, { itens: [{ produto_id: produto.id, quantidade: 1 }] }, loja.auth);
  const semPix = await req("POST", `/api/owner/comandas/${id}/fechar`, { forma_pagamento: "pix" }, loja.auth);
  assert.equal(semPix.body.pix_configurado, false);
  assert.equal(semPix.body.pix_payload, "");

  const invalida = await req("PUT", "/api/settings", { pix_chave: "não é chave" }, loja.auth);
  assert.equal(invalida.status, 400);
  const salva = await req("PUT", "/api/settings", { pix_chave: "dono@semPix.com.br", pix_nome: "Dono", pix_cidade: "Recife" }, loja.auth);
  assert.equal(salva.status, 200);
  const comPix = await req("POST", `/api/owner/comandas/${id}/fechar`, { forma_pagamento: "pix" }, loja.auth);
  assert.equal(comPix.body.pix_configurado, true);
  assert.ok(String(comPix.body.pix_payload).includes("dono@semPix.com.br"));
  assert.ok(!String(comPix.body.pix_payload).includes("piloto@facin.app"));

  // O piloto `default` segue com o Pix do Worker.
  const piloto = await dono("GET", "/api/public/loja");
  assert.equal(piloto.body.pix.configurado, true);
});

test("identificadores: vendas ao mesmo tempo não repetem número; dois bares não colidem", async () => {
  const { req, sqlite } = setup();
  const a = await criarBar(req, "Bar Corrida");
  const b = await criarBar(req, "Bar Vizinho");
  const produtoA = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? LIMIT 1").get(a.tenant) as { id: number };
  const produtoB = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? LIMIT 1").get(b.tenant) as { id: number };
  const vendas = await Promise.all(Array.from({ length: 6 }, (_, i) => req("POST", "/api/owner/vendas/balcao", {
    itens: [{ produto_id: i % 2 ? produtoA.id : produtoB.id, quantidade: 1 }], forma_pagamento: "dinheiro",
  }, i % 2 ? a.auth : b.auth)));
  for (const v of vendas) assert.equal(v.status, 201, JSON.stringify(v.body));
  const ids = vendas.map((v) => v.body.pedido.identifier as string);
  assert.equal(new Set(ids).size, ids.length, `identificadores repetidos: ${ids.join(", ")}`);
});

test("identificadores: contador atômico, sem número repetido em chamadas simultâneas", async () => {
  const { db, sqlite } = makeTestDb();
  bindDatabase(db);
  // Já existe um PED-7 de antes: o contador se alinha e nunca repete.
  sqlite.prepare("INSERT INTO pedidos (tenant_id, identifier, tipo, status, total, origem) VALUES ('default', 'PED-7', 'balcao', 'entregue', 1, 'balcao')").run();
  const pedidos = await Promise.all(Array.from({ length: 8 }, () => nextPedidoIdentifier()));
  assert.equal(new Set(pedidos).size, pedidos.length, `repetidos: ${pedidos.join(", ")}`);
  assert.ok(pedidos.every((id) => Number(id.split("-")[1]) > 7));
  const comandas = await Promise.all(Array.from({ length: 8 }, () => nextComandaIdentifier()));
  assert.equal(new Set(comandas).size, comandas.length, `repetidos: ${comandas.join(", ")}`);
});

test("plano: o dono não marca o pago; suporte só com o segredo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-suporte" });
  const loja = await criarBar(req, "Bar Plano");
  const pelo = await req("POST", "/api/owner/plano", { plano: "pago" }, loja.auth);
  assert.equal(pelo.status, 403);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "gratis");
  const semSegredo = await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { plano: "pago" });
  assert.equal(semSegredo.status, 401);
  const suporte = await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-suporte" });
  assert.equal(suporte.status, 200);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "pago");
});

test("slug: troca uma vez, move plano e uso, e para no plano pago", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-suporte" });
  const loja = await criarBar(req, "Bar Endereco");
  // Visita ao cardápio com ?tenant= do endereço novo cria linha solta de plano.
  await req("GET", "/api/public/loja?tenant=bar-novo");
  await req("GET", "/api/owner/plano", undefined, loja.auth);
  const troca = await req("POST", "/api/auth/slug", { slug: "bar-novo" }, loja.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  const novo = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "bar-novo" };
  assert.equal((await req("GET", "/api/owner/resumo", undefined, novo)).status, 200);
  for (const tabela of ["tenant_plano", "produtos", "owner_auth", "tenant_contas"]) {
    const velho = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(loja.tenant) as { n: number };
    assert.equal(velho.n, 0, `${tabela} ficou no endereço antigo`);
  }
  const deNovo = await req("POST", "/api/auth/slug", { slug: "bar-outro" }, novo);
  assert.equal(deNovo.status, 403);

  const paga = await criarBar(req, "Bar Pago");
  await req("POST", `/api/suporte/plano?tenant=${paga.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-suporte" });
  assert.equal((await req("POST", "/api/auth/slug", { slug: "bar-pago-novo" }, paga.auth)).status, 403);
});
