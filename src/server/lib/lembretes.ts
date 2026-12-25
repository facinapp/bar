/**
 * Fila de WhatsApp MANUAL — confirmação de pedido.
 *
 * NÃO há envio automático: nada de Cloud API, template Meta ou cron.
 * Cada linha é uma mensagem pronta que o dono envia com 1 toque via wa.me.
 * Opt-out: cliente com `nao_receber_whatsapp` não gera linha.
 */
import { get, query, run } from "../db.ts";
import { confirmacaoPedidoMessage, waMeLink } from "../../shared/mensagens.ts";

export interface FilaItem {
  id: number;
  pedido_id: number;
  identifier: string;
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  tipo: string;
  mensagem: string;
  enviar_apos: string;
  status: string;
  whatsapp_link: string;
}

export interface PedidoFila {
  id: number;
  identifier: string;
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  tipo: string;
  mesa_numero: number | null;
  status: string;
  nao_receber_whatsapp: number;
  itens_resumo: string;
}

export async function carregarPedidoFila(tenant: string, pedidoId: number): Promise<PedidoFila | null> {
  const row = await get<Record<string, unknown>>(
    `SELECT p.id, p.identifier, p.cliente_id, p.tipo, p.status, p.mesa_id,
            COALESCE(c.name, '') as cliente_name, COALESCE(c.phone, '') as cliente_phone,
            COALESCE(c.nao_receber_whatsapp, 0) as nao_receber_whatsapp,
            m.numero as mesa_numero
     FROM pedidos p
     LEFT JOIN clientes c ON c.id = p.cliente_id AND c.tenant_id = p.tenant_id
     LEFT JOIN mesas m ON m.id = p.mesa_id AND m.tenant_id = p.tenant_id
     WHERE p.id = ? AND p.tenant_id = ?`,
    [pedidoId, tenant],
  );
  if (!row) return null;
  const itens = await query<{ nome: string; quantidade: number }>(
    "SELECT nome, quantidade FROM pedido_itens WHERE pedido_id = ? AND tenant_id = ?",
    [pedidoId, tenant],
  );
  const itensResumo = itens.map((i) => `${i.quantidade}x ${i.nome}`).join(", ") || "pedido";
  return {
    id: row.id as number,
    identifier: row.identifier as string,
    cliente_id: row.cliente_id as number,
    cliente_name: (row.cliente_name as string) || "",
    cliente_phone: (row.cliente_phone as string) || "",
    tipo: row.tipo as string,
    mesa_numero: row.mesa_numero != null ? Number(row.mesa_numero) : null,
    status: row.status as string,
    nao_receber_whatsapp: Number(row.nao_receber_whatsapp ?? 0),
    itens_resumo: itensResumo,
  };
}

export async function gerarFilaParaPedido(
  tenant: string, shopName: string, pedido: PedidoFila,
): Promise<number> {
  if (pedido.nao_receber_whatsapp === 1) return 0;
  if (pedido.status === "cancelado") return 0;
  const mesaOuRetirada = pedido.tipo === "retirada"
    ? "Retirada no balcão"
    : pedido.mesa_numero
      ? `Mesa ${pedido.mesa_numero}`
      : "No balcão";
  const mensagem = confirmacaoPedidoMessage({
    shopName,
    clientName: pedido.cliente_name,
    identifier: pedido.identifier,
    itensResumo: pedido.itens_resumo,
    mesaOuRetirada,
  });
  await run(
    `INSERT OR IGNORE INTO lembretes_fila (tenant_id, pedido_id, tipo, janela_min, mensagem, enviar_apos)
     VALUES (?, ?, 'confirmacao', 0, ?, datetime('now'))`,
    [tenant, pedido.id, mensagem],
  );
  const count = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM lembretes_fila WHERE tenant_id = ? AND pedido_id = ?",
    [tenant, pedido.id],
  );
  return count?.count ?? 0;
}

export async function cancelarFilaPendente(tenant: string, pedidoId: number): Promise<void> {
  await run(
    "UPDATE lembretes_fila SET status = 'cancelado' WHERE tenant_id = ? AND pedido_id = ? AND status = 'pendente'",
    [tenant, pedidoId],
  );
}

export async function listarFila(tenant: string): Promise<FilaItem[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT f.id, f.pedido_id, f.tipo, f.mensagem, f.enviar_apos, f.status,
            p.identifier, p.cliente_id,
            c.name as cliente_name, c.phone as cliente_phone
     FROM lembretes_fila f
     JOIN pedidos p ON p.id = f.pedido_id AND p.tenant_id = f.tenant_id
     LEFT JOIN clientes c ON c.id = p.cliente_id AND c.tenant_id = p.tenant_id
     WHERE f.tenant_id = ? AND f.status IN ('pendente', 'enviado')
     ORDER BY f.enviar_apos ASC, f.id ASC`,
    [tenant],
  );
  return rows.map((r) => {
    const mensagem = (r.mensagem as string) || "";
    return {
      id: r.id as number,
      pedido_id: r.pedido_id as number,
      identifier: (r.identifier as string) || "",
      cliente_id: (r.cliente_id as number) ?? 0,
      cliente_name: (r.cliente_name as string) || "",
      cliente_phone: (r.cliente_phone as string) || "",
      tipo: (r.tipo as string) || "confirmacao",
      mensagem,
      enviar_apos: (r.enviar_apos as string) || "",
      status: (r.status as string) || "pendente",
      whatsapp_link: waMeLink((r.cliente_phone as string) || "", mensagem),
    };
  });
}

export async function marcarFilaEnviada(tenant: string, filaId: number): Promise<boolean> {
  const row = await get<{ id: number; pedido_id: number; tipo: string }>(
    "SELECT id, pedido_id, tipo FROM lembretes_fila WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  if (!row) return false;
  await run(
    "UPDATE lembretes_fila SET status = 'enviado', enviado_em = datetime('now') WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  return true;
}
