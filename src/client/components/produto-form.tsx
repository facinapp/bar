import { useEffect, useState } from "preact/hooks";
import { api, mensagemErro, type Categoria, type Produto } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { ScreenHeader } from "./ui/screen";

export function ProdutoForm(props: { produtoId: number | null; go: (screen: Screen) => void }) {
  const lista = useResource<{ produtos: Produto[]; categorias: Categoria[] }>("/api/owner/produtos");
  const atual = props.produtoId == null ? null : (lista.data?.produtos ?? []).find((p) => p.id === props.produtoId) ?? null;
  const [nome, setNome] = useState("");
  const [descricao, setDescricao] = useState("");
  const [preco, setPreco] = useState("");
  const [estoque, setEstoque] = useState("");
  const [categoria, setCategoria] = useState(0);
  const [ativo, setAtivo] = useState(true);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);
  const criando = props.produtoId == null;

  useEffect(() => {
    if (!atual) return;
    setNome(atual.name);
    setDescricao(atual.description || "");
    setPreco(String(atual.price));
    setEstoque(String(atual.stock));
    setCategoria(atual.categoria_id || 0);
    setAtivo(atual.ativo !== 0);
  }, [atual?.id]);

  async function salvar(e: Event) {
    e.preventDefault();
    setErro("");
    setOk("");
    setBusy(true);
    try {
      const body = {
        name: nome.trim(),
        description: descricao.trim(),
        price: Number(preco.replace(",", ".")),
        stock: Number(estoque || 0),
        categoria_id: categoria,
        ativo,
      };
      if (criando) await api("POST", "/api/owner/produtos", body);
      else await api("PUT", `/api/owner/produtos/${props.produtoId}`, body);
      setOk(criando ? "Produto no cardápio." : "Produto atualizado.");
      if (criando) props.go({ id: "cardapio" });
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  const sumiu = !criando && !lista.loading && !lista.erro && !atual;

  return (
    <div class="shell">
      <ScreenHeader title={criando ? "Novo produto" : "Editar produto"} subtitle="Nome, preço e estoque" onBack={() => props.go({ id: "cardapio" })} />
      <AsyncBody
        loading={!criando && lista.loading}
        erro={lista.erro}
        onRetry={lista.retry}
        empty={sumiu}
        emptyTitle="Produto não encontrado"
        emptyText="Volte ao cardápio e escolha de novo."
        emptyAction="Voltar ao cardápio"
        onEmpty={() => props.go({ id: "cardapio" })}
      >
        <form onSubmit={salvar}>
          <label class="label" for="pnome">Nome</label>
          <input id="pnome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          <label class="label" for="pdesc" style={{ marginTop: 12 }}>Descrição</label>
          <input id="pdesc" class="field" value={descricao} onInput={(e) => setDescricao((e.target as HTMLInputElement).value)} />
          <label class="label" for="ppreco" style={{ marginTop: 12 }}>Preço</label>
          <input id="ppreco" class="field" inputMode="decimal" value={preco} onInput={(e) => setPreco((e.target as HTMLInputElement).value)} />
          <label class="label" for="pest" style={{ marginTop: 12 }}>Estoque</label>
          <input id="pest" class="field" inputMode="numeric" value={estoque} onInput={(e) => setEstoque((e.target as HTMLInputElement).value)} />
          <label class="label" for="pcat" style={{ marginTop: 12 }}>Categoria</label>
          <select id="pcat" class="field" value={categoria || ""} onChange={(e) => setCategoria(Number((e.target as HTMLSelectElement).value))}>
            <option value="">Sem categoria</option>
            {(lista.data?.categorias ?? []).map((cat) => <option key={cat.id} value={cat.id}>{cat.nome}</option>)}
          </select>
          {!criando && (
            <label class="check">
              <input type="checkbox" checked={ativo} onChange={(e) => setAtivo((e.target as HTMLInputElement).checked)} />
              À venda no cardápio
            </label>
          )}
          {erro && <p class="form-erro" role="alert">{erro}</p>}
          {ok && <p class="form-ok">{ok}</p>}
          <button type="submit" class="btn-primary" style={{ marginTop: 16 }} disabled={busy || nome.trim().length < 1}>
            {busy ? "Salvando…" : "Salvar produto"}
          </button>
        </form>
      </AsyncBody>
    </div>
  );
}
