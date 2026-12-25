/**
 * Plano pago pelo thelinkpays: estado e link de assinatura.
 * As rotas do plano são do dono (token do tenant); a ativação manual é do
 * suporte (segredo próprio).
 */
import { Hono } from "hono";
import { get } from "../db.ts";
import { definirPlanoManual } from "../lib/plg.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { linkDeUpgrade, sincronizarPlano, thelinkpaysLigado } from "../lib/thelinkpays.ts";

export const thelinkpaysRoutes = new Hono();

// O plano pago só vem da assinatura no thelinkpays ou do suporte
// (/api/suporte/plano, com FACIN_SUPORTE_TOKEN). O dono nunca marca o pago
// sozinho pelo painel, com ou sem o thelinkpays ligado.
thelinkpaysRoutes.on(["POST", "PUT", "PATCH"], ["/api/owner/plano", "/api/owner/plano/*"], (c) => {
  return c.json({ error: "O plano pago é assinado pelo thelinkpays. Use o botão Assinar o plano pago." }, 403);
});

/** Comparação em tempo constante para o segredo do suporte. */
export function segredoConfere(esperado: string, recebido: string): boolean {
  const a = new TextEncoder().encode(esperado);
  const b = new TextEncoder().encode(recebido);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/**
 * Ativação manual do plano pelo suporte do facin (nunca pelo dono).
 * Protegida pelo segredo FACIN_SUPORTE_TOKEN no header `x-facin-suporte`;
 * sem o segredo configurado no Worker, a rota fica desligada (503).
 * O bar vem de `?tenant=` ou `x-facin-tenant` e precisa existir.
 */
/** O pedido traz o segredo do suporte (`x-facin-suporte` = FACIN_SUPORTE_TOKEN)? Sem segredo no Worker, nunca. */
export function pedidoDoSuporte(c: { env?: unknown; req: { header(nome: string): string | undefined } }): boolean {
  const segredo = (c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN;
  const esperado = typeof segredo === "string" ? segredo : "";
  if (!esperado) return false;
  return segredoConfere(esperado, c.req.header("x-facin-suporte") ?? "");
}

thelinkpaysRoutes.post("/api/suporte/plano", async (c) => {
  const segredo = (c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN;
  const esperado = typeof segredo === "string" ? segredo : "";
  if (!esperado) return c.json({ error: "A ativação manual do plano não está ligada neste ambiente." }, 503);
  if (!segredoConfere(esperado, c.req.header("x-facin-suporte") ?? "")) {
    return c.json({ error: "Acesso do suporte inválido." }, 401);
  }
  const tenant = tenantId(c as never);
  const existe = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null);
  if (!existe && tenant !== "default") return c.json({ error: "Bar não encontrado." }, 404);
  const body = await c.req.json().catch(() => null) as { plano?: string } | null;
  const plano = body?.plano;
  if (plano !== "gratis" && plano !== "pago") {
    return c.json({ error: "Plano inválido. Use grátis ou pago." }, 400);
  }
  return c.json({ ok: true, plano: await definirPlanoManual(tenant, plano) });
});

thelinkpaysRoutes.get("/api/plano/thelinkpays", async (c) => {
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const estado = await sincronizarPlano(tenantId(c as never), c.req.query("atualizar") === "1");
  return c.json(estado);
});

thelinkpaysRoutes.post("/api/plano/upgrade", async (c) => {
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  if (!thelinkpaysLigado()) {
    return c.json({ error: "A assinatura ainda não está disponível. Fale com o suporte para ativar o plano pago." }, 503);
  }
  const tenant = tenantId(c as never);
  const origin = new URL(c.req.url).origin;
  const volta = `${origin}/painel?upgrade=voltou&tenant=${encodeURIComponent(tenant)}`;
  try {
    const url = await linkDeUpgrade(tenant, volta);
    if (!url) return c.json({ error: "A assinatura ainda não está disponível." }, 503);
    return c.json({ url });
  } catch (err) {
    const e = err as { status?: number; code?: string; message?: string };
    console.error("thelinkpays: link de assinatura falhou", e.status ?? 0, e.code ?? "", e.message ?? "");
    return c.json({ error: "Não consegui abrir a assinatura agora. Tente de novo em alguns minutos." }, 502);
  }
});
