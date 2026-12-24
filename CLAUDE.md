# facin.app · bar

Cardápio, mesas e comandas para bares e restaurantes. Um dos 20 apps da facin, vendido por assinatura no thelinkpays. Produção: `bar.facin.app` (Worker `facin-bar`, D1 `db-bar`).

## Comandos

```bash
npm ci
npm test         # node --test com SQLite em memória; roda em ~1 s
npm run build    # vite build, gera dist/
```

Não existe lint nem typecheck: `npx tsc --noEmit` falha no código atual, então não serve de verificação. A prova de que uma mudança funciona é `npm test` e `npm run build` passando. O CI (`.github/workflows/ci.yml`) roda os dois em todo PR.

## Mapa

- `src/server/index.ts`: monta o app Hono e a guarda de `/api/*`. A lista `ABERTO` são as únicas rotas de API sem login.
- `src/server/routes/`: uma rota por área (`public`, `owner`, `auth`, `settings`, `thelinkpays`...).
- `src/server/lib/`: regras de negócio. `tenancy.ts` resolve a loja do pedido, `auth.ts` valida o dono, `thelinkpays.ts` e `plg*.ts` cuidam do plano e dos limites.
- `src/server/schema.sql`: o schema inteiro. Os testes sobem este arquivo num SQLite em memória (`test-db.ts`), então schema e testes nunca divergem.
- `src/client/`: painel em Preact e Tailwind 4. `public/` são as telas sem login (landing, vitrine, cardápio).
- `src/shared/`: código usado pelos dois lados.

## Regras que não podem quebrar

1. **Toda query filtra `tenant_id`.** Cada bar cliente é um tenant dentro do mesmo D1. Um id que chega no corpo ou na URL (`cliente_id`, `atendente_id`, `mesa_id`...) é conferido contra o tenant antes de usar, e todo JOIN repete o filtro.
2. **Sem credencial válida, `/api/*` responde 401.** Não existe modo aberto. Rota nova de API nasce protegida; só entra em `ABERTO` ou em `/api/public/` com motivo escrito no PR.
3. **Rota pública não devolve dado pessoal só com o telefone** e não dispara chamada ao thelinkpays.
4. **O plano só muda pelo thelinkpays ou pelo suporte.** O dono não se promove sozinho.
5. **Segredos nunca entram no git**: `THELINKPAYS_SECRET`, `FACIN_JWT_SECRET` e PINs são secrets do Worker. `wrangler.toml` só leva vars públicas.

Mudança que encosta em auth, tenancy, cobrança ou rota pública vem com teste que prova a regra (por exemplo, a loja B tentando ler a loja A e recebendo 404 ou 401).

## Testes

`makeClient()` em `src/server/test-client.ts` devolve um cliente já logado como dono num banco novo. Use `{ anon: true }` ou `call` para testar o pedido sem token. Os testes ficam ao lado do código, em `src/**/*.test.ts`.

## Entrega

- Branch padrão: `master`. **Todo merge nela publica em produção** pelo Workers Builds. Por isso o trabalho termina em PR aberto com CI verde; merge e deploy são do Tales.
- Nunca rodar `wrangler deploy`, `wrangler d1 execute --remote` nem `wrangler secret` sem pedido explícito.
- Mudança de schema: `schema.sql` sozinho não altera o D1 de produção, que já tem dados. Inclua a migração em `src/server/migrations/` e diga no PR qual comando o Tales precisa rodar.
- Faça o que foi pedido. Não corrija, otimize nem estenda nada fora do pedido, a menos que o pedido não funcione sem isso; o que encontrar pelo caminho vai como nota no PR.
- Antes de dizer que terminou, rode `npm test` e `npm run build` e relate o resultado real.

## Os outros 19 apps

Os repositórios `facinapp/*` nasceram do mesmo molde e repetem `lib/auth.ts`, `lib/tenancy.ts` e a camada do thelinkpays. Uma correção nesses arquivos quase sempre vale para os outros, então avise no PR quando for o caso em vez de corrigir só aqui em silêncio.
