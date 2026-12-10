import { useEffect, useState } from "preact/hooks";
import { formatPhoneBR } from "../../shared/format";
import { api, mensagemErro, type Cliente } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function ClienteForm(props: { clienteId: number | null; go: (screen: Screen) => void }) {
  const criando = props.clienteId == null;
  const atual = useResource<{ cliente: Cliente }>(criando ? "/api/owner/status" : `/api/owner/clientes/${props.clienteId}`);
  const cliente = criando ? null : (atual.data as { cliente?: Cliente } | null)?.cliente;
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [semWhats, setSemWhats] = useState(false);
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!cliente) return;
    setNome(cliente.name);
    setTelefone(formatPhoneBR(cliente.phone));
    setSemWhats(cliente.nao_receber_whatsapp === 1);
  }, [cliente?.id]);

  async function salvar(e: Event) {
    e.preventDefault();
    setErro("");
    setBusy(true);
    try {
      if (criando) {
        const res = await api<{ id: number }>("POST", "/api/owner/clientes", { name: nome.trim(), phone: telefone });
        props.go({ id: "cliente", clienteId: res.id });
      } else {
        await api("PUT", `/api/owner/clientes/${props.clienteId}`, {
          name: nome.trim(),
          phone: telefone,
          nao_receber_whatsapp: semWhats,
        });
        props.go({ id: "cliente", clienteId: props.clienteId! });
      }
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="shell">
      <ScreenHeader title={criando ? "Novo cliente" : "Editar cliente"} subtitle="Nome e telefone com DDD" onBack={() => props.go(criando ? { id: "clientes" } : { id: "cliente", clienteId: props.clienteId! })} />
      <AsyncBody
        loading={!criando && atual.loading}
        erro={!criando ? atual.erro : ""}
        onRetry={atual.retry}
        empty={!criando && !atual.loading && !atual.erro && !cliente}
        emptyTitle="Cliente não encontrado"
        emptyText="Volte à lista."
        emptyAction="Ver clientes"
        onEmpty={() => props.go({ id: "clientes" })}
      >
        <form onSubmit={salvar}>
          <label class="label" for="cnome">Nome</label>
          <input id="cnome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          <label class="label" for="ctel" style={{ marginTop: 12 }}>Telefone com DDD</label>
          <input id="ctel" class="field" inputMode="tel" value={telefone} onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))} />
          {!criando && (
            <label class="check">
              <input type="checkbox" checked={semWhats} onChange={(e) => setSemWhats((e.target as HTMLInputElement).checked)} />
              Não receber WhatsApp
            </label>
          )}
          {erro && <p class="form-erro" role="alert">{erro}</p>}
          <button type="submit" class="btn-primary" style={{ marginTop: 16 }} disabled={busy}>
            {busy ? "Salvando…" : "Salvar cliente"}
          </button>
        </form>
      </AsyncBody>
    </div>
  );
}
