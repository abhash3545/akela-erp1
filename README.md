# Akela Poultry ERP + CRM (backend)

Not production-ready. See `docs/PROGRESS.md` for what exists.

## Run locally
Needs Node 22+ and PostgreSQL 16 (or Docker).

```bash
npm ci
cp .env.example .env          # Windows: copy .env.example .env
docker compose up -d          # or use your own PostgreSQL
docker compose exec db createdb -U akela akela_erp_test
npm run db:generate
npm run db:migrate
npm test                      # wipes and rebuilds the _test database
npm run build                 # builds the server and the screens
npm run create-owner          # once: creates your Owner login
npm start                     # open http://localhost:3000
```

The server also serves the screens in `web/`. Health checks: `/api/v1/health/ready`.

## Hosting
See `docs/DEPLOY.md`: push to GitHub with `bash scripts/publish-to-github.sh <repo address>`, then create a Render Blueprint from the repository (`render.yaml`).
Run one server instance only: the per-address login limit is held in memory.

## Migrations
Add new SQL under `prisma/migrations/`; never edit an applied migration.
Check constraints and partial indexes are hand-written at the end of the SQL file,
so review every generated migration to make sure it does not drop them.
