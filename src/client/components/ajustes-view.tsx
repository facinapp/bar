import { useState } from "preact/hooks";
import { formatPhoneBR } from "../../shared/format";
import { api, mensagemErro, setToken, type Settings } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

/**
 * PIN do bar para quem entrou pela conta: só logado, com a senha da conta, e
 * só quando ainda não há PIN (o PIN destrava a troca de senha esquecida, então
 * o login sozinho não basta). PIN novo tem de 6 a 8 números. Criar o PIN faz
 * os outros aparelhos entrarem de novo; este recebe o token novo.
 */
function CriarPin() {
  const status = useResource<{ hasPin: boolean }>("/api/owner/status");
  const [pin, setPin] = useState("");
  const [senha, setSenha] = useState("");
  const [falha, setFalha] = useState("");
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);
  if (!status.data) return null;
  if (status.data.hasPin) return <TrocarPin />;

  async function criar(e: Event) {
    e.preventDefault();
    setFalha("");
    setOk("");
    setBusy(true);
    try {
      const res = await api<{ token: string; tenant: string }>("POST", "/api/owner/setup", { pin, senha_atual: senha });
      if (res.token) setToken(res.token, res.tenant);
      setOk("PIN criado. Os outros aparelhos precisam entrar de novo.");
      setPin("");
      setSenha("");
      status.retry();
    } catch (err) {
      setFalha(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={criar} style={{ marginTop: 24 }}>
      <h2 class="heading">PIN do bar</h2>
      <p class="caption">Com o PIN, dá para entrar rápido no caixa e criar uma senha nova se você esquecer a sua.</p>
      <label class="label" for="senha-conta" style={{ marginTop: 12 }}>Senha da conta</label>
      <input id="senha-conta" class="field" type="password" autoComplete="current-password" value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
      <label class="label" for="novo-pin" style={{ marginTop: 12 }}>PIN (6 a 8 números)</label>
      <input id="novo-pin" class="field" inputMode="numeric" autoComplete="off" value={pin} onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))} />
      {falha && <p class="form-erro" role="alert">{falha}</p>}
      {ok && <p class="form-ok">{ok}</p>}
      <button type="submit" class="btn-secondary" style={{ marginTop: 12 }} disabled={busy || !senha || pin.length < 6}>
        {busy ? "Criando…" : "Criar PIN"}
      </button>
    </form>
  );
}

/**
 * Troca do PIN: pede o PIN atual OU a senha da conta (assim um PIN que o
 * dono não reconhece sai com a senha). Depois da troca, os outros aparelhos
 * saem e este recebe o token novo.
 */
function TrocarPin() {
  const [atual, setAtual] = useState("");
  const [novo, setNovo] = useState("");
  const [falha, setFalha] = useState("");
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);

  async function trocar(e: Event) {
    e.preventDefault();
    setFalha("");
    setOk("");
    setBusy(true);
    try {
      const soNumeros = /^\d{4,8}$/.test(atual);
      const res = await api<{ token: string; tenant: string }>("POST", "/api/owner/pin", {
        pin_novo: novo,
        ...(soNumeros ? { pin_atual: atual } : {}),
        senha_atual: atual,
      });
      setToken(res.token, res.tenant);
      setOk("PIN trocado. Os outros aparelhos precisam entrar de novo.");
      setAtual("");
      setNovo("");
    } catch (err) {
      setFalha(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={trocar} style={{ marginTop: 24 }}>
      <h2 class="heading">Trocar o PIN</h2>
      <p class="caption">Use o PIN atual ou a senha da conta. Se você não reconhece o PIN deste bar, troque com a senha.</p>
      <label class="label" for="pin-atual" style={{ marginTop: 12 }}>PIN atual ou senha da conta</label>
      <input id="pin-atual" class="field" type="password" autoComplete="current-password" value={atual} onInput={(e) => setAtual((e.target as HTMLInputElement).value)} />
      <label class="label" for="pin-novo" style={{ marginTop: 12 }}>PIN novo (6 a 8 números)</label>
      <input id="pin-novo" class="field" inputMode="numeric" autoComplete="off" value={novo} onInput={(e) => setNovo((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))} />
      {falha && <p class="form-erro" role="alert">{falha}</p>}
      {ok && <p class="form-ok">{ok}</p>}
      <button type="submit" class="btn-secondary" style={{ marginTop: 12 }} disabled={busy || !atual || novo.length < 6}>
        {busy ? "Trocando…" : "Trocar PIN"}
      </button>
    </form>
  );
}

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
            <h2 class="heading" style={{ marginTop: 20 }}>Pix do bar</h2>
            <p class="caption">O código Pix do fechamento usa esta chave. Sem chave, o fechamento em Pix só pede a confirmação.</p>
            <label class="label" for="pix-chave" style={{ marginTop: 12 }}>Chave Pix</label>
            <input id="pix-chave" class="field" placeholder="CPF, CNPJ, celular com +55, e-mail ou chave aleatória" value={atual.pix_chave ?? ""} onInput={(e) => patch({ pix_chave: (e.target as HTMLInputElement).value })} />
            <label class="label" for="pix-nome" style={{ marginTop: 12 }}>Nome de quem recebe</label>
            <input id="pix-nome" class="field" maxLength={25} value={atual.pix_nome ?? ""} onInput={(e) => patch({ pix_nome: (e.target as HTMLInputElement).value })} />
            <label class="label" for="pix-cidade" style={{ marginTop: 12 }}>Cidade</label>
            <input id="pix-cidade" class="field" maxLength={15} value={atual.pix_cidade ?? ""} onInput={(e) => patch({ pix_cidade: (e.target as HTMLInputElement).value })} />
            {falha && <p class="form-erro" role="alert">{falha}</p>}
            {ok && <p class="form-ok">{ok}</p>}
            <button type="submit" class="btn-primary" style={{ marginTop: 18 }} disabled={busy}>
              {busy ? "Salvando…" : "Salvar ajustes"}
            </button>
          </form>
        )}
        <CriarPin />
      </AsyncBody>
    </div>
  );
}
