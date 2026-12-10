import { api } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { Card } from "./ui/card";
import { ScreenHeader } from "./ui/screen";

interface Envio {
  id: number;
  cliente_name?: string;
  mensagem?: string;
  whatsapp_link?: string;
  status?: string;
}

export function AvisoDetail(props: { avisoId: number; go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ id: number; titulo: string; mensagem: string; envios: Envio[] }>(`/api/mensagens/${props.avisoId}`);
  const aviso = data;
  const envios = data?.envios ?? [];

  async function marcar(id: number) {
    try {
      await api("POST", `/api/mensagens/${props.avisoId}/envios/${id}/enviado`);
      retry();
    } catch { /* o link já abriu; a lista atualiza na próxima tentativa */ }
  }

  return (
    <div class="shell">
      <ScreenHeader title={aviso?.titulo || "Aviso"} subtitle="Envios prontos" onBack={() => props.go({ id: "avisos" })} />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && !aviso}
        emptyTitle="Aviso não encontrado"
        emptyText="Volte à lista."
        emptyAction="Ver avisos"
        onEmpty={() => props.go({ id: "avisos" })}
      >
        {aviso && (
          <>
            <p style={{ marginTop: 0 }}>{aviso.mensagem}</p>
            {envios.length === 0 ? <p class="caption">Nenhum cliente para receber.</p> : (
              <div class="stack">
                {envios.map((envio) => (
                  <Card key={envio.id}>
                    <p class="row-title" style={{ margin: 0 }}>{envio.cliente_name || "Cliente"}</p>
                    <p class="caption" style={{ whiteSpace: "pre-wrap" }}>{envio.mensagem}</p>
                    {envio.whatsapp_link ? (
                      <a class="btn-secondary" style={{ marginTop: 10 }} href={envio.whatsapp_link} target="_blank" rel="noreferrer" onClick={() => marcar(envio.id)}>
                        {envio.status === "enviado" ? "Abrir de novo" : "Enviar no WhatsApp"}
                      </a>
                    ) : <p class="caption">Telefone sem DDD.</p>}
                  </Card>
                ))}
              </div>
            )}
          </>
        )}
      </AsyncBody>
    </div>
  );
}
