export const STATUS_LABEL: Record<string, string> = {
  recebido: "Recebido",
  em_preparo: "Em preparo",
  pronto: "Pronto",
  entregue: "Entregue",
  cancelado: "Cancelado",
  aberta: "Aberta",
  fechada: "Fechada",
  livre: "Livre",
  ocupada: "Ocupada",
  aberto: "Aberto",
  fechado: "Fechado",
  pendente: "Pendente",
  enviado: "Enviado",
};

export function statusLabel(status: string): string {
  return STATUS_LABEL[status] || "Em andamento";
}

export function statusClass(status: string): string {
  if (status === "pronto" || status === "entregue" || status === "livre" || status === "fechada" || status === "enviado") return "status-ok";
  if (status === "cancelado") return "status-err";
  return "status-warn";
}

export function ondePedido(tipo: string, mesa?: number | null): string {
  if (tipo === "retirada") return "Retirada no balcão";
  if (tipo === "balcao") return "Venda no balcão";
  if (mesa) return `Mesa ${mesa}`;
  return "Sem mesa";
}
