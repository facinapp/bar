import { useState } from "preact/hooks";
import { formatPhoneBR } from "../../shared/format";
import { api, mensagemErro, type Settings } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function AjustesView(props: { go: (screen: Screen) => void; onShop: (nome: string) => void }) {
  const { data, erro, loading, retry } = useResource<Settings>("/api/settings");
  const [form, setForm] = useState<Settings | null>(null);
  const [falha, setFalha] = useState("");
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);
  const atual = form ?? data;

  function patch(partial: Partial<Settings>) {
    setForm({ ...(form ?? data)!, ...partial });
  }

  async function salvar(e: Event) {
    e.preventDefault();
    if (!atual) return;
    setFalha("");
    setOk("");
    setBusy(true);
    try {
      const res = await api<{ settings: Settings }>("PUT", "/api/settings", atual);
      setForm(res.settings);
      if (res.settings.nome) props.onShop(res.settings.nome);
      setOk("Ajustes salvos.");
    } catch (err) {
      setFalha(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="shell">
      <ScreenHeader title="Ajustes" subtitle="O que identifica o bar" onBack={() => props.go({ id: "menu" })} />
      <AsyncBody loading={loading} erro={erro} onRetry={retry}>
        {atual && (
          <form onSubmit={salvar}>
            <label class="label" for="nome">Nome do bar</label>
            <input id="nome" class="field" value={atual.nome} onInput={(e) => patch({ nome: (e.target as HTMLInputElement).value })} />
            <label class="label" for="wa" style={{ marginTop: 12 }}>WhatsApp</label>
            <input id="wa" class="field" inputMode="tel" value={atual.whatsapp} onInput={(e) => patch({ whatsapp: formatPhoneBR((e.target as HTMLInputElement).value) })} />
            <label class="label" for="end" style={{ marginTop: 12 }}>Endereço</label>
            <input id="end" class="field" value={atual.endereco} onInput={(e) => patch({ endereco: (e.target as HTMLInputElement).value })} />
            <label class="check">
              <input type="checkbox" checked={atual.taxa_servico_ativa} onChange={(e) => patch({ taxa_servico_ativa: (e.target as HTMLInputElement).checked })} />
              Taxa de serviço
            </label>
            {atual.taxa_servico_ativa && (
              <>
                <label class="label" for="taxa">Percentual</label>
                <input id="taxa" class="field" type="number" min={0} max={100} value={atual.taxa_servico_percent} onInput={(e) => patch({ taxa_servico_percent: Number((e.target as HTMLInputElement).value) })} />
              </>
            )}
            <label class="label" for="ret" style={{ marginTop: 12 }}>Dias para a hora de voltar</label>
            <input id="ret" class="field" type="number" min={1} value={atual.retorno_dias} onInput={(e) => patch({ retorno_dias: Number((e.target as HTMLInputElement).value) })} />
            <label class="label" for="alerta" style={{ marginTop: 12 }}>Aviso de estoque baixo</label>
            <input id="alerta" class="field" type="number" min={0} value={atual.estoque_alerta} onInput={(e) => patch({ estoque_alerta: Number((e.target as HTMLInputElement).value) })} />
            {falha && <p class="form-erro" role="alert">{falha}</p>}
            {ok && <p class="form-ok">{ok}</p>}
            <button type="submit" class="btn-primary" style={{ marginTop: 18 }} disabled={busy}>
              {busy ? "Salvando…" : "Salvar ajustes"}
            </button>
          </form>
        )}
      </AsyncBody>
    </div>
  );
}
