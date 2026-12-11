-- 004-plg: plano do tenant, uso mensal e idempotência do fechamento.
-- Aplicada também em runtime (ensurePlgSchema) para o D1 que já existe.
-- plano: gratis | pago. Ativação manual. Sem gateway.

CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis',
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT '',
  carencia_mes TEXT NOT NULL DEFAULT '',
  carencia_aberta_em TEXT NOT NULL DEFAULT '',
  carencia_ate TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS uso_mensal (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  fechamentos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, mes)
);

CREATE TABLE IF NOT EXISTS uso_eventos (
  tenant_id TEXT NOT NULL,
  tipo TEXT NOT NULL,
  registro_id INTEGER NOT NULL,
  mes TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, tipo, registro_id)
);
