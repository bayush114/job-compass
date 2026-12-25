# Job Compass

[![CI](https://github.com/bayush114/New_Chat_Repo/actions/workflows/ci.yml/badge.svg)](https://github.com/bayush114/New_Chat_Repo/actions/workflows/ci.yml)

A single-user job tracker that imports public listings, explains why a role ranks highly and keeps interview prep and follow-ups alongside each application. You decide when to apply. The app never sends applications or messages.

![Inbox with three fictional opportunities and a scheduled follow-up](docs/screenshot.jpg)

## Try it with fictional data

Install Node 24 and npm, clone this repository and run the following commands from its root.

```sh
npm ci
npm run dev
```

Open the loopback URL printed by Vite and choose **Explore fictional examples** in an empty inbox. Try **Focus**, move a role to Interview, then change a fit weight in **Settings**. Refresh to see the saved result. This mode stores records only in this browser and origin. Export JSON before clearing site data.

## Run the full application

### SQLite

Use Python 3.12 or 3.13 and Node 24. The following commands use a POSIX shell.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
npm ci
npm run build
export APP_TOKEN="$(python -c 'import secrets; print(secrets.token_hex(32))')"
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Before starting Uvicorn, copy the generated token locally if you want to connect the UI. On macOS, use `printf %s "$APP_TOKEN" | pbcopy`. Keep the same value across restarts to reuse an existing session. SQLite defaults to `jobs.db` in the current directory. The API refuses to start without a token.

### Docker Compose with PostgreSQL 17

Use Docker Compose v2 with `--wait` and OpenSSL. Generate a private local configuration once. Keep it with the database volume and never commit it.

```sh
(umask 077; set -C; printf 'APP_TOKEN=%s\nPOSTGRES_PASSWORD=%s\n' \
  "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env)
docker compose up --build --wait
```

The sample [.env.example](.env.example) lists the supported Compose variables. PostgreSQL persists in the `jobs-data` volume. Use `docker compose down` to stop the stack while retaining it. The app binds to loopback. Use a private machine and a trusted browser. There is one shared bearer credential and no user management.

For either backend, open [localhost:8000](http://127.0.0.1:8000), choose **Settings**, enter the APP_TOKEN and connect. The tab remembers it in session storage. **Disconnect** returns to that origin's browser records. Connecting never transfers local records. JSON import merges into browser storage only. CSV export escapes spreadsheet formula prefixes. Treat all exports as sensitive.

## How a board import works

In **Sources**, select a provider and enter its board slug, such as the company name in a hosted board URL. Only slugs containing letters, digits, underscores or hyphens are accepted. The API chooses the host and rejects redirects.

| Feed | Fetch strategy | Posting identity |
| --- | --- | --- |
| [Greenhouse](https://developers.greenhouse.io/job-board.html) | Public board with descriptions | Job ID |
| [Lever](https://github.com/lever/postings-api) | Global endpoint, pages of 100, at most 50 pages | Posting ID |
| [Ashby](https://developers.ashbyhq.com/docs/public-job-posting-api) | Public board, listed roles only | Final path component of job URL |

The server validates the batch before writing. Each page gets up to three attempts for transport failures, rate limits and selected server errors. Provider, board and posting identity form the unique key. Repeat imports refresh the observation time without changing notes, stage, saved description or version. A failed page rolls back the batch. Missing listings never automatically close an application.

**Ranking** starts at zero. Backend terms add 30, engineering titles and preferred locations each add 15, and an entered USD ceiling of at least $180,000 adds 25. Senior titles deduct 40, mentions of more than three years deduct 20 and clearance language deducts 50. The display clamps scores to 0–100. You can adjust weights per browser and filter the inbox by minimum score. The API stores the default score. Salary, eligibility and current availability require manual review.

## Architecture

```mermaid
flowchart LR
  UI[React + TypeScript] -->|browser mode| Local[(localStorage)]
  UI -->|same origin + bearer token| API[FastAPI]
  Worker[Optional radar worker] -->|scheduled scan| API
  API -->|fixed hosts| Boards[Greenhouse / Lever / Ashby]
  API -->|optional discovery| Search[Public search index]
  API --> ORM[SQLAlchemy + Alembic]
  ORM --> DB[(SQLite or PostgreSQL)]
```

```mermaid
erDiagram
  JOBS {
    string id PK
    string dedup UK
    text payload "fields, stage history, rank, optional evidence"
    int version "compare and swap on edit"
    string last_seen_at "nullable UTC observation"
  }
  RUNS {
    string id PK
    text payload "board, status, timestamps, attempts and counts"
  }
```

Runs are independent summaries. They contain no job payloads. On edit the database matches both ID and version, returning HTTP 409 for a stale update or duplicate key. Reload before reconciling a conflict. Startup runs forward migrations and adopts the original two-table schema. Back up the database before an upgrade and start one API process during migration. See [interactive API docs](http://127.0.0.1:8000/docs) when running locally.

## Optional recruiter radar

Paste a public LinkedIn hiring post URL and text to save evidence, or scan a public search index. Activity IDs provide approximate publication times. Scans filter for recent hiring signals and keep partial failures visible. Free Bing RSS can return zero items even when openings exist. Verify the original post yourself. There is no signed-in scraping, outreach or notification delivery.

`docker compose --profile radar up --build -d` starts one worker that calls the private API every six hours. Without Docker, export the same APP_TOKEN and set `RADAR_API_ORIGIN=http://127.0.0.1:8000` before running `python -m backend.radar_worker`. Leave BRAVE_SEARCH_API_KEY unset unless you intend to use a potentially billable third-party service.

## Reproduce the checks

With the Python virtual environment active, run the following from a clean checkout.

```sh
python -m pip install -r requirements.txt
python -m pytest -q
npm ci
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Playwright starts a temporary SQLite server on port 18734. Use `PW_CHANNEL=chrome` to exercise installed Chrome or `CAPTURE_DEMO=1` to regenerate the screenshot. CI also runs the API suite against temporary schemas in a disposable PostgreSQL instance and verifies a saved job after restarting the Compose app. To repeat database tests outside Docker, set TEST_POSTGRES_URL to a dedicated test database using the `postgresql+psycopg` driver. Refresh the Python lock with `uv pip compile --universal --python-version 3.12 --no-header requirements.in -o requirements.txt`.

## Scope and tradeoffs

Designed for personal workloads. Lists and run summaries are sorted in memory. Imports run synchronously and hold the normalized batch in memory. A process interruption can leave a run marked running. The last observation indicates when a feed included a role, without guaranteeing it is open. Search coverage, live provider behavior and long-running schedules are outside deterministic CI. There is no automatic synchronization between the browser and server datasets.
