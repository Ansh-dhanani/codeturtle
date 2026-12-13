# Database migrations

Prisma Migrate is the source of truth. Migrations live in `prisma/migrations`.
We never use `prisma db push` for production and never reset production.

## Local / development

Use a **development** database, never production. `.env` `DATABASE_URL` must
point at your local or dev instance (the local backup restores are under
`backups/`, which is gitignored and contains secrets).

```bash
# apply any pending migrations to the current (dev) DATABASE_URL
bun run db:migrate          # prisma migrate deploy

# check state without writing
bunx prisma migrate status

# regenerate the client
bun run db:generate         # prisma generate
```

`prisma migrate deploy` applies **only** pending migrations in order; it does
not reset, does not run `db push`, does not seed, and does not roll back. If
nothing is pending it is a no-op.

After pulling changes that add a migration, run `bun run db:migrate` and
`bun run db:generate`, then restart.

## Production (automatic on push)

When pushing to `main` (which deploys to production), the production build runs
`prisma migrate deploy` automatically, before `next build`, so only **what
needs to be done** is applied to the production `DATABASE_URL`:

- repo script: `bun run build:prod`
  = `prisma generate && prisma migrate deploy && next build --webpack`
- wired for Vercel in `vercel.json` (`buildCommand`), and used by the manual
  `Deploy` workflow (`.github/workflows/deploy.yml`).
- CI verification (`.github/workflows/checks.yml`) still uses plain
  `bun run build` with a throwaway `DATABASE_URL`, so it never touches a real
  database.

Requirements in the production environment:

- `DATABASE_URL` set to the **production** database (this is a write).
- the migration files committed under `prisma/migrations/`.
- migration ordering preserved (timestamped folder names).

`prisma migrate deploy` will fail the build if a migration cannot be applied,
so production is not deployed on a broken schema. It applies only pending
migrations, not all from scratch, and never seeds production.

## Hard rule

Never run `prisma migrate reset`, `prisma db push`, or destructive SQL against
production. Never point local/test runs at production `DATABASE_URL`.
