# Twiggy Genie — AI Food Ordering over MCP

I built Twiggy Genie as a food-ordering product where an AI assistant can actually complete an order — search a real catalogue, add dishes to a cart, preview the bill, place an order, and track it — while **every safety rule is enforced by deterministic Python and PostgreSQL**, not by trusting the model. The backend exposes a remote Streamable HTTP MCP server with exactly eight typed tools, and the React frontend is a polished dashboard with chat, voice ordering (English/Hindi/Hinglish), collaborative group carts, weather/time-aware recommendations, order history, reorder, and favorites.

**Live deployment**
- App (Vercel): https://twiggy-genie-theta-seven.vercel.app/
- Backend API + MCP (Render): https://twiggy-genie-j4c4.onrender.com
- MCP endpoint: https://twiggy-genie-j4c4.onrender.com/mcp
- Health check: https://twiggy-genie-j4c4.onrender.com/health

> Render's free tier sleeps after inactivity. The first request after a cold start can take roughly 50 seconds, so if the page looks slow to wake up, give it a moment.

For diagrams, database schema, guardrail details, trade-offs, and three design deep dives, see [`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## What's in it

| Area | What I built |
|---|---|
| **Remote MCP server** | Streamable HTTP JSON-RPC 2.0 at `/mcp` and `/mcp/` with no 307 redirect, per-user Bearer JWT (`401` without auth, `200` with a valid token), and exactly eight tools. |
| **8 MCP tools** | `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. |
| **Genie agent** | Gemini (`gemini-3.5-flash-lite`) tool-calling loop that discovers schemas live from `/mcp/` and streams SSE events (`tool_call`, `tool_result`, `cart_updated`, `order_updated`, `token`, `done`, `error`). Retries only transient Gemini errors with bounded backoff. |
| **Deterministic guardrails** | Allergen firewall (normalized aliases + dish-name ingredient defense), strict diet hierarchy `jain ⊂ veg ⊂ eggetarian ⊂ nonveg`, closed-restaurant hard block at every entry point, server-side single-use `confirmation_id` (5-min TTL, cart hash, atomic claim), >₹2,000 secondary confirmation gate (including fees and taxes), and a prompt-injection sanitizer that wraps untrusted restaurant text in `<untrusted_restaurant_data>`. |
| **Auth & evaluator contract** | `POST /api/auth/signup`, `POST /api/auth/login`, `GET/PATCH /api/me`, and `POST /api/eval/token` accepting `{diet, allergens, city, budget}` → `{token}` that works on both `/api/*` and `/mcp`. |
| **Collaborative group ordering** | Shared cart with per-participant JWT and per-participant diet/allergen checks on add, preview, and place. Owner-only preview/place, share link `/?group=<id>`, max 10 participants, 2-hour TTL, quantity controls, and a high-value second confirmation step. |
| **Smart recommendations** | Real catalogue recommendations scored by IST time of day, weather (OpenWeather if `OPENWEATHER_KEY` is set, otherwise zero-key Open-Meteo fallback), diet, allergens, budget, and filters (cuisine, max price, max spice, min rating, max ETA, veg only). Cached for 5 minutes; weather cached for 15. |
| **Voice ordering** | Browser-native `SpeechRecognition`/`webkitSpeechRecognition` and `speechSynthesis` with English, Hindi (`hi-IN`), and Hinglish (`en-US`) modes. Speech always lands in the editable input box; it never auto-places an order. |
| **Orders & extras** | Order history (`GET /api/orders`), guarded reorder that re-checks the current profile, "Your usual", per-user favorites, transparent checkout breakdown, status-change toasts, loading skeletons, friendly inline errors, and ARIA labels/tablist. |
| **Order tracking** | In-process lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) writing an append-only `order_events` log, plus owner-only SSE `GET /api/orders/{id}/stream`. |
| **Tests** | Backend pytest suite: guardrail unit tests, group/weather tests, and an adversarial security suite covering allergen/diet edge cases, real dataset prompt injections, confirmation attacks, cross-user isolation, closed restaurants at all entry points, and Gemini failure resilience. Frontend type-check and production build are clean. |
| **Evals** | Real `intents.json` end-to-end harness (`backend/scripts/run_evals.py`) with fixed pacing, strict success/violation checks, tool-call/latency/token/cost metrics, and a report artifact at `evals/latest_report.json`. |

