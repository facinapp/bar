# facin.app — bar

Piloto de cardápio, mesas e comandas para bares e restaurantes.

Stack: Hono + D1 (Cloudflare) + Preact + Tailwind 4 + Vite + TypeScript.

```bash
npm install
npm test
npm run build
```

Base de domínio: fork MIT de `rezadrian01/Kasirku` (head `8d6273d`). A aplicação foi reconstruída no padrão facin; Midtrans foi removido. Pagamento no piloto: Pix por BR Code com confirmação manual, dinheiro e cartão.

## Plano pago pelo thelinkpays

O plano pago deste app é vendido como assinatura no [thelinkpays](https://thelinkpays.com).
O app conta o uso no plano grátis e, quando o dono quer mais, o botão
"Assinar o plano pago" abre o checkout no thelinkpays. Ao voltar, o app
confere o plano e libera o pago.

- `THELINKPAYS_URL` fica em `wrangler.toml` (`[vars]`).
- `THELINKPAYS_SECRET` (chave `tlp_sk_…`) é segredo do Worker: no painel da
  Cloudflare, em Settings › Variables and secrets, tipo Secret. A chave sai do
  Studio do thelinkpays, em Apps, e aparece uma vez só.
- Sem a chave, o app segue como antes (ativação manual pelo suporte).
- Publicação: cada merge no branch principal publica pelo Workers Builds.

## Segurança

O que o Worker garante a partir da migração `005-seguranca`:

- **Painel só com o token do próprio bar.** Toda rota do dono exige o token
  assinado com o segredo daquele bar (`owner_auth.jwt_secret`) e com o bar no
  claim. Sem token, 401, mesmo sem PIN criado. Não existe mais modo aberto,
  Cloudflare Access (`CF_ACCESS_*`) nem PIN ou segredo global
  (`FACIN_OWNER_PIN`, `FACIN_JWT_SECRET`).
- **PIN.** Sem login, `/api/owner/setup` só cria o primeiro PIN do piloto
  `default`, e só com o segredo do suporte (header `x-facin-suporte` =
  `FACIN_SUPORTE_TOKEN`); sem ele, 404. Bar cadastrado cria o PIN em Ajustes,
  logado E com a senha da conta (o token sozinho não cria). PIN novo tem de 6
  a 8 dígitos; os antigos de 4 continuam entrando até o dono trocar. Trocar o
  PIN pede o PIN atual ou a senha da conta; criar, trocar e a senha nova pela
  recuperação derrubam os tokens antigos.
- **Login com Google** conferido no Google (`aud`, `iss`, `exp`, e-mail
  verificado). A conta é achada só pelo `google_sub`, e o e-mail verificado
  tem de ser o da conta (id plantado → 409); e-mail com conta de senha e sem
  Google responde 409 (entrar com a senha). Sem
  `GOOGLE_CLIENT_ID`, a rota responde 503.
- **Limite de tentativas** (tabela `tentativas_login`, contado antes de
  conferir, então rajada em paralelo não passa): 5 tentativas de PIN por
  bar, de senha ou de recuperação por e-mail, ou 20 por IP em 15 minutos, e
  no dia 20 por conta e 100 por IP; no máximo 5 cadastros (com o formulário
  certo) por IP por hora. Cada bloqueio seguido dobra (até 24 h). PIN e senha
  em PBKDF2.
- **Rotas públicas.** Bar que não existe dá 404 sem gravar nada. Pedido:
  30 por hora por IP em cada bar (só conta pedido válido; erro de formulário
  não pesa, e o bloqueio não dobra), no máximo 20 linhas, 20 de cada produto
  (somando linhas repetidas) e 40 no pedido todo, observação com até 300
  caracteres. **Pedido na mesa só com o código do QR da mesa**
  (`/p/<bar>?mesa=<n>&codigo=<código>`, `mesas.codigo`): o número sozinho
  não lança nada na comanda de ninguém. O link de cada mesa está em Mesas,
  com "Gerar código novo". O cardápio não mostra estoque nem custo.
  Acompanhar pedido pede o código `PED-N-XXXXXX` (sufixo aleatório) E o
  telefone, 20 consultas em 15 minutos por IP em cada bar; código antigo
  (só número) é recusado com aviso para falar com o bar. Pedido com o
  telefone de um cliente não muda o nome dele.
- **Senha esquecida** (`/api/auth/recuperar`): confere o PIN do bar dono do
  e-mail e troca só a senha desse e-mail.
- **Plano pago** só pela assinatura no thelinkpays ou pelo suporte
  (`POST /api/suporte/plano`, header `x-facin-suporte` com o segredo
  `FACIN_SUPORTE_TOKEN`). O dono não marca o pago pelo painel.
- **Isolamento.** `cliente_id`, `atendente_id` e `categoria_id` que chegam no
  corpo são conferidos contra o bar; todo JOIN amarra o `tenant_id` dos dois
  lados.
- **Pix, WhatsApp e nome de cada bar** vêm dos Ajustes. `FACIN_PIX_*`,
  `FACIN_WHATSAPP` e `FACIN_SHOP_NAME` valem só para o piloto `default`.
- **Identificadores** `PED-N` e `CMD-N` saem de um contador atômico, sem
  número repetido em pedidos simultâneos; o pedido público leva ainda o
  sufixo aleatório de 30 bits.
- **Troca de endereço** (`/api/auth/slug`): uma vez só, antes do plano pago,
  movendo todas as tabelas do bar (plano e uso incluídos). Endereço com
  qualquer dado (mesmo de bar antigo sem linha em `tenants`) dá 409 e nada
  é apagado; o endereço antigo fica reservado (`slugs_aposentados`). Duas
  trocas ao mesmo tempo: só uma passa. Antes de trocar, o plano é conferido
  no thelinkpays. Depois da troca, os QR e links impressos do endereço antigo
  dão 404: imprimir os novos.

Aplicar `src/server/migrations/005-seguranca.sql` no D1 (`db-bar`) logo
antes do merge, uma instrução por vez, e rodar os SQL de depois do deploy,
na ordem do "Roteiro de produção" do PR. Depois do deploy, imprimir os QR
novos das mesas (os antigos só abrem o cardápio para retirada).
