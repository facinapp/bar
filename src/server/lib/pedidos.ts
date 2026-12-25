/**
 * Pedidos e comandas — criação, status, estoque e fechamento.
 */
import { get, query, run } from "../db.ts";
import { podeCriarFechamento, registrarFechamento } from "./plg.ts";
import { nextPedidoIdentifier, nextComandaIdentifier } from "./identifiers.ts";
import { baixarEstoque, devolverEstoque } from "./estoque.ts";
import { calcularTaxaServico, getSettings } from "./settings.ts";
import { registrarMovimento, isFormaPagamento, type FormaPagamento } from "./caixa.ts";
import { formatPhoneBR, isValidPhoneBR, arredondarCentavos } from "../../shared/format.ts";

export const PEDIDO_STATUS = ["recebido", "em_preparo", "pronto", "entregue", "cancelado"] as const;
export type PedidoStatus = (typeof PEDIDO_STATUS)[number];

const TRANSICOES: Record<string, string[]> = {
  recebido: ["em_preparo", "cancelado"],
  em_preparo: ["pronto", "cancelado"],
  pronto: ["entregue", "cancelado"],
  entregue: [],
  cancelado: [],
};

export interface ItemInput {
  produto_id: number;
  quantidade: number;
}

/**
 * Confere que o id vindo do corpo do pedido (cliente, atendente,
 * categoria) é deste bar. 0 ou vazio quer dizer "nenhum" e passa.
 * Sem isso, um dono gravava o cliente_id de outro bar e a listagem
 * (JOIN) devolvia nome e telefone de cliente alheio.
 */
const TABELAS_COM_ID = { clientes: "Cliente", atendentes: "Atendente", categorias: "Categoria" } as const;

export async function idDoTenant(
  tenant: string, tabela: keyof typeof TABELAS_COM_ID, valor: unknown,
): Promise<{ ok: true; id: number } | { ok: false; error: string; status: number }> {
  if (valor === undefined || valor === null || valor === "" || valor === 0) return { ok: true, id: 0 };
  const id = Number(valor);
  if (!Number.isInteger(id) || id < 0) return { ok: false, error: `${TABELAS_COM_ID[tabela]} inválido.`, status: 400 };
  if (id === 0) return { ok: true, id: 0 };
  const row = await get<{ id: number }>(`SELECT id FROM ${tabela} WHERE id = ? AND tenant_id = ?`, [id, tenant]);
  if (!row) return { ok: false, error: `${TABELAS_COM_ID[tabela]} não encontrado.`, status: 400 };
  return { ok: true, id };
}

/**
 * Cliente do pedido público pelo telefone. Cliente que já existe NUNCA tem
 * o nome trocado: quem pede com o telefone de outra pessoa não muda o
 * cadastro dela (o dono corrige no painel).
 */
export async function findOrCreateCliente(
  tenant: string, nome: string, telefone: string,
): Promise<{ id: number } | { error: string }> {
  const name = nome.trim();
  const phone = formatPhoneBR(telefone);
  if (name.length < 2) return { error: "Informe o nome." };
  if (!isValidPhoneBR(phone)) return { error: "Telefone com DDD obrigatório." };
  const existing = await get<{ id: number }>(
    "SELECT id FROM clientes WHERE tenant_id = ? AND phone = ?",
    [tenant, phone],
  );
  if (existing) return { id: existing.id };
  const res = await run(
    "INSERT INTO clientes (tenant_id, name, phone) VALUES (?, ?, ?)",
    [tenant, name, phone],
  );
  return { id: Number(res.lastInsertRowid) };
}

