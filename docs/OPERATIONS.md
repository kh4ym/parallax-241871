# Operations guide

## API

Errors always have `statusCode`, `code`, `message`, optional `details`, and `requestId`.
400 malformed, 401 no valid session, 403 wrong desk, 404 unknown record, 409 conflicts with accepted state, 503 dependency unavailable or show busy.

| Method and path | Purpose |
|---|---|
| POST /login, POST /logout | open and revoke a session |
| GET /api/score?show= | score and model of a show, or the default |
| GET /api/show/:id?at= | live view, or the state at a version |
| POST /api/show/:id | command: `key`, `version`, `action`, and `target` (queue) or `stall` (record) |
| GET /api/show/:id/plan, /analysis, /events, POST /check | preferred move, placements and feasibility, journal, private preview |
| POST /api/show/:id/explore | policy at a hypothetical `{tick, cells, fault}` |
| GET /api/show/:id/compare, /certificate, /report | comparisons, proof, critic's report |
| GET /api/shows, POST /api/shows | list, or create a Dark show from a score (director) |
| POST /api/proposals/accept | save a revised score and its linked show (director) |
| POST /api/lab/validate, /assess, /concession, /certificate | study a private score |
| POST /api/model/predict | deployed visibility probability |
| GET /health | database check, instance, release. /metrics is blocked at NGINX |

Illegal or inadmissible targets that are well formed return 409, because legality depends on the accepted state.

## Locks

Every accepted command is one transaction: show state, journal row and stored response.

1. `pg_advisory_xact_lock(hash(show name))`. It also protects a show that has no row yet.
2. `SELECT ... FOR UPDATE` on the show row.
3. Insert the journal row.

The order never changes and no transaction takes two show locks, so unrelated shows do not wait for each other. `lock_timeout` is 4 seconds; after that the caller gets 503 `busy` and can resend the same key. Only looking up a solved policy happens inside the lock. Solving is done before it.

## Cache

Key `parallax:3:{show}:{score}:{model}:{version}`, expiry 300 seconds. The API reads the current version from PostgreSQL first, then looks up that version. Entries describe a version that cannot change, so there is nothing to invalidate. If Redis fails or takes over 150 ms the view is recalculated.

## Alerts

| | RedundancyLost | DegradedExperience |
|---|---|---|
| Condition | fewer than 2 replicas up | API p95 over 500 ms, or 5xx share over 1% |
| Window | 10 s, scraped every 5 s | 1 minute rate, held for 1 minute |
| Look at | Service health panel, `docker compose ps`, last log lines | p95, failure rate, cache panels, then logs with status 503 |
| First response | `docker compose up -d --no-build --wait east west` | check PostgreSQL, then Redis, then the slowest requests |
| Recovered when | both up for 30 s and `X-Node` shows both names | p95 under 500 ms and failures under 1% for 2 minutes |

## Follow one decision

1. Copy `X-Request-Id` from the browser's network panel.
2. `docker compose logs east west | grep <id>` shows replica, actor, show, key, version and outcome.
3. `SELECT version, key, actor FROM decision WHERE request_id = '<id>'` shows the journal entry.

Passwords and tokens are never logged.

## Release and rollback

    IMAGE=<registry>/plx241871@sha256:... EXPECT=<commit> RELEASE_DIR=<private dir> bash ops/release.sh

`RELEASE_DIR` holds `.env` (from `scripts/setup.cjs`, plus `PROJECT`, `EDGE_PORT`, `PROMETHEUS_PORT`, `GRAFANA_PORT`). The script runs migrations as a separate step, waits for health, checks the release identifier and plays an authenticated show to publication. If any step fails it relaunches the digest in `RELEASE_DIR/active`. Migrations only add to the schema, so the previous image keeps working for a failed release of the same schema.

To change configuration, for example `SCORE=tide`, edit that `.env` and run the same command.

## Backup and restore

    docker compose exec -T db pg_dump -U stage -Fc --no-owner stage > backup.dump
    pg_restore --no-owner -d <other database url> backup.dump

`scripts/evidence/restore.cjs` does this, starts a separate working copy and replays published shows.
Must survive: show rows (score, model, parent), score and model rows, and journal rows with their keys and responses. Snapshots, current state, walls, policies and cache entries can be regenerated.
