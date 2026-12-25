/**
 * Seed do piloto bar — dados de exemplo em PT-BR, sem dado real.
 *
 * Cardápio realista, 10 mesas, 3 garçons e clientes de exemplo.
 * O seed só insere quando a tabela está vazia no D1 inteiro (piloto) ou
 * quando o tenant novo não tem produtos (seedTenant, cadastro).
 */
import { get, query, run } from "./db.ts";
import { ensurePlgSchema } from "./lib/plg-schema.ts";
import { CODIGO_MESA_TAMANHO, codigoAleatorio } from "./lib/identifiers.ts";

/** [ordem, nome] */
const CATEGORIAS: ReadonlyArray<readonly [number, string]> = [
  [1, "Porções"],
  [2, "Cervejas"],
  [3, "Drinks"],
  [4, "Bebidas"],
];

/** [categoriaNome, name, description, price, stock, estoque_min] */
const PRODUTOS: ReadonlyArray<readonly [string, string, string, number, number, number]> = [
  ["Porções", "Batata frita", "Porção generosa, crocante.", 32, 40, 5],
  ["Porções", "Frango a passarinho", "Temperado e frito na hora.", 45, 30, 5],
  ["Porções", "Torresmo", "Torresmo crocante com limão.", 38, 25, 5],
  ["Cervejas", "Long neck", "Cerveja long neck gelada.", 12, 120, 20],
  ["Cervejas", "Garrafa 600 ml", "Cerveja 600 ml para compartilhar.", 16, 80, 15],
  ["Drinks", "Caipirinha", "Limão, cachaça e gelo.", 22, 50, 10],
  ["Drinks", "Gin tônica", "Gin, tônica e limão.", 28, 40, 8],
  ["Bebidas", "Refrigerante", "Lata 350 ml.", 7, 100, 15],
  ["Bebidas", "Água", "Água mineral 500 ml.", 5, 100, 15],
  ["Bebidas", "Suco", "Suco natural do dia.", 10, 40, 8],
];

/** [name] */
const ATENDENTES: ReadonlyArray<readonly [string]> = [
  ["João"],
  ["Mariana"],
  ["Pedro"],
];

/** [name, phone] */
const CLIENTES: ReadonlyArray<readonly [string, string]> = [
  ["Ana Souza", "(81) 99911-2233"],
  ["Bruno Almeida", "(81) 98822-3344"],
  ["Carla Mendes", "(81) 97733-4455"],
];

async function seedIfEmpty(
  table: string,
  cols: string[],
  rows: ReadonlyArray<readonly unknown[]>,
): Promise<void> {
  const row = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((row?.count ?? 0) > 0) return;
  const placeholders = cols.map(() => "?").join(", ");
  for (const values of rows) {
    await run(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, [...values]);
  }
}

async function seedCategoriasEProdutos(tenant: string): Promise<void> {
  const catIds: Record<string, number> = {};
  for (const [ordem, nome] of CATEGORIAS) {
    const res = await run(
      "INSERT INTO categorias (tenant_id, nome, ordem) VALUES (?, ?, ?)",
      [tenant, nome, ordem],
    );
    catIds[nome] = Number(res.lastInsertRowid);
  }
  for (const [catNome, name, description, price, stock, estoqueMin] of PRODUTOS) {
    await run(
      `INSERT INTO produtos (tenant_id, categoria_id, name, description, price, cost, stock, estoque_min, ativo)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, 1)`,
      [tenant, catIds[catNome] ?? 0, name, description, price, stock, estoqueMin],
    );
  }
}

async function seedMesas(tenant: string): Promise<void> {
  for (let n = 1; n <= 10; n++) {
    await run(
      "INSERT INTO mesas (tenant_id, numero, status, codigo) VALUES (?, ?, 'livre', ?)",
      [tenant, n, codigoAleatorio(CODIGO_MESA_TAMANHO)],
    );
  }
}

async function seedAtendentes(tenant: string): Promise<void> {
  for (const [name] of ATENDENTES) {
    await run(
      "INSERT INTO atendentes (tenant_id, name, ativo) VALUES (?, ?, 1)",
      [tenant, name],
    );
  }
}

async function seedClientes(tenant: string): Promise<void> {
  for (const [name, phone] of CLIENTES) {
    await run(
      "INSERT INTO clientes (tenant_id, name, phone) VALUES (?, ?, ?)",
      [tenant, name, phone],
    );
  }
}

export async function ensureSeeded(): Promise<void> {
  try {
    await ensurePlgSchema();
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('pedido_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('comanda_counter', '0')");
    const produtos = await get<{ count: number }>("SELECT COUNT(*) as count FROM produtos");
    if ((produtos?.count ?? 0) > 0) return;
    await run("INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES ('default', 'Bar Piloto', '')");
    await run(
      `INSERT OR IGNORE INTO configuracoes (tenant_id, nome, taxa_servico_ativa, taxa_servico_percent, retorno_dias, estoque_alerta)
       VALUES ('default', 'Bar Piloto', 0, 0, 30, 5)`,
    );
    await seedCategoriasEProdutos("default");
    await seedMesas("default");
    await seedAtendentes("default");
    await seedClientes("default");
  } catch {
    // Sample data must never fail a request; retry on the next one.
  }
}

/**
 * Seed de um tenant novo (cadastro): o mesmo cardápio, mesas e garçons
 * do piloto, com o tenant_id do novo tenant. Idempotente.
 */
export async function seedTenant(tenant: string): Promise<void> {
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM produtos WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) return;
  await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, '', '')",
    [tenant],
  );
  await run(
    `INSERT OR IGNORE INTO configuracoes (tenant_id, nome, taxa_servico_ativa, taxa_servico_percent, retorno_dias, estoque_alerta)
     VALUES (?, '', 0, 0, 30, 5)`,
    [tenant],
  );
  await seedCategoriasEProdutos(tenant);
  await seedMesas(tenant);
  await seedAtendentes(tenant);
}

export async function listProdutos(tenant: string): Promise<unknown[]> {
  return query(
    `SELECT p.*, c.nome as categoria_nome
     FROM produtos p LEFT JOIN categorias c ON c.id = p.categoria_id AND c.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? AND p.ativo = 1 ORDER BY c.ordem, p.name`,
    [tenant],
  );
}
