/** Cliente HTTP do facin-bar (fetch + JSON). Mensagens de erro saem em português. */

const TOKEN_KEY = "facin_token";
const TENANT_KEY = "facin_tenant";

const INGLES =
  /^(failed to fetch|networkerror|load failed|network request failed|unauthorized|forbidden|not found|internal server error|bad request|erro \d+)$/i;

/** Traduz falha de rede e status cru. Mensagem já em português passa direto. */
export function mensagemErro(err: unknown): string {
  const raw = typeof err === "string"
    ? err
    : err instanceof Error
      ? err.message
      : "";
  const texto = raw.trim();
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(texto)) {
    return "Sem conexão. Tente de novo.";
  }
  if (!texto || INGLES.test(texto)) return "Não consegui concluir agora. Tente de novo.";
  return texto;
}

let onUnauthorized: () => void = () => {};

export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn;
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null, tenant?: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    if (tenant) localStorage.setItem(TENANT_KEY, tenant);
  } catch { /* sem storage — segue sem sessão */ }
}

export function getTenant(): string | null {
  try {
    return localStorage.getItem(TENANT_KEY);
  } catch {
    return null;
  }
}

export async function api<T>(method: string, path: string, body?: unknown, tenantOverride?: string): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const tenant = tenantOverride || getTenant();
  if (tenant) headers["x-facin-tenant"] = tenant;
  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const server = (data as { error?: string }).error;
    const semSessao = res.status === 401
      && !!token
      && !path.startsWith("/api/auth/login")
      && !path.startsWith("/api/auth/cadastro")
      && !path.startsWith("/api/auth/recuperar")
      && !path.startsWith("/api/owner/login")
      && !path.startsWith("/api/owner/setup")
      && !path.startsWith("/api/owner/pin");
    if (semSessao) {
      setToken(null);
      onUnauthorized();
    }
    throw new Error(mensagemErro(server || `Erro ${res.status}`));
  }
  return data as T;
}

export interface Produto {
  id: number;
  categoria_id: number;
  name: string;
  description: string;
  price: number;
  stock: number;
  /** Só no cardápio público: 1 quando dá para pedir (sem o estoque exato). */
  disponivel?: number;
  estoque_min?: number;
  ativo?: number;
  categoria_nome?: string;
}

export interface Categoria {
  id: number;
  nome: string;
  ordem: number;
}

export interface Mesa {
  id: number;
  numero: number;
  status: string;
  comanda_aberta?: string;
  comanda_total?: number;
  /** Código do QR da mesa (só no painel do dono). */
  codigo?: string;
  /** Caminho do cardápio desta mesa para imprimir no QR. */
  link_qr?: string;
}

export interface Pedido {
  id: number;
  identifier: string;
  tipo: string;
  status: string;
  total: number;
  mesa_id: number;
  mesa_numero?: number;
  cliente_name?: string;
  cliente_phone?: string;
  created_at: string;
}

export interface Comanda {
  id: number;
  identifier: string;
  mesa_id: number;
  mesa_numero?: number;
  status: string;
  subtotal: number;
  taxa_servico: number;
  total: number;
  forma_pagamento: string;
  cliente_name?: string;
}

export interface Cliente {
  id: number;
  name: string;
  phone: string;
  nao_receber_whatsapp?: number;
}

export interface FilaItem {
  id: number;
  pedido_id: number;
  identifier: string;
  cliente_name: string;
  cliente_phone: string;
  tipo: string;
  mensagem: string;
  status: string;
  whatsapp_link: string;
}

export interface Loja {
  nome: string;
  whatsapp?: string;
  endereco?: string;
  horario?: string;
  horarios?: string;
  marca?: boolean;
}

export interface PlanoResumo {
  plano: "gratis" | "pago";
  /** "manual" (suporte) ou "thelinkpays" (assinatura). */
  origem?: string;
  mes: string;
  fechamentos: number;
  teto: number | null;
  faltam: number | null;
  estado: "livre" | "carencia" | "bloqueado" | "pago";
  pode_criar: boolean;
  carencia_ate: string;
  horas_restantes: number;
  marca: boolean;
  usuarios_incluidos: number;
  recursos: { relatorios: boolean; hora_de_voltar: boolean; marca_publica: boolean };
  proposta: {
    pago_mensal: number;
    pago_anual_por_mes: number;
    equipe_mensal: number;
    equipe_usuarios: number;
    aviso: string;
  };
}

export interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  taxa_servico_ativa: boolean;
  taxa_servico_percent: number;
  retorno_dias: number;
  estoque_alerta: number;
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
}

export interface Resumo {
  hoje: string;
  pedidos_abertos: number;
  comandas_abertas: number;
  caixa_saldo: number;
  caixa_por_forma?: { pix?: number; dinheiro?: number; cartao?: number };
  estoque_baixo?: Array<{ id: number; name: string; stock: number }>;
  shopName?: string;
}

export interface LinhaItem {
  id: number;
  nome: string;
  quantidade: number;
  preco_unitario: number;
}

export interface Atendente {
  id: number;
  name: string;
  ativo?: number;
}

export interface CaixaDia {
  data: string;
  status: string;
  saldo: number;
  total_entradas: number;
  total_saidas: number;
  por_forma: { pix: number; dinheiro: number; cartao: number };
  movimentos?: Array<{ id: number; tipo: string; forma_pagamento: string; valor: number; descricao: string }>;
  por_atendente?: Array<{ id: number; name: string; total: number }>;
}

export interface RetornoItem {
  cliente_id: number;
  cliente_name: string;
  cliente_phone?: string;
  dias_sem_visita: number;
  whatsapp_link?: string;
  mensagem?: string;
}

export interface Aviso {
  id: number;
  titulo: string;
  mensagem: string;
  envios?: number;
  enviados?: number;
}
