/**
 * Estoque — baixa que nunca fica negativa e devolução no cancelamento.
 */
import { get, run } from "../db.ts";

export interface ItemEstoque {
  produto_id: number;
  quantidade: number;
}

/**
 * Baixa estoque; falha se algum item ficaria negativo. Se um item falhar no
 * meio (pedido simultâneo levou o último), devolve o que já tinha baixado:
 * o estoque nunca fica com baixa de pedido que não foi criado.
 */
export async function baixarEstoque(
  tenant: string,
  itens: ItemEstoque[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  for (const item of itens) {
    const produto = await get<{ id: number; name: string; stock: number }>(
      "SELECT id, name, stock FROM produtos WHERE id = ? AND tenant_id = ?",
      [item.produto_id, tenant],
    );
    if (!produto) return { ok: false, error: "Produto não encontrado." };
    if (item.quantidade <= 0) return { ok: false, error: "Quantidade inválida." };
    if (produto.stock < item.quantidade) {
      return { ok: false, error: `Estoque insuficiente de ${produto.name}.` };
    }
  }
  const baixados: ItemEstoque[] = [];
  for (const item of itens) {
    const res = await run(
      "UPDATE produtos SET stock = stock - ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND stock >= ?",
      [item.quantidade, item.produto_id, tenant, item.quantidade],
    );
    if ((res.changes ?? 0) === 0) {
      await devolverEstoque(tenant, baixados);
      return { ok: false, error: "Estoque insuficiente." };
    }
    baixados.push(item);
  }
  return { ok: true };
}

/** Devolve itens ao estoque (cancelamento). */
export async function devolverEstoque(tenant: string, itens: ItemEstoque[]): Promise<void> {
  for (const item of itens) {
    if (item.quantidade <= 0) continue;
    await run(
      "UPDATE produtos SET stock = stock + ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [item.quantidade, item.produto_id, tenant],
    );
  }
}

/** Produtos com estoque no alerta ou abaixo. */
export async function listarEstoqueBaixo(tenant: string, alerta: number): Promise<unknown[]> {
  const { query } = await import("../db.ts");
  return query(
    `SELECT id, name, stock, estoque_min, price FROM produtos
     WHERE tenant_id = ? AND ativo = 1 AND stock <= CASE WHEN estoque_min > 0 THEN estoque_min ELSE ? END
     ORDER BY stock ASC, name`,
    [tenant, alerta],
  );
}
