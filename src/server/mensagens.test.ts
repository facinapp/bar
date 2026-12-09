import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { confirmacaoPedidoMessage, retornoMessage, renderMensagem, waMeLink } from "../shared/mensagens.ts";

function setup() {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SHOP_NAME: "Bar Piloto" };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

test("mensagens: confirmação e retorno em PT-BR; wa.me com DDI", () => {
  const conf = confirmacaoPedidoMessage({
    shopName: "Bar Piloto", clientName: "Ana Souza", identifier: "PED-1",
    itensResumo: "1x Batata frita", mesaOuRetirada: "Mesa 3",
  });
  assert.ok(conf.includes("Ana"));
  assert.ok(conf.includes("PED-1"));
  assert.ok(conf.includes("Mesa 3"));
  const ret = retornoMessage({ shopName: "Bar Piloto", clientName: "Bruno", diasSemVisita: 45 });
  assert.ok(ret.includes("Bruno"));
  assert.ok(ret.includes("mês") || ret.includes("meses"));
  assert.equal(renderMensagem("Oi, {nome}!", "Carla Mendes"), "Oi, Carla!");
  const link = waMeLink("(81) 99911-2233", "Oi");
  assert.ok(link.startsWith("https://wa.me/5581999112233"));
  assert.equal(waMeLink("99911-2233", "Oi"), "");
});

test("mensagens: pedido público gera fila; opt-out não gera", async () => {
  const { req } = setup();
  const pedido = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Ana Souza", telefone: "(81) 99911-2233", tipo: "retirada",
      itens: [{ produto_id: 1, quantidade: 1 }],
    }),
  });
  assert.equal(pedido.res.status, 201);
  const fila = await req("/api/lembretes");
  assert.ok(fila.body.fila.some((f: any) => f.identifier === "PED-1" && f.tipo === "confirmacao"));
  const item = fila.body.fila.find((f: any) => f.identifier === "PED-1");
  assert.ok(item.whatsapp_link.includes("wa.me"));
  const mark = await req(`/api/lembretes/${item.id}/enviado`, { method: "POST", body: "{}" });
  assert.equal(mark.res.status, 200);

  const clientes = await req("/api/owner/clientes");
  const ana = clientes.body.clientes.find((c: any) => c.phone.includes("99911"));
  await req(`/api/owner/clientes/${ana.id}`, {
    method: "PUT", body: JSON.stringify({ nao_receber_whatsapp: true }),
  });
  const pedido2 = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Ana Souza", telefone: "(81) 99911-2233", tipo: "retirada",
      itens: [{ produto_id: 5, quantidade: 1 }],
    }),
  });
  assert.equal(pedido2.res.status, 201);
  const fila2 = await req("/api/lembretes");
  assert.ok(!fila2.body.fila.some((f: any) => f.identifier === pedido2.body.identifier && f.status === "pendente"));
});

test("mensagens: mensagem manual com {nome} e lista de envios", async () => {
  const { req } = setup();
  const created = await req("/api/mensagens", {
    method: "POST",
    body: JSON.stringify({ titulo: "Promoção", mensagem: "Oi, {nome}! Hoje tem porção em dobro." }),
  });
  assert.equal(created.res.status, 201);
  assert.ok(created.body.envios >= 1);
  const detalhe = await req(`/api/mensagens/${created.body.id}`);
  assert.ok(detalhe.body.envios[0].mensagem.includes("Oi,"));
  assert.ok(detalhe.body.envios[0].whatsapp_link.includes("wa.me"));
});
