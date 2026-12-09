import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

function setup(envExtra: Record<string, unknown> = {}) {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SHOP_NAME: "Bar Piloto", ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { app, env, req };
}

const PEDIDO = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Cliente Teste", telefone: "(81) 99999-8888",
  tipo: "mesa", mesa_numero: 3,
  itens: [{ produto_id: 1, quantidade: 1 }, { produto_id: 4, quantidade: 2 }],
  ...over,
});

test("API: seed do piloto carrega cardápio, mesas e atendentes", async () => {
  const { req } = setup();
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

test("API: pedido público por mesa cria PED-N, abre comanda e baixa estoque", async () => {
  const { req } = setup();
  const antes = await req("/api/public/cardapio");
  const stockAntes = antes.body.produtos.find((p: any) => p.id === 1).stock;
  const { res, body } = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(res.status, 201);
  assert.equal(body.identifier, "PED-1");
  assert.equal(body.pedido.status, "recebido");
  assert.equal(body.total, 32 + 12 * 2);
  const comandas = await req("/api/owner/comandas?status=aberta");
  assert.equal(comandas.body.comandas.length, 1);
  assert.equal(comandas.body.comandas[0].identifier, "CMD-1");
  const mesas = await req("/api/owner/mesas");
  const mesa3 = mesas.body.mesas.find((m: any) => m.numero === 3);
  assert.equal(mesa3.status, "ocupada");
  const depois = await req("/api/public/cardapio");
  const stockDepois = depois.body.produtos.find((p: any) => p.id === 1).stock;
  assert.equal(stockDepois, stockAntes - 1);
});

test("API: pedido rejeita telefone sem DDD e mesa inexistente", async () => {
  const { req } = setup();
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
  const { req } = setup();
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
  const { req } = setup();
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
  const { req } = setup();
  const cardapio = await req("/api/public/cardapio");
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
  const stockMeio = (await req("/api/public/cardapio")).body.produtos.find((p: any) => p.id === agua.id).stock;
  assert.equal(stockMeio, agua.stock - 3);
  const cancel = await req(`/api/owner/pedidos/${pedido.body.pedido.id}/status`, {
    method: "POST", body: JSON.stringify({ status: "cancelado" }),
  });
  assert.equal(cancel.res.status, 200);
  const stockFim = (await req("/api/public/cardapio")).body.produtos.find((p: any) => p.id === agua.id).stock;
  assert.equal(stockFim, agua.stock);
});

test("API: filtro por tenant_id isola os dados", async () => {
  const { req } = setup();
  const created = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(created.res.status, 201);
  const mine = await req("/api/owner/pedidos");
  assert.ok(mine.body.pedidos.length >= 1);
  const other = await req("/api/owner/pedidos", undefined, { "x-facin-tenant": "outro-bar" });
  assert.equal(other.body.pedidos.length, 0);
  const prod = await req("/api/owner/produtos", {
    method: "POST",
    body: JSON.stringify({ name: "Produto outro", price: 9, stock: 5 }),
  }, { "x-facin-tenant": "outro-bar" });
  assert.equal(prod.res.status, 201);
  const mineCard = await req("/api/public/cardapio");
  assert.ok(!mineCard.body.produtos.some((p: any) => p.name === "Produto outro"));
});

test("API: transições de status do pedido", async () => {
  const { req } = setup();
  const created = await req("/api/public/pedidos", {
    method: "POST", body: PEDIDO({ tipo: "retirada" }),
  });
  const id = created.body.pedido.id;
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
  const { req } = setup();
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
  const { req, app, env } = setup();
  const health = await req("/api/health");
  assert.equal(health.body.app, "facin-bar");
  const priv = await app.request("/privacidade", {}, env);
  assert.equal(priv.status, 200);
  const html = await priv.text();
  assert.ok(html.includes("bar.facin.app é a plataforma de vendas e comandas"));
  assert.ok(html.includes("facin.app"));
});
