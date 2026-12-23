# Put it on GitHub and run it on Render

For testing with dummy data. Do not enter real customer or financial data until the checks in `docs/PROGRESS.md` are done.

You need: a GitHub account, a Render account, a free PostgreSQL database (steps below), and this project on your Mac.

## 1. Push to GitHub (about 5 minutes)

1. On github.com click **+ → New repository**. Name it `akela-erp`, choose **Private**, leave README, .gitignore and license **unticked**, click **Create repository**. Copy the address that looks like `https://github.com/YOURNAME/akela-erp.git`.
2. In Terminal, go to the project folder (the one with `package.json`) and run:
   ```
   bash scripts/publish-to-github.sh https://github.com/YOURNAME/akela-erp.git
   ```
   The script refuses to upload if your `.env` (which holds your database password) would be included.
3. When Git asks for a password, paste a **personal access token** (GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) → tick **repo**). Never paste the token anywhere else.
4. To publish later changes, run `bash scripts/publish-to-github.sh` again with no address.

## 2. Create the database

Create a free PostgreSQL database (for example on Neon or Supabase, or Render's own PostgreSQL). Check the provider's current free-plan limits first; some free databases pause or expire.
Copy its **connection string** (it starts with `postgresql://`). Keep it private.

## 3. Create the web service on Render

1. On render.com choose **New → Blueprint**, connect your GitHub account, and pick the `akela-erp` repository. Render reads `render.yaml` and fills in the build and start commands.
2. When Render asks for `DATABASE_URL`, paste your connection string. If it does not already end with `?sslmode=require` and your provider needs SSL, add it.
3. Click **Apply**. The first build takes several minutes. Each start runs the database migrations (`npm run db:migrate`) before the server starts.
4. When the service shows **Live**, open its `https://….onrender.com` address.

Run **one** instance only (the login limit is kept in memory).

## 4. Create the Owner login (once)

From your Mac, in the project folder, point at the online database for this one command:
```
npm run build
DATABASE_URL='paste-the-connection-string-here' npm run create-owner
```
Answer the prompts (mobile number, name, password). Then sign in on your Render address.

## 5. Update later

Change the code, run `bash scripts/publish-to-github.sh`, and Render rebuilds and redeploys by itself. New database changes in `prisma/migrations/` are applied on the next start.

## If something goes wrong

| What you see | What it means |
|---|---|
| Build fails at `prisma generate` | Check the build log; the build needs internet access, which Render has. Make sure `package-lock.json` was pushed. |
| `P1012 Environment variable not found: DATABASE_URL` | `DATABASE_URL` is missing on Render (Environment tab) or in your terminal command. |
| `P1000 Authentication failed` | The user or password in the connection string is wrong. Special characters in the password must be URL-encoded. |
| Login says "Too many attempts" | Wait 15 minutes or restart the service. |
| Page takes 30–60 seconds to open | A free Render service sleeps when idle and wakes on the first visit. |
| Cannot sign in after the first time | Run `DATABASE_URL='…' npm run reset-password` from your Mac. |

Never run `npm audit fix --force`, `npm update` or install Prisma 7. The project needs Prisma 6.19.3.
