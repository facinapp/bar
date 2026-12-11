/** Casca do painel: entrada e navegação. Cada módulo mora no próprio componente. */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken, setUnauthorizedHandler, type Loja } from "./api";
import { AjustesView } from "./components/ajustes-view";
import { AvisoDetail } from "./components/aviso-detail";
import { AvisoForm } from "./components/aviso-form";
import { AvisosView } from "./components/avisos-view";
import { BalcaoView } from "./components/balcao-view";
import { CaixaView } from "./components/caixa-view";
import { CardapioView } from "./components/cardapio-view";
import { ClienteDetail } from "./components/cliente-detail";
import { ClienteForm } from "./components/cliente-form";
import { ClientesView } from "./components/clientes-view";
import { ComandaDetail } from "./components/comanda-detail";
import { ComandasView } from "./components/comandas-view";
import { EquipeView } from "./components/equipe-view";
import { EstoqueView } from "./components/estoque-view";
import { HojeView } from "./components/hoje-view";
import { LoginView } from "./components/login-view";
import { MenuView } from "./components/menu-view";
import { NoitesView } from "./components/noites-view";
import { PlanoView } from "./components/plano-view";
import { MesaDetail } from "./components/mesa-detail";
import { MesasView } from "./components/mesas-view";
import { PedidoDetail } from "./components/pedido-detail";
import { PedidosView } from "./components/pedidos-view";
import { ProdutoForm } from "./components/produto-form";
import { RetornoView } from "./components/retorno-view";
import { WhatsappView } from "./components/whatsapp-view";
import { Skeleton } from "./components/ui/skeleton";
import type { Screen } from "./nav";

type Fase = "checking" | "login" | "ok";

function raiz(screen: Screen): "hoje" | "comandas" | "pedidos" | "menu" {
  if (screen.id === "hoje") return "hoje";
  if (screen.id === "comandas" || screen.id === "comanda") return "comandas";
  if (screen.id === "pedidos" || screen.id === "pedido") return "pedidos";
  return "menu";
}

export function App() {
  const [fase, setFase] = useState<Fase>("checking");
  const [hasPin, setHasPin] = useState(false);
  const [shopName, setShopName] = useState("");
  const [screen, setScreen] = useState<Screen>({ id: "hoje" });

  useEffect(() => {
    setUnauthorizedHandler(() => setFase("login"));
    let live = true;
    (async () => {
      try {
        const loja = await api<Loja>("GET", "/api/public/loja");
        if (live && loja.nome) setShopName(loja.nome);
      } catch { /* o nome entra com a sessão */ }
      try {
        const status = await api<{ hasPin: boolean }>("GET", "/api/owner/status");
        if (!live) return;
        setHasPin(status.hasPin);
        if (getToken()) {
          await api("GET", "/api/owner/me");
          if (live) setFase("ok");
          return;
        }
      } catch {
        setToken(null);
      }
      if (live) setFase("login");
    })();
    return () => { live = false; };
  }, []);

  function sair() {
    setToken(null);
    setFase("login");
    setScreen({ id: "hoje" });
  }

  if (fase === "checking") {
    return <div class="shell"><Skeleton rows={4} /></div>;
  }

  if (fase === "login") {
    return (
      <LoginView
        hasPin={hasPin}
        shopName={shopName}
        onDone={() => { setFase("ok"); setScreen({ id: "hoje" }); }}
      />
    );
  }

  const tab = raiz(screen);
  let corpo;
  if (screen.id === "hoje") corpo = <HojeView shopName={shopName} go={setScreen} onShop={setShopName} />;
  else if (screen.id === "menu") corpo = <MenuView shopName={shopName} go={setScreen} onSair={sair} />;
  else if (screen.id === "comandas") corpo = <ComandasView go={setScreen} />;
  else if (screen.id === "comanda") corpo = <ComandaDetail comandaId={screen.comandaId} go={setScreen} />;
  else if (screen.id === "pedidos") corpo = <PedidosView go={setScreen} />;
  else if (screen.id === "pedido") corpo = <PedidoDetail pedidoId={screen.pedidoId} go={setScreen} />;
  else if (screen.id === "cardapio") corpo = <CardapioView go={setScreen} />;
  else if (screen.id === "produto") corpo = <ProdutoForm produtoId={screen.produtoId} go={setScreen} />;
  else if (screen.id === "mesas") corpo = <MesasView go={setScreen} />;
  else if (screen.id === "mesa") corpo = <MesaDetail mesaId={screen.mesaId} go={setScreen} />;
  else if (screen.id === "balcao") corpo = <BalcaoView go={setScreen} />;
  else if (screen.id === "clientes") corpo = <ClientesView go={setScreen} />;
  else if (screen.id === "cliente") corpo = <ClienteDetail clienteId={screen.clienteId} go={setScreen} />;
  else if (screen.id === "cliente-form") corpo = <ClienteForm clienteId={screen.clienteId} go={setScreen} />;
  else if (screen.id === "caixa") corpo = <CaixaView go={setScreen} />;
  else if (screen.id === "estoque") corpo = <EstoqueView go={setScreen} />;
  else if (screen.id === "whatsapp") corpo = <WhatsappView go={setScreen} />;
  else if (screen.id === "avisos") corpo = <AvisosView go={setScreen} />;
  else if (screen.id === "aviso") corpo = <AvisoDetail avisoId={screen.avisoId} go={setScreen} />;
  else if (screen.id === "aviso-novo") corpo = <AvisoForm go={setScreen} />;
  else if (screen.id === "voltar") corpo = <RetornoView go={setScreen} />;
  else if (screen.id === "equipe") corpo = <EquipeView go={setScreen} />;
  else if (screen.id === "plano") corpo = <PlanoView go={setScreen} />;
  else if (screen.id === "noites") corpo = <NoitesView go={setScreen} />;
  else corpo = <AjustesView go={setScreen} onShop={setShopName} />;

  return (
    <div class="app-frame">
      {corpo}
      <nav class="bottom-nav" aria-label="Seções">
        <button type="button" class={tab === "hoje" ? "active" : ""} onClick={() => setScreen({ id: "hoje" })}>Hoje</button>
        <button type="button" class={tab === "comandas" ? "active" : ""} onClick={() => setScreen({ id: "comandas" })}>Comandas</button>
        <button type="button" class={tab === "pedidos" ? "active" : ""} onClick={() => setScreen({ id: "pedidos" })}>Pedidos</button>
        <button type="button" class={tab === "menu" ? "active" : ""} onClick={() => setScreen({ id: "menu" })}>Menu</button>
      </nav>
    </div>
  );
}