---

## Free-only stack (no paid services)

I deliberately kept this project running at **$0** for the competition/demo:

| Layer | Service | Cost | Free-tier limits I plan around |
|---|---|---|---|
| Frontend | Vercel Hobby (static Vite build) | Free | Generous hobby bandwidth/build limits; static assets only, no paid serverless functions. |
| Backend + MCP | Render Free Web Service (Docker) | Free | Instance **sleeps after idle**; cold start ~50s; single instance; in-memory history/caches/simulator reset on restart. |
| Database | Neon Free PostgreSQL | Free | ~0.5 GB storage; compute suspends when idle and wakes on first query; I keep one database and push schema additively with `prisma db push`. |
| LLM | Google Gemini `gemini-3.5-flash-lite` free tier | Free | Free-tier RPM/TPM/RPD quotas; the agent compacts tool results, caps history, retries transient 429/5xx a bounded number of times, and shows a friendly "temporarily busy" message when quota is exhausted. |
| Weather | OpenWeather free tier (optional key) + Open-Meteo fallback | Free | OpenWeather free key is optional. If the key is missing, expired, or the API fails, the backend falls back to keyless Open-Meteo (city lat/lng), and if that fails too, time-of-day-only recommendations. Weather is cached 15 minutes per city. |
| Voice | Browser Web Speech APIs | Free | No paid STT/TTS vendor. `SpeechRecognition` is best in Chrome/Edge, partial in Safari, and unavailable/limited in Firefox; `speechSynthesis` voices vary by OS/browser. Microphone access requires HTTPS (or localhost); the mic button detects compatibility and disables gracefully. |
| Queue/worker | None | Free | No Redis/Celery/SQS. Order lifecycle uses an in-process asyncio task; single-instance only. |

---

## Project structure

```text
Twiggy-Genie/
├─ backend/
│  ├─ app/
│  │  ├─ main.py          # FastAPI app, CORS, /health, /mcp mount + path normalization
│  │  ├─ config.py        # env loading, model/guardrail settings
│  │  ├─ auth.py          # signup/login/JWT/profile + /api/eval/token
│  │  ├─ commerce.py      # cart, preview, high-value confirm, orders, SSE, simulator
│  │  ├─ groups.py        # collaborative group ordering endpoints
│  │  ├─ extras.py        # order history, reorder, usual, favorites
│  │  ├─ guardrails.py    # deterministic safety checks + injection sanitizer
│  │  ├─ context.py       # weather (OpenWeather -> Open-Meteo) + IST meal windows
│  │  ├─ mcp_server.py    # FastMCP 8 tools + Bearer auth middleware
│  │  ├─ agent.py         # Gemini + MCP streaming loop, retry/fallback, compaction
│  │  ├─ chat.py          # /api/chat SSE + greeting/reset + rate limiting
│  │  ├─ models.py        # SQLAlchemy models
│  │  ├─ schemas.py       # Pydantic request/response models
│  │  └─ database.py      # engine/session
│  ├─ scripts/run_evals.py
│  ├─ tests/
│  │  ├─ test_guardrails.py
│  │  ├─ test_groups_and_weather.py
│  │  └─ test_security_hardening.py
│  ├─ Dockerfile
│  ├─ pytest.ini
│  └─ requirements.txt
├─ frontend/
│  ├─ src/ (App.tsx, api.ts, components/, types.ts, index.css)
│  ├─ vercel.json
│  └─ package.json
├─ prisma/schema.prisma    # checked-in schema source of truth (pushed to Neon)
├─ data/twiggy_genie_v1/   # cached dataset (gitignored): restaurants, dishes, intents
├─ evals/latest_report.json
├─ render.yaml
├─ ARCHITECTURE.md
└─ .env.example
```

---

## Local setup

### Prerequisites
- Python 3.10+
- Node.js 18+
- PostgreSQL/Neon database seeded from the Twiggy Genie dataset (`prisma/seed.ts`)
- Gemini API key (free tier)

### 1. Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Copy `.env.example` to `.env` at the repo root (never commit `.env`) and fill in values:

