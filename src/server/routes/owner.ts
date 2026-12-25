/**
 * Rotas do dono — painel: hoje, comandas, pedidos, produtos, mesas,
 * clientes, caixa e venda no balcão. Protegidas por requireOwnerStrict
 * no middleware de /api/owner/*: só o token do dono do próprio bar.
 *
 * O PIN (setup/login/status) é público por necessidade. O login por PIN
 * tem limite de tentativas por bar e por IP (core/limite.ts). Ids que
 * chegam no corpo (cliente, atendente, categoria) são conferidos contra
 * o bar antes de gravar.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import {
  ownerHasPin, setupOwnerPin, loginOwnerPin, requireOwnerStrict, verifyOwner, criarPinDaConta,
  trocarPinDoDono,
} from "../lib/auth.ts";
import {
  LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { getSettings, calcularTaxaServico, nomeDaLoja, pixDaLoja } from "../lib/settings.ts";
import { listarEstoqueBaixo } from "../lib/estoque.ts";
import {
  abrirComanda, lancarItensComanda, fecharComanda, vendaBalcao, mudarStatusPedido, recalcularComanda,
  idDoTenant,
} from "../lib/pedidos.ts";
import { resumoCaixa, fecharCaixa, registrarMovimento, isFormaPagamento, hojeISO } from "../lib/caixa.ts";
import { listarRetorno } from "../lib/clientes.ts";
import { buildPixPayload } from "../core/pix.ts";
import { formatPhoneBR, isValidPhoneBR } from "../../shared/format.ts";
import { retornoMessage, waMeLink } from "../../shared/mensagens.ts";
import { CODIGO_MESA_TAMANHO, codigoAleatorio } from "../lib/identifiers.ts";
import { pedidoDoSuporte } from "./thelinkpays.ts";
import { lerPlano, MENSAGEM_RECURSO_PAGO, mesAtualIntervalo, relatorioPeriodo } from "../lib/plg.ts";

export const ownerRoutes = new Hono();

ownerRoutes.get("/api/owner/status", async (c) => {
  const tenant = tenantId(c);
  const hasPin = await ownerHasPin(c as never, tenant);
  return c.json({ hasPin, tenant });
});

// Com token, cria o PIN de um bar que entrou pela conta: pede também a
// senha da conta (o token sozinho não cria PIN) e conta no limite do PIN.
// Sem token, só o suporte (header `x-facin-suporte`) cria o primeiro PIN do
// piloto (`default`); qualquer outro pedido dá 404. Nunca troca um PIN que
// já existe.
ownerRoutes.post("/api/owner/setup", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string; senha_atual?: string } | null;
  const pin = String(body?.pin ?? "");
  if (await requireOwnerStrict(c as never)) {
    const chaveConta = `pin:${tenant}`;
    const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
    if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
    const result = await criarPinDaConta(tenant, pin, String(body?.senha_atual ?? ""));
    if (!result.ok) return c.json({ error: result.error }, result.status);
    await limparTentativas(chaveConta);
    return c.json({ ok: true, token: result.token, tenant });
  }
  const suporte = pedidoDoSuporte(c);
  if (!suporte) return c.json({ error: "Bar não encontrado. Para criar o seu, faça o cadastro com e-mail e senha." }, 404);
  if (await ownerHasPin(c, tenant)) {
    return c.json({ error: "PIN já criado para este bar — entre com o PIN." }, 409);
  }
  const result = await setupOwnerPin(c, tenant, pin, suporte);
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true });
});

ownerRoutes.post("/api/owner/login", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const chaveConta = `pin:${tenant}`;
  // Conta a tentativa ANTES de conferir o PIN: rajada em paralelo não passa.
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await loginOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 401);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

/**
 * Troca do PIN pelo dono logado. Pede o PIN atual OU a senha da conta do
 * bar: um PIN plantado pelo setup aberto antigo (que o dono não conhece) sai
 * com a senha. Conta no mesmo limite do login por PIN. O segredo do bar é
 * trocado: tokens antigos (inclusive os de quem entrou com o PIN velho)
 * param de valer, e a resposta traz um token novo.
 */