async function carregarItensProdutos(
  tenant: string, itens: ItemInput[],
): Promise<{ ok: true; linhas: Array<{ produto_id: number; nome: string; quantidade: number; preco_unitario: number; total: number }> } | { ok: false; error: string }> {
  if (!Array.isArray(itens) || itens.length === 0) return { ok: false, error: "Escolha ao menos um item." };
  const linhas = [];
  for (const item of itens) {
    const produtoId = Number(item.produto_id);
    const quantidade = Number(item.quantidade);
    if (!Number.isInteger(produtoId) || produtoId <= 0) return { ok: false, error: "Produto inválido." };
    if (!Number.isInteger(quantidade) || quantidade <= 0) return { ok: false, error: "Quantidade inválida." };
    const produto = await get<{ id: number; name: string; price: number; ativo: number }>(
      "SELECT id, name, price, ativo FROM produtos WHERE id = ? AND tenant_id = ?",
      [produtoId, tenant],
    );
    if (!produto || Number(produto.ativo) !== 1) return { ok: false, error: "Produto não encontrado." };
    linhas.push({
      produto_id: produto.id,
      nome: produto.name,
      quantidade,
      preco_unitario: produto.price,
      total: arredondarCentavos(produto.price * quantidade),
    });
  }
  return { ok: true, linhas };
}

