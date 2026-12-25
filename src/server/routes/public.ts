/**
 * Rotas públicas — cardápio e pedido em /api/public/*.
 * Nenhuma rota lê dado de outro tenant.
 *
 * Bar que não existe (sem linha em `tenants` e fora o piloto `default`) dá
 * 404 antes de ler plano ou gravar qualquer linha. Pedido público: 10 por
 * hora por IP em cada bar (LIMITE_PUBLICO), com teto de itens e de
 * quantidade. Consulta de pedido: identificador E telefone, 10 em 15 min
 * por IP (LIMITE_CONSULTA). O cardápio nunca mostra custo nem estoque exato.
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { get, query } from "../db.ts";
import { tenantId, DEFAULT_TENANT } from "../lib/tenancy.ts";
import { LIMITE_PUBLICO, LIMITE_CONSULTA, ipDoPedido, tentar, mensagemBloqueio } from "../core/limite.ts";
import { getSettings, nomeDaLoja, pixDaLoja, whatsappDaLoja } from "../lib/settings.ts";
import { criarPedidoPublico } from "../lib/pedidos.ts";
import { gerarFilaParaPedido, carregarPedidoFila } from "../lib/lembretes.ts";
import { formatPhoneBR, isValidPhoneBR } from "../../shared/format.ts";
import { lerPlano } from "../lib/plg.ts";

export const publicRoutes = new Hono();

/** O bar do pedido existe? `default` (piloto) sempre existe. */
export async function barExiste(tenant: string): Promise<boolean> {
  if (tenant === DEFAULT_TENANT) return true;
  return Boolean(await get("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]));
}

const naoEncontrado = (c: Context) => c.json({ error: "Bar não encontrado." }, 404);

/** Teto por pedido público: linhas e quantidade de cada item. */
export const MAX_ITENS_PEDIDO_PUBLICO = 20;
export const MAX_QTD_ITEM_PUBLICO = 20;

publicRoutes.get("/api/public/loja", async (c) => {
  const tenant = tenantId(c);
  if (!(await barExiste(tenant))) return naoEncontrado(c);
  const settings = await getSettings(tenant);
  const env = c.env as Record<string, unknown> | undefined;
  const shopName = nomeDaLoja(tenant, settings, env);
  const pix = pixDaLoja(settings, tenant, env, shopName);
  const tenantRow = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  const plano = await lerPlano(tenant);
  return c.json({
    tenant,
    nome: settings.nome || tenantRow?.nome || shopName,
    whatsapp: whatsappDaLoja(tenant, settings, tenantRow?.whatsapp ?? "", env),
    endereco: settings.endereco,
    marca: plano.marca,
    taxa_servico_ativa: settings.taxa_servico_ativa,
    taxa_servico_percent: settings.taxa_servico_percent,
    pix: {
      configurado: Boolean(pix),
    },
  });
});

publicRoutes.get("/api/public/cardapio", async (c) => {
  const tenant = tenantId(c);
  if (!(await barExiste(tenant))) return naoEncontrado(c);
  const categorias = await query(
    "SELECT id, nome, ordem FROM categorias WHERE tenant_id = ? ORDER BY ordem, nome",
    [tenant],
  );
  // Sem custo e sem estoque exato: só se dá para pedir.
  const produtos = await query(
    `SELECT id, categoria_id, name, description, price, ativo,
            CASE WHEN stock > 0 THEN 1 ELSE 0 END AS disponivel
     FROM produtos WHERE tenant_id = ? AND ativo = 1 ORDER BY name`,
    [tenant],
  );
  return c.json({ categorias, produtos });
});

publicRoutes.get("/api/public/mesas", async (c) => {
  const tenant = tenantId(c);
  if (!(await barExiste(tenant))) return naoEncontrado(c);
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
  if (!(await barExiste(tenant))) return naoEncontrado(c);
  const espera = await tentar([[`pub:${tenant}:${ipDoPedido(c)}`, LIMITE_PUBLICO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const itens = Array.isArray(body.itens) ? body.itens : [];
  if (itens.length > MAX_ITENS_PEDIDO_PUBLICO) {
    return c.json({ error: `No máximo ${MAX_ITENS_PEDIDO_PUBLICO} itens por pedido. Chame alguém da casa.` }, 400);
  }
  if (itens.some((i) => Number(i?.quantidade) > MAX_QTD_ITEM_PUBLICO)) {
    return c.json({ error: `No máximo ${MAX_QTD_ITEM_PUBLICO} de cada item por pedido. Chame alguém da casa.` }, 400);
  }
  const tipo = body.tipo === "retirada" ? "retirada" : "mesa";
  const result = await criarPedidoPublico({
    tenant,
    nome: String(body.nome ?? "").slice(0, 80),
    telefone: String(body.telefone ?? "").slice(0, 30),
    itens,
    tipo,
    mesa_numero: body.mesa_numero,
    observacoes: String(body.observacoes ?? "").slice(0, 300),
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status as 400) ?? 400);

  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const fila = await carregarPedidoFila(tenant, Number(result.pedido.id));
  if (fila) await gerarFilaParaPedido(tenant, shopName, fila);

  // Só o que acompanha o pedido: sem ids internos, cliente ou observações.
  const pedido = result.pedido as Record<string, unknown>;
  return c.json({
    ok: true,
    identifier: pedido.identifier,
    pedido: {
      identifier: pedido.identifier, tipo: pedido.tipo, status: pedido.status,
      total: pedido.total, created_at: pedido.created_at,
    },
    itens: (result.itens as Array<Record<string, unknown>>).map((i) => ({
      nome: i.nome, quantidade: i.quantidade, preco_unitario: i.preco_unitario,
    })),
    total: pedido.total,
  }, 201);
});

/**
 * Acompanhar UM pedido: identificador E telefone de quem pediu. Telefone
 * sozinho não lista nada (não confirma que a pessoa é cliente nem quando
 * consumiu). 10 consultas em 15 min por IP.
 */
publicRoutes.get("/api/public/meus-pedidos", async (c) => {
  const tenant = tenantId(c);
  if (!(await barExiste(tenant))) return naoEncontrado(c);
  const espera = await tentar([[`consulta:${ipDoPedido(c)}`, LIMITE_CONSULTA]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const telefone = formatPhoneBR(String(c.req.query("telefone") ?? ""));
  const identificador = String(c.req.query("identificador") ?? "").trim().toUpperCase().slice(0, 32);
  if (!isValidPhoneBR(telefone) || !identificador) {
    return c.json({ error: "Informe o número do pedido e o telefone com DDD." }, 400);
  }
  const pedidos = await query(
    `SELECT p.identifier, p.tipo, p.status, p.total, p.created_at
     FROM pedidos p JOIN clientes cl ON cl.id = p.cliente_id AND cl.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? AND p.identifier = ? AND cl.phone = ?`,
    [tenant, identificador, telefone],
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
    nome: settings.nome || row?.nome || nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined),
  });
});
