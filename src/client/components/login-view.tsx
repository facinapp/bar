/** Entrada do dono: conta (e-mail e senha) ou PIN, com recuperação de senha visível. */
import { useEffect, useState } from "preact/hooks";
import { api, setToken, mensagemErro, type Loja } from "../api";

type Modo = "conta" | "pin" | "cadastro" | "recuperar";

export function LoginView(props: {
  hasPin: boolean;
  shopName: string;
  onDone: () => void;
}) {
  const [modo, setModo] = useState<Modo>("conta");
  const [nome, setNome] = useState(props.shopName);
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nomeBar, setNomeBar] = useState("");
  const [pin, setPin] = useState("");
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (props.shopName) setNome(props.shopName);
    api<Loja>("GET", "/api/public/loja")
      .then((loja) => { if (loja.nome) setNome(loja.nome); })
      .catch(() => {});
  }, [props.shopName]);

  async function entrarConta(e: Event) {
    e.preventDefault();
    setErro("");
    setBusy(true);
    try {
      const login = await api<{ token: string; tenant: string }>("POST", "/api/auth/login", { email, senha });
      setToken(login.token, login.tenant);
      props.onDone();
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  async function criarConta(e: Event) {
    e.preventDefault();
    setErro("");
    setBusy(true);
    try {
      const criado = await api<{ token: string; tenant: string }>("POST", "/api/auth/cadastro", {
        email, senha, nome_bar: nomeBar,
      });
      setToken(criado.token, criado.tenant);
      props.onDone();
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  async function entrarPin(e: Event) {
    e.preventDefault();
    setErro("");
    setBusy(true);
    try {
      if (!props.hasPin) {
        await api("POST", "/api/owner/setup", { pin });
      }
      const login = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(login.token, login.tenant);
      props.onDone();
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  async function recuperar(e: Event) {
    e.preventDefault();
    setErro("");
    setBusy(true);
    try {
      const login = await api<{ token: string; tenant: string }>("POST", "/api/auth/recuperar", {
        email, pin, senha,
      });
      setToken(login.token, login.tenant);
      props.onDone();
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  const titulo = modo === "cadastro"
    ? "Criar a conta"
    : modo === "recuperar"
      ? "Nova senha"
      : modo === "pin"
        ? (props.hasPin ? "Entrar com PIN" : "Criar o PIN")
        : "Entrar na conta";

  return (
    <div class="shell login">
      <p class="wordmark">facin.app</p>
      <p class="kicker" style={{ marginTop: 10 }}>Cardápio, mesas e comandas</p>
      <h1 class="display" style={{ margin: "8px 0 0" }}>{nome || "Seu bar"}</h1>
      <p class="login-lead">
        A conta é o e-mail e a senha. O PIN é a entrada rápida no celular, de 4 a 8 dígitos.
      </p>

      {modo !== "cadastro" && modo !== "recuperar" && (
        <div class="segment" role="tablist" aria-label="Forma de entrada">
          <button type="button" role="tab" aria-selected={modo === "conta"} class={modo === "conta" ? "on" : ""} onClick={() => { setModo("conta"); setErro(""); }}>
            Conta
          </button>
          <button type="button" role="tab" aria-selected={modo === "pin"} class={modo === "pin" ? "on" : ""} onClick={() => { setModo("pin"); setErro(""); }}>
            PIN
          </button>
        </div>
      )}

      <h2 class="heading" style={{ marginTop: 22 }}>{titulo}</h2>

      {modo === "conta" && (
        <form onSubmit={entrarConta} style={{ marginTop: 14 }}>
          <label class="label" for="email">E-mail</label>
          <input id="email" class="field" type="email" autocomplete="username" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          <label class="label" for="senha" style={{ marginTop: 12 }}>Senha</label>
          <input id="senha" class="field" type="password" autocomplete="current-password" value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
          {erro && <p class="form-erro" role="alert">{erro}</p>}
          <button type="submit" class="btn-primary" style={{ marginTop: 16 }} disabled={busy}>
            {busy ? "Entrando…" : "Entrar"}
          </button>
          <button type="button" class="btn-ghost" onClick={() => { setModo("recuperar"); setErro(""); }}>
            Esqueci a senha
          </button>
          <button type="button" class="btn-secondary" style={{ marginTop: 8 }} onClick={() => { setModo("cadastro"); setErro(""); }}>
            Criar conta do bar
          </button>
        </form>
      )}

      {modo === "pin" && (
        <form onSubmit={entrarPin} style={{ marginTop: 14 }}>
          <p class="caption">
            {props.hasPin
              ? "Digite o PIN deste bar."
              : "Ainda não há PIN. Escolha um agora. Só o resumo fica guardado, nunca o número."}
          </p>
          <label class="label" for="pin" style={{ marginTop: 12 }}>PIN</label>
          <input
            id="pin"
            class="field pin-field"
            type="password"
            inputMode="numeric"
            autocomplete="one-time-code"
            maxLength={8}
            value={pin}
            onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
          />
          {erro && <p class="form-erro" role="alert">{erro}</p>}
          <button type="submit" class="btn-primary" style={{ marginTop: 16 }} disabled={busy || pin.length < 4}>
            {busy ? "Entrando…" : props.hasPin ? "Entrar com PIN" : "Criar PIN e entrar"}
          </button>
        </form>
      )}

      {modo === "cadastro" && (
        <form onSubmit={criarConta} style={{ marginTop: 14 }}>
          <label class="label" for="nome-bar">Nome do bar</label>
          <input id="nome-bar" class="field" value={nomeBar} onInput={(e) => setNomeBar((e.target as HTMLInputElement).value)} />
          <label class="label" for="email-novo" style={{ marginTop: 12 }}>E-mail</label>
          <input id="email-novo" class="field" type="email" autocomplete="username" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          <label class="label" for="senha-nova" style={{ marginTop: 12 }}>Senha</label>
          <input id="senha-nova" class="field" type="password" autocomplete="new-password" value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
          <p class="caption" style={{ marginTop: 8 }}>Mínimo de 6 caracteres.</p>
          {erro && <p class="form-erro" role="alert">{erro}</p>}
          <button type="submit" class="btn-primary" style={{ marginTop: 16 }} disabled={busy}>
            {busy ? "Criando…" : "Criar conta e entrar"}
          </button>
          <button type="button" class="btn-ghost" onClick={() => { setModo("conta"); setErro(""); }}>
            Já tenho conta
          </button>
        </form>
      )}

      {modo === "recuperar" && (
        <form onSubmit={recuperar} style={{ marginTop: 14 }}>
          <p class="caption">
            Confirme o e-mail da conta e o PIN do bar para criar uma senha nova. Se o PIN ainda não existe, crie o PIN primeiro e volte aqui.
          </p>
          <label class="label" for="email-rec" style={{ marginTop: 12 }}>E-mail</label>
          <input id="email-rec" class="field" type="email" autocomplete="username" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
          <label class="label" for="pin-rec" style={{ marginTop: 12 }}>PIN do bar</label>
          <input
            id="pin-rec"
            class="field"
            type="password"
            inputMode="numeric"
            maxLength={8}
            value={pin}
            onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
          />
          <label class="label" for="senha-rec" style={{ marginTop: 12 }}>Senha nova</label>
          <input id="senha-rec" class="field" type="password" autocomplete="new-password" value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
          {erro && <p class="form-erro" role="alert">{erro}</p>}
          <button type="submit" class="btn-primary" style={{ marginTop: 16 }} disabled={busy || pin.length < 4 || senha.length < 6}>
            {busy ? "Salvando…" : "Criar senha nova"}
          </button>
          <button type="button" class="btn-ghost" onClick={() => { setModo("conta"); setErro(""); }}>
            Voltar para a conta
          </button>
        </form>
      )}
    </div>
  );
}
