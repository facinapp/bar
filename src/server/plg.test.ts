/**
 * Plano do bar: o contador sobe no fechamento, a carência não trava a noite,
 * e o mês seguinte começa do zero.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { makeClient } from "./test-client.ts";
import { bindDatabase, run } from "./db.ts";
import { PLG } from "./lib/plg-config.ts";
import {
  MENSAGEM_BLOQUEIO,
  MENSAGEM_RECURSO_PAGO,
  mesSaoPaulo,
  partesSaoPaulo,
  registrarFechamento,
} from "./lib/plg.ts";

const auth = (token: string, tenant: string) => ({
  authorization: `Bearer ${token}`,
  "x-facin-tenant": tenant,
});

test("plg: o mês de São Paulo vira às 00:00, não no UTC", () => {
  const antes = partesSaoPaulo(new Date("2026-03-01T02:30:00.000Z"));
  assert.equal(antes.mes, 2);
  assert.equal(mesSaoPaulo(new Date("2026-03-01T02:30:00.000Z")), "2026-02");
  assert.equal(mesSaoPaulo(new Date("2026-03-01T03:00:00.000Z")), "2026-03");
  assert.equal(PLG.tetoFechamentosGratis, 200);
  assert.equal(PLG.carenciaHoras, 72);
});

test("plg: contador sobe só no fechamento e uma vez por registro", async () => {
  const { req, db } = await makeClient();
  bindDatabase(db);
  const mes = mesSaoPaulo();
  const mesas = await req("/api/owner/mesas");
  const mesa = mesas.body.mesas[0];
  const aberta = await req("/api/owner/comandas", {
    method: "POST",
    body: JSON.stringify({ mesa_id: mesa.id }),
  });
  assert.equal(aberta.res.status, 201);
  const antes = await req("/api/owner/plano");
  assert.equal(antes.body.fechamentos, 0);

  const fechou = await req(`/api/owner/comandas/${aberta.body.comanda.id}/fechar`, {
    method: "POST",
    body: JSON.stringify({ forma_pagamento: "dinheiro" }),
  });
  assert.equal(fechou.res.status, 200);
  const depois = await req("/api/owner/plano");
  assert.equal(depois.body.fechamentos, 1);

  const deNovo = await req(`/api/owner/comandas/${aberta.body.comanda.id}/fechar`, {
    method: "POST",
    body: JSON.stringify({ forma_pagamento: "dinheiro" }),
  });
  assert.equal(deNovo.res.status, 400);
  await registrarFechamento({ tenant: "default", tipo: "comanda", registroId: aberta.body.comanda.id });
  const ainda = await req("/api/owner/plano");
  assert.equal(ainda.body.fechamentos, 1);

  const cardapio = await req("/api/owner/produtos");
  const produto = cardapio.body.produtos[0];
  const venda = await req("/api/owner/vendas/balcao", {
    method: "POST",
    body: JSON.stringify({
      itens: [{ produto_id: produto.id, quantidade: 1 }],
      forma_pagamento: "dinheiro",
    }),
  });
  assert.equal(venda.res.status, 201);
  const comBalcao = await req("/api/owner/plano");
  assert.equal(comBalcao.body.fechamentos, 2);
  assert.equal(comBalcao.body.mes, mes);

  const janeiro = new Date("2026-01-15T15:00:00.000Z");
  const marco = new Date("2026-03-15T15:00:00.000Z");
  const a = await registrarFechamento({ tenant: "default", tipo: "comanda", registroId: 9001, agora: janeiro });
  const b = await registrarFechamento({ tenant: "default", tipo: "comanda", registroId: 9001, agora: janeiro });
  const c = await registrarFechamento({ tenant: "default", tipo: "comanda", registroId: 9002, agora: marco });
  assert.equal(a.contou, true);
  assert.equal(b.contou, false);
  assert.equal(a.fechamentos, 1);
  assert.equal(c.fechamentos, 1);
  assert.equal(mesSaoPaulo(janeiro), "2026-01");
  assert.equal(mesSaoPaulo(marco), "2026-03");
});

test("plg: teto abre carência sem bloquear; fim da carência só trava criação nova", async () => {
  const { req, db } = await makeClient();
  bindDatabase(db);
  const mes = mesSaoPaulo();
  await run(
    `INSERT INTO uso_mensal (tenant_id, mes, fechamentos) VALUES ('default', ?, 199)
     ON CONFLICT(tenant_id, mes) DO UPDATE SET fechamentos = 199`,
    [mes],
  );
  const mesas = await req("/api/owner/mesas");
  const livre = mesas.body.mesas.find((m: { status: string }) => m.status === "livre");
  const aberta = await req("/api/owner/comandas", {
    method: "POST",
    body: JSON.stringify({ mesa_id: livre.id }),
  });
  assert.equal(aberta.res.status, 201);
  const fechou = await req(`/api/owner/comandas/${aberta.body.comanda.id}/fechar`, {
    method: "POST",
    body: JSON.stringify({ forma_pagamento: "dinheiro" }),
  });
  assert.equal(fechou.res.status, 200);
  const noTeto = await req("/api/owner/plano");
  assert.equal(noTeto.body.fechamentos, 200);
  assert.equal(noTeto.body.estado, "carencia");
  assert.equal(noTeto.body.pode_criar, true);
  const ate = new Date(noTeto.body.carencia_ate).getTime();
  const horas = (ate - Date.now()) / (60 * 60 * 1000);
  assert.ok(horas > 71 && horas <= 72.1, `carência inesperada: ${horas}`);

  const durante = await req("/api/owner/mesas");
  const outra = durante.body.mesas.find((m: { status: string }) => m.status === "livre");
  const naCarencia = await req("/api/owner/comandas", {
    method: "POST",
    body: JSON.stringify({ mesa_id: outra.id }),
  });
  assert.equal(naCarencia.res.status, 201);

  await run(
    "UPDATE tenant_plano SET carencia_ate = ? WHERE tenant_id = 'default'",
    ["2000-01-01T00:00:00.000Z"],
  );
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.res.status, 200);
  const lista = await req("/api/owner/comandas?status=aberta");
  assert.equal(lista.res.status, 200);
  const fechaAberta = await req(`/api/owner/comandas/${naCarencia.body.comanda.id}/fechar`, {
    method: "POST",
    body: JSON.stringify({ forma_pagamento: "dinheiro" }),
  });
  assert.equal(fechaAberta.res.status, 200);

  const mesas2 = await req("/api/owner/mesas");
  const nova = mesas2.body.mesas.find((m: { status: string }) => m.status === "livre");
  const bloqueada = await req("/api/owner/comandas", {
    method: "POST",
    body: JSON.stringify({ mesa_id: nova.id }),
  });
  assert.equal(bloqueada.res.status, 403);
  assert.equal(bloqueada.body.error, MENSAGEM_BLOQUEIO);
  const cardapio = await req("/api/owner/produtos");
  const balcao = await req("/api/owner/vendas/balcao", {
    method: "POST",
    body: JSON.stringify({
      itens: [{ produto_id: cardapio.body.produtos[0].id, quantidade: 1 }],
      forma_pagamento: "dinheiro",
    }),
  });
  assert.equal(balcao.res.status, 403);
  const publico = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente",
      telefone: "(81) 99999-0001",
      tipo: "mesa",
      mesa_numero: nova.numero,
      mesa_codigo: nova.codigo,
      itens: [{ produto_id: cardapio.body.produtos[0].id, quantidade: 1 }],
    }),
  });
  assert.equal(publico.res.status, 403);
  const relatorio = await req("/api/owner/relatorio");
  assert.equal(relatorio.res.status, 403);
  assert.equal(relatorio.body.error, MENSAGEM_RECURSO_PAGO);
  const retorno = await req("/api/owner/clientes/retorno");
  assert.equal(retorno.res.status, 403);
});

test("plg: plano pago não bloqueia e a marca sai da página", async () => {
  const { req, call, db } = await makeClient({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  bindDatabase(db);
  const mes = mesSaoPaulo();
  const lojaGratis = await req("/api/public/loja");
  assert.equal(lojaGratis.body.marca, true);
  await run(
    `INSERT INTO uso_mensal (tenant_id, mes, fechamentos) VALUES ('default', ?, 250)
     ON CONFLICT(tenant_id, mes) DO UPDATE SET fechamentos = 250`,
    [mes],
  );
  await run(
    `UPDATE tenant_plano SET plano = 'gratis', carencia_mes = ?, carencia_ate = ?
     WHERE tenant_id = 'default'`,
    [mes, "2000-01-01T00:00:00.000Z"],
  );
  // O dono não marca o pago sozinho; a ativação manual é do suporte.
  const peloDono = await req("/api/owner/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago" }),
  });
  assert.equal(peloDono.res.status, 403);
  const ativou = await call("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago" }),
  }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(ativou.res.status, 200);
  assert.equal(ativou.body.plano.plano, "pago");
  assert.equal(ativou.body.plano.pode_criar, true);
  assert.equal(ativou.body.plano.marca, false);
  assert.equal(ativou.body.plano.usuarios_incluidos, 3);
  assert.equal(ativou.body.plano.proposta.pago_mensal, 29.9);
  assert.equal(ativou.body.plano.origem, "manual");

  const cardapio = await req("/api/owner/produtos");
  const venda = await req("/api/owner/vendas/balcao", {
    method: "POST",
    body: JSON.stringify({
      itens: [{ produto_id: cardapio.body.produtos[0].id, quantidade: 1 }],
      forma_pagamento: "pix",
    }),
  });
  assert.equal(venda.res.status, 201);
  const noites = await req("/api/owner/relatorio");
  assert.equal(noites.res.status, 200);
  assert.ok(noites.body.fechamentos >= 1);
  const lojaPaga = await req("/api/public/loja");
  assert.equal(lojaPaga.body.marca, false);
});

test("plg: tenant A não altera o uso do tenant B", async () => {
  const { call } = await makeClient({}, { anon: true });
  async function criar(email: string, nome: string) {
    const cad = await call("/api/auth/cadastro", {
      method: "POST",
      body: JSON.stringify({ email, senha: "senha123", nome_bar: nome }),
    });
    assert.equal(cad.res.status, 201);
    return { token: cad.body.token as string, tenant: cad.body.tenant as string };
  }
  const a = await criar("a@bar.com", "Bar A");
  const b = await criar("b@bar.com", "Bar B");
  const cardapio = await call("/api/owner/produtos", undefined, auth(a.token, a.tenant));
  const venda = await call("/api/owner/vendas/balcao", {
    method: "POST",
    body: JSON.stringify({
      itens: [{ produto_id: cardapio.body.produtos[0].id, quantidade: 1 }],
      forma_pagamento: "dinheiro",
    }),
  }, auth(a.token, a.tenant));
  assert.equal(venda.res.status, 201, JSON.stringify(venda.body));
  const planoA = await call("/api/owner/plano", undefined, auth(a.token, a.tenant));
  const planoB = await call("/api/owner/plano", undefined, auth(b.token, b.tenant));
  assert.equal(planoA.body.fechamentos, 1);
  assert.equal(planoB.body.fechamentos, 0);
  const lojaB = await call(`/api/public/loja?tenant=${b.tenant}`);
  assert.equal(lojaB.body.marca, true);
  assert.equal(lojaB.body.tenant, b.tenant);
});