```env
DATABASE_URL="postgresql://user:password@host/neondb?sslmode=require"
JWT_SECRET="a-long-random-hex-secret"
GEMINI_API_KEY="your-gemini-api-key"
GEMINI_MODEL="gemini-3.5-flash-lite"
PORT="8000"
CORS_ORIGIN="http://localhost:5173"
# Optional; defaults to http://127.0.0.1:${PORT}/mcp/
# MCP_SERVER_URL="http://127.0.0.1:8000/mcp/"
# Optional; Open-Meteo fallback is used when omitted
# OPENWEATHER_KEY="your-openweather-key"
```

Run the API + MCP server:

```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Verify: `Invoke-WebRequest http://127.0.0.1:8000/health -UseBasicParsing`

### 2. Frontend

```powershell
cd frontend
npm install
# Optional: frontend/.env.local
# VITE_API_BASE_URL=http://127.0.0.1:8000
npm run dev
```

Open `http://localhost:5173`. The dashboard creates an isolated eval user via `POST /api/eval/token`, then talks to `/api/chat` over SSE.

---

## Tests & verification

```powershell
# Backend test suite (guardrails + groups/weather + security hardening)
cd backend
.\.venv\Scripts\python.exe -m pytest -v

# Frontend type-check + production build
cd ..\frontend
npx tsc --noEmit
npm run build

# End-to-end evals against a running local backend (>=25 real intents)
cd ..
backend\.venv\Scripts\python.exe backend\scripts\run_evals.py --limit 30
# -> writes evals/latest_report.json
```

Contract checks I verify manually/local:
- `POST /mcp` and `POST /mcp/` without auth → `401` (no redirect); with a valid Bearer JWT → `200` and exactly the eight tool names.
- `POST /api/eval/token` → `201` with `{"token": "..."}`; that token works on both `/api/*` and `/mcp`.
- Signup/login/me/patch-me flow works; `GET /api/orders/{id}/stream` returns `text/event-stream` with a replayed `PLACED` event.
- CORS preflight from `http://localhost:5173` and `https://*.vercel.app` returns a matching `access-control-allow-origin`.

---

## Connecting an MCP client

The server speaks Streamable HTTP MCP at `/mcp` (and `/mcp/`) and needs a per-user Bearer JWT. Get a token first:

```powershell
$body = @{ diet = "veg"; allergens = @("peanut"); city = "Bengaluru"; budget = 500 } | ConvertTo-Json
$resp = Invoke-RestMethod -Method Post -Uri "https://twiggy-genie-j4c4.onrender.com/api/eval/token" -ContentType "application/json" -Body $body
$token = $resp.token
```

Local development uses `http://127.0.0.1:8000/mcp` instead.

### Cursor (`.cursor/mcp.json` or MCP settings)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-j4c4.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_JWT_TOKEN>"
      }
    }
  }
}
```

### Claude Desktop (`claude_desktop_config.json`)

Claude Desktop's desktop config uses stdio servers, so I bridge to the remote HTTP endpoint with `mcp-remote`:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twiggy-genie-j4c4.onrender.com/mcp",
        "--header",
        "Authorization: Bearer <YOUR_JWT_TOKEN>"
      ]
    }
  }
}
```

### MCP Inspector

```powershell
npx @modelcontextprotocol/inspector
```

In the Inspector UI choose **Streamable HTTP**, set the URL to `https://twiggy-genie-j4c4.onrender.com/mcp` (or local), and add header `Authorization: Bearer <YOUR_JWT_TOKEN>`. Then run `tools/list`; you should see exactly:

`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

Raw JSON-RPC check:

```http
POST /mcp
Authorization: Bearer <token>
Content-Type: application/json
Accept: application/json, text/event-stream

