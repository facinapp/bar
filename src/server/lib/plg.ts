/**
 * Plano do bar: fechamentos do mês, carência de 72h e recursos do pago.
 *
 * A métrica sobe só quando a comanda fecha ou a venda de balcão conclui,
 * uma vez por registro. Mês em America/Sao_Paulo. Plano pago não tem teto.
 */
import { get, query, run } from "../db.ts";
import { PLG, type PlanoCodigo } from "./plg-config.ts";
import { sincronizarPlano, thelinkpaysLigado } from "./thelinkpays.ts";

export const MENSAGEM_BLOQUEIO =
  "Este mês já passou de 200 fechamentos. Comanda nova e venda nova de balcão ficam para o próximo mês, ou para o plano pago. As comandas que já estão abertas seguem até o fim.";

export const MENSAGEM_RECURSO_PAGO =
  "Isso faz parte do plano pago. O grátis segue com a noite, o caixa do dia e as comandas já abertas.";

const MS_HORA = 60 * 60 * 1000;

export interface PartesSP {
  ano: number;
  mes: number;
  dia: number;
}

export function partesSaoPaulo(agora: Date): PartesSP {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(agora);
  const ler = (tipo: string) => Number(parts.find((p) => p.type === tipo)?.value);
  return { ano: ler("year"), mes: ler("month"), dia: ler("day") };
}

export function mesSaoPaulo(agora: Date = new Date()): string {
  const p = partesSaoPaulo(agora);
  return `${p.ano}-${String(p.mes).padStart(2, "0")}`;
}

export function isoUtc(agora: Date): string {
  return agora.toISOString();
}

interface LinhaPlano {
  tenant_id: string;
  plano: string;
  ativado_em: string;
  origem: string;
  carencia_mes: string;
  carencia_aberta_em: string;
  carencia_ate: string;
}

export type EstadoUso = "livre" | "carencia" | "bloqueado" | "pago";

export interface ResumoPlano {
  plano: PlanoCodigo;
  origem: string;
  ativado_em: string;
  mes: string;
  fechamentos: number;
  teto: number | null;
  faltam: number | null;
  estado: EstadoUso;
  pode_criar: boolean;
  carencia_ate: string;
  horas_restantes: number;
  marca: boolean;
  usuarios_incluidos: number;
  recursos: {
    relatorios: boolean;
    hora_de_voltar: boolean;
    marca_publica: boolean;
  };
  proposta: {
    pago_mensal: number;
    pago_anual_por_mes: number;
    equipe_mensal: number;
    equipe_usuarios: number;
    aviso: string;
  };
}

function planoCodigo(valor: string | undefined): PlanoCodigo {
  return valor === "pago" ? "pago" : "gratis";
}

export async function garantirPlano(tenant: string): Promise<LinhaPlano> {
  await run(
    "INSERT OR IGNORE INTO tenant_plano (tenant_id, plano, origem) VALUES (?, 'gratis', '')",
    [tenant],
  );
  const row = await get<LinhaPlano>(
    `SELECT tenant_id, plano, ativado_em, origem, carencia_mes, carencia_aberta_em, carencia_ate
     FROM tenant_plano WHERE tenant_id = ?`,
    [tenant],
  );
  return row ?? {
    tenant_id: tenant,
    plano: "gratis",
    ativado_em: "",
    origem: "",
    carencia_mes: "",
    carencia_aberta_em: "",
    carencia_ate: "",
  };
}

async function fechamentosDoMes(tenant: string, mes: string): Promise<number> {
  const row = await get<{ fechamentos: number }>(
    "SELECT fechamentos FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    [tenant, mes],
  );
  return Number(row?.fechamentos ?? 0);
}

async function abrirCarencia(tenant: string, mes: string, agora: Date): Promise<string> {
  const ate = new Date(agora.getTime() + PLG.carenciaHoras * MS_HORA).toISOString();
  const aberta = agora.toISOString();
  await run(
    `UPDATE tenant_plano
     SET carencia_mes = ?, carencia_aberta_em = ?, carencia_ate = ?, updated_at = ?
     WHERE tenant_id = ? AND carencia_mes != ?`,
    [mes, aberta, ate, aberta, tenant, mes],
  );
  const row = await get<{ carencia_ate: string }>(
    "SELECT carencia_ate FROM tenant_plano WHERE tenant_id = ?",
    [tenant],
  );
  return row?.carencia_ate || ate;
}

function horasRestantes(ate: string, agora: Date): number {
  if (!ate) return 0;
  const ms = new Date(ate).getTime() - agora.getTime();
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.ceil(ms / MS_HORA);
}

/**
 * Plano do bar. Pago que veio do thelinkpays é conferido lá a cada leitura
 * (o SDK guarda a resposta por 60 s): assinatura cancelada volta ao grátis
 * mesmo que o dono nunca abra a tela Plano. Sem resposta do thelinkpays, a
 * linha fica como está. Pago manual (suporte) não é tocado.
 */
