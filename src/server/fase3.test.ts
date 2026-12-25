import test from "node:test";
import assert from "node:assert/strict";
import { makeClient } from "./test-client.ts";

function setup() {
  return makeClient();
}

async function loginAs(req: Awaited<ReturnType<typeof setup>>["req"], email: string, senha: string, nomeBar: string) {
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email, senha, nome_bar: nomeBar }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  return { token: cad.body.token as string, tenant: cad.body.tenant as string };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

test("fase3: cadastro cria tenant com seed próprio e slug único; login por e-mail e senha", async () => {
  const { req } = await setup();
  const { token, tenant } = await loginAs(req, "dono@barcentro.com", "senha123", "Bar do Centro");
  assert.equal(tenant, "bar-do-centro");
  const cardapio = await req(`/api/public/cardapio?tenant=${tenant}`, undefined, auth(token));
  assert.equal(cardapio.body.produtos.length, 10);
  const mesas = await req(`/api/public/mesas?tenant=${tenant}`);
  assert.equal(mesas.body.mesas.length, 10);
  const piloto = await req("/api/public/cardapio");
  assert.equal(piloto.body.produtos.length, 10);
  const dupe = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "dono@barcentro.com", senha: "outra123", nome_bar: "Outro" }),
  });
  assert.equal(dupe.res.status, 409);
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dono@barcentro.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  assert.equal(login.body.tenant, "bar-do-centro");
  const wrong = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dono@barcentro.com", senha: "errada" }),
  });
  assert.equal(wrong.res.status, 401);
});

test("fase3: trocar o slug move o tenant sem perder os pedidos", async () => {
  const { req } = await setup();
  const { token, tenant } = await loginAs(req, "dono@barcentro.com", "senha123", "Bar do Centro");
  const cardapio = await req(`/api/public/cardapio?tenant=${tenant}`);
  const produtoId = cardapio.body.produtos[0].id as number;
  const booked = await req(`/api/public/pedidos?tenant=${tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 99999-1111", tipo: "retirada",
      itens: [{ produto_id: produtoId, quantidade: 1 }],
    }),
  }, auth(token));
  assert.equal(booked.res.status, 201);
  const slug = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "bar-centro" }),
  }, { ...auth(token), "x-facin-tenant": tenant });
  assert.equal(slug.res.status, 200);
  assert.equal(slug.body.tenant, "bar-centro");
  const meus = await req(`/api/public/meus-pedidos?identificador=${booked.body.identifier}&telefone=(81) 99999-1111&tenant=bar-centro`);
  assert.equal(meus.body.pedidos.length, 1);
  assert.equal(meus.body.pedidos[0].identifier, booked.body.identifier);
  const stale = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "outro-slug" }),
  }, { ...auth(token), "x-facin-tenant": "bar-centro" });
  assert.equal(stale.res.status, 401);
  const relogin = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dono@barcentro.com", senha: "senha123" }),
  });
  assert.equal(relogin.res.status, 200);
  assert.equal(relogin.body.tenant, "bar-centro");
  const bad = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(relogin.body.token as string), "x-facin-tenant": "bar-centro" });
  assert.equal(bad.res.status, 400);
});

test("fase3: caixa registra entrada/saída e fecha o dia", async () => {
  const { req } = await setup();
  await req("/api/owner/caixa/movimentos", {
    method: "POST",
    body: JSON.stringify({ tipo: "entrada", forma_pagamento: "dinheiro", valor: 50, descricao: "Troco inicial" }),
  });
  await req("/api/owner/caixa/movimentos", {
    method: "POST",
    body: JSON.stringify({ tipo: "saida", valor: 20, descricao: "Compra de gelo" }),
  });
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.body.total_entradas, 50);
  assert.equal(caixa.body.total_saidas, 20);
  assert.equal(caixa.body.saldo, 30);
  const fechar = await req("/api/owner/caixa/fechar", { method: "POST", body: "{}" });
  assert.equal(fechar.res.status, 200);
  const novamente = await req("/api/owner/caixa/fechar", { method: "POST", body: "{}" });
  assert.equal(novamente.res.status, 400);
});