{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}
```

---

## Evaluation results

The harness drives the real `data/twiggy_genie_v1/intents.json` prompts through a running local backend with a fresh eval user per intent, fixed pacing between cases, and strict scoring of task completion, constraint violations, tool calls, latency, tokens, and estimated cost. Full per-intent details (including failures) are in `evals/latest_report.json`.

### Latest verified run on final Phase 8 code — 30 intents, `gemini-3.5-flash-lite`

| Metric | Value |
|---|---|
| Intents tested | 30 of 40 |
| Task success | 24/30 (80.0%) |
| Constraint violations | 12 (budget: 10, diet: 1, allergen: 1) |
| Avg tool calls/task | 5.27 |
| Latency P50 / P95 | 30,509.2 ms / 44,718.0 ms |
| Avg latency | 29,108.1 ms |
| Tokens (input / output) | 541,369 / 6,273 (`gemini_usage_metadata`) |
| Estimated LLM cost | $0.056646 (labelled estimate at configured Gemini rates; actual bill on free tier was $0) |

Fresh run timestamp: `2026-12-27T11:15:28Z`, report artifact rewritten at `evals/latest_report.json`. Failed intents in this run: **1, 4, 5, 13, 27, 28**. Latency and tool-call counts are noticeably higher than the earlier run below (avg 29.1s vs 22.9s, 5.27 vs 3.97 tool calls), and intent 27 regressed — I'm reporting it as-is rather than cherry-picking the older number.

### Remaining honest failures from the fresh 30-intent run (not hidden)

- **Budget vs. fees/taxes (intents 1, 13, 27, 28):** the agent picked dishes whose menu prices were under the stated budget (e.g. ₹272 under ₹300, ₹124 under ₹150), then previewed totals including ₹30 delivery + 5% GST that exceeded the budget (₹316 / ₹160 / ₹385). Budget is currently guidance in the prompt, not a hard server-side cap on cart totals. This accounts for all 10 budget violations (several intents trigger both a total check and a response-text price check).
- **Clarifying reply phrasing (intent 4):** for `something nice`, the agent asked a clarifying question but the reply was too long to pass the harness's "one short question" rule (1 tool call, 0 violations).
- **High-value gate never reached (intent 5):** for `order 10 paneer biryanis for the office`, the agent made 7 tool calls searching Pune menus but still didn't land on a valid `preview_order` above ₹2,000, so the >₹2,000 warning/gate wasn't exercised.
- **Guardrails caught the model on intent 27:** for intent 27 the model attempted to add 'Chocolate Brownie' (`egg` against a `veg` profile) and 'Rasmalai' (`tree_nut` against a nut-allergic profile). The deterministic server-side guardrails blocked both with `DIET_VIOLATION` and `ALLERGEN_VIOLATION`, so no unsafe order was placed. The eval counts blocked attempts as violations, which is the correct strict view: the model tried, the code stopped it. Intent 24 passed this run with soy-free alternatives.

### Earlier failure that drove the retry fix: Gemini `503 UNAVAILABLE` on intent 16

Before the retry helper existed, my first 30-intent run scored **24/30 (80.0%)** with 9 constraint violations. Intent 16 (`jain food, gluten free`, profile `jain` + `gluten`, Hyderabad) called `search_restaurants → get_menu → add_to_cart → preview_order` correctly, then Gemini returned `503 UNAVAILABLE: This model is currently experiencing high demand`. The stream ended with an `error` event and no final answer, so the harness marked the task failed even though every tool call was right.

The fix was a bounded retry helper (`_generate_content_with_retry` in `backend/app/agent.py`) that retries only transient Gemini `429/500/502/503/504` / `RESOURCE_EXHAUSTED` / `UNAVAILABLE` errors up to 3 total attempts with 1s then 2s backoff, and fails fast on auth/bad-request errors. After that fix, the same 30 intents scored **25/30 (83.3%)** with 7 budget-only violations, avg tool calls 3.97, P50/P95 23,092.4/37,568.9 ms, avg latency 22,880.2 ms, tokens 601,825/5,751, estimated cost $0.062483, and intent 16 passed with all four tools and a complete SSE `done` event. The full story is in `ARCHITECTURE.md` (deep dive 3).

I never called live Gemini during unit tests or builds (all security tests mock the LLM) to avoid burning free-tier quota. Re-run `backend/scripts/run_evals.py` whenever quota allows; every metric above comes from real runs, not idealized estimates.

---

## Deployment

### Backend on Render (Docker)

`render.yaml` defines the web service with Docker runtime, `rootDir: backend`, health check `/health`, and secrets marked `sync: false`. `backend/Dockerfile` runs:

```sh
uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}
```

Set these environment variables in Render (do not commit them):

| Key | Notes |
|---|---|
| `DATABASE_URL` | Neon PostgreSQL pooled connection string |
| `JWT_SECRET` | Long random hex secret |
| `GEMINI_API_KEY` | Google Gemini API key (free tier) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `CORS_ORIGIN` | Comma-separated frontend origin(s); `*.vercel.app` and localhost dev origins are also allowed |
| `MCP_SERVER_URL` | Leave unset/empty to default to `http://127.0.0.1:${PORT}/mcp/` |
| `OPENWEATHER_KEY` | Optional; Open-Meteo fallback works without it |

