/**
 * Cliente de teste já autenticado.
 *
 * As rotas do dono não têm modo aberto: cada banco de teste ganha um PIN
 * e o `req` manda o token. Testes que precisam do pedido cru (sem token,
 * ou antes do PIN) usam `call` ou `{ anon: true }`.
 */
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import type { Database } from "./db.ts";

export async function makeClient(
  envExtra: Record<string, unknown> = {},
  opts?: { anon?: boolean },
) {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SHOP_NAME: "Bar Piloto", ...envExtra };
  const call = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(
      path,
      { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } },
      env,
    );
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };

  let token = "";
  if (!opts?.anon) {
    const criado = await call("/api/owner/setup", {
      method: "POST",
      body: JSON.stringify({ pin: "1234" }),
    });
    if (criado.res.status !== 200) {
      throw new Error(`setup do PIN de teste falhou: ${criado.res.status} ${JSON.stringify(criado.body)}`);
    }
    const login = await call("/api/owner/login", {
      method: "POST",
      body: JSON.stringify({ pin: "1234" }),
    });
    token = String(login.body.token ?? "");
    if (!token) throw new Error("login de teste não devolveu token");
  }

  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const auth = token ? { authorization: `Bearer ${token}` } : {};
    return call(path, init, { ...auth, ...(headers ?? {}) });
  };

  return { req, call, token, app, env, db: db as Database };
}
