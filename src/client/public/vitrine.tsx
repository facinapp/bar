/** Página pública por empresa: /p/<slug> */
import { useEffect, useState } from "preact/hooks";
import { Cardapio } from "./cardapio";
import { api, mensagemErro } from "../api";

export function Vitrine() {
  const slug = window.location.pathname.split("/")[2] || "";
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState(false);

  useEffect(() => {
    if (!slug) { setErro("Link inválido."); return; }
    api<{ tenant: string }>("GET", `/api/public/tenant/${slug}`)
      .then(() => setOk(true))
      .catch((e) => setErro(mensagemErro(e)));
  }, [slug]);

  if (erro) {
    return (
      <div class="shell">
        <p style={{ fontWeight: 700, color: "#12663D" }}>facin.app</p>
        <h1 class="title" style={{ marginTop: 16 }}>Bar não encontrado</h1>
        <p style={{ color: "#4A4640" }}>{erro}</p>
        <a href="/" class="btn-secondary" style={{ marginTop: 24 }}>Ir para o início</a>
      </div>
    );
  }
  if (!ok) {
    return (
      <div class="shell">
        <p class="caption">Carregando cardápio…</p>
      </div>
    );
  }
  return <Cardapio slug={slug} />;
}
