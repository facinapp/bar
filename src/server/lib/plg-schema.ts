/**
 * Aplica a migração 004-plg no D1 que já está no ar.
 * O arquivo versionado é src/server/migrations/004-plg.sql.
 * CREATE IF NOT EXISTS: rodar de novo não duplica nada.
 */
import { get, run } from "../db.ts";

export async function ensurePlgSchema(): Promise<void> {
  const feita = await get<{ value: string }>(
    "SELECT value FROM _meta WHERE key = 'migration_004_plg'",
  ).catch(() => null);
  if (feita?.value === "1") return;

  await run(`CREATE TABLE IF NOT EXISTS tenant_plano (
    tenant_id TEXT PRIMARY KEY,
    plano TEXT NOT NULL DEFAULT 'gratis',
    ativado_em TEXT NOT NULL DEFAULT '',
    origem TEXT NOT NULL DEFAULT '',
    carencia_mes TEXT NOT NULL DEFAULT '',
    carencia_aberta_em TEXT NOT NULL DEFAULT '',
    carencia_ate TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT ''
  )`);
  await run(`CREATE TABLE IF NOT EXISTS uso_mensal (
    tenant_id TEXT NOT NULL,
    mes TEXT NOT NULL,
    fechamentos INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, mes)
  )`);
  await run(`CREATE TABLE IF NOT EXISTS uso_eventos (
    tenant_id TEXT NOT NULL,
    tipo TEXT NOT NULL,
    registro_id INTEGER NOT NULL,
    mes TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (tenant_id, tipo, registro_id)
  )`);
  await run(
    "INSERT INTO _meta (key, value) VALUES ('migration_004_plg', '1') ON CONFLICT(key) DO UPDATE SET value = '1'",
  );
}
