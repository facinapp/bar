/**
 * Auth de tenants — cadastro de bares, login e Google (Fase 3).
 *
 * Fluxos:
 *   - POST /api/auth/cadastro: cria a conta do bar (e-mail + senha), o
 *     tenant com slug único e o seed próprio. Devolve token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> token + tenant.
 *   - POST /api/auth/google: id_token do Google (GIS), conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado) ->
 *     conta só por google_sub (e-mail com senha e sem Google: 409); cria o
 *     bar na primeira vez. Sem GOOGLE_CLIENT_ID, 503.
 *   - POST /api/auth/recuperar: e-mail + PIN do bar DONO do e-mail ->
 *     senha nova só desse e-mail. O tenant do pedido não conta.
 *   - POST /api/auth/slug: troca o endereço do bar uma vez só, antes do
 *     plano pago, movendo TODAS as tabelas do tenant. Endereço em uso
 *     (qualquer linha em qualquer tabela) dá 409 e nada é apagado.
 *
 * Limites (core/limite.ts, `tentar` conta antes de conferir): login e
 * recuperação com 5 tentativas por e-mail (a recuperação também conta no
 * PIN do bar) ou 20 por IP em 15 min; cadastro (e-mail ou Google) no máximo
 * 5 por IP por hora. Cada bloqueio seguido dobra o anterior.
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
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { requireOwner } from "../lib/auth.ts";
import { lerPlano } from "../lib/plg.ts";
import { sincronizarPlano, thelinkpaysLigado } from "../lib/thelinkpays.ts";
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

/**
 * Linhas que uma rota pública criava sozinha para qualquer `?tenant=`, mesmo
 * de bar que não existe: só a linha de plano grátis, nunca mexida. É a ÚNICA
 * sobra que pode ser apagada para liberar um endereço, e só quando nenhuma
 * outra tabela tem linha desse endereço.
 */
const SOBRA_PREGUICOSA = "tenant_id = ? AND plano = 'gratis' AND COALESCE(origem, '') = '' AND COALESCE(ativado_em, '') = '' AND COALESCE(carencia_mes, '') = ''";

/**
 * Endereço em uso: qualquer linha dele em `tenants`, `tenant_contas`, nos
 * slugs aposentados ou em QUALQUER tabela com tenant_id (a mesma lista que a
 * troca move). Um bar antigo sem linha em `tenants` (criado pelo setup de PIN
 * antigo ou pelo modo piloto) continua em uso pelos dados dele: nunca é
 * apagado nem tomado. A única exceção é a linha de plano grátis criada por
 * uma visita pública (`SOBRA_PREGUICOSA`).
 */