export async function lerPlano(tenant: string, agora: Date = new Date()): Promise<ResumoPlano> {
  let linha = await garantirPlano(tenant);
  if (linha.plano === "pago" && linha.origem === "thelinkpays" && thelinkpaysLigado()) {
    await sincronizarPlano(tenant);
    linha = await garantirPlano(tenant);
  }
  const plano = planoCodigo(linha.plano);
  const mes = mesSaoPaulo(agora);
  const fechamentos = await fechamentosDoMes(tenant, mes);
  const proposta = {
    pago_mensal: PLG.propostaPagoMensal,
    pago_anual_por_mes: PLG.propostaPagoAnualPorMes,
    equipe_mensal: PLG.propostaEquipeMensal,
    equipe_usuarios: PLG.propostaEquipeUsuarios,
    aviso: "Proposta. Nada aqui cobra o bar automaticamente.",
  };

  if (plano === "pago") {
    return {
      plano,
      origem: linha.origem || "manual",
      ativado_em: linha.ativado_em || "",
      mes,
      fechamentos,
      teto: null,
      faltam: null,
      estado: "pago",
      pode_criar: true,
      carencia_ate: "",
      horas_restantes: 0,
      marca: false,
      usuarios_incluidos: PLG.usuariosPagos,
      recursos: { relatorios: true, hora_de_voltar: true, marca_publica: false },
      proposta,
    };
  }

  const teto = PLG.tetoFechamentosGratis;
  let carenciaAte = linha.carencia_mes === mes ? linha.carencia_ate : "";
  let estado: EstadoUso = "livre";
  let podeCriar = true;

  if (fechamentos >= teto) {
    if (linha.carencia_mes !== mes) {
      carenciaAte = await abrirCarencia(tenant, mes, agora);
    }
    if (new Date(carenciaAte).getTime() > agora.getTime()) {
      estado = "carencia";
      podeCriar = true;
    } else {
      estado = "bloqueado";
      podeCriar = false;
    }
  }

  return {
    plano,
    origem: linha.origem || "",
    ativado_em: linha.ativado_em || "",
    mes,
    fechamentos,
    teto,
    faltam: Math.max(0, teto - fechamentos),
    estado,
    pode_criar: podeCriar,
    carencia_ate: estado === "livre" ? "" : carenciaAte,
    horas_restantes: estado === "carencia" ? horasRestantes(carenciaAte, agora) : 0,
    marca: true,
    usuarios_incluidos: PLG.usuariosGratis,
    recursos: { relatorios: false, hora_de_voltar: false, marca_publica: true },
    proposta,
  };
}

export async function podeCriarFechamento(
  tenant: string,
  agora: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: string; status: 403 }> {
  const resumo = await lerPlano(tenant, agora);
  if (!resumo.pode_criar) return { ok: false, error: MENSAGEM_BLOQUEIO, status: 403 };
  return { ok: true };
}

