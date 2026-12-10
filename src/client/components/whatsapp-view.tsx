import { useState } from "preact/hooks";
import { api, mensagemErro, type FilaItem } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { Card } from "./ui/card";
import { ScreenHeader } from "./ui/screen";

export function WhatsappView(props: { go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ fila: FilaItem[] }>("/api/lembretes");
  const fila = (data?.fila ?? []).filter((item) => item.status === "pendente");
  const [falha, setFalha] = useState("");

  async function marcar(id: number) {
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      retry();
    } catch (err) {
      setFalha(mensagemErro(err));
    }
  }

  return (
    <div class="shell">
      <ScreenHeader title="WhatsApp" subtitle="Confirmação pronta. O envio abre no seu celular." onBack={() => props.go({ id: "menu" })} />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && fila.length === 0}
        emptyTitle="Nada para enviar"
        emptyText="Quando entrar um pedido com telefone, a mensagem fica aqui para você tocar e abrir o WhatsApp."
        emptyAction="Ver pedidos"
        onEmpty={() => props.go({ id: "pedidos" })}
      >
        {falha && <p class="form-erro" role="alert">{falha}</p>}
        <div class="stack">
          {fila.map((item) => (
            <Card key={item.id}>
              <p class="row-title" style={{ margin: 0 }}>{item.cliente_name} · {item.identifier}</p>
              <p class="caption" style={{ margin: "8px 0 0", whiteSpace: "pre-wrap" }}>{item.mensagem}</p>
              {item.whatsapp_link ? (
                <a class="btn-primary" style={{ marginTop: 12 }} href={item.whatsapp_link} target="_blank" rel="noreferrer" onClick={() => marcar(item.id)}>
                  Enviar no WhatsApp
                </a>
              ) : (
                <p class="caption" style={{ marginTop: 10 }}>Telefone sem DDD, sem link.</p>
              )}
            </Card>
          ))}
        </div>
      </AsyncBody>
    </div>
  );
}
