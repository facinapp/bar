/**
 * Auth do dono — token por tenant, segredo guardado no D1 (`owner_auth`).
 *
 * Cada tenant tem uma linha em `owner_auth` com o segredo que assina o token
 * dele e, quando o dono usa PIN, o hash do PIN (PBKDF2, core/cripto.ts).
 * Contas de e-mail/senha ou Google têm a linha com `pin_hash` vazio.
 *
 * Não existe modo aberto: sem token válido do próprio tenant, as rotas do
 * dono respondem 401, mesmo que o bar ainda não tenha PIN. Também não
 * existe mais Cloudflare Access nem PIN/segredo global por variável de
 * ambiente (FACIN_OWNER_PIN/FACIN_JWT_SECRET): um PIN do Worker valeria para
 * todos os bares, e o Access aceitava o tenant de qualquer header.
 *
 * O token só vale se foi assinado com o `jwt_secret` deste tenant e traz
 * este tenant no claim.
 */
import { get, query, run } from "../db.ts";
import {
  signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, isValidPinNovo, generateJwtSecret,
} from "../core/cripto.ts";
import { tenantId, DEFAULT_TENANT } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  iss?: string;
}

export { isValidPin, isValidPinNovo };

/** PIN novo (criar ou trocar): 6 a 8 dígitos. Os antigos de 4 seguem entrando. */
const ERRO_PIN_NOVO = "PIN inválido. Use de 6 a 8 números.";

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/** O tenant já tem PIN? Uma linha de owner_auth com pin_hash vazio (conta
 * de e-mail/Google) NÃO conta como PIN. */
export async function ownerHasPin(_c: unknown, tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

/**
 * Primeiro PIN do tenant piloto (`default`): só pelo suporte, com o
 * segredo `FACIN_SUPORTE_TOKEN` no header `x-facin-suporte`, e só enquanto o
 * piloto não tem linha em `owner_auth`. Sem o segredo, ninguém cria: antes,
 * numa instalação sem nenhuma linha, o primeiro visitante criava o PIN do
 * piloto. Bares de verdade nascem no cadastro já com a linha, então nunca
 * passam por aqui, e ninguém "reserva" ou toma um bar criando um PIN para ele.
 */
export async function podeCriarPrimeiroPin(tenant: string, suporteConfere: boolean): Promise<boolean> {
  return tenant === DEFAULT_TENANT && suporteConfere;
}

/**
 * Cria o PIN do dono do piloto (pelo suporte). `status` 404 quando o tenant
 * não pode criar PIN por aqui, 409 quando já existe acesso, 400 quando o PIN
 * é inválido. Nunca sobrescreve uma linha existente de `owner_auth`.
 */
export async function setupOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
  suporteConfere = false,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  if (!(await podeCriarPrimeiroPin(tenant, suporteConfere))) {
    return { ok: false, status: 404, error: "Bar não encontrado. Para criar o seu, faça o cadastro com e-mail e senha." };
  }
  if (await getOwnerAuth(tenant)) return { ok: false, status: 409, error: "O acesso deste bar já está criado — entre com o PIN ou com a conta." };
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  const res = await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)",
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  if (!res.changes) return { ok: false, status: 409, error: "O acesso deste bar já está criado — entre com o PIN ou com a conta." };
  return { ok: true };
}

/** Valida o PIN e devolve o token de sessão (24h). Hash antigo é refeito em PBKDF2. */
export async function loginOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para este bar." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  if (hashLegado(row.pin_hash)) {
    await run("UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?", [await hashPin(pin), tenant])
      .catch(() => undefined);
  }
  return { ok: true, token: await signOwnerToken(row.jwt_secret, tenant, 24 * 60 * 60) };
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Só o Bearer assinado com o segredo do tenant do pedido passa.
 */
export async function verifyOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  if (!(await verifyOwnerToken(token, row.jwt_secret, tenant))) return null;
  return { tenant, iss: "facin" };
}

/** Guarda de rota do dono: sem login válido, null (a rota responde 401). */
export async function requireOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Guarda das rotas `/api/owner/*`. Mesma regra de `requireOwner`. */
export async function requireOwnerStrict(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** A senha confere com alguma conta (e-mail/senha) deste bar? */
async function senhaDaContaConfere(tenant: string, senha: string): Promise<boolean> {
  if (!senha) return false;
  const contas = await query<{ senha_hash: string }>(
    "SELECT senha_hash FROM tenant_contas WHERE tenant_id = ? AND senha_hash <> ''", [tenant],
  );
  for (const conta of contas) {
    if (await verifyPin(senha, conta.senha_hash)) return true;
  }
  return false;
}

/**
 * PIN de um bar que entrou pela conta (e-mail/Google): com o token do dono E
 * a senha da conta, e só quando ainda não há PIN. O token sozinho não basta:
 * o PIN destrava o `/recuperar`, então um token vazado viraria a conta
 * inteira. Bar sem senha de conta (só Google) não cria PIN por aqui.
 * Troca o `jwt_secret` e devolve um token novo. Trocar um PIN existente pede
 * o PIN atual ou a senha (`trocarPinDoDono`, POST /api/owner/pin).
 */
export async function criarPinDaConta(
  tenant: string,
  pin: string,
  senhaAtual: string,
): Promise<{ ok: true; token: string } | { ok: false; status: 400 | 401 | 403 | 409; error: string }> {
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  const temSenha = await get<{ id: number }>(
    "SELECT id FROM tenant_contas WHERE tenant_id = ? AND senha_hash <> '' LIMIT 1", [tenant],
  );
  if (!temSenha) {
    return { ok: false, status: 403, error: "Para criar o PIN, a conta precisa de senha. Fale com o suporte." };
  }
  if (!(await senhaDaContaConfere(tenant, senhaAtual))) {
    return { ok: false, status: 401, error: "Senha da conta incorreta." };
  }
  const segredo = generateJwtSecret();
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ''",
    [await hashPin(pin), segredo, tenant],
  );
  if (!res.changes) return { ok: false, status: 409, error: "PIN já criado para este bar." };
  return { ok: true, token: await signOwnerToken(segredo, tenant, 24 * 60 * 60) };
}

/**
 * Troca o PIN de um bar que já tem PIN (só com o token do dono, na rota).
 * Confere o PIN atual ou a senha da conta do bar; nunca grava por cima sem
 * um dos dois. Troca o `jwt_secret` e devolve um token novo.
 */
export async function trocarPinDoDono(
  tenant: string,
  opts: { pinAtual: string; senhaAtual: string; pinNovo: string },
): Promise<{ ok: true; token: string } | { ok: false; status: 400 | 401; error: string }> {
  if (!isValidPinNovo(opts.pinNovo)) return { ok: false, status: 400, error: ERRO_PIN_NOVO };
  const row = await getOwnerAuth(tenant);
  if (!row) return { ok: false, status: 401, error: "Login necessário." };
  let confere = false;
  if (opts.pinAtual && row.pin_hash) confere = await verifyPin(opts.pinAtual, row.pin_hash);
  if (!confere) confere = await senhaDaContaConfere(tenant, opts.senhaAtual);
  if (!confere) return { ok: false, status: 401, error: "PIN atual ou senha da conta incorretos." };
  const segredo = generateJwtSecret();
  await run(
    "UPDATE owner_auth SET pin_hash = ?, jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ?",
    [await hashPin(opts.pinNovo), segredo, tenant],
  );
  return { ok: true, token: await signOwnerToken(segredo, tenant, 24 * 60 * 60) };
}
