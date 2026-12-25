/**
 * Identificadores de pedido e comanda — `PED-N` e `CMD-N`.
 *
 * Cada prefixo tem um contador ÚNICO no D1 (`_meta.pedido_counter` e
 * `_meta.comanda_counter`), incrementado numa instrução só
 * (UPDATE ... RETURNING), sem corrida entre dois pedidos. Antes era SELECT
 * e depois gravação: dois pedidos ao mesmo tempo pegavam o mesmo número e
 * um deles falhava no índice único (tenant_id, identifier) com erro 500.
 *
 * Na primeira chamada de cada isolate, o contador é alinhado ao maior
 * número já usado na tabela, para nunca repetir um identificador emitido.
 */
import { get, run } from "../db.ts";

const alinhados = new Set<string>();

async function alinharContador(key: string, tabela: "pedidos" | "comandas"): Promise<void> {
  await run("INSERT OR IGNORE INTO _meta (key, value) VALUES (?, '0')", [key]);
  const maior = await get<{ n: number | null }>(
    `SELECT MAX(CAST(SUBSTR(identifier, INSTR(identifier, '-') + 1) AS INTEGER)) as n FROM ${tabela}`,
  );
  const n = Number(maior?.n ?? 0);
  if (Number.isFinite(n) && n > 0) {
    await run(
      "UPDATE _meta SET value = CAST(? AS TEXT) WHERE key = ? AND CAST(value AS INTEGER) < ?",
      [n, key, n],
    );
  }
  alinhados.add(key);
}

async function nextCounter(key: string, prefix: string, tabela: "pedidos" | "comandas"): Promise<string> {
  if (!alinhados.has(key)) await alinharContador(key, tabela);
  const incrementar = () => get<{ value: string }>(
    "UPDATE _meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = ? RETURNING value",
    [key],
  );
  let row = await incrementar();
  if (!row) {
    // Banco sem a linha do contador (ex.: outro banco no mesmo isolate).
    await alinharContador(key, tabela);
    row = await incrementar();
  }
  const next = parseInt(row?.value ?? "", 10);
  if (!Number.isFinite(next)) throw new Error(`Contador ${key} indisponível.`);
  return `${prefix}-${next}`;
}

/** Próximo identificador de pedido (único no D1 inteiro). */
export async function nextPedidoIdentifier(): Promise<string> {
  return nextCounter("pedido_counter", "PED", "pedidos");
}

/** Próximo identificador de comanda (único no D1 inteiro). */
export async function nextComandaIdentifier(): Promise<string> {
  return nextCounter("comanda_counter", "CMD", "comandas");
}
