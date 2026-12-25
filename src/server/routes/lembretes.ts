/**
 * Fila de WhatsApp MANUAL — confirmação de pedido.
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
import {
  listarFila, gerarFilaParaPedido, carregarPedidoFila, marcarFilaEnviada,
} from "../lib/lembretes.ts";

export const lembretesRoutes = new Hono();

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

lembretesRoutes.get("/api/lembretes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const fila = await listarFila(tenant);
  return c.json({ fila });
});

lembretesRoutes.post("/api/lembretes/gerar", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pedido_id?: number } | null;
  const pedidoId = Number(body?.pedido_id ?? 0);
  if (!Number.isInteger(pedidoId) || pedidoId <= 0) {
    return c.json({ error: "Informe o pedido." }, 400);
  }
  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const pedido = await carregarPedidoFila(tenant, pedidoId);
  if (!pedido) return c.json({ error: "Pedido não encontrado." }, 404);
  const total = await gerarFilaParaPedido(tenant, shopName, pedido);
  return c.json({ ok: true, total });
});

lembretesRoutes.post("/api/lembretes/:id/enviado", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const ok = await marcarFilaEnviada(tenant, Number(c.req.param("id")));
  if (!ok) return c.json({ error: "Item não encontrado." }, 404);
  return c.json({ ok: true });
});