export async function criarPedidoPublico(opts: {
  tenant: string;
  nome: string;
  telefone: string;
  itens: ItemInput[];
  tipo: "mesa" | "retirada";
  mesa_numero?: number;
  /** Código da mesa que vem no QR dela (`mesas.codigo`). Sem ele, nada vai para a mesa. */
  mesa_codigo?: string;
  observacoes?: string;
  /**
   * Roda depois de conferir o pedido inteiro e antes de gravar qualquer
   * linha (o limite público só conta pedido válido). Devolve um erro para
   * parar, ou null para seguir.
   */
  antesDeGravar?: () => Promise<{ error: string; status: number } | null>;
}): Promise<{ ok: true; pedido: Record<string, unknown>; itens: unknown[] } | { ok: false; error: string; status?: number; codigoMesaErrado?: boolean }> {
  // Confere tudo (nome, telefone, itens, mesa) antes de gravar qualquer linha.
  const name = opts.nome.trim();
  if (name.length < 2) return { ok: false, error: "Informe o nome.", status: 400 };
  if (!isValidPhoneBR(formatPhoneBR(opts.telefone))) return { ok: false, error: "Telefone com DDD obrigatório.", status: 400 };
  const loaded = await carregarItensProdutos(opts.tenant, opts.itens);
  if (!loaded.ok) return { ok: false, error: loaded.error, status: 400 };

  let mesaId = 0;
  let comandaId = 0;
  let comandaAberta: { id: number } | null = null;
  if (opts.tipo === "mesa") {
    const numero = Number(opts.mesa_numero ?? 0);
    if (!Number.isInteger(numero) || numero <= 0) return { ok: false, error: "Informe a mesa.", status: 400 };
    const mesa = await get<{ id: number; status: string; codigo: string }>(
      "SELECT id, status, codigo FROM mesas WHERE tenant_id = ? AND numero = ?",
      [opts.tenant, numero],
    );
    if (!mesa) return { ok: false, error: "Mesa não encontrada.", status: 400 };
    // Só quem leu o QR da mesa lança nela: o número sozinho não abre nem
    // aumenta a comanda de ninguém.
    const codigo = String(opts.mesa_codigo ?? "").trim().toUpperCase();
    if (!mesa.codigo || !codigo || codigo !== mesa.codigo) {
      return {
        ok: false, status: 403, codigoMesaErrado: true,
        error: "Para pedir na mesa, leia o QR code que está nela. Ou chame alguém da casa.",
      };
    }
    mesaId = mesa.id;
    comandaAberta = await get<{ id: number }>(
      "SELECT id FROM comandas WHERE tenant_id = ? AND mesa_id = ? AND status = 'aberta'",
      [opts.tenant, mesaId],
    );
  }
  if (opts.antesDeGravar) {
    const parar = await opts.antesDeGravar();
    if (parar) return { ok: false, error: parar.error, status: parar.status };
  }
  // Comanda nova ou retirada contam no teto do grátis: com o bar bloqueado,
  // o pedido público não vira um jeito de vender por fora do teto.
  if (!comandaAberta) {
    const trava = await podeCriarFechamento(opts.tenant);
    if (!trava.ok) {
      return { ok: false, error: "O bar não está recebendo pedido novo por aqui agora. Chame alguém da casa.", status: 403 };
    }
  }

  const baixa = await baixarEstoque(
    opts.tenant,
    loaded.linhas.map((l) => ({ produto_id: l.produto_id, quantidade: l.quantidade })),
  );
  if (!baixa.ok) return { ok: false, error: baixa.error, status: 400 };

  const cliente = await findOrCreateCliente(opts.tenant, name, opts.telefone);
  if ("error" in cliente) return { ok: false, error: cliente.error, status: 400 };

  if (opts.tipo === "mesa") {
    if (!comandaAberta) {
      const identifier = await nextComandaIdentifier();
      const res = await run(
        `INSERT INTO comandas (tenant_id, identifier, mesa_id, cliente_id, status)
         VALUES (?, ?, ?, ?, 'aberta')`,
        [opts.tenant, identifier, mesaId, cliente.id],
      );
      comandaId = Number(res.lastInsertRowid);
      await run(
        "UPDATE mesas SET status = 'ocupada', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
        [mesaId, opts.tenant],
      );
    } else {
      comandaId = comandaAberta.id;
    }
  }

  const total = arredondarCentavos(loaded.linhas.reduce((s, l) => s + l.total, 0));
  const identifier = await nextPedidoIdentifier({ publico: true });
  const res = await run(
    `INSERT INTO pedidos
     (tenant_id, identifier, comanda_id, mesa_id, cliente_id, tipo, status, total, observacoes, origem)
     VALUES (?, ?, ?, ?, ?, ?, 'recebido', ?, ?, 'publico')`,
    [opts.tenant, identifier, comandaId, mesaId, cliente.id, opts.tipo, total, opts.observacoes ?? ""],
  );
  const pedidoId = Number(res.lastInsertRowid);
  for (const linha of loaded.linhas) {
    await run(
      `INSERT INTO pedido_itens (tenant_id, pedido_id, produto_id, nome, quantidade, preco_unitario)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [opts.tenant, pedidoId, linha.produto_id, linha.nome, linha.quantidade, linha.preco_unitario],
    );
    if (comandaId > 0) {
      await run(
        `INSERT INTO comanda_itens (tenant_id, comanda_id, produto_id, nome, quantidade, preco_unitario)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [opts.tenant, comandaId, linha.produto_id, linha.nome, linha.quantidade, linha.preco_unitario],
      );
    }
  }
  if (comandaId > 0) await recalcularComanda(opts.tenant, comandaId);

  const pedido = await get<Record<string, unknown>>(
    "SELECT * FROM pedidos WHERE id = ? AND tenant_id = ?",
    [pedidoId, opts.tenant],
  );
  const itens = await query(
    "SELECT * FROM pedido_itens WHERE pedido_id = ? AND tenant_id = ?",
    [pedidoId, opts.tenant],
  );
  return { ok: true, pedido: pedido!, itens };
}

