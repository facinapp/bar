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

/** Segredo do suporte nos testes: só ele cria o PIN do piloto. */
const SUPORTE = "suporte-seguranca-0123456789";
const COMO_SUPORTE = { "x-facin-suporte": SUPORTE };

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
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

/**
 * A dona logada cria o PIN: com o token E a senha da conta. Criar o PIN
 * troca o segredo do bar, então `loja.auth` passa a levar o token novo.
 */
async function criarPin(
  req: ReturnType<typeof setup>["req"], loja: Awaited<ReturnType<typeof criarBar>>, pin: string,
) {
  const r = await req("POST", "/api/owner/setup", { pin, senha_atual: "senha123" }, loja.auth);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  loja.auth = { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": loja.tenant };
  return r;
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
  const ataque = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 404);
  // Nem com o segredo do suporte: o setup sem token só serve ao piloto.
  const suporteNoBar = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": vitima.tenant, ...COMO_SUPORTE });
  assert.equal(suporteNoBar.status, 404);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN do bar foi criado sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Com algum dono já no banco, o piloto `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "1234" });
  assert.equal(piloto.status, 404);
  // Logada e com a senha, a dona cria o PIN, uma vez só.
  await criarPin(req, vitima, "135790");
  assert.equal((await req("POST", "/api/owner/setup", { pin: "999999", senha_atual: "senha123" }, vitima.auth)).status, 409);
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
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246813" }, COMO_SUPORTE)).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "111111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "246813" }, { "cf-connecting-ip": "203.0.113.10" });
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
  await criarPin(req, atacante, "111111");
  await criarPin(req, vitima, "864213");
  // E-mail da vítima com o PIN do bar do atacante, pedido no bar do atacante.
  const cruzado = await req("POST", "/api/auth/recuperar",
    { email: vitima.email, pin: "111111", senha: "tomada1" }, { "x-facin-tenant": atacante.tenant });
  assert.equal(cruzado.status, 401);
  assert.equal(cruzado.body.token, undefined);
  assert.equal((await req("POST", "/api/auth/login", { email: vitima.email, senha: "senha123" })).status, 200);
  assert.equal((await req("POST", "/api/auth/login", { email: vitima.email, senha: "tomada1" })).status, 401);

  // Força bruta do PIN pela recuperação: o 6º pedido é 429, mesmo com o PIN certo.
  for (let i = 0; i < 4; i++) {
    const r = await req("POST", "/api/auth/recuperar",
      { email: vitima.email, pin: `00000${i}`, senha: "tomada1" }, { "cf-connecting-ip": `203.0.113.${100 + i}` });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/auth/recuperar",
    { email: vitima.email, pin: "864213", senha: "nova1234" }, { "cf-connecting-ip": "203.0.113.200" });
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
  // Linha de plano grátis que uma visita pública antiga criou para o endereço
  // novo: é a única sobra que pode sair para a troca seguir.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano, origem) VALUES ('bar-novo', 'gratis', '')").run();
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

  // O endereço antigo fica reservado: outro bar com o mesmo nome não o recebe,
  // nem pela troca de endereço (os QR impressos não abrem o bar de outro).
  const xara = await criarBar(req, "Bar Endereco");
  assert.notEqual(xara.tenant, loja.tenant);
  assert.equal((await req("POST", "/api/auth/slug", { slug: loja.tenant }, xara.auth)).status, 409);

  const paga = await criarBar(req, "Bar Pago");
  await req("POST", `/api/suporte/plano?tenant=${paga.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-suporte" });
  assert.equal((await req("POST", "/api/auth/slug", { slug: "bar-pago-novo" }, paga.auth)).status, 403);
});

/** Bar antigo sem linha em `tenants` (setup de PIN antigo / modo piloto). */
function plantarOrfao(sqlite: ReturnType<typeof setup>["sqlite"], slug: string) {
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, 'hash-antigo', ?)").run(slug, `segredo-${slug}`);
  sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES (?, 'Cliente Antiga', '(81) 93333-2222')").run(slug);
  sqlite.prepare("INSERT INTO produtos (tenant_id, name, price, stock) VALUES (?, 'Chopp da Casa', 9, 50)").run(slug);
}
function contarDoOrfao(sqlite: ReturnType<typeof setup>["sqlite"], slug: string) {
  const n = (t: string) => (sqlite.prepare(`SELECT COUNT(*) as n FROM ${t} WHERE tenant_id = ?`).get(slug) as { n: number }).n;
  const segredo = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?").get(slug) as { jwt_secret: string } | undefined;
  return { owner_auth: n("owner_auth"), clientes: n("clientes"), produtos: n("produtos"), segredo: segredo?.jwt_secret };
}

