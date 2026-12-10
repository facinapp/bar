import { useState } from "preact/hooks";
import { api, mensagemErro } from "../api";
import type { Screen } from "../nav";
import { ScreenHeader } from "./ui/screen";

export function AvisoForm(props: { go: (screen: Screen) => void }) {
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);

  async function salvar(e: Event) {
    e.preventDefault();
    setErro("");
    setBusy(true);
    try {
      const res = await api<{ id: number }>("POST", "/api/mensagens", { titulo, mensagem: texto });
      props.go({ id: "aviso", avisoId: res.id });
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="shell">
      <ScreenHeader title="Novo aviso" subtitle="Um toque abre o WhatsApp de cada cliente" onBack={() => props.go({ id: "avisos" })} />
      <form onSubmit={salvar}>
        <label class="label" for="titulo">Título</label>
        <input id="titulo" class="field" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
        <label class="label" for="texto" style={{ marginTop: 12 }}>Mensagem</label>
        <textarea id="texto" class="field area" value={texto} onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)} />
        <p class="caption" style={{ marginTop: 8 }}>Escreva {"{nome}"} onde entra o primeiro nome.</p>
        {erro && <p class="form-erro" role="alert">{erro}</p>}
        <button type="submit" class="btn-primary" style={{ marginTop: 16 }} disabled={busy}>
          {busy ? "Preparando…" : "Preparar envios"}
        </button>
      </form>
    </div>
  );
}
