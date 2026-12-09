/** Login / setup do PIN do dono. */
import { useState } from "preact/hooks";
import { api, setToken } from "../api";

export function LoginView(props: {
  hasPin: boolean;
  onDone: (token: string | null) => void;
}) {
  const [pin, setPin] = useState("");
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: Event) {
    e.preventDefault();
    setErro("");
    setBusy(true);
    try {
      if (!props.hasPin) {
        await api("POST", "/api/owner/setup", { pin });
        const login = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
        setToken(login.token, login.tenant);
        props.onDone(login.token);
      } else {
        const login = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
        setToken(login.token, login.tenant);
        props.onDone(login.token);
      }
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="shell">
      <p style={{ margin: 0, fontWeight: 700, color: "#12663D", fontSize: 28 }}>facin.app</p>
      <h1 class="title" style={{ marginTop: 16 }}>
        {props.hasPin ? "Entrar no painel" : "Criar seu PIN"}
      </h1>
      <p style={{ color: "#4A4640" }}>
        {props.hasPin
          ? "Digite o PIN de 4 a 8 dígitos."
          : "Na primeira entrada, escolha um PIN. Só o hash fica guardado."}
      </p>
      <form onSubmit={submit} style={{ marginTop: 24 }}>
        <label class="label" for="pin">PIN</label>
        <input
          id="pin"
          class="field"
          type="password"
          inputMode="numeric"
          pattern="\d{4,8}"
          maxLength={8}
          value={pin}
          onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
          autocomplete="one-time-code"
        />
        {erro && <p style={{ color: "#8B1D1D", marginTop: 12 }}>{erro}</p>}
        <button type="submit" class="btn-primary" style={{ marginTop: 20 }} disabled={busy || pin.length < 4}>
          {busy ? "Aguarde…" : props.hasPin ? "Entrar" : "Criar PIN"}
        </button>
      </form>
    </div>
  );
}
