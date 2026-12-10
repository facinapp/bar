import { formatPhoneBR } from "../../shared/format";
import type { Cliente } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function ClientesView(props: { go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ clientes: Cliente[] }>("/api/owner/clientes");
  const lista = data?.clientes ?? [];
  return (
    <div class="shell">
      <ScreenHeader
        title="Clientes"
        subtitle="Quem já pediu ou sentou"
        onBack={() => props.go({ id: "menu" })}
        action={<button type="button" class="text-action" onClick={() => props.go({ id: "cliente-form", clienteId: null })}>Novo</button>}
      />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && lista.length === 0}
        emptyTitle="Nenhum cliente ainda"
        emptyText="O primeiro pedido já cria a ficha. Você também pode cadastrar nome e telefone agora."
        emptyAction="Cadastrar cliente"
        onEmpty={() => props.go({ id: "cliente-form", clienteId: null })}
      >
        {lista.map((cliente) => (
          <button key={cliente.id} type="button" class="list-row" onClick={() => props.go({ id: "cliente", clienteId: cliente.id })}>
            <span style={{ flex: 1, textAlign: "left" }}>
              <span class="row-title">{cliente.name}</span>
              <span class="caption row-meta">{formatPhoneBR(cliente.phone)}</span>
            </span>
          </button>
        ))}
      </AsyncBody>
    </div>
  );
}
