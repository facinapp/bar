import type { Atendente } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function EquipeView(props: { go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ atendentes: Atendente[] }>("/api/owner/atendentes");
  const lista = data?.atendentes ?? [];
  return (
    <div class="shell">
      <ScreenHeader title="Equipe" subtitle="Quem atende as mesas" onBack={() => props.go({ id: "menu" })} />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && lista.length === 0}
        emptyTitle="Equipe vazia"
        emptyText="Os nomes de quem atende aparecem aqui e no caixa do dia."
      >
        {lista.map((pessoa) => (
          <div key={pessoa.id} class="list-row">
            <span style={{ flex: 1 }}>
              <span class="row-title">{pessoa.name}</span>
              <span class="caption row-meta">{pessoa.ativo === 0 ? "Fora da escala" : "Na casa"}</span>
            </span>
          </div>
        ))}
      </AsyncBody>
    </div>
  );
}
