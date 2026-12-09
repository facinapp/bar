import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { calcularTaxaServico, defaultSettings } from "./lib/settings.ts";
import { slugifyTenant, isValidTenantSlug } from "./lib/tenancy.ts";
import { isValidPin, hashPin, verifyPin, signOwnerToken, verifyOwnerToken } from "./lib/owner-crypto.ts";
import { listarRetorno } from "./lib/clientes.ts";
import { bindDatabase, run } from "./db.ts";

function setup(envExtra: Record<string, unknown> = {}) {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SHOP_NAME: "Bar Piloto", ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req, db };
}

test("bar: taxa de serviço desligada por padrão e cálculo percentual", () => {
  const base = defaultSettings();
  assert.equal(base.taxa_servico_ativa, false);
  assert.equal(calcularTaxaServico(base, 100), 0);
  assert.equal(calcularTaxaServico({ ...base, taxa_servico_ativa: true, taxa_servico_percent: 10 }, 32), 3.2);
  assert.equal(calcularTaxaServico({ ...base, taxa_servico_ativa: true, taxa_servico_percent: 10 }, 0), 0);
});

test("bar: slugify e validação de slug de tenant", () => {
  assert.equal(slugifyTenant("Bar do Centro"), "bar-do-centro");
  assert.equal(slugifyTenant("  Café  São  José "), "cafe-sao-jose");
  assert.equal(isValidTenantSlug("bar-centro"), true);
  assert.equal(isValidTenantSlug("default"), false);
  assert.equal(isValidTenantSlug("Bar"), false);
});

test("bar: PIN hash e token HMAC do dono", async () => {
  assert.equal(isValidPin("1234"), true);
  assert.equal(isValidPin("12"), false);
  const hash = await hashPin("123456");
  assert.ok(hash.includes("$"));
  assert.equal(await verifyPin("123456", hash), true);
  assert.equal(await verifyPin("000000", hash), false);
  const token = await signOwnerToken("segredo-teste-longo", "default", 60);
  assert.equal(await verifyOwnerToken(token, "segredo-teste-longo", "default"), true);
  assert.equal(await verifyOwnerToken(token, "outro", "default"), false);
  assert.equal(await verifyOwnerToken(token, "segredo-teste-longo", "outro"), false);
});

test("bar: pedido em mesa existente acrescenta na mesma comanda", async () => {
  const { req } = setup();
  const a = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente A", telefone: "(81) 98888-1111", tipo: "mesa", mesa_numero: 5,
      itens: [{ produto_id: 1, quantidade: 1 }],
    }),
  });
  assert.equal(a.res.status, 201);
  const b = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente A", telefone: "(81) 98888-1111", tipo: "mesa", mesa_numero: 5,
      itens: [{ produto_id: 4, quantidade: 1 }],
    }),
  });
  assert.equal(b.res.status, 201);
  const comandas = await req("/api/owner/comandas?status=aberta");
  assert.equal(comandas.body.comandas.length, 1);
  assert.equal(comandas.body.comandas[0].subtotal, 32 + 12);
  const detalhe = await req(`/api/owner/comandas/${comandas.body.comandas[0].id}`);
  assert.equal(detalhe.body.itens.length, 2);
});

test("bar: fechamento Pix exige confirmação manual", async () => {
  const { req } = setup({
    FACIN_PIX_CHAVE: "dono@bar.com",
    FACIN_PIX_NOME: "Bar Piloto",
    FACIN_PIX_CIDADE: "Recife",
  });
  const mesas = await req("/api/owner/mesas");
  const mesa = mesas.body.mesas[1];
  const aberta = await req("/api/owner/comandas", {
    method: "POST", body: JSON.stringify({ mesa_id: mesa.id }),
  });
  await req(`/api/owner/comandas/${aberta.body.comanda.id}/itens`, {
    method: "POST",
    body: JSON.stringify({ itens: [{ produto_id: 3, quantidade: 1 }] }),
  });
  const pendente = await req(`/api/owner/comandas/${aberta.body.comanda.id}/fechar`, {
    method: "POST", body: JSON.stringify({ forma_pagamento: "pix" }),
  });
  assert.equal(pendente.body.precisa_confirmacao_pix, true);
  assert.ok(pendente.body.pix_payload.startsWith("000202"));
  assert.equal(pendente.body.pix_configurado, true);
  const fechado = await req(`/api/owner/comandas/${aberta.body.comanda.id}/fechar`, {
    method: "POST", body: JSON.stringify({ forma_pagamento: "pix", pix_confirmado: true }),
  });
  assert.equal(fechado.res.status, 200);
  assert.equal(fechado.body.comanda.status, "fechada");
  assert.equal(fechado.body.comanda.forma_pagamento, "pix");
});

test("bar: loja publica pix configurado quando env tem chave e nome", async () => {
  const { req } = setup({
    FACIN_PIX_CHAVE: "chave-piloto",
    FACIN_PIX_NOME: "Bar Piloto",
  });
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.pix.configurado, true);
});

test("bar: hora de voltar lista cliente sem consumo recente", async () => {
  const { req, db } = setup();
  bindDatabase(db);
  await run(
    `INSERT INTO clientes (tenant_id, name, phone) VALUES ('default', 'Velho Cliente', '(81) 97777-0000')`,
  );
  const cliente = await db.get<{ id: number }>(
    "SELECT id FROM clientes WHERE phone = '(81) 97777-0000'",
  );
  await run(
    `INSERT INTO comandas (tenant_id, identifier, mesa_id, cliente_id, status, total, closed_at)
     VALUES ('default', 'CMD-OLD', 1, ?, 'fechada', 50, '2025-01-01 12:00:00')`,
    [cliente!.id],
  );
  const lista = await listarRetorno("default", 30, "2026-03-09");
  assert.ok(lista.some((r) => r.cliente_name === "Velho Cliente" && r.dias_sem_visita > 30));
  const api = await req("/api/owner/clientes/retorno");
  assert.equal(api.res.status, 200);
  assert.ok(api.body.lista.some((r: any) => r.cliente_name === "Velho Cliente"));
});

test("bar: meus-pedidos por telefone e tenant público por slug", async () => {
  const { req } = setup();
  await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Carla", telefone: "(81) 96666-5555", tipo: "retirada",
      itens: [{ produto_id: 9, quantidade: 1 }],
    }),
  });
  const meus = await req("/api/public/meus-pedidos?telefone=(81) 96666-5555");
  assert.equal(meus.body.pedidos.length, 1);
  const slug = await req("/api/public/tenant/default");
  assert.equal(slug.res.status, 200);
  assert.equal(slug.body.tenant, "default");
  const missing = await req("/api/public/tenant/nao-existe");
  assert.equal(missing.res.status, 404);
});
