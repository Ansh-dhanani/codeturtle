# Local development database

Development should not hit the remote Prisma Postgres instance. A round-trip to
`db.prisma.io` costs 100 ms at best and several seconds when it is busy, which
makes every dashboard loader feel broken.

`prisma dev` runs a local Prisma Postgres server (no Docker, no system Postgres)
and is the default dev database.

## Start

```bash
bun run db:dev:start   # background server named "codeturtle"
bun run db:dev:ls      # print status and the connection string
```

It prints a URL such as:

```
postgres://postgres:postgres@localhost:51217/template1?sslmode=disable
```

Put it in `.env` (keep the remote URL commented for reference):

```dotenv
DATABASE_URL="postgres://postgres:postgres@localhost:51217/template1?sslmode=disable&connection_limit=10&connect_timeout=10&pool_timeout=10"
```

## Migrate / reset

```bash
bunx prisma migrate deploy   # apply prisma/migrations to the local DB
bun run db:seed              # optional seed data
```

## Stop

```bash
bun run db:dev:stop
```

## Move data from the remote dev database

There is no built-in dump/restore for Prisma Postgres. Copy tables in foreign-key
order (parents first) into the local server. `tmp-copy-db.ts` from the migration
session did this with `ON CONFLICT DO NOTHING`; it was a one-off and has been
removed. Recreate it if needed, or point the app at the remote URL until the
next re-sign-in.

## Notes

- A browser session copied from the remote DB keeps working, but its GitHub
  access token may be stale (tokens are tied to the OAuth app/client id). If the
  dashboard reports `Bad credentials`, sign out and sign in with GitHub again.
- `prisma dev` is a Prisma CLI subcommand. If it fails with
  `WebAssembly.compile(): section (code 10, "Code") extends past end of the
  module`, delete `%LOCALAPPDATA%\Temp\@prisma\cli-dev@latest-*` and retry.
- Turbopack is not usable yet: `fumadocs-mdx@15` emits Turbopack rules with a
  `condition.query` key that Next 16 rejects. Keep `next dev --webpack` until
  fumadocs-mdx is upgraded.
