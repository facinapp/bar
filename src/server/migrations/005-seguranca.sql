-- 005-seguranca: segurança antes da venda no thelinkpays (25/12/2026).
--
-- Para bancos NOVOS, schema.sql já cria tudo. Para o D1 que já existe,
-- aplicar ANTES do deploy, uma instrução por vez:
--   wrangler d1 execute db-bar --remote --command "<instrução>"
--
-- O que muda:
--  - Pix por bar (antes vinha de FACIN_PIX_* do Worker, igual para todos
--    os bares). O tenant piloto `default` continua com o Pix do Worker até
--    cadastrar o próprio; os outros bares cadastram o deles em Ajustes.
--  - Troca de endereço registrada (só uma vez, antes do plano pago).
--  - Tabela de tentativas para o limite de login, recuperação, cadastro e
--    rotas públicas.
--  - Endereços aposentados (slug antigo de quem trocou fica reservado).
--  - Bar antigo sem linha em `tenants` (criado pelo setup de PIN antigo ou
--    pelo modo piloto) ganha a linha: as rotas públicas respondem 404 para
--    bar sem linha em `tenants`, e a troca de endereço e o cadastro nunca
--    tomam um endereço que tem dono. O piloto `default` não precisa dela.
--  - Código aleatório por mesa (vai no QR): o pedido público só lança na
--    comanda da mesa cujo código veio no QR. Os QR antigos (só o número)
--    param de lançar na mesa; o dono imprime os novos em Mesas.
--
-- Antes de aplicar, conferir (só leitura):
--   SELECT tenant_id FROM owner_auth WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
--   SELECT COUNT(*) FROM tenant_contas WHERE senha_hash = '';
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS slugs_aposentados (slug TEXT PRIMARY KEY, tenant_id TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT tenant_id, '', '' FROM owner_auth WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM tenant_contas WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
ALTER TABLE mesas ADD COLUMN codigo TEXT NOT NULL DEFAULT '';
UPDATE mesas SET codigo = upper(hex(randomblob(5))) WHERE codigo = '';
