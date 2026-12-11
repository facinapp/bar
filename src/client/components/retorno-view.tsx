import type { PlanoResumo, RetornoItem } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { Card } from "./ui/card";
import { ScreenHeader } from "./ui/screen";

export function RetornoView(props: { go: (screen: Screen) => void }) {
  const plano = useResource<PlanoResumo>("/api/owner/plano");
  const liberado = plano.data?.recursos.hora_de_voltar === true;
  const lista = useResource<{ lista: RetornoItem[]; retorno_dias: number }>(
    liberado ? "/api/owner/clientes/retorno" : "",
  );

  return (
    <div class="shell">
      <ScreenHeader
        title="Hora de voltar"
        subtitle={lista.data ? `Sem consumo há ${lista.data.retorno_dias} dias ou mais` : "Quem sumiu faz um tempo"}
        onBack={() => props.go({ id: "menu" })}
      />
      <AsyncBody loading={plano.loading} erro={plano.erro} onRetry={plano.retry}>
        {!liberado && (
          <div class="plano-card plano-bloqueado">
            <p class="heading" style={{ marginTop: 0 }}>Lista no plano pago</p>
            <p style={{ margin: "8px 0 0", lineHeight: 1.45 }}>
              Quem sumiu aparece aqui com a mensagem pronta. Você toca e chama pelo WhatsApp, um a um, no seu celular. No grátis o cadastro e o histórico do cliente continuam abertos.
            </p>
            <button type="button" class="btn-primary" style={{ marginTop: 14 }} onClick={() => props.go({ id: "plano" })}>
              Ver o plano
            </button>
          </div>
        )}
        {liberado && (
          <AsyncBody
            loading={lista.loading}
            erro={lista.erro}
            onRetry={lista.retry}
            empty={!lista.loading && !lista.erro && (lista.data?.lista.length ?? 0) === 0}
            emptyTitle="Ninguém na lista"
            emptyText="Quando um cliente passar do prazo sem voltar, o convite fica pronto aqui. O prazo mora em Ajustes."
            emptyAction="Abrir ajustes"
            onEmpty={() => props.go({ id: "ajustes" })}
          >
            <div class="stack">
              {(lista.data?.lista ?? []).map((item) => (
                <Card key={item.cliente_id}>
                  <p class="row-title" style={{ margin: 0 }}>{item.cliente_name}</p>
                  <p class="caption">{item.dias_sem_visita} dias sem consumo</p>
                  {item.mensagem && <p class="caption" style={{ whiteSpace: "pre-wrap" }}>{item.mensagem}</p>}
                  {item.whatsapp_link ? (
                    <a class="btn-primary" style={{ marginTop: 12 }} href={item.whatsapp_link} target="_blank" rel="noreferrer">
                      Enviar no WhatsApp
                    </a>
                  ) : <p class="caption">Telefone sem DDD.</p>}
                </Card>
              ))}
            </div>
          </AsyncBody>
        )}
      </AsyncBody>
    </div>
  );
}
