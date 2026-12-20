import { render } from "preact";
import { App } from "./app";
import { Landing } from "./public/landing";
import { Cardapio } from "./public/cardapio";
import { Vitrine } from "./public/vitrine";
import "./styles.css";
import { voltarDoThelinkpays } from "./components/assinar-thelinkpays";

void voltarDoThelinkpays();

// Superfícies:
//   /          landing do bar
//   /pedir     pedido público em 3 passos (tenant default / piloto)
//   /p/<slug>  página pública de um bar (um link por empresa)
//   /painel*   painel do dono (conta ou PIN; sem credencial a API responde 401)
const path = window.location.pathname;
if (path.startsWith("/pedir")) {
  render(<Cardapio />, document.getElementById("app")!);
} else if (path.startsWith("/p/")) {
  render(<Vitrine />, document.getElementById("app")!);
} else if (path === "/" || path === "") {
  render(<Landing />, document.getElementById("app")!);
} else {
  render(<App />, document.getElementById("app")!);
}
