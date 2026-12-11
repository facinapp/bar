/** Destinos do painel. Cada módulo do bar é uma tela, não um bloco dentro de outra. */

export type Screen =
  | { id: "hoje" }
  | { id: "menu" }
  | { id: "comandas" }
  | { id: "comanda"; comandaId: number }
  | { id: "pedidos" }
  | { id: "pedido"; pedidoId: number }
  | { id: "cardapio" }
  | { id: "produto"; produtoId: number | null }
  | { id: "mesas" }
  | { id: "mesa"; mesaId: number }
  | { id: "balcao" }
  | { id: "clientes" }
  | { id: "cliente"; clienteId: number }
  | { id: "cliente-form"; clienteId: number | null }
  | { id: "caixa" }
  | { id: "estoque" }
  | { id: "whatsapp" }
  | { id: "avisos" }
  | { id: "aviso"; avisoId: number }
  | { id: "aviso-novo" }
  | { id: "voltar" }
  | { id: "equipe" }
  | { id: "plano" }
  | { id: "noites" }
  | { id: "ajustes" };

export function screenKey(screen: Screen): string {
  if (screen.id === "comanda") return `comanda:${screen.comandaId}`;
  if (screen.id === "pedido") return `pedido:${screen.pedidoId}`;
  if (screen.id === "produto") return `produto:${screen.produtoId ?? "novo"}`;
  if (screen.id === "mesa") return `mesa:${screen.mesaId}`;
  if (screen.id === "cliente") return `cliente:${screen.clienteId}`;
  if (screen.id === "cliente-form") return `cliente-form:${screen.clienteId ?? "novo"}`;
  if (screen.id === "aviso") return `aviso:${screen.avisoId}`;
  return screen.id;
}
