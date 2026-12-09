/**
 * Caixa do dia — entradas, saídas e vendas por forma de pagamento.
 */
import { get, query, run } from "../db.ts";

export type FormaPagamento = "pix" | "dinheiro" | "cartao";
export type TipoMovimento = "entrada" | "saida" | "venda";

export function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function isFormaPagamento(value: unknown): value is FormaPagamento {
  return value === "pix" || value === "dinheiro" || value === "cartao";
}

export async function registrarMovimento(opts: {
  tenant: string;
  data?: string;
  tipo: TipoMovimento;
  forma_pagamento: FormaPagamento | "";
  valor: number;
  descricao?: string;
  atendente_id?: number;
  referencia_tipo?: string;
  referencia_id?: number;
}): Promise<number> {
  const data = opts.data ?? hojeISO();
  const res = await run(
    `INSERT INTO caixa_movimentos
     (tenant_id, data, tipo, forma_pagamento, valor, descricao, atendente_id, referencia_tipo, referencia_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      opts.tenant, data, opts.tipo, opts.forma_pagamento, opts.valor,
      opts.descricao ?? "", opts.atendente_id ?? 0,
      opts.referencia_tipo ?? "", opts.referencia_id ?? 0,
    ],
  );
  await run(
    `INSERT OR IGNORE INTO caixa_dias (tenant_id, data, status) VALUES (?, ?, 'aberto')`,
    [opts.tenant, data],
  );
  return Number(res.lastInsertRowid);
}

export async function resumoCaixa(tenant: string, data: string) {
  const movimentos = await query<{
    id: number; tipo: string; forma_pagamento: string; valor: number;
    descricao: string; atendente_id: number; created_at: string;
  }>(
    `SELECT id, tipo, forma_pagamento, valor, descricao, atendente_id, created_at
     FROM caixa_movimentos WHERE tenant_id = ? AND data = ? ORDER BY id`,
    [tenant, data],
  );
  const porForma = { pix: 0, dinheiro: 0, cartao: 0 };
  let entradas = 0;
  let saidas = 0;
  const porAtendente: Record<number, number> = {};
  for (const m of movimentos) {
    if (m.tipo === "saida") {
      saidas += m.valor;
    } else {
      entradas += m.valor;
      if (m.forma_pagamento === "pix") porForma.pix += m.valor;
      if (m.forma_pagamento === "dinheiro") porForma.dinheiro += m.valor;
      if (m.forma_pagamento === "cartao") porForma.cartao += m.valor;
      if (m.atendente_id > 0) {
        porAtendente[m.atendente_id] = (porAtendente[m.atendente_id] ?? 0) + m.valor;
      }
    }
  }
  const dia = await get<{ status: string; fechado_em: string }>(
    "SELECT status, fechado_em FROM caixa_dias WHERE tenant_id = ? AND data = ?",
    [tenant, data],
  );
  return {
    data,
    status: dia?.status ?? "aberto",
    fechado_em: dia?.fechado_em ?? "",
    por_forma: porForma,
    total_entradas: Math.round(entradas * 100) / 100,
    total_saidas: Math.round(saidas * 100) / 100,
    saldo: Math.round((entradas - saidas) * 100) / 100,
    por_atendente: porAtendente,
    movimentos,
  };
}

export async function fecharCaixa(tenant: string, data: string): Promise<{ ok: boolean; error?: string }> {
  const resumo = await resumoCaixa(tenant, data);
  if (resumo.status === "fechado") return { ok: false, error: "Caixa deste dia já está fechado." };
  await run(
    `INSERT INTO caixa_dias (tenant_id, data, status, total_pix, total_dinheiro, total_cartao, total_entradas, total_saidas, fechado_em)
     VALUES (?, ?, 'fechado', ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(tenant_id, data) DO UPDATE SET
       status = 'fechado',
       total_pix = excluded.total_pix,
       total_dinheiro = excluded.total_dinheiro,
       total_cartao = excluded.total_cartao,
       total_entradas = excluded.total_entradas,
       total_saidas = excluded.total_saidas,
       fechado_em = datetime('now')`,
    [
      tenant, data,
      resumo.por_forma.pix, resumo.por_forma.dinheiro, resumo.por_forma.cartao,
      resumo.total_entradas, resumo.total_saidas,
    ],
  );
  return { ok: true };
}
