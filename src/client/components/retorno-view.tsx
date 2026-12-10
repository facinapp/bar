import type { RetornoItem } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { Card } from "./ui/card";
import { ScreenHeader } from "./ui/screen";

export function RetornoView(props: { go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ lista: RetornoItem[]; retorno_dias: number }>("/api/owner/clientes/retorno");
  const lista = data?.lista ?? [];
  return (
    <div class="shell">
      <ScreenHeader
        title="Hora de voltar"
        subtitle={data ? `Sem consumo há ${data.retorno_dias} dias ou mais` : "Quem sumiu"}
        onBack={() => props.go({ id: "menu" })}
      />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && lista.length === 0}
        emptyTitle="Ninguém na lista"
        emptyText="Quando um cliente passar do prazo sem voltar, o convite fica pronto aqui. O prazo mora em Ajustes."
        emptyAction="Abrir ajustes"
        onEmpty={() => props.go({ id: "ajustes" })}
      >
        <div class="stack">
          {lista.map((item) => (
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
    </div>
  );
}
