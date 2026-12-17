# DRAFTLE

Multiplayer football draft. Next.js on Vercel, Supabase (Postgres, Auth, Realtime), Polar for payments. The UI here is a bare placeholder; the pixel-art design is done separately.

## What is where

| Path | What it does |
| --- | --- |
| `supabase/migrations/20261217000000_init.sql` | Schema, RLS, game actions (`create_game`, `join_game`, `start_draft`, `make_pick`, `auto_pick`), round robin fixtures, Realtime |
| `supabase/migrations/*_real_players.sql` | Real draft pool (2,838 players: top 5 leagues plus anyone rated 82+ elsewhere) from the EA FC 27 launch ratings in `data/sources/`. Regenerate with `node --experimental-strip-types scripts/import-fc-snapshot.ts data/sources/fc27-2026-09-12.csv > supabase/migrations/<new timestamp>_real_players.sql` (new file, never edit a shipped one). Form starts at 0 until the FotMob/Sofascore form import exists |
| `supabase/seed.sql` | Old placeholder pool (inactive): the 35 GPT League players plus 130 fictional `Test Player` rows so a 4 x 18 draft can run. Regenerate with `node --experimental-strip-types scripts/generate-seed.ts > supabase/seed.sql` |
| `src/lib/engine/` | The match engine (copied from the `draftle-engine` prototype, no dependencies) |
| `src/lib/engine-server/` | Team sheets from DB rows, auto XI, fictional prices, the server-side match runner |
| `src/app/api/fixtures/[id]/play` | Plays a fixture on the server and stores seed + team sheets + event ledger + stats in `matches` |
| `src/app/api/checkout`, `api/portal`, `api/webhooks/polar` | Polar checkout, customer portal, webhook that keeps `subscriptions` and `profiles.plan` in sync |
| `src/app/api/jobs/import-ratings` + `vercel.json` | Nightly ratings import on a Vercel Schedule (04:00 UTC). Stub for now: it only logs a row in `import_runs` |
| `src/proxy.ts` | Refreshes the Supabase session cookie |

## How the data fits together

- An account (`auth.users` + `profiles`) can be in many games. Each game is its own universe with one club per manager (`clubs`).
- Clients only read through RLS. Every change to game state goes through a Postgres function that checks the rules (your turn, budget, squad size, host only), so nobody can cheat from the browser.
- Budget rule: after each pick a club must still afford its remaining slots at the cheapest available prices.
- Auto pick: when the 45 second clock runs out, the draft room calls `auto_pick`, which takes the best player within a fair share of the budget (a goalkeeper first if the club has none).
- When the last pick is made the game moves to `in_season` and fixtures are generated (double round robin for leagues, single for tournament and quick games until those formats are decided).
- Formats: League = double round robin, Quick game = single round robin, Tournament = group stage (one group for 4-5 clubs, two for 6-8) then semi-finals and a final; knockout draws go to a penalty shootout (`src/lib/engine-server/penalties.ts`, seeded from the match). `advance_game()` runs after every fixture and creates the next round or ends the game.
- Lineups: managers set formation, starting XI, mentality and instructions on their club row; the match runner uses them at kickoff and falls back to the best XI if the saved one is invalid.
- Matches: the engine is deterministic, so `seed`, `engine_version` and both team sheets are enough to re-run a match and redraw every frame. Only the event ledger (~40 KB) is stored, not frames.

## Set up (one time)

1. **Supabase**: create a project. Then:
   ```bash
   npx supabase login
   npx supabase link --project-ref <ref>
   npx supabase db push            # runs the migration
   psql "<connection string>" -f supabase/seed.sql   # placeholder players
   ```
   - Auth > Providers: Email is on by default (keep "Confirm email" on). Enable Google with a Google Cloud OAuth client.
   - Auth > URL Configuration: Site URL = your Vercel domain; add `https://<domain>/auth/callback` and `http://localhost:3000/auth/callback` to Redirect URLs.
2. **Vercel**: import the GitHub repo, framework Next.js. Add the env vars from `.env.example`. Vercel Schedules is in beta: if the first deploy fails on the `schedules` key, enable Schedules for the team or remove the `schedules` and `functions` blocks from `vercel.json` for now.
3. **Polar**: start in a sandbox org. Create a product (for example "DRAFTLE Pro"), put its id in `POLAR_PRO_PRODUCT_ID`, create an access token, and add a webhook to `https://<domain>/api/webhooks/polar` (subscription.* and order.paid). Put the secret in `POLAR_WEBHOOK_SECRET`. Switch `POLAR_SERVER=production` at launch.

## Local dev

```bash
npm install
cp .env.example .env.local      # fill in
npm run dev
```

Or run Supabase locally with Docker: `npx supabase start` then `npx supabase db reset` (applies the migration and seed).

## Shipping changes (production workflow)

Everything merged or pushed to `main` goes live:

- **App:** Vercel builds and deploys `main` to production (www.draf-tle.com). A failed build never replaces the live site.
- **Database:** `.github/workflows/supabase-migrations.yml` applies any new file in `supabase/migrations/` (and `seed.sql`) to the production Supabase project. Never edit a migration that has shipped; add a new one (`npx supabase migration new <name>`).