ownerRoutes.post("/api/owner/pin", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin_atual?: string; senha_atual?: string; pin_novo?: string } | null;
  const chaveConta = `pin:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await trocarPinDoDono(tenant, {
    pinAtual: String(body?.pin_atual ?? ""),
    senhaAtual: String(body?.senha_atual ?? ""),
    pinNovo: String(body?.pin_novo ?? ""),
  });
  if (!result.ok) return c.json({ error: result.error }, result.status);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

ownerRoutes.get("/api/owner/me", async (c) => {
  const claims = await requireOwnerStrict(c as never);
  if (!claims) return c.json({ error: "Login necessário." }, 401);
  return c.json({ tenant: claims.tenant, iss: claims.iss ?? null });
});

ownerRoutes.get("/api/owner/resumo", async (c) => {
  const claims = await requireOwnerStrict(c as never);
  if (!claims) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const hoje = hojeISO();
  const pedidosAbertos = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM pedidos
     WHERE tenant_id = ? AND status IN ('recebido', 'em_preparo', 'pronto')`,
    [tenant],
  );
  const comandasAbertas = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM comandas WHERE tenant_id = ? AND status = 'aberta'",
    [tenant],
  );
  const caixa = await resumoCaixa(tenant, hoje);
  const estoqueBaixo = await listarEstoqueBaixo(tenant, settings.estoque_alerta);
  return c.json({
    hoje,
    pedidos_abertos: pedidosAbertos?.count ?? 0,
    comandas_abertas: comandasAbertas?.count ?? 0,
    caixa_saldo: caixa.saldo,
    caixa_por_forma: caixa.por_forma,
    estoque_baixo: estoqueBaixo,
    shopName: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined),
  });
});

/* ---------- produtos ---------- */

/**
 * Dinheiro e estoque do produto: número finito e não negativo (estoque e
 * mínimo inteiros). `null` quando o campo não veio; `NaN` quando veio errado.
 */
function campoNumero(valor: unknown, inteiro: boolean): number | null {
  if (valor === undefined || valor === null || valor === "") return null;
  const n = Number(valor);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000 || (inteiro && !Number.isInteger(n))) return Number.NaN;
  return n;
}

function camposDoProduto(body: Record<string, unknown> | null):
  { ok: true; price: number | null; cost: number | null; stock: number | null; estoque_min: number | null } | { ok: false; error: string } {
  const price = campoNumero(body?.price, false);
  const cost = campoNumero(body?.cost, false);
  const stock = campoNumero(body?.stock, true);
  const estoqueMin = campoNumero(body?.estoque_min, true);
  if (Number.isNaN(price)) return { ok: false, error: "Preço inválido." };
  if (Number.isNaN(cost)) return { ok: false, error: "Custo inválido." };
  if (Number.isNaN(stock)) return { ok: false, error: "Estoque inválido. Use um número inteiro, zero ou mais." };
  if (Number.isNaN(estoqueMin)) return { ok: false, error: "Estoque mínimo inválido." };
  return { ok: true, price, cost, stock, estoque_min: estoqueMin };
}

ownerRoutes.get("/api/owner/produtos", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const produtos = await query(
    `SELECT p.*, c.nome as categoria_nome
     FROM produtos p LEFT JOIN categorias c ON c.id = p.categoria_id AND c.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? ORDER BY c.ordem, p.name`,
    [tenant],
  );
  const categorias = await query(
    "SELECT id, nome, ordem FROM categorias WHERE tenant_id = ? ORDER BY ordem, nome",
    [tenant],
  );
  return c.json({ produtos, categorias });
});

