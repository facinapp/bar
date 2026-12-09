/**
 * Identificadores de pedido e comanda — `PED-N` e `CMD-N`.
 *
 * Os contadores vivem em `_meta` e são incrementados por criação.
 */
import { get, run } from "../db.ts";

async function nextCounter(key: string, prefix: string): Promise<string> {
  const counter = await get<{ value: string }>(
    "SELECT value FROM _meta WHERE key = ?",
    [key],
  );
  const next = (Number(counter?.value ?? 0) || 0) + 1;
  await run(
    "INSERT INTO _meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [key, String(next)],
  );
  return `${prefix}-${next}`;
}

/** Próximo identificador de pedido. */
export async function nextPedidoIdentifier(): Promise<string> {
  return nextCounter("pedido_counter", "PED");
}

/** Próximo identificador de comanda. */
export async function nextComandaIdentifier(): Promise<string> {
  return nextCounter("comanda_counter", "CMD");
}
