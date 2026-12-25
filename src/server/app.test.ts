import test from "node:test";
import assert from "node:assert/strict";
import { makeClient } from "./test-client.ts";

function setup(envExtra: Record<string, unknown> = {}) {
  return makeClient(envExtra);
}

/** Estoque e id interno só aparecem no painel do dono, nunca no público. */
async function estoqueDe(req: Awaited<ReturnType<typeof setup>>["req"], id: number): Promise<number> {
  const r = await req("/api/owner/produtos");
  return r.body.produtos.find((p: any) => p.id === id).stock;
}
async function idDoPedido(req: Awaited<ReturnType<typeof setup>>["req"], identifier: string): Promise<number> {
  const r = await req("/api/owner/pedidos");
  return r.body.pedidos.find((p: any) => p.identifier === identifier).id;
}

const PEDIDO = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Cliente Teste", telefone: "(81) 99999-8888",
  tipo: "mesa", mesa_numero: 3,
  itens: [{ produto_id: 1, quantidade: 1 }, { produto_id: 4, quantidade: 2 }],
  ...over,
});

test("API: seed do piloto carrega cardápio, mesas e atendentes", async () => {
  const { req } = await setup();
  const cardapio = await req("/api/public/cardapio");
  assert.equal(cardapio.res.status, 200);
  assert.equal(cardapio.body.categorias.length, 4);
  assert.equal(cardapio.body.produtos.length, 10);
  const batata = cardapio.body.produtos.find((p: any) => p.name === "Batata frita");
  assert.equal(batata.price, 32);
  const longNeck = cardapio.body.produtos.find((p: any) => p.name === "Long neck");
  assert.equal(longNeck.price, 12);
  const mesas = await req("/api/public/mesas");
  assert.equal(mesas.body.mesas.length, 10);
  const atendentes = await req("/api/owner/atendentes");
  assert.equal(atendentes.body.atendentes.length, 3);
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.pix.configurado, false);
  assert.equal(loja.body.nome, "Bar Piloto");
});

test("API: pedido público por mesa (com o código do QR) cria PED-N-XXXXXX, abre comanda e baixa estoque", async () => {
  const { req, codigoMesa } = await setup();
  const stockAntes = await estoqueDe(req, 1);
  // Sem o código do QR da mesa, nada vai para a mesa.
  const semCodigo = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(semCodigo.res.status, 403);
  const { res, body } = await req("/api/public/pedidos", { method: "POST", body: PEDIDO({ mesa_codigo: await codigoMesa(3) }) });
  assert.equal(res.status, 201);
  assert.match(body.identifier, /^PED-1-[2-9A-HJ-NP-Z]{6}$/);
  assert.equal(body.pedido.status, "recebido");
  assert.equal(body.total, 32 + 12 * 2);
  const comandas = await req("/api/owner/comandas?status=aberta");
  assert.equal(comandas.body.comandas.length, 1);
  assert.equal(comandas.body.comandas[0].identifier, "CMD-1");
  const mesas = await req("/api/owner/mesas");
  const mesa3 = mesas.body.mesas.find((m: any) => m.numero === 3);
  assert.equal(mesa3.status, "ocupada");
  assert.equal(await estoqueDe(req, 1), stockAntes - 1);
  // O cardápio público diz só se dá para pedir, sem estoque nem custo.
  const publico = (await req("/api/public/cardapio")).body.produtos.find((p: any) => p.id === 1);
  assert.equal(publico.stock, undefined);
  assert.equal(publico.cost, undefined);
  assert.equal(publico.disponivel, 1);
});

test("API: pedido rejeita telefone sem DDD e mesa inexistente", async () => {
  const { req } = await setup();
  const noDdd = await req("/api/public/pedidos", {
    method: "POST", body: PEDIDO({ telefone: "99999-8888" }),
  });
  assert.equal(noDdd.res.status, 400);
  const noMesa = await req("/api/public/pedidos", {
    method: "POST", body: PEDIDO({ mesa_numero: 99 }),
  });
  assert.equal(noMesa.res.status, 400);
  const vazio = await req("/api/public/pedidos", {
    method: "POST", body: PEDIDO({ itens: [] }),
  });
  assert.equal(vazio.res.status, 400);
});

test("API: comanda abre, lança itens e fecha com pagamento", async () => {
  const { req } = await setup();
  const mesas = await req("/api/owner/mesas");
  const mesa = mesas.body.mesas.find((m: any) => m.numero === 1);
  const aberta = await req("/api/owner/comandas", {
    method: "POST", body: JSON.stringify({ mesa_id: mesa.id }),
  });
  assert.equal(aberta.res.status, 201);
  const id = aberta.body.comanda.id;
  const lancar = await req(`/api/owner/comandas/${id}/itens`, {
    method: "POST",
    body: JSON.stringify({ itens: [{ produto_id: 2, quantidade: 1 }] }),
  });
  assert.equal(lancar.res.status, 200);
  assert.equal(lancar.body.comanda.subtotal, 45);
  const fechar = await req(`/api/owner/comandas/${id}/fechar`, {
    method: "POST", body: JSON.stringify({ forma_pagamento: "dinheiro" }),
  });
  assert.equal(fechar.res.status, 200);
  assert.equal(fechar.body.comanda.status, "fechada");
  const mesas2 = await req("/api/owner/mesas");
  assert.equal(mesas2.body.mesas.find((m: any) => m.id === mesa.id).status, "livre");
});