test("B1: troca de endereço para um bar órfão dá 409 e não apaga nada", async () => {
  const { req, sqlite } = setup();
  plantarOrfao(sqlite, "bar-antigo");
  const antes = contarDoOrfao(sqlite, "bar-antigo");
  const atacante = await criarBar(req, "Bar Qualquer");
  const troca = await req("POST", "/api/auth/slug", { slug: "bar-antigo" }, atacante.auth);
  assert.equal(troca.status, 409);
  assert.equal(troca.body.token, undefined);
  assert.deepEqual(contarDoOrfao(sqlite, "bar-antigo"), antes, "dados do bar antigo mudaram");
  // Só dados (sem owner_auth) também contam como em uso.
  sqlite.prepare("INSERT INTO pedidos (tenant_id, identifier, tipo, status, total, origem) VALUES ('so-pedidos', 'PED-900', 'balcao', 'entregue', 1, 'balcao')").run();
  assert.equal((await req("POST", "/api/auth/slug", { slug: "so-pedidos" }, atacante.auth)).status, 409);
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM pedidos WHERE tenant_id = 'so-pedidos'").get() as { n: number }).n, 1);
});

test("B1: cadastro com o nome de um bar órfão não herda o segredo nem os dados", async () => {
  const { req, sqlite } = setup();
  plantarOrfao(sqlite, "bar-antigo");
  const antes = contarDoOrfao(sqlite, "bar-antigo");
  const novo = await criarBar(req, "Bar Antigo");
  assert.notEqual(novo.tenant, "bar-antigo");
  assert.deepEqual(contarDoOrfao(sqlite, "bar-antigo"), antes);
  // O token do cadastro não abre o bar antigo.
  const cruzado = await req("GET", "/api/owner/clientes", undefined, { authorization: novo.auth.authorization, "x-facin-tenant": "bar-antigo" });
  assert.equal(cruzado.status, 401);
  const clientes = await req("GET", "/api/owner/clientes", undefined, novo.auth);
  assert.ok(!JSON.stringify(clientes.body).includes("Cliente Antiga"));
  // Bar antigo só com dados (sem owner_auth, do modo piloto aberto): também em uso.
  sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES ('bar-velho', 'Freguesa Antiga', '(81) 93333-1111')").run();
  const outro = await criarBar(req, "Bar Velho");
  assert.notEqual(outro.tenant, "bar-velho");
  const delas = await req("GET", "/api/owner/clientes", undefined, outro.auth);
  assert.ok(!JSON.stringify(delas.body).includes("Freguesa Antiga"), "cadastro herdou os clientes do bar antigo");
});

test("cadastro: dois ao mesmo tempo com o mesmo e-mail, só um entra", async () => {
  const { req, sqlite } = setup();
  const r = await Promise.all([1, 2].map((i) => req("POST", "/api/auth/cadastro",
    { email: "mesma@bar.com", senha: `senha-${i}23`, nome_bar: `Bar Corrida ${i}` }, { "cf-connecting-ip": `198.18.0.${i}` })));
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 409]);
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM tenant_contas WHERE email = 'mesma@bar.com'").get() as { n: number }).n, 1);
});

test("limite: 30 PINs errados em paralelo, no máximo 5 passam do limite", async () => {
  const { req } = setup();
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246813" }, COMO_SUPORTE)).status, 200);
  const r = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/owner/login", { pin: String(100000 + i) }, { "cf-connecting-ip": `203.0.113.${i + 1}` })));
  const naoBarrados = r.filter((x) => x.status !== 429).length;
  assert.ok(naoBarrados <= 5, `${naoBarrados} tentativas passaram`);
});

function googleFalso(t: { after: (fn: () => void) => void }, sub: string, email: string) {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "https://accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email, sub, name: "Pessoa",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
}

