import type { Aviso } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function AvisosView(props: { go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ mensagens: Aviso[] }>("/api/mensagens");
  const lista = data?.mensagens ?? [];
  return (
    <div class="shell">
      <ScreenHeader
        title="Avisos"
        subtitle="Recado para os clientes"
        onBack={() => props.go({ id: "menu" })}
        action={<button type="button" class="text-action" onClick={() => props.go({ id: "aviso-novo" })}>Novo</button>}
      />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && lista.length === 0}
        emptyTitle="Nenhum aviso"
        emptyText="Escreva um recado. Use {nome} para o primeiro nome de cada cliente. O envio continua no seu WhatsApp."
        emptyAction="Escrever aviso"
        onEmpty={() => props.go({ id: "aviso-novo" })}
      >
        {lista.map((aviso) => (
          <button key={aviso.id} type="button" class="list-row" onClick={() => props.go({ id: "aviso", avisoId: aviso.id })}>
            <span style={{ flex: 1, textAlign: "left" }}>
              <span class="row-title">{aviso.titulo}</span>
              <span class="caption row-meta">{aviso.enviados ?? 0} de {aviso.envios ?? 0} enviados</span>
            </span>
          </button>
        ))}
      </AsyncBody>
    </div>
  );
}