test("API: venda no balcão fecha na hora e entra no caixa", async () => {
  const { req } = await setup();
  const venda = await req("/api/owner/vendas/balcao", {
    method: "POST",
    body: JSON.stringify({
      itens: [{ produto_id: 8, quantidade: 2 }],
      forma_pagamento: "cartao",
      atendente_id: 1,
    }),
  });
  assert.equal(venda.res.status, 201);
  assert.equal(venda.body.pedido.tipo, "balcao");
  assert.equal(venda.body.pedido.status, "entregue");
  assert.equal(venda.body.pedido.total, 14);
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.body.por_forma.cartao, 14);
  assert.equal(caixa.body.saldo, 14);
});

test("API: estoque nunca fica negativo; cancelamento devolve", async () => {
  const { req } = await setup();
  const cardapio = await req("/api/owner/produtos");
  const agua = cardapio.body.produtos.find((p: any) => p.name === "Água");
  const demais = await req("/api/owner/vendas/balcao", {
    method: "POST",
    body: JSON.stringify({
      itens: [{ produto_id: agua.id, quantidade: agua.stock + 1 }],
      forma_pagamento: "dinheiro",
    }),
  });
  assert.equal(demais.res.status, 400);
  assert.ok(String(demais.body.error).includes("Estoque"));
  const pedido = await req("/api/public/pedidos", {
    method: "POST",
    body: PEDIDO({ itens: [{ produto_id: agua.id, quantidade: 3 }], tipo: "retirada" }),
  });
  assert.equal(pedido.res.status, 201);
  assert.equal(await estoqueDe(req, agua.id), agua.stock - 3);
  const cancel = await req(`/api/owner/pedidos/${await idDoPedido(req, pedido.body.identifier)}/status`, {
    method: "POST", body: JSON.stringify({ status: "cancelado" }),
  });
  assert.equal(cancel.res.status, 200);
  assert.equal(await estoqueDe(req, agua.id), agua.stock);
});

test("API: filtro por tenant_id isola os dados", async () => {
  const { req, call, codigoMesa } = await setup();
  const created = await req("/api/public/pedidos", { method: "POST", body: PEDIDO({ mesa_codigo: await codigoMesa(3) }) });
  assert.equal(created.res.status, 201);
  const mine = await req("/api/owner/pedidos");
  assert.ok(mine.body.pedidos.length >= 1);
  const conta = await call("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "outro@bar.com", senha: "senha123", nome_bar: "Outro Bar" }),
  });
  assert.equal(conta.res.status, 201);
  const outro = {
    authorization: `Bearer ${conta.body.token}`,
    "x-facin-tenant": conta.body.tenant as string,
  };
  const other = await call("/api/owner/pedidos", undefined, outro);
  assert.equal(other.res.status, 200);
  assert.equal(other.body.pedidos.length, 0);
  const prod = await call("/api/owner/produtos", {
    method: "POST",
    body: JSON.stringify({ name: "Produto outro", price: 9, stock: 5 }),
  }, outro);
  assert.equal(prod.res.status, 201);
  const mineCard = await req("/api/public/cardapio");
  assert.ok(!mineCard.body.produtos.some((p: any) => p.name === "Produto outro"));
});

test("API: transições de status do pedido", async () => {
  const { req } = await setup();
  const created = await req("/api/public/pedidos", {
    method: "POST", body: PEDIDO({ tipo: "retirada" }),
  });
  const id = await idDoPedido(req, created.body.identifier);
  const bad = await req(`/api/owner/pedidos/${id}/status`, {
    method: "POST", body: JSON.stringify({ status: "entregue" }),
  });
  assert.equal(bad.res.status, 400);
  assert.equal((await req(`/api/owner/pedidos/${id}/status`, {
    method: "POST", body: JSON.stringify({ status: "em_preparo" }),
  })).res.status, 200);
  assert.equal((await req(`/api/owner/pedidos/${id}/status`, {
    method: "POST", body: JSON.stringify({ status: "pronto" }),
  })).res.status, 200);
  assert.equal((await req(`/api/owner/pedidos/${id}/status`, {
    method: "POST", body: JSON.stringify({ status: "entregue" }),
  })).res.status, 200);
  const final = await req(`/api/owner/pedidos/${id}`);
  assert.equal(final.body.pedido.status, "entregue");
});

test("API: taxa de serviço opcional no fechamento", async () => {
  const { req } = await setup();
  await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ taxa_servico_ativa: true, taxa_servico_percent: 10 }),
  });
  const mesas = await req("/api/owner/mesas");
  const mesa = mesas.body.mesas[0];
  const aberta = await req("/api/owner/comandas", {
    method: "POST", body: JSON.stringify({ mesa_id: mesa.id }),
  });
  await req(`/api/owner/comandas/${aberta.body.comanda.id}/itens`, {
    method: "POST",
    body: JSON.stringify({ itens: [{ produto_id: 1, quantidade: 1 }] }),
  });
  const detalhe = await req(`/api/owner/comandas/${aberta.body.comanda.id}`);
  assert.equal(detalhe.body.comanda.subtotal, 32);
  assert.equal(detalhe.body.comanda.taxa_servico, 3.2);
  assert.equal(detalhe.body.comanda.total, 35.2);
  await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ taxa_servico_ativa: false, taxa_servico_percent: 0 }),
  });
});

test("API: health e privacidade", async () => {
  const { req, app, env } = await setup();
  const health = await req("/api/health");
  assert.equal(health.body.app, "facin-bar");
  const priv = await app.request("/privacidade", {}, env);
  assert.equal(priv.status, 200);
  const html = await priv.text();
  assert.ok(html.includes("cardápio, as mesas e as comandas"));
  assert.equal(html.includes("plataforma"), false);
  assert.ok(html.includes("facin.app"));
});
