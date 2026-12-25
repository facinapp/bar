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
  `default` numa instalação nova; outro bar recebe 404. Bar cadastrado cria o
  PIN em Ajustes, já logado, uma vez só.
- **Login com Google** conferido no Google (`aud`, `iss`, `exp`, e-mail
  verificado). Sem `GOOGLE_CLIENT_ID`, a rota responde 503.
- **Limite de tentativas** (tabela `tentativas_login`): 5 erros de PIN por
  bar, de senha ou de recuperação por e-mail, ou 20 por IP em 15 minutos
  bloqueiam; no máximo 5 cadastros por IP por hora. PIN e senha em PBKDF2.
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
  número repetido em pedidos simultâneos.
- **Troca de endereço** (`/api/auth/slug`): uma vez só, antes do plano pago,
  movendo todas as tabelas do bar (plano e uso incluídos).

Antes do deploy, aplicar `src/server/migrations/005-seguranca.sql` no D1
(`db-bar`), uma instrução por vez, como diz o cabeçalho do arquivo.