/** Soma 1 no mês se este registro ainda não foi contado. Idempotente. */
export async function registrarFechamento(opts: {
  tenant: string;
  tipo: "comanda" | "balcao";
  registroId: number;
  agora?: Date;
}): Promise<{ contou: boolean; fechamentos: number }> {
  const agora = opts.agora ?? new Date();
  const mes = mesSaoPaulo(agora);
  await garantirPlano(opts.tenant);
  const inserted = await run(
    `INSERT OR IGNORE INTO uso_eventos (tenant_id, tipo, registro_id, mes, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [opts.tenant, opts.tipo, opts.registroId, mes, agora.toISOString()],
  );
  if ((inserted.changes ?? 0) < 1) {
    return { contou: false, fechamentos: await fechamentosDoMes(opts.tenant, mes) };
  }
  await run(
    `INSERT INTO uso_mensal (tenant_id, mes, fechamentos) VALUES (?, ?, 1)
     ON CONFLICT(tenant_id, mes) DO UPDATE SET fechamentos = fechamentos + 1`,
    [opts.tenant, mes],
  );
  const fechamentos = await fechamentosDoMes(opts.tenant, mes);
  const linha = await garantirPlano(opts.tenant);
  if (planoCodigo(linha.plano) === "gratis" && fechamentos >= PLG.tetoFechamentosGratis && linha.carencia_mes !== mes) {
    await abrirCarencia(opts.tenant, mes, agora);
  }
  return { contou: true, fechamentos };
}

export async function definirPlanoManual(
  tenant: string,
  plano: PlanoCodigo,
  agora: Date = new Date(),
): Promise<ResumoPlano> {
  await garantirPlano(tenant);
  const quando = agora.toISOString();
  await run(
    `UPDATE tenant_plano
     SET plano = ?, ativado_em = ?, origem = 'manual', updated_at = ?
     WHERE tenant_id = ?`,
    [plano, quando, quando, tenant],
  );
  return lerPlano(tenant, agora);
}

export async function recursoPagoLiberado(tenant: string, agora: Date = new Date()): Promise<boolean> {
  const resumo = await lerPlano(tenant, agora);
  return resumo.recursos.relatorios;
}

function limiteSP(dia: string, fimExclusivo: boolean): string {
  const base = new Date(`${dia}T03:00:00.000Z`);
  if (fimExclusivo) base.setUTCDate(base.getUTCDate() + 1);
  return base.toISOString().slice(0, 19).replace("T", " ");
}

export function mesAtualIntervalo(agora: Date = new Date()): { de: string; ate: string } {
  const p = partesSaoPaulo(agora);
  const de = `${p.ano}-${String(p.mes).padStart(2, "0")}-01`;
  const ultimo = new Date(Date.UTC(p.ano, p.mes, 0)).getUTCDate();
  const ate = `${p.ano}-${String(p.mes).padStart(2, "0")}-${String(ultimo).padStart(2, "0")}`;
  return { de, ate };
}

export async function relatorioPeriodo(tenant: string, de: string, ate: string) {
  const inicio = limiteSP(de, false);
  const fim = limiteSP(ate, true);
  const comandas = await query<{ closed_at: string; total: number }>(
    `SELECT closed_at, total FROM comandas
     WHERE tenant_id = ? AND status = 'fechada' AND closed_at >= ? AND closed_at < ?`,
    [tenant, inicio, fim],
  );
  const balcao = await query<{ created_at: string; total: number; id: number }>(
    `SELECT id, created_at, total FROM pedidos
     WHERE tenant_id = ? AND tipo = 'balcao' AND status = 'entregue' AND created_at >= ? AND created_at < ?`,
    [tenant, inicio, fim],
  );
  const noites = new Map<string, { fechamentos: number; total: number }>();
  const somarNoite = (quando: string, total: number) => {
    const bruto = new Date(quando.includes("T") ? quando : quando.replace(" ", "T") + "Z");
    if (Number.isNaN(bruto.getTime())) return;
    const p = partesSaoPaulo(bruto);
    const chave = `${p.ano}-${String(p.mes).padStart(2, "0")}-${String(p.dia).padStart(2, "0")}`;
    const atual = noites.get(chave) ?? { fechamentos: 0, total: 0 };
    atual.fechamentos += 1;
    atual.total += Number(total) || 0;
    noites.set(chave, atual);
  };
  for (const linha of comandas) somarNoite(linha.closed_at, linha.total);
  for (const linha of balcao) somarNoite(linha.created_at, linha.total);

  const itensComanda = await query<{ nome: string; quantidade: number; total: number }>(
    `SELECT ci.nome as nome, SUM(ci.quantidade) as quantidade, SUM(ci.quantidade * ci.preco_unitario) as total
     FROM comanda_itens ci
     JOIN comandas co ON co.id = ci.comanda_id AND co.tenant_id = ci.tenant_id
     WHERE ci.tenant_id = ? AND co.status = 'fechada' AND co.closed_at >= ? AND co.closed_at < ?
     GROUP BY ci.nome`,
    [tenant, inicio, fim],
  );
  const itensBalcao = await query<{ nome: string; quantidade: number; total: number }>(
    `SELECT pi.nome as nome, SUM(pi.quantidade) as quantidade, SUM(pi.quantidade * pi.preco_unitario) as total
     FROM pedido_itens pi
     JOIN pedidos p ON p.id = pi.pedido_id AND p.tenant_id = pi.tenant_id
     WHERE pi.tenant_id = ? AND p.tipo = 'balcao' AND p.created_at >= ? AND p.created_at < ?
     GROUP BY pi.nome`,
    [tenant, inicio, fim],
  );
  const produtos = new Map<string, { quantidade: number; total: number }>();
  for (const item of [...itensComanda, ...itensBalcao]) {
    const atual = produtos.get(item.nome) ?? { quantidade: 0, total: 0 };
    atual.quantidade += Number(item.quantidade) || 0;
    atual.total += Number(item.total) || 0;
    produtos.set(item.nome, atual);
  }
  const fechamentos = comandas.length + balcao.length;
  const soma = [...noites.values()].reduce((s, n) => s + n.total, 0);
  return {
    de,
    ate,
    fechamentos,
    total: Math.round(soma * 100) / 100,
    ticket_medio: fechamentos > 0 ? Math.round((soma / fechamentos) * 100) / 100 : 0,
    noites: [...noites.entries()]
      .map(([dia, valor]) => ({ dia, fechamentos: valor.fechamentos, total: Math.round(valor.total * 100) / 100 }))
      .sort((a, b) => b.total - a.total),
    produtos: [...produtos.entries()]
      .map(([nome, valor]) => ({ nome, quantidade: valor.quantidade, total: Math.round(valor.total * 100) / 100 }))
      .sort((a, b) => b.quantidade - a.quantidade)
      .slice(0, 8),
  };
}
