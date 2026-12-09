/**
 * Clientes do bar — cadastro mínimo e lista "Hora de voltar".
 */
import { get, query } from "../db.ts";

export interface RetornoRow {
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  ultima_visita: string;
  dias_sem_visita: number;
}

/** Clientes sem consumo há X dias (comanda fechada ou pedido entregue). */
export async function listarRetorno(tenant: string, retornoDias: number, hojeISO: string): Promise<RetornoRow[]> {
  const rows = await query<{
    cliente_id: number; cliente_name: string; cliente_phone: string; ultima_visita: string;
  }>(
    `SELECT c.id as cliente_id, c.name as cliente_name, c.phone as cliente_phone,
            MAX(u.dia) as ultima_visita
     FROM clientes c
     JOIN (
       SELECT cliente_id, date(closed_at) as dia FROM comandas
         WHERE tenant_id = ? AND status = 'fechada' AND cliente_id > 0 AND closed_at != ''
       UNION ALL
       SELECT cliente_id, date(updated_at) as dia FROM pedidos
         WHERE tenant_id = ? AND status = 'entregue' AND cliente_id > 0
     ) u ON u.cliente_id = c.id
     WHERE c.tenant_id = ? AND COALESCE(c.nao_receber_whatsapp, 0) = 0
     GROUP BY c.id`,
    [tenant, tenant, tenant],
  );
  const hoje = new Date(`${hojeISO}T12:00:00`);
  const out: RetornoRow[] = [];
  for (const r of rows) {
    if (!r.ultima_visita) continue;
    const ultima = new Date(`${r.ultima_visita}T12:00:00`);
    const dias = Math.floor((hoje.getTime() - ultima.getTime()) / (1000 * 60 * 60 * 24));
    if (dias < retornoDias) continue;
    const aberto = await get<{ count: number }>(
      `SELECT COUNT(*) as count FROM comandas
       WHERE tenant_id = ? AND cliente_id = ? AND status = 'aberta'`,
      [tenant, r.cliente_id],
    );
    if ((aberto?.count ?? 0) > 0) continue;
    out.push({
      cliente_id: r.cliente_id,
      cliente_name: r.cliente_name,
      cliente_phone: r.cliente_phone,
      ultima_visita: r.ultima_visita,
      dias_sem_visita: dias,
    });
  }
  return out.sort((a, b) => b.dias_sem_visita - a.dias_sem_visita);
}
