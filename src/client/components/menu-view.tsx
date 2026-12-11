import type { Screen } from "../nav";
import { ScreenHeader } from "./ui/screen";

const MODULOS: Array<{ id: Screen["id"]; nome: string; texto: string }> = [
  { id: "hoje", nome: "Hoje", texto: "Pedidos, comandas e caixa agora" },
  { id: "comandas", nome: "Comandas", texto: "Conta da mesa, do abrir ao fechar" },
  { id: "pedidos", nome: "Pedidos", texto: "Da cozinha até a entrega" },
  { id: "cardapio", nome: "Cardápio", texto: "Produtos, preços e descrições" },
  { id: "mesas", nome: "Mesas", texto: "Livre, ocupada e a conta aberta" },
  { id: "balcao", nome: "Balcão", texto: "Venda rápida, sem mesa" },
  { id: "clientes", nome: "Clientes", texto: "Nome, telefone e histórico" },
  { id: "caixa", nome: "Caixa", texto: "Entradas, saídas e o dia" },
  { id: "estoque", nome: "Estoque", texto: "Quantidade e o que está acabando" },
  { id: "whatsapp", nome: "WhatsApp", texto: "Confirmação pronta para enviar" },
  { id: "avisos", nome: "Avisos", texto: "Recado para os clientes" },
  { id: "voltar", nome: "Hora de voltar", texto: "Quem sumiu faz um tempo" },
  { id: "equipe", nome: "Equipe", texto: "Quem atende as mesas" },
  { id: "noites", nome: "Noites", texto: "Período, produtos e ticket" },
  { id: "plano", nome: "Plano", texto: "Fechamentos do mês e o teto" },
  { id: "ajustes", nome: "Ajustes", texto: "Nome, endereço, taxa e WhatsApp" },
];

export function MenuView(props: { shopName: string; go: (screen: Screen) => void; onSair: () => void }) {
  return (
    <div class="shell">
      <ScreenHeader kicker={props.shopName || "Seu bar"} title="Menu" subtitle="Tudo do bar, cada coisa no seu lugar" />
      <div class="menu-grid">
        {MODULOS.map((item) => (
          <button key={item.id} type="button" class="menu-tile" onClick={() => props.go({ id: item.id } as Screen)}>
            <span class="menu-nome">{item.nome}</span>
            <span class="caption">{item.texto}</span>
          </button>
        ))}
      </div>
      <button type="button" class="btn-secondary" style={{ marginTop: 18 }} onClick={props.onSair}>
        Sair
      </button>
    </div>
  );
}