ownerRoutes.post("/api/owner/produtos", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const name = String(body?.name ?? "").trim().slice(0, 120);
  if (!name) return c.json({ error: "Informe o nome do produto." }, 400);
  const campos = camposDoProduto(body);
  if (!campos.ok) return c.json({ error: campos.error }, 400);
  const categoria = await idDoTenant(tenant, "categorias", body?.categoria_id);
  if (!categoria.ok) return c.json({ error: categoria.error }, 400);
  const res = await run(
    `INSERT INTO produtos (tenant_id, categoria_id, name, description, price, cost, stock, estoque_min, ativo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [
      tenant, categoria.id, name, String(body?.description ?? "").slice(0, 500),
      campos.price ?? 0, campos.cost ?? 0, campos.stock ?? 0, campos.estoque_min ?? 5,
    ],
  );
  return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
});

ownerRoutes.put("/api/owner/produtos/:id", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const existing = await get("SELECT id FROM produtos WHERE id = ? AND tenant_id = ?", [id, tenant]);
  if (!existing) return c.json({ error: "Produto não encontrado." }, 404);
  const categoria = body?.categoria_id != null ? await idDoTenant(tenant, "categorias", body.categoria_id) : null;
  if (categoria && !categoria.ok) return c.json({ error: categoria.error }, 400);
  const campos = camposDoProduto(body);
  if (!campos.ok) return c.json({ error: campos.error }, 400);
  await run(
    `UPDATE produtos SET
       name = COALESCE(?, name), description = COALESCE(?, description),
       price = COALESCE(?, price), stock = COALESCE(?, stock),
       estoque_min = COALESCE(?, estoque_min), categoria_id = COALESCE(?, categoria_id),
       ativo = COALESCE(?, ativo), updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`,
    [
      body?.name != null ? String(body.name) : null,
      body?.description != null ? String(body.description) : null,
      campos.price,
      campos.stock,
      campos.estoque_min,
      categoria?.ok ? categoria.id : null,
      body?.ativo != null ? (body.ativo ? 1 : 0) : null,
      id, tenant,
    ],
  );
  return c.json({ ok: true });
});

/* ---------- mesas ---------- */

/**
 * Cada mesa tem um código aleatório que vai no QR dela
 * (`/p/<bar>?mesa=<n>&codigo=<código>`): o pedido público só lança na
 * comanda da mesa com esse código. Mesa sem código (de antes da migração)
 * ganha um aqui. `link_qr` é o caminho que o painel mostra para imprimir.
 */
ownerRoutes.get("/api/owner/mesas", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const semCodigo = await query<{ id: number }>(
    "SELECT id FROM mesas WHERE tenant_id = ? AND codigo = ''", [tenant],
  );
  for (const m of semCodigo) {
    await run(
      "UPDATE mesas SET codigo = ? WHERE id = ? AND tenant_id = ? AND codigo = ''",
      [codigoAleatorio(CODIGO_MESA_TAMANHO), m.id, tenant],
    );
  }
  const mesas = await query<Record<string, unknown>>(
    `SELECT m.*,
       (SELECT identifier FROM comandas co WHERE co.tenant_id = m.tenant_id AND co.mesa_id = m.id AND co.status = 'aberta' LIMIT 1) as comanda_aberta,
       (SELECT total FROM comandas co WHERE co.tenant_id = m.tenant_id AND co.mesa_id = m.id AND co.status = 'aberta' LIMIT 1) as comanda_total
     FROM mesas m WHERE m.tenant_id = ? ORDER BY m.numero`,
    [tenant],
  );
  const base = `/p/${encodeURIComponent(tenant)}`;
  return c.json({
    mesas: mesas.map((m) => ({
      ...m,
      link_qr: `${base}?mesa=${m.numero}&codigo=${encodeURIComponent(String(m.codigo ?? ""))}`,
    })),
  });
});

/**
 * Código novo para a mesa (QR fotografado ou levado embora): o QR antigo
 * para de lançar pedido na hora. O dono imprime o novo.
 */
ownerRoutes.post("/api/owner/mesas/:id/codigo", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "Mesa inválida." }, 400);
  const codigo = codigoAleatorio(CODIGO_MESA_TAMANHO);
  const res = await run("UPDATE mesas SET codigo = ? WHERE id = ? AND tenant_id = ?", [codigo, id, tenant]);
  if (!res.changes) return c.json({ error: "Mesa não encontrada." }, 404);
  const mesa = await get<{ numero: number }>("SELECT numero FROM mesas WHERE id = ? AND tenant_id = ?", [id, tenant]);
  return c.json({
    ok: true, codigo,
    link_qr: `/p/${encodeURIComponent(tenant)}?mesa=${mesa?.numero ?? 0}&codigo=${encodeURIComponent(codigo)}`,
  });
});

/* ---------- comandas ---------- */

ownerRoutes.get("/api/owner/comandas", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const status = c.req.query("status");
  const rows = status
    ? await query(
        `SELECT co.*, m.numero as mesa_numero, cl.name as cliente_name
         FROM comandas co
         LEFT JOIN mesas m ON m.id = co.mesa_id AND m.tenant_id = co.tenant_id
         LEFT JOIN clientes cl ON cl.id = co.cliente_id AND cl.tenant_id = co.tenant_id
         WHERE co.tenant_id = ? AND co.status = ? ORDER BY co.id DESC`,
        [tenant, status],
      )
    : await query(
        `SELECT co.*, m.numero as mesa_numero, cl.name as cliente_name
         FROM comandas co
         LEFT JOIN mesas m ON m.id = co.mesa_id AND m.tenant_id = co.tenant_id
         LEFT JOIN clientes cl ON cl.id = co.cliente_id AND cl.tenant_id = co.tenant_id
         WHERE co.tenant_id = ? ORDER BY co.id DESC LIMIT 100`,
        [tenant],
      );
  return c.json({ comandas: rows });
});

ownerRoutes.get("/api/owner/comandas/:id", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const comanda = await get(
    `SELECT co.*, m.numero as mesa_numero, cl.name as cliente_name
     FROM comandas co
     LEFT JOIN mesas m ON m.id = co.mesa_id AND m.tenant_id = co.tenant_id
     LEFT JOIN clientes cl ON cl.id = co.cliente_id AND cl.tenant_id = co.tenant_id
     WHERE co.id = ? AND co.tenant_id = ?`,
    [id, tenant],
  );
  if (!comanda) return c.json({ error: "Comanda não encontrada." }, 404);
  const itens = await query(
    "SELECT * FROM comanda_itens WHERE comanda_id = ? AND tenant_id = ? ORDER BY id",
    [id, tenant],
  );
  return c.json({ comanda, itens });
});

ownerRoutes.post("/api/owner/comandas", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    mesa_id?: number; cliente_id?: number; atendente_id?: number;
  } | null;
  const result = await abrirComanda({
    tenant,
    mesa_id: Number(body?.mesa_id ?? 0),
    cliente_id: body?.cliente_id,
    atendente_id: body?.atendente_id,
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status as 400) ?? 400);
  return c.json({ ok: true, comanda: result.comanda }, 201);
});

ownerRoutes.post("/api/owner/comandas/:id/itens", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    itens?: Array<{ produto_id: number; quantidade: number }>;
  } | null;
  const result = await lancarItensComanda({
    tenant,
    comanda_id: Number(c.req.param("id")),
    itens: body?.itens ?? [],
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status as 400) ?? 400);
  const itens = await query(
    "SELECT * FROM comanda_itens WHERE comanda_id = ? AND tenant_id = ?",
    [Number(c.req.param("id")), tenant],
  );
  return c.json({ ok: true, comanda: result.comanda, itens });
});

ownerRoutes.post("/api/owner/comandas/:id/fechar", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    forma_pagamento?: string; pix_confirmado?: boolean;
  } | null;
  const forma = body?.forma_pagamento;
  if (!isFormaPagamento(forma)) return c.json({ error: "Forma de pagamento inválida." }, 400);

  await recalcularComanda(tenant, Number(c.req.param("id")));
  const comanda = await get<{ total: number; status: string }>(
    "SELECT total, status FROM comandas WHERE id = ? AND tenant_id = ?",
    [Number(c.req.param("id")), tenant],
  );
  if (!comanda) return c.json({ error: "Comanda não encontrada." }, 404);

  let pixPayload = "";
  if (forma === "pix") {
    // Pix do próprio bar (Ajustes). O Pix do Worker só vale para o piloto.
    const settings = await getSettings(tenant);
    const env = c.env as Record<string, unknown> | undefined;
    const pix = pixDaLoja(settings, tenant, env, nomeDaLoja(tenant, settings, env));
    if (pix) {
      pixPayload = buildPixPayload({
        chave: pix.chave, nome: pix.nome, cidade: pix.cidade, valor: comanda.total,
        txid: `CMD${c.req.param("id")}`,
      });
    }
    if (!body?.pix_confirmado) {
      return c.json({
        ok: false,
        precisa_confirmacao_pix: true,
        total: comanda.total,
        pix_payload: pixPayload,
        pix_configurado: Boolean(pix),
      });
    }
  }

  const result = await fecharComanda({
    tenant,
    comanda_id: Number(c.req.param("id")),
    forma_pagamento: forma,
    pix_confirmado: Boolean(body?.pix_confirmado),
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status as 400) ?? 400);
  return c.json({ ok: true, comanda: result.comanda, pix_payload: pixPayload });
});

/* ---------- pedidos ---------- */

ownerRoutes.get("/api/owner/pedidos", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const status = c.req.query("status");
  const rows = status
    ? await query(
        `SELECT p.*, m.numero as mesa_numero, cl.name as cliente_name, cl.phone as cliente_phone
         FROM pedidos p
         LEFT JOIN mesas m ON m.id = p.mesa_id AND m.tenant_id = p.tenant_id
         LEFT JOIN clientes cl ON cl.id = p.cliente_id AND cl.tenant_id = p.tenant_id
         WHERE p.tenant_id = ? AND p.status = ? ORDER BY p.id DESC`,
        [tenant, status],
      )
    : await query(
        `SELECT p.*, m.numero as mesa_numero, cl.name as cliente_name, cl.phone as cliente_phone
         FROM pedidos p
         LEFT JOIN mesas m ON m.id = p.mesa_id AND m.tenant_id = p.tenant_id
         LEFT JOIN clientes cl ON cl.id = p.cliente_id AND cl.tenant_id = p.tenant_id
         WHERE p.tenant_id = ? ORDER BY p.id DESC LIMIT 100`,
        [tenant],
      );
  return c.json({ pedidos: rows });
});

ownerRoutes.get("/api/owner/pedidos/:id", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const pedido = await get(
    `SELECT p.*, m.numero as mesa_numero, cl.name as cliente_name, cl.phone as cliente_phone
     FROM pedidos p
     LEFT JOIN mesas m ON m.id = p.mesa_id AND m.tenant_id = p.tenant_id
     LEFT JOIN clientes cl ON cl.id = p.cliente_id AND cl.tenant_id = p.tenant_id
     WHERE p.id = ? AND p.tenant_id = ?`,
    [id, tenant],
  );
  if (!pedido) return c.json({ error: "Pedido não encontrado." }, 404);
  const itens = await query(
    "SELECT * FROM pedido_itens WHERE pedido_id = ? AND tenant_id = ?",
    [id, tenant],
  );
  return c.json({ pedido, itens });
});

ownerRoutes.post("/api/owner/pedidos/:id/status", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { status?: string } | null;
  const result = await mudarStatusPedido(tenant, Number(c.req.param("id")), String(body?.status ?? ""));
  if (!result.ok) return c.json({ error: result.error }, (result.status as 400) ?? 400);
  return c.json({ ok: true });
});

ownerRoutes.post("/api/owner/vendas/balcao", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    itens?: Array<{ produto_id: number; quantidade: number }>;
    forma_pagamento?: string;
    atendente_id?: number;
    cliente_id?: number;
  } | null;
  if (!isFormaPagamento(body?.forma_pagamento)) {
    return c.json({ error: "Forma de pagamento inválida." }, 400);
  }
  const result = await vendaBalcao({
    tenant,
    itens: body?.itens ?? [],
    forma_pagamento: body!.forma_pagamento as "pix" | "dinheiro" | "cartao",
    atendente_id: body?.atendente_id,
    cliente_id: body?.cliente_id,
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status as 400) ?? 400);
  return c.json({ ok: true, pedido: result.pedido }, 201);
});

/* ---------- clientes ---------- */

ownerRoutes.get("/api/owner/clientes", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const clientes = await query(
    "SELECT * FROM clientes WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  return c.json({ clientes });
});

ownerRoutes.get("/api/owner/clientes/retorno", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const plano = await lerPlano(tenant);
  if (!plano.recursos.hora_de_voltar) return c.json({ error: MENSAGEM_RECURSO_PAGO }, 403);
  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const rows = await listarRetorno(tenant, settings.retorno_dias, hojeISO());
  const lista = rows.map((r) => {
    const mensagem = retornoMessage({
      shopName,
      clientName: r.cliente_name,
      diasSemVisita: r.dias_sem_visita,
    });
    return { ...r, mensagem, whatsapp_link: waMeLink(r.cliente_phone, mensagem) };
  });
  return c.json({ retorno_dias: settings.retorno_dias, lista });
});

ownerRoutes.get("/api/owner/clientes/:id", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const cliente = await get("SELECT * FROM clientes WHERE id = ? AND tenant_id = ?", [id, tenant]);
  if (!cliente) return c.json({ error: "Cliente não encontrado." }, 404);
  const pedidos = await query(
    `SELECT id, identifier, tipo, status, total, created_at FROM pedidos
     WHERE tenant_id = ? AND cliente_id = ? ORDER BY id DESC LIMIT 50`,
    [tenant, id],
  );
  const comandas = await query(
    `SELECT id, identifier, status, total, opened_at, closed_at FROM comandas
     WHERE tenant_id = ? AND cliente_id = ? ORDER BY id DESC LIMIT 50`,
    [tenant, id],
  );
  return c.json({ cliente, pedidos, comandas });
});

ownerRoutes.post("/api/owner/clientes", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { name?: string; phone?: string } | null;
  const name = String(body?.name ?? "").trim();
  const phone = formatPhoneBR(String(body?.phone ?? ""));
  if (name.length < 2) return c.json({ error: "Informe o nome." }, 400);
  if (!isValidPhoneBR(phone)) return c.json({ error: "Telefone com DDD obrigatório." }, 400);
  const res = await run(
    "INSERT INTO clientes (tenant_id, name, phone) VALUES (?, ?, ?)",
    [tenant, name, phone],
  );
  return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
});

ownerRoutes.put("/api/owner/clientes/:id", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as {
    name?: string; phone?: string; nao_receber_whatsapp?: boolean;
  } | null;
  const existing = await get("SELECT id FROM clientes WHERE id = ? AND tenant_id = ?", [id, tenant]);
  if (!existing) return c.json({ error: "Cliente não encontrado." }, 404);
  const phone = body?.phone != null ? formatPhoneBR(String(body.phone)) : null;
  if (phone != null && !isValidPhoneBR(phone)) return c.json({ error: "Telefone com DDD obrigatório." }, 400);
  await run(
    `UPDATE clientes SET
       name = COALESCE(?, name), phone = COALESCE(?, phone),
       nao_receber_whatsapp = COALESCE(?, nao_receber_whatsapp),
       updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`,
    [
      body?.name != null ? String(body.name).trim() : null,
      phone,
      body?.nao_receber_whatsapp != null ? (body.nao_receber_whatsapp ? 1 : 0) : null,
      id, tenant,
    ],
  );
  return c.json({ ok: true });
});

/* ---------- atendentes ---------- */

ownerRoutes.get("/api/owner/atendentes", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const atendentes = await query(
    "SELECT * FROM atendentes WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  return c.json({ atendentes });
});

/* ---------- caixa ---------- */

ownerRoutes.get("/api/owner/caixa", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const data = String(c.req.query("data") ?? hojeISO());
  const resumo = await resumoCaixa(tenant, data);
  const atendentes = await query<{ id: number; name: string }>(
    "SELECT id, name FROM atendentes WHERE tenant_id = ?",
    [tenant],
  );
  const porAtendenteNome = atendentes.map((a) => ({
    id: a.id,
    name: a.name,
    total: resumo.por_atendente[a.id] ?? 0,
  }));
  return c.json({ ...resumo, por_atendente: porAtendenteNome });
});

ownerRoutes.post("/api/owner/caixa/movimentos", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    tipo?: string; forma_pagamento?: string; valor?: number; descricao?: string; atendente_id?: number;
  } | null;
  const tipo = body?.tipo;
  if (tipo !== "entrada" && tipo !== "saida") return c.json({ error: "Tipo inválido." }, 400);
  const valor = Number(body?.valor ?? 0);
  if (!(valor > 0)) return c.json({ error: "Informe o valor." }, 400);
  const forma = body?.forma_pagamento ?? "";
  if (tipo === "entrada" && !isFormaPagamento(forma)) {
    return c.json({ error: "Forma de pagamento inválida." }, 400);
  }
  const atendente = await idDoTenant(tenant, "atendentes", body?.atendente_id);
  if (!atendente.ok) return c.json({ error: atendente.error }, 400);
  const id = await registrarMovimento({
    tenant,
    tipo,
    forma_pagamento: isFormaPagamento(forma) ? forma : "",
    valor,
    descricao: String(body?.descricao ?? ""),
    atendente_id: atendente.id,
  });
  return c.json({ ok: true, id }, 201);
});

ownerRoutes.post("/api/owner/caixa/fechar", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { data?: string } | null;
  const data = String(body?.data ?? hojeISO());
  const result = await fecharCaixa(tenant, data);
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true });
});

ownerRoutes.get("/api/owner/plano", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  return c.json(await lerPlano(tenantId(c)));
});

// O dono nunca marca o plano pago sozinho: o pago vem da assinatura no
// thelinkpays ou do suporte (/api/suporte/plano). O POST/PUT/PATCH de
// /api/owner/plano responde 403 em routes/thelinkpays.ts.

ownerRoutes.get("/api/owner/relatorio", async (c) => {
  if (!(await requireOwnerStrict(c as never))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const plano = await lerPlano(tenant);
  if (!plano.recursos.relatorios) return c.json({ error: MENSAGEM_RECURSO_PAGO }, 403);
  const padrao = mesAtualIntervalo();
  const de = String(c.req.query("de") || padrao.de);
  const ate = String(c.req.query("ate") || padrao.ate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate) || de > ate) {
    return c.json({ error: "Informe o período com datas válidas." }, 400);
  }
  return c.json(await relatorioPeriodo(tenant, de, ate));
});

/* re-export helper used by tests */
export { verifyOwner, calcularTaxaServico };
