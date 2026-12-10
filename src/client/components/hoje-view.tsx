import { useEffect } from "preact/hooks";
import { formatBRL } from "../../shared/format";
import type { Resumo } from "../api";
import type { Screen } from "../nav";
import { useResource } from "../use-resource";
import { AsyncBody } from "./ui/async-body";
import { Card } from "./ui/card";
import { ScreenHeader } from "./ui/screen";

export function HojeView(props: { shopName: string; go: (screen: Screen) => void; onShop: (nome: string) => void }) {
  const { data, erro, loading, retry } = useResource<Resumo>("/api/owner/resumo");
  useEffect(() => {
    if (data?.shopName) props.onShop(data.shopName);
  }, [data?.shopName]);
  const baixo = data?.estoque_baixo ?? [];

  return (
    <div class="shell">
      <ScreenHeader kicker="facin.app" title={props.shopName || data?.shopName || "Hoje"} subtitle="O movimento deste momento" />
      <AsyncBody loading={loading} erro={erro} onRetry={retry}>
        {data && (
          <>
            <div class="stat-grid">
              <Card onClick={() => props.go({ id: "pedidos" })}>
                <p class="caption">Pedidos abertos</p>
                <p class="stat">{data.pedidos_abertos}</p>
              </Card>
              <Card onClick={() => props.go({ id: "comandas" })}>
                <p class="caption">Comandas abertas</p>
                <p class="stat">{data.comandas_abertas}</p>
              </Card>
              <Card onClick={() => props.go({ id: "caixa" })}>
                <p class="caption">Caixa do dia</p>
                <p class="stat">{formatBRL(data.caixa_saldo)}</p>
                <p class="caption" style={{ marginTop: 8 }}>
                  Pix {formatBRL(data.caixa_por_forma?.pix ?? 0)} · Dinheiro {formatBRL(data.caixa_por_forma?.dinheiro ?? 0)} · Cartão {formatBRL(data.caixa_por_forma?.cartao ?? 0)}
                </p>
              </Card>
            </div>
            <section style={{ marginTop: 22 }}>
              <h2 class="heading">Estoque baixo</h2>
              {baixo.length === 0 ? (
                <p class="caption" style={{ marginTop: 8 }}>Nenhum item abaixo do mínimo.</p>
              ) : (
                <div style={{ marginTop: 10 }}>
                  {baixo.map((item) => (
                    <button key={item.id} type="button" class="chip" onClick={() => props.go({ id: "estoque" })}>
                      {item.name}: {item.stock}
                    </button>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </AsyncBody>
    </div>
  );
}
