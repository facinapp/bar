/** Cliente HTTP mínimo do facin-bar (fetch + JSON). */

const TOKEN_KEY = "facin_token";
const TENANT_KEY = "facin_tenant";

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
    throw new Error((data as { error?: string }).error || `Erro ${res.status}`);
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
