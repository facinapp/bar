-- Schema do piloto bar (facin.app) — Hono + D1.
--
-- Domínio (da base Kasirku, MIT, adaptado): cardápio digital, mesas,
-- comandas, pedidos, venda no balcão, estoque, caixa do dia e clientes.
-- Pagamento: Pix por BR Code (confirmação manual), dinheiro e cartão.
-- Sem Midtrans, sem webhook, sem nota fiscal, sem impressão térmica.
--
-- Todo tenant (bar) vive no mesmo D1 do produto; TODA tabela carrega
-- tenant_id e TODA query filtra por ele. Ver lib/tenancy.ts.
--
-- Status do pedido: recebido -> em_preparo -> pronto -> entregue
--                   qualquer ativo -> cancelado (devolve estoque)
-- Status da comanda: aberta -> fechada (mesa volta a livre)
CREATE TABLE IF NOT EXISTS _meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS tenants (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  -- Troca de endereço: uma vez só, antes do plano pago.
  slug_trocado_em TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tenant_contas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL DEFAULT '',
  senha_hash TEXT NOT NULL DEFAULT '',
  google_sub TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tenant_contas_tenant ON tenant_contas(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_contas_google ON tenant_contas(google_sub);
CREATE TABLE IF NOT EXISTS owner_auth (
  tenant_id TEXT PRIMARY KEY,
  pin_hash TEXT NOT NULL,
  jwt_secret TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS configuracoes (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  endereco TEXT NOT NULL DEFAULT '',
  taxa_servico_ativa INTEGER NOT NULL DEFAULT 0,
  taxa_servico_percent REAL NOT NULL DEFAULT 0,
  retorno_dias INTEGER NOT NULL DEFAULT 30,
  estoque_alerta INTEGER NOT NULL DEFAULT 5,
  -- Pix do próprio bar (sem chave, o fechamento não mostra código Pix).
  pix_chave TEXT NOT NULL DEFAULT '',
  pix_nome TEXT NOT NULL DEFAULT '',
  pix_cidade TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_configuracoes_tenant ON configuracoes(tenant_id);
CREATE TABLE IF NOT EXISTS categorias (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  nome TEXT NOT NULL DEFAULT '',
  ordem INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_categorias_tenant ON categorias(tenant_id);
CREATE TABLE IF NOT EXISTS produtos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  categoria_id INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  estoque_min INTEGER NOT NULL DEFAULT 5,
  ativo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_produtos_tenant ON produtos(tenant_id);
CREATE INDEX IF NOT EXISTS idx_produtos_tenant_cat ON produtos(tenant_id, categoria_id);
CREATE TABLE IF NOT EXISTS mesas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  numero INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'livre',
  -- Código aleatório do QR da mesa: o pedido público só lança na mesa com ele.
  codigo TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mesas_tenant_numero ON mesas(tenant_id, numero);
CREATE INDEX IF NOT EXISTS idx_mesas_tenant ON mesas(tenant_id);
CREATE TABLE IF NOT EXISTS atendentes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL DEFAULT '',
  ativo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_atendentes_tenant ON atendentes(tenant_id);
CREATE TABLE IF NOT EXISTS clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  nao_receber_whatsapp INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_clientes_tenant ON clientes(tenant_id);
CREATE INDEX IF NOT EXISTS idx_clientes_tenant_phone ON clientes(tenant_id, phone);
CREATE TABLE IF NOT EXISTS comandas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  identifier TEXT NOT NULL DEFAULT '',
  mesa_id INTEGER NOT NULL DEFAULT 0,
  cliente_id INTEGER NOT NULL DEFAULT 0,
  atendente_id INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'aberta',
  subtotal REAL NOT NULL DEFAULT 0,
  taxa_servico REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT NOT NULL DEFAULT '',
  pix_confirmado INTEGER NOT NULL DEFAULT 0,
  opened_at TEXT DEFAULT (datetime('now')),
  closed_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_comandas_tenant ON comandas(tenant_id);
CREATE INDEX IF NOT EXISTS idx_comandas_tenant_status ON comandas(tenant_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_comandas_tenant_identifier ON comandas(tenant_id, identifier);
CREATE TABLE IF NOT EXISTS comanda_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  comanda_id INTEGER NOT NULL REFERENCES comandas(id) ON DELETE CASCADE,
  produto_id INTEGER NOT NULL DEFAULT 0,
  nome TEXT NOT NULL DEFAULT '',
  quantidade INTEGER NOT NULL DEFAULT 1,
  preco_unitario REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_comanda_itens_tenant ON comanda_itens(tenant_id, comanda_id);
CREATE TABLE IF NOT EXISTS pedidos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  identifier TEXT NOT NULL DEFAULT '',
  comanda_id INTEGER NOT NULL DEFAULT 0,
  mesa_id INTEGER NOT NULL DEFAULT 0,
  cliente_id INTEGER NOT NULL DEFAULT 0,
  atendente_id INTEGER NOT NULL DEFAULT 0,
  tipo TEXT NOT NULL DEFAULT 'mesa',
  status TEXT NOT NULL DEFAULT 'recebido',
  total REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT NOT NULL DEFAULT '',
  observacoes TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'publico',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pedidos_tenant ON pedidos(tenant_id);
CREATE INDEX IF NOT EXISTS idx_pedidos_tenant_status ON pedidos(tenant_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pedidos_tenant_identifier ON pedidos(tenant_id, identifier);
CREATE TABLE IF NOT EXISTS pedido_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  produto_id INTEGER NOT NULL DEFAULT 0,
  nome TEXT NOT NULL DEFAULT '',
  quantidade INTEGER NOT NULL DEFAULT 1,
  preco_unitario REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pedido_itens_tenant ON pedido_itens(tenant_id, pedido_id);
CREATE TABLE IF NOT EXISTS caixa_movimentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  data TEXT NOT NULL DEFAULT (date('now')),
  tipo TEXT NOT NULL DEFAULT 'venda',
  forma_pagamento TEXT NOT NULL DEFAULT '',
  valor REAL NOT NULL DEFAULT 0,
  descricao TEXT NOT NULL DEFAULT '',
  atendente_id INTEGER NOT NULL DEFAULT 0,
  referencia_tipo TEXT NOT NULL DEFAULT '',
  referencia_id INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_caixa_movimentos_tenant_data ON caixa_movimentos(tenant_id, data);
CREATE TABLE IF NOT EXISTS caixa_dias (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberto',
  total_pix REAL NOT NULL DEFAULT 0,
  total_dinheiro REAL NOT NULL DEFAULT 0,
  total_cartao REAL NOT NULL DEFAULT 0,
  total_entradas REAL NOT NULL DEFAULT 0,
  total_saidas REAL NOT NULL DEFAULT 0,
  fechado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(tenant_id, data)
);
CREATE TABLE IF NOT EXISTS lembretes_fila (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL DEFAULT 'confirmacao',
  janela_min INTEGER,
  mensagem TEXT NOT NULL DEFAULT '',
  enviar_apos TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pendente',
  enviado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lembretes_fila_unico
  ON lembretes_fila(tenant_id, pedido_id, tipo, janela_min);
CREATE INDEX IF NOT EXISTS idx_lembretes_fila_tenant ON lembretes_fila(tenant_id, status);
CREATE TABLE IF NOT EXISTS mensagens_agendadas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  titulo TEXT NOT NULL DEFAULT '',
  mensagem TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL DEFAULT 'manual',
  enviar_apos TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'agendada',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS mensagem_envios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  mensagem_id INTEGER NOT NULL REFERENCES mensagens_agendadas(id) ON DELETE CASCADE,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pendente',
  enviado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mensagem_envios_tenant ON mensagem_envios(tenant_id, mensagem_id);

-- Plano do bar (migração 004-plg). gratis | pago, uso do mês e uma linha
-- por fechamento para o contador não subir duas vezes.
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
-- Limite de tentativas de login, recuperação e cadastro (core/limite.ts).
-- Endereços que um bar deixou ao trocar de slug: ficam reservados para os
-- QR e links impressos nunca abrirem o cardápio de outro bar.
CREATE TABLE IF NOT EXISTS slugs_aposentados (
  slug TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tentativas_login (
  chave TEXT PRIMARY KEY,
  tentativas INTEGER NOT NULL DEFAULT 0,
  janela_inicio INTEGER NOT NULL DEFAULT 0,
  bloqueado_ate INTEGER NOT NULL DEFAULT 0
);
