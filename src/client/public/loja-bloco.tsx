import type { Loja } from "../api";
import { formatPhoneBR } from "../../shared/format";

/** Dados reais do bar. Seção sem conteúdo não entra na página. */
export function LojaBloco(props: { loja: Loja | null }) {
  const loja = props.loja;
  if (!loja) return null;
  const nome = (loja.nome || "").trim();
  const endereco = (loja.endereco || "").trim();
  const telefone = (loja.whatsapp || "").trim();
  const horario = (loja.horario || loja.horarios || "").trim();
  const wa = telefone.replace(/\D/g, "");
  return (
    <header class="loja-head">
      <p class="wordmark">facin.app</p>
      {nome ? <h1 class="display" style={{ margin: "10px 0 0" }}>{nome}</h1> : null}
      {endereco ? <p class="loja-linha">{endereco}</p> : null}
      {telefone ? (
        <p class="loja-linha">
          {wa.length >= 10 ? <a href={`tel:+55${wa}`}>{formatPhoneBR(telefone)}</a> : formatPhoneBR(telefone)}
        </p>
      ) : null}
      {horario ? <p class="loja-linha">Horário: {horario}</p> : null}
    </header>
  );
}
