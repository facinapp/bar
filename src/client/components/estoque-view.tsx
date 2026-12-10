import { useState } from "preact/hooks";
import { api, mensagemErro, type Produto } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function EstoqueView(props: { go: (screen: Screen) => void }) {
  const { data, erro, loading, retry } = useResource<{ produtos: Produto[] }>("/api/owner/produtos");
  const produtos = data?.produtos ?? [];
  const [qtd, setQtd] = useState<Record<number, string>>({});
  const [falha, setFalha] = useState("");
  const [busyId, setBusyId] = useState(0);

  async function salvar(produto: Produto) {
    const stock = Number(qtd[produto.id] ?? produto.stock);
    if (!Number.isFinite(stock) || stock < 0) { setFalha("Quantidade inválida."); return; }
    setFalha("");
    setBusyId(produto.id);
    try {
      await api("PUT", `/api/owner/produtos/${produto.id}`, { stock });
      retry();
    } catch (err) {
      setFalha(mensagemErro(err));
    } finally {
      setBusyId(0);
    }
  }

  return (
    <div class="shell">
      <ScreenHeader title="Estoque" subtitle="O que ainda tem na casa" onBack={() => props.go({ id: "menu" })} />
      <AsyncBody
        loading={loading}
        erro={erro}
        onRetry={retry}
        empty={!loading && !erro && produtos.length === 0}
        emptyTitle="Estoque sem produtos"
        emptyText="Cadastre o cardápio primeiro. A quantidade de cada item fica aqui."
        emptyAction="Ir ao cardápio"
        onEmpty={() => props.go({ id: "cardapio" })}
      >
        {falha && <p class="form-erro" role="alert">{falha}</p>}
        {produtos.map((produto) => {
          const baixo = produto.estoque_min != null && produto.stock <= produto.estoque_min;
          return (
            <div key={produto.id} class="qty-row">
              <span>
                <span class="row-title">{produto.name}</span>
                <span class="caption row-meta">{baixo ? "Abaixo do mínimo" : "Na quantidade"}</span>
              </span>
              <span class="qty">
                <input
                  class="field qty-input"
                  inputMode="numeric"
                  aria-label={`Estoque de ${produto.name}`}
                  value={qtd[produto.id] ?? String(produto.stock)}
                  onInput={(e) => setQtd({ ...qtd, [produto.id]: (e.target as HTMLInputElement).value })}
                />
                <button type="button" class="text-action" disabled={busyId === produto.id} onClick={() => salvar(produto)}>
                  {busyId === produto.id ? "…" : "Salvar"}
                </button>
              </span>
            </div>
          );
        })}
      </AsyncBody>
    </div>
  );
}
