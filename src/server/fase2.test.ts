import test from "node:test";
import assert from "node:assert/strict";
import { makeClient, SUPORTE_TESTE } from "./test-client.ts";

/** O PIN do piloto é criado pelo suporte (segredo no header). */
const SUPORTE = { "x-facin-suporte": SUPORTE_TESTE };

function setup(opts?: { anon?: boolean }) {
  return makeClient({}, opts);
}

test("fase2: status sem PIN diz que não há PIN; rota de dono sem credencial é 401", async () => {
  const { req } = await setup({ anon: true });
  const status = await req("/api/owner/status");
  assert.equal(status.res.status, 200);
  assert.equal(status.body.hasPin, false);
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 401);
});

test("fase2: criar PIN, segundo setup dá 409, login errado dá 401", async () => {
  const { req } = await setup({ anon: true });
  // Sem o segredo do suporte, nem o piloto numa instalação nova cria PIN.
  const anonimo = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) });
  assert.equal(anonimo.res.status, 404);
  const errado = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) }, { "x-facin-suporte": "chute" });
  assert.equal(errado.res.status, 404);
  const bad = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "12" }) }, SUPORTE);
  assert.equal(bad.res.status, 400);
  // PIN novo tem 6 a 8 dígitos.
  const curto = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "1234" }) }, SUPORTE);
  assert.equal(curto.res.status, 400);
  const created = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) }, SUPORTE);
  assert.equal(created.res.status, 200);
  const again = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "567890" }) }, SUPORTE);
  assert.equal(again.res.status, 409);
  const wrong = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "999999" }) });
  assert.equal(wrong.res.status, 401);
  const ok = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "123456" }) });
  assert.equal(ok.res.status, 200);
  assert.ok(typeof ok.body.token === "string" && ok.body.token.split(".").length === 3);
  assert.equal(ok.body.tenant, "default");
});

test("fase2: com PIN criado, rotas do dono sem token são 401; com token, 200", async () => {
  const { req } = await setup({ anon: true });
  await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) }, SUPORTE);
  const semToken = await req("/api/owner/resumo");
  assert.equal(semToken.res.status, 401);
  const login = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "123456" }) });
  const token = login.body.token as string;
  const comToken = await req("/api/owner/resumo", undefined, { authorization: `Bearer ${token}` });
  assert.equal(comToken.res.status, 200);
  const me = await req("/api/owner/me", undefined, { authorization: `Bearer ${token}` });
  assert.equal(me.res.status, 200);
  assert.equal(me.body.tenant, "default");
  const tokenErrado = await req("/api/owner/resumo", undefined, { authorization: "Bearer token.invalido.aqui" });
  assert.equal(tokenErrado.res.status, 401);
  const pub = await req("/api/public/cardapio");
  assert.equal(pub.res.status, 200);
  const status = await req("/api/owner/status");
  assert.equal(status.body.hasPin, true);
});

test("fase2: configurações do bar — ler, salvar, taxa de serviço", async () => {
  const { req } = await setup();
  const get = await req("/api/settings");
  assert.equal(get.res.status, 200);
  assert.equal(get.body.taxa_servico_ativa, false);
  assert.equal(get.body.taxa_servico_percent, 0);
  assert.equal(get.body.retorno_dias, 30);
  const ok = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({
      nome: "Bar do Centro", whatsapp: "(81) 99999-0000",
      taxa_servico_ativa: true, taxa_servico_percent: 10, retorno_dias: 21,
    }),
  });
  assert.equal(ok.res.status, 200);
  assert.equal(ok.body.settings.nome, "Bar do Centro");
  assert.equal(ok.body.settings.taxa_servico_ativa, true);
  assert.equal(ok.body.settings.taxa_servico_percent, 10);
  assert.equal(ok.body.settings.retorno_dias, 21);
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.nome, "Bar do Centro");
  assert.equal(loja.body.taxa_servico_ativa, true);
});
