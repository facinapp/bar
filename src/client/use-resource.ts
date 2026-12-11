import { useEffect, useState } from "preact/hooks";
import { api, mensagemErro } from "./api";

/** Carrega uma rota e expõe os três estados: carregando, erro com retry, dado. */
export function useResource<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!path) {
      setLoading(false);
      setErro("");
      setData(null);
      return;
    }
    let live = true;
    setLoading(true);
    setErro("");
    api<T>("GET", path)
      .then((value) => {
        if (!live) return;
        setData(value);
        setLoading(false);
      })
      .catch((err) => {
        if (!live) return;
        setErro(mensagemErro(err));
        setLoading(false);
      });
    return () => { live = false; };
  }, [path, tick]);

  return {
    data,
    erro,
    loading,
    setData,
    retry: () => setTick((n) => n + 1),
  };
}
