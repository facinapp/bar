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
 *
 * Pedido feito pelo cardápio público ganha ainda um sufixo aleatório de 30
 * bits (`PED-123-K7Q2MX`): o número é sequencial e global, então quem faz um
 * pedido e vê o próprio número acharia o do vizinho em poucas tentativas.
 * A consulta pública só aceita esse formato.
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

/** Letras e números sem os que se confundem (0/O, 1/I): 32 símbolos, 5 bits cada. */
const ALFABETO = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** Código aleatório de `tamanho` símbolos (crypto.getRandomValues), 5 bits por símbolo. */
export function codigoAleatorio(tamanho: number): string {
  const bytes = new Uint8Array(tamanho);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ALFABETO[b & 31];
  return out;
}

/** Código da mesa no QR: 10 símbolos (50 bits). Ninguém acha o de outra mesa. */
export const CODIGO_MESA_TAMANHO = 10;

/** Formato do código de pedido público: `PED-<n>-<6 símbolos>`. */
export const CODIGO_PUBLICO_RE = /^PED-\d+-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;
/** Formato antigo, só número: o dono vê no painel, a consulta pública recusa. */
export const CODIGO_ANTIGO_RE = /^PED-\d+$/;

/**
 * Próximo identificador de pedido (único no D1 inteiro). `publico`: com o
 * sufixo aleatório (6 símbolos = 30 bits) que a consulta pública exige.
 */
export async function nextPedidoIdentifier(opts: { publico?: boolean } = {}): Promise<string> {
  const base = await nextCounter("pedido_counter", "PED", "pedidos");
  return opts.publico ? `${base}-${codigoAleatorio(6)}` : base;
}

/** Próximo identificador de comanda (único no D1 inteiro). */
export async function nextComandaIdentifier(): Promise<string> {
  return nextCounter("comanda_counter", "CMD", "comandas");
}
