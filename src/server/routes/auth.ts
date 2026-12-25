/**
 * Auth de tenants — cadastro de bares, login e Google (Fase 3).
 *
 * Fluxos:
 *   - POST /api/auth/cadastro: cria a conta do bar (e-mail + senha), o
 *     tenant com slug único e o seed próprio. Devolve token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> token + tenant.
 *   - POST /api/auth/google: id_token do Google (GIS), conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado) ->
 *     conta por google_sub ou e-mail; cria o bar na primeira vez.
 *     Sem GOOGLE_CLIENT_ID, 503.
 *   - POST /api/auth/recuperar: e-mail + PIN do bar DONO do e-mail ->
 *     senha nova só desse e-mail. O tenant do pedido não conta.
 *   - POST /api/auth/slug: troca o endereço do bar uma vez só, antes do
 *     plano pago, movendo TODAS as tabelas do tenant.
 *
 * Limites (core/limite.ts): login e recuperação com 5 erros por e-mail
 * (a recuperação também conta no PIN do bar) ou 20 por IP em 15 min
 * bloqueiam; cadastro (e-mail ou Google) no máximo 5 por IP por hora.
 * Senha e PIN em PBKDF2; hash antigo é refeito no login certo.
 *
 * Não existe mais entrada pelo Cloudflare Access (/api/auth/access/*)
 * nem criação de bar por um dono logado (/api/auth/tenants).
 */
import { Hono } from "hono";
import { get, run } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug } from "../lib/tenancy.ts";
import { signOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, generateJwtSecret } from "../core/cripto.ts";
import { verificarIdTokenGoogle } from "../core/google.ts";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, segundosBloqueado,
  registrarTentativa, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { requireOwner } from "../lib/auth.ts";
import { lerPlano } from "../lib/plg.ts";
import { seedTenant } from "../seed.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";

export const authRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Todas as tabelas com tenant_id, inclusive plano, uso do mês e o limite
 * de fechamentos. `tenants` e `tenant_contas` vão à parte.
 */
const TENANT_TABLES = [
  "categorias", "produtos", "mesas", "atendentes", "clientes",
  "comandas", "comanda_itens", "pedidos", "pedido_itens",
  "caixa_movimentos", "caixa_dias", "lembretes_fila",
  "mensagens_agendadas", "mensagem_envios", "configuracoes", "owner_auth",
  "tenant_plano", "uso_mensal", "uso_eventos",
];

async function tenantSecret(tenant: string): Promise<string> {
  const row = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (row?.jwt_secret) return row.jwt_secret;
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, generateJwtSecret()],
  );
  const salvo = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  );
  if (!salvo?.jwt_secret) throw new Error("Não foi possível criar o segredo da conta.");
  return salvo.jwt_secret;
}

async function issueToken(tenant: string): Promise<string> {
  return signOwnerToken(await tenantSecret(tenant), tenant, 24 * 60 * 60);
}