export async function vendaBalcao(opts: {
  tenant: string;
  itens: ItemInput[];
  forma_pagamento: FormaPagamento;
  atendente_id?: number;
  cliente_id?: number;
}): Promise<{ ok: true; pedido: Record<string, unknown> } | { ok: false; error: string; status?: number }> {
  if (!isFormaPagamento(opts.forma_pagamento)) {
    return { ok: false, error: "Forma de pagamento inválida.", status: 400 };
  }
  const cliente = await idDoTenant(opts.tenant, "clientes", opts.cliente_id);
  if (!cliente.ok) return cliente;
  const atendente = await idDoTenant(opts.tenant, "atendentes", opts.atendente_id);
  if (!atendente.ok) return atendente;
  const trava = await podeCriarFechamento(opts.tenant);
  if (!trava.ok) return trava;
  const loaded = await carregarItensProdutos(opts.tenant, opts.itens);
  if (!loaded.ok) return { ok: false, error: loaded.error, status: 400 };
  const baixa = await baixarEstoque(
    opts.tenant,
    loaded.linhas.map((l) => ({ produto_id: l.produto_id, quantidade: l.quantidade })),
  );
  if (!baixa.ok) return { ok: false, error: baixa.error, status: 400 };

  const total = arredondarCentavos(loaded.linhas.reduce((s, l) => s + l.total, 0));
  const identifier = await nextPedidoIdentifier();
  const res = await run(
    `INSERT INTO pedidos
     (tenant_id, identifier, comanda_id, mesa_id, cliente_id, atendente_id, tipo, status, total, forma_pagamento, origem)
     VALUES (?, ?, 0, 0, ?, ?, 'balcao', 'entregue', ?, ?, 'balcao')`,
    [opts.tenant, identifier, cliente.id, atendente.id, total, opts.forma_pagamento],
  );
  const pedidoId = Number(res.lastInsertRowid);
  for (const linha of loaded.linhas) {
    await run(
      `INSERT INTO pedido_itens (tenant_id, pedido_id, produto_id, nome, quantidade, preco_unitario)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [opts.tenant, pedidoId, linha.produto_id, linha.nome, linha.quantidade, linha.preco_unitario],
    );
  }
  await registrarMovimento({
    tenant: opts.tenant,
    tipo: "venda",
    forma_pagamento: opts.forma_pagamento,
    valor: total,
    descricao: `Venda balcão ${identifier}`,
    atendente_id: atendente.id,
    referencia_tipo: "pedido",
    referencia_id: pedidoId,
  });
  const pedido = await get<Record<string, unknown>>(
    "SELECT * FROM pedidos WHERE id = ? AND tenant_id = ?",
    [pedidoId, opts.tenant],
  );
  await registrarFechamento({ tenant: opts.tenant, tipo: "balcao", registroId: pedidoId });
  return { ok: true, pedido: pedido! };
}

export async function recalcularComanda(tenant: string, comandaId: number): Promise<void> {
  const itens = await query<{ quantidade: number; preco_unitario: number }>(
    "SELECT quantidade, preco_unitario FROM comanda_itens WHERE tenant_id = ? AND comanda_id = ?",
    [tenant, comandaId],
  );
  const subtotal = arredondarCentavos(itens.reduce((s, i) => s + i.quantidade * i.preco_unitario, 0));
  const settings = await getSettings(tenant);
  const taxa = calcularTaxaServico(settings, subtotal);
  const total = arredondarCentavos(subtotal + taxa);
  await run(
    `UPDATE comandas SET subtotal = ?, taxa_servico = ?, total = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`,
    [subtotal, taxa, total, comandaId, tenant],
  );
}

export async function abrirComanda(opts: {
  tenant: string;
  mesa_id: number;
  cliente_id?: number;
  atendente_id?: number;
}): Promise<{ ok: true; comanda: Record<string, unknown> } | { ok: false; error: string; status?: number }> {
  const mesa = await get<{ id: number; status: string }>(
    "SELECT id, status FROM mesas WHERE id = ? AND tenant_id = ?",
    [opts.mesa_id, opts.tenant],
  );
  if (!mesa) return { ok: false, error: "Mesa não encontrada.", status: 404 };
  const cliente = await idDoTenant(opts.tenant, "clientes", opts.cliente_id);
  if (!cliente.ok) return cliente;
  const atendente = await idDoTenant(opts.tenant, "atendentes", opts.atendente_id);
  if (!atendente.ok) return atendente;
  const trava = await podeCriarFechamento(opts.tenant);
  if (!trava.ok) return trava;
  const aberta = await get<{ id: number }>(
    "SELECT id FROM comandas WHERE tenant_id = ? AND mesa_id = ? AND status = 'aberta'",
    [opts.tenant, opts.mesa_id],
  );
  if (aberta) return { ok: false, error: "Já existe comanda aberta nesta mesa.", status: 409 };
  const identifier = await nextComandaIdentifier();
  const res = await run(
    `INSERT INTO comandas (tenant_id, identifier, mesa_id, cliente_id, atendente_id, status)
     VALUES (?, ?, ?, ?, ?, 'aberta')`,
    [opts.tenant, identifier, opts.mesa_id, cliente.id, atendente.id],
  );
  await run(
    "UPDATE mesas SET status = 'ocupada', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [opts.mesa_id, opts.tenant],
  );
  const comanda = await get<Record<string, unknown>>(
    "SELECT * FROM comandas WHERE id = ? AND tenant_id = ?",
    [Number(res.lastInsertRowid), opts.tenant],
  );
  return { ok: true, comanda: comanda! };
}

export async function lancarItensComanda(opts: {
  tenant: string;
  comanda_id: number;
  itens: ItemInput[];
}): Promise<{ ok: true; comanda: Record<string, unknown> } | { ok: false; error: string; status?: number }> {
  const comanda = await get<{ id: number; status: string; mesa_id: number }>(
    "SELECT id, status, mesa_id FROM comandas WHERE id = ? AND tenant_id = ?",
    [opts.comanda_id, opts.tenant],
  );
  if (!comanda) return { ok: false, error: "Comanda não encontrada.", status: 404 };
  if (comanda.status !== "aberta") return { ok: false, error: "Comanda já fechada.", status: 400 };

  const loaded = await carregarItensProdutos(opts.tenant, opts.itens);
  if (!loaded.ok) return { ok: false, error: loaded.error, status: 400 };
  const baixa = await baixarEstoque(
    opts.tenant,
    loaded.linhas.map((l) => ({ produto_id: l.produto_id, quantidade: l.quantidade })),
  );
  if (!baixa.ok) return { ok: false, error: baixa.error, status: 400 };

  const total = arredondarCentavos(loaded.linhas.reduce((s, l) => s + l.total, 0));
  const identifier = await nextPedidoIdentifier();
  const res = await run(
    `INSERT INTO pedidos
     (tenant_id, identifier, comanda_id, mesa_id, tipo, status, total, origem)
     VALUES (?, ?, ?, ?, 'mesa', 'recebido', ?, 'painel')`,
    [opts.tenant, identifier, comanda.id, comanda.mesa_id, total],
  );
  const pedidoId = Number(res.lastInsertRowid);
  for (const linha of loaded.linhas) {
    await run(
      `INSERT INTO pedido_itens (tenant_id, pedido_id, produto_id, nome, quantidade, preco_unitario)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [opts.tenant, pedidoId, linha.produto_id, linha.nome, linha.quantidade, linha.preco_unitario],
    );
    await run(
      `INSERT INTO comanda_itens (tenant_id, comanda_id, produto_id, nome, quantidade, preco_unitario)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [opts.tenant, comanda.id, linha.produto_id, linha.nome, linha.quantidade, linha.preco_unitario],
    );
  }
  await recalcularComanda(opts.tenant, comanda.id);
  const updated = await get<Record<string, unknown>>(
    "SELECT * FROM comandas WHERE id = ? AND tenant_id = ?",
    [comanda.id, opts.tenant],
  );
  return { ok: true, comanda: updated! };
}

export async function fecharComanda(opts: {
  tenant: string;
  comanda_id: number;
  forma_pagamento: FormaPagamento;
  pix_confirmado?: boolean;
}): Promise<{ ok: true; comanda: Record<string, unknown>; pix_payload?: string } | { ok: false; error: string; status?: number }> {
  if (!isFormaPagamento(opts.forma_pagamento)) {
    return { ok: false, error: "Forma de pagamento inválida.", status: 400 };
  }
  const comanda = await get<{
    id: number; status: string; mesa_id: number; total: number; identifier: string; atendente_id: number;
  }>(
    "SELECT id, status, mesa_id, total, identifier, atendente_id FROM comandas WHERE id = ? AND tenant_id = ?",
    [opts.comanda_id, opts.tenant],
  );
  if (!comanda) return { ok: false, error: "Comanda não encontrada.", status: 404 };
  if (comanda.status !== "aberta") return { ok: false, error: "Comanda já fechada.", status: 400 };

  await recalcularComanda(opts.tenant, comanda.id);
  const atual = await get<{ total: number }>(
    "SELECT total FROM comandas WHERE id = ? AND tenant_id = ?",
    [comanda.id, opts.tenant],
  );
  const total = atual?.total ?? comanda.total;

  if (opts.forma_pagamento === "pix" && !opts.pix_confirmado) {
    return { ok: false, error: "Confirme o recebimento do Pix para fechar a conta.", status: 400 };
  }

  // Só fecha a que ainda está aberta: dois toques em "Fechar" ao mesmo
  // tempo não lançam a venda duas vezes no caixa.
  const fechou = await run(
    `UPDATE comandas SET status = 'fechada', forma_pagamento = ?, pix_confirmado = ?,
     closed_at = datetime('now'), updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ? AND status = 'aberta'`,
    [opts.forma_pagamento, opts.forma_pagamento === "pix" ? 1 : 0, comanda.id, opts.tenant],
  );
  if (!fechou.changes) return { ok: false, error: "Comanda já fechada.", status: 400 };
  await run(
    "UPDATE mesas SET status = 'livre', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [comanda.mesa_id, opts.tenant],
  );
  await registrarMovimento({
    tenant: opts.tenant,
    tipo: "venda",
    forma_pagamento: opts.forma_pagamento,
    valor: total,
    descricao: `Fechamento ${comanda.identifier}`,
    atendente_id: comanda.atendente_id,
    referencia_tipo: "comanda",
    referencia_id: comanda.id,
  });
  await registrarFechamento({ tenant: opts.tenant, tipo: "comanda", registroId: comanda.id });
  const closed = await get<Record<string, unknown>>(
    "SELECT * FROM comandas WHERE id = ? AND tenant_id = ?",
    [comanda.id, opts.tenant],
  );
  return { ok: true, comanda: closed! };
}

export async function mudarStatusPedido(
  tenant: string, pedidoId: number, status: string,
): Promise<{ ok: true } | { ok: false; error: string; status?: number }> {
  if (!PEDIDO_STATUS.includes(status as PedidoStatus)) {
    return { ok: false, error: "Status inválido.", status: 400 };
  }
  const pedido = await get<{ id: number; status: string }>(
    "SELECT id, status FROM pedidos WHERE id = ? AND tenant_id = ?",
    [pedidoId, tenant],
  );
  if (!pedido) return { ok: false, error: "Pedido não encontrado.", status: 404 };
  const permitidos = TRANSICOES[pedido.status] ?? [];
  if (!permitidos.includes(status)) {
    return { ok: false, error: `Não é possível mudar de ${pedido.status} para ${status}.`, status: 400 };
  }
  // Muda só se o status ainda é o que foi lido: dois cancelamentos ao mesmo
  // tempo não devolvem o estoque duas vezes.
  const mudou = await run(
    "UPDATE pedidos SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = ?",
    [status, pedidoId, tenant, pedido.status],
  );
  if (!mudou.changes) return { ok: false, error: "O pedido mudou enquanto isso. Atualize a tela.", status: 409 };
  if (status === "cancelado") {
    const itens = await query<{ produto_id: number; quantidade: number }>(
      "SELECT produto_id, quantidade FROM pedido_itens WHERE pedido_id = ? AND tenant_id = ?",
      [pedidoId, tenant],
    );
    await devolverEstoque(tenant, itens);
    const { cancelarFilaPendente } = await import("./lembretes.ts");
    await cancelarFilaPendente(tenant, pedidoId);
  }
  return { ok: true };
}