test("google: e-mail com conta de senha e sem Google dá 409, não entra nem liga", async (t) => {
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  // Alguém cadastrou antes com o e-mail da dona (o cadastro não confirma o e-mail).
  const preCadastro = await criarBar(req, "Bar Plantado");
  googleFalso(t, "sub-da-dona", preCadastro.email);
  const r = await req("POST", "/api/auth/google", { id_token: "token-google" });
  assert.equal(r.status, 409);
  assert.equal(r.body.token, undefined);
  const conta = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = ?").get(preCadastro.email) as { google_sub: string };
  assert.equal(conta.google_sub, "");
});

test("google: conta achada pelo sub; primeira entrada cria o bar", async (t) => {
  const { req } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  googleFalso(t, "sub-novo", "nova@gmail.com");
  const primeira = await req("POST", "/api/auth/google", { id_token: "x", nome_bar: "Bar Google" }, { "cf-connecting-ip": "198.18.1.1" });
  assert.equal(primeira.status, 201, JSON.stringify(primeira.body));
  const segunda = await req("POST", "/api/auth/google", { id_token: "x" });
  assert.equal(segunda.status, 200);
  assert.equal(segunda.body.tenant, primeira.body.tenant);
});

test("recuperar: senha nova derruba os tokens antigos", async () => {
  const { req } = setup();
  const loja = await criarBar(req, "Bar Token");
  await criarPin(req, loja, "864213");
  const r = await req("POST", "/api/auth/recuperar", { email: loja.email, pin: "864213", senha: "nova1234" });
  assert.equal(r.status, 200);
  assert.equal((await req("GET", "/api/owner/resumo", undefined, loja.auth)).status, 401, "token antigo ainda vale");
  const novo = { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": loja.tenant };
  assert.equal((await req("GET", "/api/owner/resumo", undefined, novo)).status, 200);
});

test("pin: trocar pede o PIN atual ou a senha; derruba tokens antigos", async () => {
  const { req, sqlite } = setup();
  const loja = await criarBar(req, "Bar Pin");
  // PIN plantado pelo setup aberto antigo: a dona não o conhece.
  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run("hash-que-ninguem-sabe", loja.tenant);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "111111", senha_atual: "senha123" }, loja.auth)).status, 409);
  const semNada = await req("POST", "/api/owner/pin", { pin_novo: "111111" }, loja.auth);
  assert.equal(semNada.status, 401);
  const pinErrado = await req("POST", "/api/owner/pin", { pin_atual: "000000", pin_novo: "111111" }, loja.auth);
  assert.equal(pinErrado.status, 401);
  const semToken = await req("POST", "/api/owner/pin", { senha_atual: "senha123", pin_novo: "111111" }, { "x-facin-tenant": loja.tenant });
  assert.equal(semToken.status, 401);
  // PIN novo de 4 dígitos é recusado, mesmo com a senha certa.
  const curto = await req("POST", "/api/owner/pin", { senha_atual: "senha123", pin_novo: "1111" }, loja.auth);
  assert.equal(curto.status, 400);
  const comSenha = await req("POST", "/api/owner/pin", { senha_atual: "senha123", pin_novo: "111111" }, loja.auth);
  assert.equal(comSenha.status, 200, JSON.stringify(comSenha.body));
  assert.equal((await req("GET", "/api/owner/resumo", undefined, loja.auth)).status, 401, "token antigo ainda vale");
  const novo = { authorization: `Bearer ${comSenha.body.token}`, "x-facin-tenant": loja.tenant };
  const comPin = await req("POST", "/api/owner/pin", { pin_atual: "111111", pin_novo: "222222" }, novo);
  assert.equal(comPin.status, 200);
  const login = await req("POST", "/api/owner/login", { pin: "222222" }, { "x-facin-tenant": loja.tenant });
  assert.equal(login.status, 200);
});

