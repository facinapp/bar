/**
 * Rotas públicas — cardápio e pedido em /api/public/*.
 * Nenhuma rota lê dado de outro tenant.
 */
import { Hono } from "hono";
import { get, query } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { getSettings } from "../lib/settings.ts";
import { criarPedidoPublico } from "../lib/pedidos.ts";
import { gerarFilaParaPedido, carregarPedidoFila } from "../lib/lembretes.ts";
import { buildPixPayload } from "../core/pix.ts";
import { formatPhoneBR, isValidPhoneBR } from "../../shared/format.ts";
import { lerPlano } from "../lib/plg.ts";

export const publicRoutes = new Hono();

function pixEnv(c: { env?: Record<string, unknown> }) {
  const chave = c.env?.FACIN_PIX_CHAVE;
  const nome = c.env?.FACIN_PIX_NOME;
  const cidade = c.env?.FACIN_PIX_CIDADE;
  return {
    chave: typeof chave === "string" ? chave : "",
    nome: typeof nome === "string" ? nome : "",
    cidade: typeof cidade === "string" ? cidade : "",
  };
}

publicRoutes.get("/api/public/loja", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const pix = pixEnv(c);
  const shopName = (c.env?.FACIN_SHOP_NAME as string) || settings.nome || "Bar Piloto";
  const tenantRow = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  const plano = await lerPlano(tenant);
  return c.json({
    tenant,
    nome: settings.nome || tenantRow?.nome || shopName,
    whatsapp: settings.whatsapp || tenantRow?.whatsapp || (c.env?.FACIN_WHATSAPP as string) || "",
    endereco: settings.endereco,
    marca: plano.marca,
    taxa_servico_ativa: settings.taxa_servico_ativa,
    taxa_servico_percent: settings.taxa_servico_percent,
    pix: {
      configurado: Boolean(pix.chave && pix.nome),
    },
  });
});

publicRoutes.get("/api/public/cardapio", async (c) => {
  const tenant = tenantId(c);
  const categorias = await query(
    "SELECT id, nome, ordem FROM categorias WHERE tenant_id = ? ORDER BY ordem, nome",
    [tenant],
  );
  const produtos = await query(
    `SELECT id, categoria_id, name, description, price, stock, ativo
     FROM produtos WHERE tenant_id = ? AND ativo = 1 ORDER BY name`,
    [tenant],
  );
  return c.json({ categorias, produtos });
});

publicRoutes.get("/api/public/mesas", async (c) => {
  const tenant = tenantId(c);
  const mesas = await query(
    "SELECT id, numero, status FROM mesas WHERE tenant_id = ? ORDER BY numero",
    [tenant],
  );
  return c.json({ mesas });
});

publicRoutes.post("/api/public/pedidos", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; itens?: Array<{ produto_id: number; quantidade: number }>;
    tipo?: string; mesa_numero?: number; observacoes?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const tipo = body.tipo === "retirada" ? "retirada" : "mesa";
  const result = await criarPedidoPublico({
    tenant,
    nome: String(body.nome ?? ""),
    telefone: String(body.telefone ?? ""),
    itens: body.itens ?? [],
    tipo,
    mesa_numero: body.mesa_numero,
    observacoes: body.observacoes,
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status as 400) ?? 400);

  const settings = await getSettings(tenant);
  const shopName = (c.env?.FACIN_SHOP_NAME as string) || settings.nome || "Bar Piloto";
  const fila = await carregarPedidoFila(tenant, Number(result.pedido.id));
  if (fila) await gerarFilaParaPedido(tenant, shopName, fila);

  return c.json({
    ok: true,
    identifier: result.pedido.identifier,
    pedido: result.pedido,
    itens: result.itens,
    total: result.pedido.total,
  }, 201);
});

publicRoutes.get("/api/public/meus-pedidos", async (c) => {
  const tenant = tenantId(c);
  const telefone = formatPhoneBR(String(c.req.query("telefone") ?? ""));
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Telefone com DDD obrigatório." }, 400);
  const cliente = await get<{ id: number }>(
    "SELECT id FROM clientes WHERE tenant_id = ? AND phone = ?",
    [tenant, telefone],
  );
  if (!cliente) return c.json({ pedidos: [] });
  const pedidos = await query(
    `SELECT id, identifier, tipo, status, total, mesa_id, created_at
     FROM pedidos WHERE tenant_id = ? AND cliente_id = ? ORDER BY id DESC LIMIT 50`,
    [tenant, cliente.id],
  );
  return c.json({ pedidos });
});

publicRoutes.get("/api/public/tenant/:slug", async (c) => {
  const slug = c.req.param("slug");
  const row = await get<{ tenant_id: string; nome: string }>(
    "SELECT tenant_id, nome FROM tenants WHERE tenant_id = ?", [slug],
  );
  if (!row && slug !== "default") return c.json({ error: "Bar não encontrado." }, 404);
  const tenant = row?.tenant_id ?? (slug === "default" ? "default" : slug);
  const settings = await getSettings(tenant);
  return c.json({
    tenant,
    nome: settings.nome || row?.nome || (c.env?.FACIN_SHOP_NAME as string) || "Bar Piloto",
  });
});
