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
--  - Tabela de tentativas para o limite de login, recuperação e cadastro.
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
