/**
 * Único lugar dos números do plano do bar.
 * Preços são proposta, à espera da decisão do dono do facin.
 * Não há cobrança automática neste produto.
 *
 * O radar de mercado vence o plano original no teto e nos add-ons:
 * 200 fechamentos no grátis, sem pacote de volume e sem mesas extras.
 * O pago inclui 3 pessoas no painel (1 no caixa e 2 no salão).
 */
export const PLG = {
  tetoFechamentosGratis: 200,
  carenciaHoras: 72,
  usuariosGratis: 1,
  usuariosPagos: 3,
  propostaPagoMensal: 29.9,
  propostaPagoAnualPorMes: 23.9,
  propostaEquipeMensal: 49.9,
  propostaEquipeUsuarios: 6,
  marcaGratis: "Pedido feito com o facin",
} as const;

export type PlanoCodigo = "gratis" | "pago";
