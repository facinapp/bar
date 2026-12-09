/**
 * Configurações do bar — nome, WhatsApp, taxa de serviço, retorno e alerta.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { getSettings, saveSettings, defaultSettings } from "../lib/settings.ts";

export const settingsRoutes = new Hono();

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

settingsRoutes.get("/api/settings", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json(settings);
});

settingsRoutes.put("/api/settings", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const current = await getSettings(tenant);
  const next = { ...current };
  if (typeof body.nome === "string") next.nome = body.nome.slice(0, 120);
  if (typeof body.whatsapp === "string") next.whatsapp = body.whatsapp.slice(0, 20);
  if (typeof body.endereco === "string") next.endereco = body.endereco.slice(0, 200);
  if (typeof body.taxa_servico_ativa === "boolean") next.taxa_servico_ativa = body.taxa_servico_ativa;
  if (typeof body.taxa_servico_percent === "number" && body.taxa_servico_percent >= 0 && body.taxa_servico_percent <= 100) {
    next.taxa_servico_percent = body.taxa_servico_percent;
  }
  if (typeof body.retorno_dias === "number" && body.retorno_dias >= 1 && body.retorno_dias <= 365) {
    next.retorno_dias = Math.floor(body.retorno_dias);
  }
  if (typeof body.estoque_alerta === "number" && body.estoque_alerta >= 0 && body.estoque_alerta <= 1000) {
    next.estoque_alerta = Math.floor(body.estoque_alerta);
  }
  await saveSettings(tenant, next);
  return c.json({ ok: true, settings: next });
});

export { defaultSettings };
