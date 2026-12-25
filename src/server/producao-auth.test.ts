/**
 * Passe de produção: o token da conta e a sessão por PIN autorizam as
 * rotas do dono. Sem credencial, 401. Token de outro tenant, 401. Não
 * existe mais Cloudflare Access. O PIN de um bar cadastrado só nasce com
 * o token da conta.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { makeClient } from "./test-client.ts";

function dono(token: string, tenant: string) {
  return { authorization: `Bearer ${token}`, "x-facin-tenant": tenant };
}

test("producao: token de conta abre rota de dono; PIN só com a conta", async () => {
  const { call } = await makeClient({}, { anon: true });
  const cad = await call("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "dona@bar.com", senha: "senha123", nome_bar: "Bar da Dona" }),
  });
  assert.equal(cad.res.status, 201);
  const token = cad.body.token as string;
  const tenant = cad.body.tenant as string;
  const resumo = await call("/api/owner/resumo", undefined, dono(token, tenant));
  assert.equal(resumo.res.status, 200, JSON.stringify(resumo.body));
  const sem = await call("/api/owner/resumo", undefined, { "x-facin-tenant": tenant });
  assert.equal(sem.res.status, 401);

  const outro = await call("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "outro@bar.com", senha: "senha123", nome_bar: "Outro Bar" }),
  });
  assert.equal(outro.res.status, 201);
  const cruzado = await call("/api/owner/resumo", undefined, dono(token, outro.body.tenant as string));
  assert.ok(cruzado.res.status === 401 || cruzado.res.status === 403);

  // Sem token (e sem o segredo do suporte), setup de bar cadastrado: 404.
  const pinAnonimo = await call("/api/owner/setup", {
    method: "POST",
    body: JSON.stringify({ pin: "432109" }),
  }, { "x-facin-tenant": tenant });
  assert.equal(pinAnonimo.res.status, 404);
  // O token sozinho não cria PIN: pede a senha da conta.
  const soToken = await call("/api/owner/setup", {
    method: "POST",
    body: JSON.stringify({ pin: "432109" }),
  }, dono(token, tenant));
  assert.equal(soToken.res.status, 401);
  const pinSetup = await call("/api/owner/setup", {
    method: "POST",
    body: JSON.stringify({ pin: "432109", senha_atual: "senha123" }),
  }, dono(token, tenant));
  assert.equal(pinSetup.res.status, 200, JSON.stringify(pinSetup.body));
  // Criar o PIN troca o segredo: o token de antes sai, o novo vale.
  assert.equal((await call("/api/owner/resumo", undefined, dono(token, tenant))).res.status, 401);
  assert.equal((await call("/api/owner/resumo", undefined, dono(pinSetup.body.token as string, tenant))).res.status, 200);
  const pinLogin = await call("/api/owner/login", {
    method: "POST",
    body: JSON.stringify({ pin: "432109" }),
  }, { "x-facin-tenant": tenant });
  assert.equal(pinLogin.res.status, 200);
  const porPin = await call("/api/owner/resumo", undefined, dono(pinLogin.body.token as string, tenant));
  assert.equal(porPin.res.status, 200);
  const me = await call("/api/owner/me", undefined, dono(pinLogin.body.token as string, tenant));
  assert.equal(me.body.tenant, tenant);
});

test("producao: sem token, rota de dono continua 401", async () => {
  const { call } = await makeClient({}, { anon: true });
  const resumo = await call("/api/owner/resumo");
  assert.equal(resumo.res.status, 401);
  const ajustes = await call("/api/settings");
  assert.equal(ajustes.res.status, 401);
});

test("producao: nome vazio de ajustes nasce de tenants.nome e grava em configuracoes", async () => {
  const { call, db } = await makeClient({}, { anon: true });
  const cad = await call("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "nome@bar.com", senha: "senha123", nome_bar: "Boteco da Praia" }),
  });
  assert.equal(cad.res.status, 201);
  const tenant = cad.body.tenant as string;
  const headers = dono(cad.body.token as string, tenant);
  const vazio = await db.get<{ nome: string }>(
    "SELECT nome FROM configuracoes WHERE tenant_id = ?",
    [tenant],
  );
  assert.equal((vazio?.nome ?? "").trim(), "");
  const settings = await call("/api/settings", undefined, headers);
  assert.equal(settings.res.status, 200);
  assert.equal(settings.body.nome, "Boteco da Praia");
  const put = await call("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ nome: "Boteco Novo" }),
  }, headers);
  assert.equal(put.res.status, 200);
  assert.equal(put.body.settings.nome, "Boteco Novo");
  const gravado = await db.get<{ nome: string }>(
    "SELECT nome FROM configuracoes WHERE tenant_id = ?",
    [tenant],
  );
  assert.equal(gravado?.nome, "Boteco Novo");
  await db.run("UPDATE tenants SET nome = ? WHERE tenant_id = ?", ["Nome Antigo", tenant]);
  const deNovo = await call("/api/settings", undefined, headers);
  assert.equal(deNovo.body.nome, "Boteco Novo");
});

test("producao: recuperar senha com e-mail e PIN", async () => {
  const { call } = await makeClient({}, { anon: true });
  const cad = await call("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "recuperar@bar.com", senha: "senha123", nome_bar: "Bar da Recuperação" }),
  });
  const tenant = cad.body.tenant as string;
  const pin = await call("/api/owner/setup", {
    method: "POST",
    body: JSON.stringify({ pin: "246813", senha_atual: "senha123" }),
  }, dono(cad.body.token as string, tenant));
  assert.equal(pin.res.status, 200);
  const ruim = await call("/api/auth/recuperar", {
    method: "POST",
    body: JSON.stringify({ email: "recuperar@bar.com", pin: "000000", senha: "nova123" }),
  });
  assert.equal(ruim.res.status, 401);
  const ok = await call("/api/auth/recuperar", {
    method: "POST",
    body: JSON.stringify({ email: "recuperar@bar.com", pin: "246813", senha: "nova123" }),
  });
  assert.equal(ok.res.status, 200);
  assert.equal(ok.body.tenant, tenant);
  const login = await call("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "recuperar@bar.com", senha: "nova123" }),
  });
  assert.equal(login.res.status, 200);
  const resumo = await call("/api/owner/resumo", undefined, dono(login.body.token as string, tenant));
  assert.equal(resumo.res.status, 200);
});
