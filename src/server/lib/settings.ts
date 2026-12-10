/**
 * Configurações do bar — uma linha por tenant na tabela `configuracoes`.
 *
 * Taxa de serviço: desligada por padrão. Quando ativa, aplica
 * `taxa_servico_percent` sobre o subtotal no fechamento da comanda.
 * Estoque alerta: quantidade mínima para aviso no painel.
 */
import { get, run } from "../db.ts";

export interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  taxa_servico_ativa: boolean;
  taxa_servico_percent: number;
  retorno_dias: number;
  estoque_alerta: number;
}

export function defaultSettings(): Settings {
  return {
    nome: "",
    whatsapp: "",
    endereco: "",
    taxa_servico_ativa: false,
    taxa_servico_percent: 0,
    retorno_dias: 30,
    estoque_alerta: 5,
  };
}

/** Nome gravado no tenant, usado quando configuracoes.nome ainda está vazio. */
async function nomeDoTenant(tenant: string): Promise<string> {
  const row = await get<{ nome: string }>(
    "SELECT nome FROM tenants WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return (row?.nome ?? "").trim();
}

export async function getSettings(tenant: string): Promise<Settings> {
  const row = await get<{
    nome: string; whatsapp: string; endereco: string;
    taxa_servico_ativa: number; taxa_servico_percent: number;
    retorno_dias: number; estoque_alerta: number;
  }>(
    "SELECT nome, whatsapp, endereco, taxa_servico_ativa, taxa_servico_percent, retorno_dias, estoque_alerta FROM configuracoes WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  const herdado = await nomeDoTenant(tenant);
  if (!row) return { ...defaultSettings(), nome: herdado };
  const base = defaultSettings();
  const nomeSalvo = (row.nome ?? "").trim();
  return {
    nome: nomeSalvo || herdado,
    whatsapp: row.whatsapp ?? "",
    endereco: row.endereco ?? "",
    taxa_servico_ativa: Number(row.taxa_servico_ativa) === 1,
    taxa_servico_percent: Number.isFinite(row.taxa_servico_percent) && row.taxa_servico_percent >= 0
      ? row.taxa_servico_percent : 0,
    retorno_dias: Number.isFinite(row.retorno_dias) && row.retorno_dias > 0 ? row.retorno_dias : base.retorno_dias,
    estoque_alerta: Number.isFinite(row.estoque_alerta) && row.estoque_alerta >= 0
      ? row.estoque_alerta : base.estoque_alerta,
  };
}

export async function saveSettings(tenant: string, settings: Settings): Promise<void> {
  await run(
    `INSERT INTO configuracoes (tenant_id, nome, whatsapp, endereco, taxa_servico_ativa, taxa_servico_percent, retorno_dias, estoque_alerta, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(tenant_id) DO UPDATE SET
       nome = excluded.nome, whatsapp = excluded.whatsapp, endereco = excluded.endereco,
       taxa_servico_ativa = excluded.taxa_servico_ativa,
       taxa_servico_percent = excluded.taxa_servico_percent,
       retorno_dias = excluded.retorno_dias, estoque_alerta = excluded.estoque_alerta,
       updated_at = datetime('now')`,
    [
      tenant, settings.nome, settings.whatsapp, settings.endereco,
      settings.taxa_servico_ativa ? 1 : 0, settings.taxa_servico_percent,
      settings.retorno_dias, settings.estoque_alerta,
    ],
  );
}

/** Calcula taxa de serviço sobre o subtotal. */
export function calcularTaxaServico(settings: Settings, subtotal: number): number {
  if (!settings.taxa_servico_ativa || settings.taxa_servico_percent <= 0 || subtotal <= 0) return 0;
  return Math.round(subtotal * settings.taxa_servico_percent) / 100;
}