test("público: bar que não existe dá 404 e não grava nada", async () => {
  const { req, sqlite } = setup();
  const pedido = await req("POST", "/api/public/pedidos?tenant=bar-do-ze", {
    nome: "Plantado Pelo Atacante", telefone: "(81) 91111-2222", tipo: "retirada", itens: [{ produto_id: 1, quantidade: 1 }],
  });
  assert.equal(pedido.status, 404);
  for (const rota of ["loja", "cardapio", "mesas", "meus-pedidos"]) {
    assert.equal((await req("GET", `/api/public/${rota}?tenant=bar-do-ze`)).status, 404, rota);
  }
  for (const tabela of ["clientes", "tenant_plano", "pedidos"]) {
    const n = (sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = 'bar-do-ze'`).get() as { n: number }).n;
    assert.equal(n, 0, `${tabela} ganhou linha de bar que não existe`);
  }
  // O bar que nasce nesse endereço não herda cliente nenhum.
  const nasce = await criarBar(req, "Bar do Ze");
  assert.equal(nasce.tenant, "bar-do-ze");
  const clientes = await req("GET", "/api/owner/clientes", undefined, nasce.auth);
  assert.ok(!JSON.stringify(clientes.body).includes("Plantado"));
});

test("público: pedido tem limite por IP, teto de itens e não troca o nome do cliente", async () => {
  const { req, sqlite } = setup();
  const loja = await criarBar(req, "Bar Cheio");
  const produto = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? AND stock >= 100 LIMIT 1").get(loja.tenant) as { id: number };
  sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES (?, 'Maria Real', '(81) 97777-6666')").run(loja.tenant);
  const url = `/api/public/pedidos?tenant=${loja.tenant}`;
  const pedido = (over: Record<string, unknown> = {}) => ({
    nome: "Zé Ninguém", telefone: "(81) 97777-6666", tipo: "retirada",
    itens: [{ produto_id: produto.id, quantidade: 1 }], observacoes: "x".repeat(5000), ...over,
  });
  const ip = { "cf-connecting-ip": "192.0.2.77" };
  const muito = await req("POST", url, pedido({ itens: [{ produto_id: produto.id, quantidade: 21 }] }), ip);
  assert.equal(muito.status, 400);
  const linhas = await req("POST", url, pedido({ itens: Array.from({ length: 21 }, () => ({ produto_id: produto.id, quantidade: 1 })) }), ip);
  assert.equal(linhas.status, 400);
  // O mesmo produto em várias linhas soma (antes, 20 linhas de 20 = 400 unidades).
  const repetido = await req("POST", url, pedido({ itens: [{ produto_id: produto.id, quantidade: 15 }, { produto_id: produto.id, quantidade: 15 }] }), ip);
  assert.equal(repetido.status, 400);
  const ok = await req("POST", url, pedido(), ip);
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const nome = sqlite.prepare("SELECT name FROM clientes WHERE tenant_id = ? AND phone = '(81) 97777-6666'").get(loja.tenant) as { name: string };
  assert.equal(nome.name, "Maria Real", "o pedido público trocou o nome do cliente");
  const obs = sqlite.prepare("SELECT observacoes FROM pedidos WHERE tenant_id = ? ORDER BY id DESC LIMIT 1").get(loja.tenant) as { observacoes: string };
  assert.ok(obs.observacoes.length <= 300);
  assert.equal(ok.body.pedido.cliente_id, undefined);
  // Erro de formulário não conta: 40 pedidos sem telefone não travam ninguém.
  for (let i = 0; i < 40; i++) {
    assert.equal((await req("POST", url, pedido({ telefone: "123" }), ip)).status, 400);
  }
  // LIMITE_PUBLICO: 30 pedidos válidos por hora por IP em cada bar; o 31º é barrado.
  const resto = [];
  for (let i = 0; i < 29; i++) resto.push((await req("POST", url, pedido(), ip)).status);
  assert.ok(resto.every((s) => s === 201), resto.join(","));
  assert.equal((await req("POST", url, pedido(), ip)).status, 429);
  // Outro IP segue pedindo (sem trava de bar inteiro por fora).
  assert.equal((await req("POST", url, pedido(), { "cf-connecting-ip": "192.0.2.78" })).status, 201);
  // Outro bar, mesmo IP: a chave leva o bar.
  const outro = await criarBar(req, "Bar Vizinho");
  const produtoOutro = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? AND stock >= 100 LIMIT 1").get(outro.tenant) as { id: number };
  assert.equal((await req("POST", `/api/public/pedidos?tenant=${outro.tenant}`, pedido({ itens: [{ produto_id: produtoOutro.id, quantidade: 1 }] }), ip)).status, 201);
});

test("público: rajada paralela de pedidos não passa do limite", async () => {
  const { req, sqlite } = setup();
  const loja = await criarBar(req, "Bar Rajada");
  const produto = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? AND stock >= 100 LIMIT 1").get(loja.tenant) as { id: number };
  const r = await Promise.all(Array.from({ length: 45 }, () => req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, {
    nome: "Rajada", telefone: "(81) 92222-3333", tipo: "retirada", itens: [{ produto_id: produto.id, quantidade: 1 }],
  }, { "cf-connecting-ip": "192.0.2.90" })));
  const aceitos = r.filter((x) => x.status === 201).length;
  assert.ok(aceitos <= 30, `${aceitos} pedidos passaram`);
  assert.ok(r.some((x) => x.status === 429));
});

test("público: consulta de pedido tem limite por bar e IP; código antigo não é aceito", async () => {
  const { req } = setup();
  const loja = await criarBar(req, "Bar Consulta");
  const outro = await criarBar(req, "Bar Consulta Dois");
  const ip = { "cf-connecting-ip": "192.0.2.120" };
  const url = (tenant: string, codigo: string) =>
    `/api/public/meus-pedidos?tenant=${tenant}&identificador=${codigo}&telefone=(81) 98888-7777`;
  // Código antigo (só número): recusado com aviso para falar com o bar, e não conta.
  for (let i = 0; i < 25; i++) {
    const antigo = await req("GET", url(loja.tenant, `PED-${i}`), undefined, ip);
    assert.equal(antigo.status, 400);
  }
  assert.match((await req("GET", url(loja.tenant, "PED-1"), undefined, ip)).body.error, /fale com o bar/);
  // LIMITE_CONSULTA: 20 em 15 min por bar e IP.
  for (let i = 0; i < 20; i++) {
    const r = await req("GET", url(loja.tenant, `PED-${i}-ABCDEF`), undefined, ip);
    assert.equal(r.status, 200);
  }
  assert.equal((await req("GET", url(loja.tenant, "PED-99-ABCDEF"), undefined, ip)).status, 429);
  // A chave é por bar: o mesmo IP segue consultando em outro bar.
  assert.equal((await req("GET", url(outro.tenant, "PED-99-ABCDEF"), undefined, ip)).status, 200);
});

test("público: com o grátis bloqueado, retirada também para (teto não é burlado)", async () => {
  const { req, sqlite } = setup();
  const loja = await criarBar(req, "Bar Teto");
  const produto = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? AND stock >= 100 LIMIT 1").get(loja.tenant) as { id: number };
  const mes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
  sqlite.prepare("INSERT INTO uso_mensal (tenant_id, mes, fechamentos) VALUES (?, ?, 10000)").run(loja.tenant, mes);
  sqlite.prepare("INSERT OR REPLACE INTO tenant_plano (tenant_id, plano, origem, carencia_mes, carencia_ate) VALUES (?, 'gratis', '', ?, '2000-01-01T00:00:00.000Z')").run(loja.tenant, mes);
  const r = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, {
    nome: "Retira", telefone: "(81) 92222-4444", tipo: "retirada", itens: [{ produto_id: produto.id, quantidade: 1 }],
  });
  assert.equal(r.status, 403);
});

test("produtos: preço, custo e estoque negativos ou não numéricos são recusados", async () => {
  const { req, sqlite } = setup();
  const loja = await criarBar(req, "Bar Preco");
  const produto = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? LIMIT 1").get(loja.tenant) as { id: number };
  for (const corpo of [{ price: -1 }, { stock: -5 }, { price: "abc" }, { stock: 1.5 }, { price: 1e12 }]) {
    assert.equal((await req("PUT", `/api/owner/produtos/${produto.id}`, corpo, loja.auth)).status, 400, JSON.stringify(corpo));
  }
  assert.equal((await req("POST", "/api/owner/produtos", { name: "Ruim", price: 10, cost: -3 }, loja.auth)).status, 400);
  assert.equal((await req("PUT", `/api/owner/produtos/${produto.id}`, { price: 15, stock: 7 }, loja.auth)).status, 200);
});