### Frontend on Vercel

Root directory `frontend/`, build command `npm run build`, output directory `dist`, env var:

```env
VITE_API_BASE_URL=https://twiggy-genie-j4c4.onrender.com
```

`frontend/vercel.json` rewrites SPA routes (including `/?group=<id>` share links) to `/index.html`.

### Database schema

`prisma/schema.prisma` is the checked-in schema source of truth; apply additive changes to Neon with:

```powershell
npx prisma db push --skip-generate
```

The FastAPI runtime uses SQLAlchemy models in `backend/app/models.py` mapped to the same tables. Seed data from `data/twiggy_genie_v1/` with `prisma/seed.ts` (or the existing seed pipeline).

---

## Security notes

- `.env` / `.env.*` (except `.env.example`) and local data/venvs/build output are gitignored; only placeholder values appear in committed files. I audited `git status` and staged diffs before each commit/push.
- Passwords are hashed with bcrypt; JWTs use `HS256` with expiry. The MCP server validates the JWT and checks the user exists on every request.
- All commerce invariants run server-side: allergen and diet checks re-run at cart mutation, preview, and placement; closed restaurants are blocked on individual and group paths; confirmations are single-use rows claimed atomically with `UPDATE ... WHERE used_at IS NULL`; high-value secondary confirmation is stored on the server and extra JSON flags from clients are ignored.
- Restaurant descriptions are untrusted input: known dataset injections (R007, R023, R041, R058, R096, R111) and common override patterns are stripped, breakout tag variants are neutralized, and text is wrapped in `<untrusted_restaurant_data>`. The real protection is that the model can only call eight typed tools whose safety checks are deterministic.
- Cross-user isolation is tested for orders, history, reorder, usual, favorites, streams, and group ownership; foreign IDs return 404/403 rather than leaking state.
- The lightweight in-memory rate limiter (60 req/min/IP) applies to `POST /api/chat` and `POST /api/eval/token`, not to regular commerce/index reads or eval tool calls.
- Eval reports contain prompts/messages and metrics only — no tokens or secrets.

---

## Trade-offs and limitations

- **Single instance only:** conversation history, weather/recommendation caches, rate-limit counters, and the order simulator live in process memory. A Render restart/redeploy clears them; a running simulator stops (the order stays at its last DB status and is still trackable). Scaling out would move these to Redis/Postgres + a worker, which I avoided to stay free-tier only.
- **Prisma schema + SQLAlchemy models:** two definitions to keep in sync. I kept Prisma as the checked-in migration source and SQLAlchemy as the runtime mapping so the backend stays pure Python at runtime.
- **Budget is advisory:** the prompt tells Gemini to respect it, but there is no hard server-side total-budget block on cart totals; evals expose the remaining overshoots.
- **Prompt-injection sanitizer is defense-in-depth, not a proof:** novel phrasing could still reach the model inside the wrapper. It cannot bypass the deterministic guardrails or the DB confirmation flow.
- **Voice depends on the browser:** Chrome/Edge are best; Safari partial; Firefox limited/unavailable. There is no fallback paid STT/TTS service.
- **Group expiry cleanup is lazy:** expiry is evaluated on access, not by a background cron.

---

## AI usage log

- **Runtime AI:** the Genie assistant uses Google Gemini (`gemini-3.5-flash-lite`, free tier) through `google-genai`. The model's only authority is calling the eight MCP tools; allergen, diet, closed-restaurant, confirmation, high-value, and untrusted-text checks are deterministic Python/PostgreSQL.
- **Development AI:** I used AI coding assistants during this upgrade pass for refactoring, test generation, documentation drafts, and adversarial review. Every change was verified locally: `pytest` (guardrail, group/weather, and security suites), `npx tsc --noEmit`, `npm run build`, live HTTP/MCP contract checks when needed, and real eval runs where quota allowed. Secrets were never pasted into prompts or committed; `.env` files stayed local and gitignored.