/** Endereço já usado por um bar, ou com resto de conta/segredo de dono. */
async function slugOcupado(slug: string): Promise<boolean> {
  if (slug === "default") return true;
  if (await get("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [slug]).catch(() => null)) return true;
  if (await get("SELECT tenant_id FROM owner_auth WHERE tenant_id = ?", [slug]).catch(() => null)) return true;
  if (await get("SELECT id FROM tenant_contas WHERE tenant_id = ?", [slug]).catch(() => null)) return true;
  return false;
}

async function findOrCreateTenantForEmail(
  email: string, nomeBar: string, googleSub?: string,
): Promise<{ tenant: string; created: boolean }> {
  const existing = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (existing?.tenant_id) {
    if (googleSub) {
      await run(
        "UPDATE tenant_contas SET google_sub = ? WHERE email = ? AND COALESCE(google_sub, '') = ''", [googleSub, email],
      );
    }
    return { tenant: existing.tenant_id, created: false };
  }
  let slug = slugifyTenant(nomeBar) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `bar-${Date.now().toString(36)}`;
  let candidate = slug;
  let n = 2;
  // Um bar novo nunca herda conta ou segredo de dono que sobrou num slug.
  while (await slugOcupado(candidate)) {
    candidate = `${slug}-${n++}`;
  }
  await run("INSERT INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')", [candidate, nomeBar]);
  await run(
    "INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [candidate, generateJwtSecret()],
  );
  await run(
    "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, '', ?)",
    [candidate, email, nomeBar, googleSub ?? ""],
  );
  await seedTenant(candidate);
  return { tenant: candidate, created: true };
}

authRoutes.post("/api/auth/cadastro", async (c) => {
  const chaveIp = `comecar:${ipDoPedido(c)}`;
  const espera = await segundosBloqueado([chaveIp]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_bar?: string; nome_estudio?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nomeBar = String(body?.nome_bar ?? body?.nome_estudio ?? body?.nome ?? "").trim();
  if (!EMAIL_RE.test(email)) return c.json({ error: "E-mail inválido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa de pelo menos 6 caracteres." }, 400);
  if (nomeBar.length < 2) return c.json({ error: "Informe o nome do bar." }, 400);
  const dupe = await get<{ email: string }>(
    "SELECT email FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (dupe) return c.json({ error: "Este e-mail já tem conta." }, 409);
  const { tenant } = await findOrCreateTenantForEmail(email, nomeBar);
  await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(senha), email]);
  await registrarTentativa(chaveIp, LIMITE_CADASTRO);
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha inválidos." }, 400);
  const chaves = [`senha:${email}`, `ip:${ipDoPedido(c)}`];
  const espera = await segundosBloqueado(chaves);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string; senha_hash: string }>(
    "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    await registrarTentativa(chaves[0], LIMITE_CONTA);
    await registrarTentativa(chaves[1], LIMITE_IP);
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaves[0]);
  if (hashLegado(conta.senha_hash)) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(senha), email]);
  }
  const token = await issueToken(conta.tenant_id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

/**
 * Senha nova com o PIN do bar. O PIN conferido é sempre o do bar DONO do
 * e-mail (nunca o tenant do pedido), e só a senha desse e-mail muda: o PIN
 * de um bar não troca a senha de outro. Os erros contam no e-mail, no PIN
 * desse bar (o mesmo contador do login por PIN, para não virar um segundo
 * caminho de força bruta) e no IP.
 */
authRoutes.post("/api/auth/recuperar", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; pin?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const pin = String(body?.pin ?? "").trim();
  const senha = String(body?.senha ?? "");
  const recusa = () => c.json({ error: "Não foi possível criar uma senha nova. Confira o e-mail, o PIN e tente de novo." }, 401);
  if (!EMAIL_RE.test(email) || senha.length < 6 || !isValidPin(pin)) return recusa();
  const chaveEmail = `senha:${email}`;
  const chaveIp = `ip:${ipDoPedido(c)}`;
  let espera = await segundosBloqueado([chaveEmail, chaveIp]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (!conta) {
    await registrarTentativa(chaveEmail, LIMITE_CONTA);
    await registrarTentativa(chaveIp, LIMITE_IP);
    return recusa();
  }
  const chavePin = `pin:${conta.tenant_id}`;
  espera = await segundosBloqueado([chavePin]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const row = await get<{ pin_hash: string }>(
    "SELECT pin_hash FROM owner_auth WHERE tenant_id = ?", [conta.tenant_id],
  ).catch(() => null);
  if (!row?.pin_hash || !(await verifyPin(pin, row.pin_hash))) {
    await registrarTentativa(chaveEmail, LIMITE_CONTA);
    await registrarTentativa(chavePin, LIMITE_CONTA);
    await registrarTentativa(chaveIp, LIMITE_IP);
    return recusa();
  }
  await limparTentativas(chaveEmail);
  await limparTentativas(chavePin);
  if (hashLegado(row.pin_hash)) {
    await run(
      "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?",
      [await hashPin(pin), conta.tenant_id],
    );
  }
  await run(
    "UPDATE tenant_contas SET senha_hash = ? WHERE email = ? AND tenant_id = ?",
    [await hashPin(senha), email, conta.tenant_id],
  );
  const token = await issueToken(conta.tenant_id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as { id_token?: string; nome_bar?: string; nome_estudio?: string } | null;
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  const conta = await get<{ tenant_id: string; email: string }>(
    "SELECT tenant_id, email FROM tenant_contas WHERE google_sub = ? OR email = ?", [claims.sub, claims.email],
  ).catch(() => null);
  if (conta) {
    await run(
      "UPDATE tenant_contas SET google_sub = ? WHERE email = ? AND COALESCE(google_sub, '') = ''",
      [claims.sub, conta.email],
    );
    const token = await issueToken(conta.tenant_id);
    return c.json({ ok: true, token, tenant: conta.tenant_id });
  }
  // Primeira entrada pelo Google cria o bar: conta como cadastro.
  const chaveIp = `comecar:${ipDoPedido(c)}`;
  const espera = await segundosBloqueado([chaveIp]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nomeBar = String(body?.nome_bar ?? body?.nome_estudio ?? claims.nome ?? "").trim() || "Meu bar";
  const { tenant, created } = await findOrCreateTenantForEmail(claims.email, nomeBar, claims.sub);
  await registrarTentativa(chaveIp, LIMITE_CADASTRO);
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant, created }, created ? 201 : 200);
});

/**
 * Troca o endereço (slug) do bar. Uma vez só (`tenants.slug_trocado_em`) e
 * antes do plano pago: depois disso o endereço já está no cardápio impresso
 * e na conta do thelinkpays (que é o tenant_id), e quem troca é o suporte.
 * Move TODAS as tabelas do tenant, inclusive plano e uso do mês.
 */
authRoutes.post("/api/auth/slug", async (c) => {
  const tenant = tenantId(c);
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  if (!isValidTenantSlug(slug)) return c.json({ error: "Slug inválido. Use letras minúsculas, números e hífen." }, 400);
  if (slug === tenant) return c.json({ error: "Este já é o endereço do bar." }, 400);
  const atual = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (!atual) return c.json({ error: "Este bar não tem endereço para trocar. Fale com o suporte." }, 403);
  if (atual.slug_trocado_em) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  if ((await lerPlano(tenant)).plano === "pago") {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  if (await slugOcupado(slug)) return c.json({ error: "Este endereço já está em uso." }, 409);
  // Linhas soltas do endereço novo (ex.: plano lido por uma visita ao
  // cardápio com ?tenant=) bateriam na chave primária no meio da troca.
  for (const table of TENANT_TABLES) {
    await run(`DELETE FROM ${table} WHERE tenant_id = ?`, [slug]);
  }
  await run("UPDATE tenants SET tenant_id = ?, slug_trocado_em = datetime('now') WHERE tenant_id = ?", [slug, tenant]);
  await run("UPDATE tenant_contas SET tenant_id = ? WHERE tenant_id = ?", [slug, tenant]);
  for (const table of TENANT_TABLES) {
    await run(`UPDATE ${table} SET tenant_id = ? WHERE tenant_id = ?`, [slug, tenant]);
  }
  const token = await issueToken(slug);
  return c.json({ ok: true, tenant: slug, token });
});

authRoutes.get("/api/auth/me", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ tenant, shopName: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});
