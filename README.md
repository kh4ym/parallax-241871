# PARALLAX: The Fourth Shadow

Rehearsal and performance system for the simulated tower. CS 301 L final examination.
The original starter is kept as the Git tag `baseline`.

## Run it on one machine (no Docker)

Needs Node.js 22.12 or later with npm.

    npm ci
    npm run build
    npm test
    npm start

Open http://127.0.0.1:3000/. Passwords: `director-local`, `operator-local`, `critic-local`. Use one browser profile per desk.
For The Ferryman set `SCORE=tide` and `DB_FILE=tide.sqlite` before `npm start`.

## Run the full deployment

Needs Docker with Compose v2.24 or later. Everything listens on 127.0.0.1 only.

    node scripts/setup.cjs
    docker build --build-arg RELEASE=local -t plx241871:local .
    docker compose up --no-build -d --wait db cache east west edge
    docker compose up --no-build -d prometheus grafana

| Service | Address | Sign in |
|---|---|---|
| Application (two replicas behind NGINX) | http://127.0.0.1:18080 | role passwords in `.env` |
| Prometheus | http://127.0.0.1:9190 | none |
| Grafana, dashboard "Parallax \| Network" | http://127.0.0.1:13100 | admin, `GRAFANA_PASSWORD` in `.env` |

`docker compose down` stops the stack and keeps the database volume.

## Commands

| Purpose | Command |
|---|---|
| Unit, oracle, certificate and edit tests | `npm test` |
| Integration tests (real PostgreSQL and Redis) | `npm run test:integration` |
| Browser journeys | `npx playwright install chromium`, then `npm run test:browser` |
| Train the model and write the evaluation | `npm run train` |
| Compare offline and deployed predictions | `npm run evaluate` |
| Plan any score offline | `node scripts/plan.cjs data/orbit.json --out certificate.json` |
| Verify a certificate independently | `node scripts/verify.cjs <score> <model> <certificate>` |
| Play a command file | `node scripts/field.cjs data/premiere.json premiere` |
| Replay a journal, whole or to a version | `node scripts/replay.cjs exports/premiere.json 3` |
| Workload | `node scripts/workload.cjs --name healthy --pace 600` |
| Lost replica | add `--stop west --down 5 --up 28` |

Against the deployment, set `BASE_URL=http://127.0.0.1:18080` and run Node with `--env-file=.env`.
Integration and browser tests expect these two throwaway services:

    docker run -d --name t-pg -e POSTGRES_USER=stage -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 postgres:17-alpine
    docker run -d --name t-redis -p 127.0.0.1:56379:6379 redis:7-alpine

## Where things are

| Path | Content |
|---|---|
| `src/stage.ts` | geometry, projections, validation, motion, cost |
| `src/planner.ts` | exact policy, certificates, comparisons |
| `src/edits.ts` | smallest concession |
| `src/show.ts` | commands, authority, state transitions |
| `src/store.ts`, `src/migrations.ts` | transactions, locks, journal, schema |
| `src/engine.ts`, `src/worker.ts` | calculations outside the HTTP thread |
| `src/auth.ts`, `src/http.ts`, `src/cache.ts`, `src/main.ts` | sessions, errors and logs, Redis, routes |
| `scripts/lib` | referee and verifier, which import nothing from `src` |
| `web` | React and Redux client |
| `docs` | operations guide, decisions, work record |
| `evidence` | machine-readable results used in the report |