async function slugOcupado(slug: string): Promise<boolean> {
  if (slug === "default") return true;
  if (await get("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [slug]).catch(() => null)) return true;
  if (await get("SELECT id FROM tenant_contas WHERE tenant_id = ?", [slug]).catch(() => null)) return true;
  if (await get("SELECT slug FROM slugs_aposentados WHERE slug = ?", [slug])) return true;
  for (const table of TENANT_TABLES) {
    if (table === "tenant_plano") {
      const plano = await get<{ tenant_id: string }>(
        `SELECT tenant_id FROM tenant_plano WHERE tenant_id = ? AND NOT (${SOBRA_PREGUICOSA})`, [slug, slug],
      );
      if (plano) return true;
      continue;
    }
    // Sem .catch: se a consulta falhar, o endereço NÃO é dado como livre.
    if (await get(`SELECT 1 AS um FROM ${table} WHERE tenant_id = ? LIMIT 1`, [slug])) return true;
  }
  return false;
}

/** Apaga a sobra de plano grátis de um endereço livre (ver `SOBRA_PREGUICOSA`). */
async function limparSobraPreguicosa(slug: string): Promise<void> {
  await run(`DELETE FROM tenant_plano WHERE ${SOBRA_PREGUICOSA}`, [slug]);
}

/**
 * Cria a conta, o bar (slug livre) e o seed. Nunca reaproveita conta: e-mail
 * já cadastrado devolve `created: false` e nada muda. O slug pula para
 * `-2`, `-3`... enquanto o endereço estiver em uso (`slugOcupado`), então um
 * cadastro nunca herda os dados nem o segredo de um bar antigo.
 */
async function criarBarParaEmail(
  email: string, nomeBar: string, googleSub?: string,
): Promise<{ tenant: string; created: boolean }> {
  const existing = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (existing?.tenant_id) return { tenant: existing.tenant_id, created: false };
  let slug = slugifyTenant(nomeBar) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `bar-${Date.now().toString(36)}`;
  let candidate = slug;
  let n = 2;
  // Um bar novo nunca herda conta, dado ou segredo de dono que sobrou num slug.
  while (await slugOcupado(candidate)) {
    candidate = `${slug}-${n++}`;
  }
  await limparSobraPreguicosa(candidate);
  await run("INSERT INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')", [candidate, nomeBar]);
  await run(
    "INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [candidate, generateJwtSecret()],
  );
  const conta = await run(
    "INSERT OR IGNORE INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, '', ?)",
    [candidate, email, nomeBar, googleSub ?? ""],
  );
  if (!conta.changes) {
    // Outro cadastro com o mesmo e-mail ganhou a corrida: desfaz o bar vazio.
    await run("DELETE FROM owner_auth WHERE tenant_id = ?", [candidate]);
    await run("DELETE FROM tenants WHERE tenant_id = ?", [candidate]);
    return { tenant: "", created: false };
  }
  await seedTenant(candidate);
  return { tenant: candidate, created: true };
}

/**
 * Senha ou PIN trocados: um segredo novo derruba todos os tokens que já
 * foram emitidos para o bar, e o pedido recebe um token novo.
 */
async function trocarSegredo(tenant: string): Promise<string> {
  const segredo = generateJwtSecret();
  await run(
    "UPDATE owner_auth SET jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ?",
    [segredo, tenant],
  );
  return signOwnerToken(segredo, tenant, 24 * 60 * 60);
}

authRoutes.post("/api/auth/cadastro", async (c) => {
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_bar?: string; nome_estudio?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nomeBar = String(body?.nome_bar ?? body?.nome_estudio ?? body?.nome ?? "").trim().slice(0, 80);
  if (!EMAIL_RE.test(email)) return c.json({ error: "E-mail inválido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa de pelo menos 6 caracteres." }, 400);
  if (nomeBar.length < 2) return c.json({ error: "Informe o nome do bar." }, 400);
  // Conta só o cadastro com o formulário certo: erro de digitação não bloqueia
  // quem está atrás do mesmo IP.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const { tenant, created } = await criarBarParaEmail(email, nomeBar);
  // E-mail já cadastrado (ou cadastro simultâneo): nunca grava senha nem
  // emite token de uma conta que já existe.
  if (!created) return c.json({ error: "Este e-mail já tem conta." }, 409);
  const gravou = await run(
    "UPDATE tenant_contas SET senha_hash = ? WHERE email = ? AND tenant_id = ? AND senha_hash = ''",
    [await hashPin(senha), email, tenant],
  );
  if (!gravou.changes) return c.json({ error: "Este e-mail já tem conta." }, 409);
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha inválidos." }, 400);
  const chaveConta = `senha:${email}`;
  // Conta a tentativa ANTES de conferir: rajada em paralelo não passa do limite.
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string; senha_hash: string }>(
    "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  if (hashLegado(conta.senha_hash)) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(senha), email]);
  }
  const token = await issueToken(conta.tenant_id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

/**
 * Senha nova com o PIN do bar. O PIN conferido é sempre o do bar DONO do
 * e-mail (nunca o tenant do pedido), e só a senha desse e-mail muda: o PIN
 * de um bar não troca a senha de outro. Cada pedido conta no e-mail, no PIN
 * desse bar (o mesmo contador do login por PIN, para não virar um segundo
 * caminho de força bruta) e no IP. A senha nova troca o segredo do bar:
 * tokens antigos param de valer.
 */
authRoutes.post("/api/auth/recuperar", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; pin?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const pin = String(body?.pin ?? "").trim();
  const senha = String(body?.senha ?? "");
  const recusa = () => c.json({ error: "Não foi possível criar uma senha nova. Confira o e-mail, o PIN e tente de novo." }, 401);
  if (!EMAIL_RE.test(email) || senha.length < 6 || !isValidPin(pin)) return recusa();
  const chaveEmail = `senha:${email}`;
  let espera = await tentar([[chaveEmail, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (!conta) return recusa();
  const chavePin = `pin:${conta.tenant_id}`;
  espera = await tentar([[chavePin, LIMITE_CONTA]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const row = await get<{ pin_hash: string }>(
    "SELECT pin_hash FROM owner_auth WHERE tenant_id = ?", [conta.tenant_id],
  ).catch(() => null);
  if (!row?.pin_hash || !(await verifyPin(pin, row.pin_hash))) return recusa();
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
  const token = await trocarSegredo(conta.tenant_id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

/**
 * Google: a conta é achada só pelo `google_sub`, e o e-mail verificado do
 * token tem de ser o e-mail da conta (id plantado → 409). O e-mail sozinho nunca
 * liga nem entra: quem se cadastrou antes com o e-mail de outra pessoa (o
 * cadastro não confirma o e-mail) não recebe o login Google dela. E-mail
 * com conta de senha e sem Google → 409, entrar com a senha. A única ligação
 * por e-mail é a de conta antiga sem senha e sem Google (criada pelo Access),
 * que não tem outro jeito de entrar.
 */
authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as { id_token?: string; nome_bar?: string; nome_estudio?: string } | null;
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  const email = claims.email.trim().toLowerCase();
  const peloSub = await get<{ tenant_id: string; email: string }>(
    "SELECT tenant_id, email FROM tenant_contas WHERE google_sub = ? AND google_sub <> ''", [claims.sub],
  );
  if (peloSub) {
    // O código antigo gravava o google_sub de um token sem assinatura em
    // qualquer conta: um id plantado antes do deploy não entra na conta de
    // outra pessoa, porque o e-mail verificado tem de ser o da conta.
    if (String(peloSub.email ?? "").trim().toLowerCase() !== email) {
      return c.json({ error: "Esta conta Google não é a do e-mail cadastrado. Entre com o e-mail e a senha." }, 409);
    }
    const token = await issueToken(peloSub.tenant_id);
    return c.json({ ok: true, token, tenant: peloSub.tenant_id });
  }
  const peloEmail = await get<{ tenant_id: string; senha_hash: string; google_sub: string | null }>(
    "SELECT tenant_id, senha_hash, google_sub FROM tenant_contas WHERE email = ?", [email],
  );
  if (peloEmail) {
    if (peloEmail.senha_hash || (peloEmail.google_sub ?? "") !== "") {
      return c.json({ error: "Este e-mail já tem conta com senha. Entre com o e-mail e a senha." }, 409);
    }
    const ligou = await run(
      "UPDATE tenant_contas SET google_sub = ? WHERE email = ? AND senha_hash = '' AND COALESCE(google_sub, '') = ''",
      [claims.sub, email],
    );
    if (!ligou.changes) return c.json({ error: "Este e-mail já tem conta com senha. Entre com o e-mail e a senha." }, 409);
    const token = await issueToken(peloEmail.tenant_id);
    return c.json({ ok: true, token, tenant: peloEmail.tenant_id });
  }
  // Primeira entrada pelo Google cria o bar: conta como cadastro.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nomeBar = (String(body?.nome_bar ?? body?.nome_estudio ?? claims.nome ?? "").trim() || "Meu bar").slice(0, 80);
  const { tenant, created } = await criarBarParaEmail(email, nomeBar, claims.sub);
  if (!created) return c.json({ error: "Este e-mail já tem conta. Entre com o e-mail e a senha." }, 409);
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant, created }, 201);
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
  // Quem pagou e ainda não voltou ao painel: confere no thelinkpays antes,
  // para a assinatura não ficar no endereço antigo.
  if (thelinkpaysLigado()) await sincronizarPlano(tenant, true);
  if ((await lerPlano(tenant)).plano === "pago") {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  // Em uso (bar, conta, dado em qualquer tabela ou slug aposentado): 409, e
  // nada do endereço novo é apagado. Só a sobra de plano grátis de uma
  // visita pública sai, para não bater na chave primária no meio da troca.
  if (await slugOcupado(slug)) return c.json({ error: "Este endereço já está em uso." }, 409);
  await limparSobraPreguicosa(slug);
  // A linha de `tenants` muda primeiro e só se ainda não foi trocada: de duas
  // trocas ao mesmo tempo, só uma passa (a outra vê changes = 0), e o
  // endereço tomado no meio do caminho bate na chave primária. Nada mais se
  // move antes disso.
  let trocou = 0;
  try {
    trocou = (await run(
      "UPDATE tenants SET tenant_id = ?, slug_trocado_em = datetime('now') WHERE tenant_id = ? AND slug_trocado_em = ''",
      [slug, tenant],
    )).changes ?? 0;
  } catch {
    return c.json({ error: "Este endereço já está em uso." }, 409);
  }
  if (!trocou) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 409);
  }
  await run("UPDATE tenant_contas SET tenant_id = ? WHERE tenant_id = ?", [slug, tenant]);
  for (const table of TENANT_TABLES) {
    await run(`UPDATE ${table} SET tenant_id = ? WHERE tenant_id = ?`, [slug, tenant]);
  }
  // O endereço antigo fica reservado: os QR e links impressos do bar nunca
  // passam a abrir o cardápio de outro bar.
  await run("INSERT OR IGNORE INTO slugs_aposentados (slug, tenant_id) VALUES (?, ?)", [tenant, slug]);
  const token = await issueToken(slug);
  return c.json({ ok: true, tenant: slug, token });
});

authRoutes.get("/api/auth/me", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ tenant, shopName: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});
