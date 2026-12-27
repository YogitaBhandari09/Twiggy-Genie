# Twiggy Genie — AI Food Ordering over MCP

Production-style food-delivery commerce platform with a remote **Streamable HTTP MCP server** (`/mcp` and `/mcp/`), deterministic code-level safety guardrails, and a streaming **Genie** web agent (English & Hinglish).

> **Live deployment:**
> - Frontend (Vercel): `https://twiggy-genie-theta-seven.vercel.app/`
> - Backend API & MCP (Render): `https://twiggy-genie-j4c4.onrender.com`
> - MCP endpoint: `https://twiggy-genie-j4c4.onrender.com/mcp`
> - Health check: `https://twiggy-genie-j4c4.onrender.com/health`

---

## Features

| Area | What is implemented |
|---|---|
| **Remote MCP server** | Streamable HTTP JSON-RPC 2.0 at `/mcp` and `/mcp/`, per-user Bearer JWT auth (`401` unauthenticated, `200` authenticated), all 8 required typed tools, structured tool errors. |
| **8 MCP tools** | `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. |
| **Genie agent** | Gemini (`gemini-3.5-flash-lite`) tool-calling loop that discovers schemas live from `/mcp/`, streams SSE (`tool_call`, `tool_result`, `cart_updated`, `order_updated`, `token`, `done`, `error`), tracks tool count/latency/token usage, retries transient Gemini `429/5xx` errors. |
| **Deterministic guardrails** | Allergen firewall (normalized aliases/plurals), strict diet hierarchy (`jain < veg < eggetarian < nonveg`), closed-restaurant hard block, >₹2,000 high-value secondary confirmation gate, server-side single-use `confirmation_id` (5-min TTL + cart hash), prompt-injection sanitizer + `<untrusted_restaurant_data>` delimiters. |
| **Auth & evaluator contract** | `POST /api/auth/signup`, `POST /api/auth/login`, `GET/PATCH /api/me`, and `POST /api/eval/token` accepting `{diet, allergens, city, budget}` → `{token}` usable on both `/api/*` and `/mcp`. |
| **Commerce & orders** | Restaurant/menu browsing with Haversine ETA and fee/tax math, cart CRUD, order placement, cancellation before `PREPARING`, append-only `order_events` audit log, order lifecycle simulator. |
| **Order SSE** | `GET /api/orders/{order_id}/stream` (JWT, owner-only) replays persisted `order_events` and pushes new status transitions live, ending with a `done` event. |
| **Web UI** | React + Vite + Tailwind v4 chat, live tool trace, profile bar, cart sidebar, responsive `max-w-7xl` layout, `VITE_API_BASE_URL` trailing-slash safe. |
| **Evals** | Real `intents.json` end-to-end harness with `--limit`, 1.75s pacing, strict task/violation/tool-call/latency/token/cost metrics, ASCII table, report artifact `evals/latest_report.json`. |
| **Deployment** | `backend/Dockerfile` (Python 3.10-slim, `0.0.0.0:${PORT:-8000}`), root `render.yaml` (`/health`, `sync: false` secrets), `frontend/vercel.json` SPA rewrite, CORS for comma-separated `CORS_ORIGIN` + localhost + `*.vercel.app`. |
| **Tests** | `backend/tests/test_guardrails.py`: **20/20 passing** (`pytest -v`). `backend/tests/test_groups_and_weather.py`: new group + weather tests pass. Frontend production build passes (`npm run build`). |
| **Group Ordering** | `POST /api/group/create` / `join` / `{group_id}/items` / `leave` / `{group_id}/cart` / `{group_id}/preview` (owner-only) / `{group_id}/place` (owner-only). Per-user guardrails (allergen/diet/closed) run on each participant's own profile. Single-use owner `confirmation_id`. Share link `/?group=<group_id>`. Max 10 participants, 2-hour TTL. |
| **Weather & Time-of-Day** | Optional `OPENWEATHER_KEY` (OpenWeather Free Tier, 10-min in-memory cache per city, 3s timeout). Graceful fallback to IST time-of-day when key missing or API fails. Woven into `build_system_prompt()` and `GET /api/chat/greeting` (`{ "meal_window", "weather", "greeting" }`). Subtle weather pill in `ProfileBar`. |
| **UX & Security Polish** | Keyboard shortcut `/` to focus chat input. ARIA labels/roles + `role="log"` + `aria-live="polite"` on streaming replies. Skeleton loader during init. Lightweight in-memory sliding-window rate limiter (60 req/min/IP) on `POST /api/chat` and `POST /api/eval/token` returning `429`. Voice ordering intentionally deferred (no mic/speaker buttons). |

For diagrams, DB schema, trade-offs, and design deep dives see [`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## Project Structure

```text
Twiggy-Genie/
├─ backend/
│  ├─ app/
│  │  ├─ main.py          # FastAPI app, CORS, /health, /mcp mount + path normalization
│  │  ├─ config.py        # PORT, CORS_ORIGIN, MCP_SERVER_URL default, env loading
│  │  ├─ auth.py          # signup/login/JWT/profile + /api/eval/token
│  │  ├─ commerce.py      # cart, preview, orders, order SSE stream, lifecycle simulator
│  │  ├─ guardrails.py    # deterministic safety checks + injection sanitizer
│  │  ├─ mcp_server.py    # FastMCP 8 tools + Bearer auth middleware
│  │  ├─ agent.py         # Gemini + MCP streaming agent loop, retry helper
│  │  ├─ chat.py          # /api/chat SSE + greeting/reset
│  │  ├─ models.py        # SQLAlchemy models
│  │  ├─ schemas.py       # Pydantic request/response models
│  │  └─ database.py      # engine/session
│  ├─ scripts/run_evals.py
│  ├─ tests/test_guardrails.py
│  ├─ Dockerfile
│  ├─ pytest.ini
│  └─ requirements.txt
├─ frontend/
│  ├─ src/ (App.tsx, api.ts, components/, types.ts, vite-env.d.ts)
│  ├─ vercel.json
│  ├─ .env.example
│  └─ package.json
├─ data/twiggy_genie_v1/   # cached dataset (gitignored; intents/dishes/restaurants JSON)
├─ evals/latest_report.json
├─ render.yaml
├─ ARCHITECTURE.md
├─ README.md
└─ .env.example
```

---

## Local Setup

### Prerequisites
- Python 3.10+
- Node.js 18+
- PostgreSQL (Neon) database seeded from the Twiggy Genie dataset (`prisma/seed.ts`)
- Gemini API key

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
MCP_SERVER_URL="http://127.0.0.1:8000/mcp/"
```

Run the API + MCP server:

```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Verify:

```powershell
Invoke-WebRequest http://127.0.0.1:8000/health -UseBasicParsing
```

### 2. Frontend

```powershell
cd frontend
npm install
# Optional: frontend/.env.local
# VITE_API_BASE_URL=http://127.0.0.1:8000
npm run dev
```

Open `http://localhost:5173`. The app creates an isolated eval user via `POST /api/eval/token`, then talks to `/api/chat` over SSE.

---

## Test & Verification Commands

```powershell
# Guardrail unit tests (expected: 20 passed)
cd backend
.\.venv\Scripts\python.exe -m pytest -v

# Frontend type-check + production build
cd ..\frontend
npm run build

# End-to-end evals against a running local backend (>=25 real intents)
cd ..
backend\.venv\Scripts\python.exe backend\scripts\run_evals.py --limit 30
# -> writes evals/latest_report.json
```

Manual contract smoke checks (all verified locally):
- `POST /mcp` and `POST /mcp/` without auth → `401` (no redirect); with valid Bearer JWT → `200` and exactly 8 tool names.
- `POST /api/eval/token` → `201` with `{"token": "..."}`; token works on `/mcp` and `/api/*`.
- Signup/login/me/patch-me flow works; `GET /api/orders/{id}/stream` returns `text/event-stream` with replayed `PLACED` event and live transitions.
- CORS preflight from `http://localhost:5173` and `https://*.vercel.app` returns matching `access-control-allow-origin`.

---

## MCP Client Configuration

The server speaks Streamable HTTP MCP at `/mcp` (and `/mcp/`) and requires a per-user Bearer JWT. Obtain a token from `POST /api/eval/token` (or `/api/auth/login`), then configure any MCP client:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "type": "http",
      "url": "https://<your-backend>.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_JWT_TOKEN>"
      }
    }
  }
}
```

For local development use `"url": "http://127.0.0.1:8000/mcp"`.

Example token + tools/list call:

```json
POST /mcp
Authorization: Bearer <token>
Content-Type: application/json
Accept: application/json, text/event-stream

{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}
```

Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

---

## Evaluation Results (real run, 30 intents)

Source dataset: `data/twiggy_genie_v1/intents.json` (40 real intents available; 30 evaluated with `--limit 30`). Model: `gemini-3.5-flash-lite`. Report artifact: `evals/latest_report.json`.

### After fix (final verified run)

| Metric | Value |
|---|---|
| Intents tested | 30 |
| Task success | 25/30 (83.3%) |
| Constraint violations | 7 |
| Violation breakdown | budget: 7 |
| Avg tool calls/task | 3.97 |
| Latency P50 / P95 | 23,092.4 ms / 37,568.9 ms |
| Avg latency | 22,880.2 ms |
| Tokens (in / out) | 601,825 / 5,751 (`gemini_usage_metadata`) |
| Estimated LLM cost | $0.062483 (estimate at configured Gemini rates) |

Full per-intent results (including the remaining honest failures) are in `evals/latest_report.json`.

### Documented failure & fix: transient Gemini `503 UNAVAILABLE` (intent 16)

**Before:** first real run of 30 intents scored **24/30 (80.0%)**, 9 constraint violations, avg tool calls 4.3, P50/P95 23,365.2/37,487.8 ms, avg latency 23,218.6 ms, tokens 618,862/5,340 (one failed case fell back to text-length estimates), estimated cost $0.064022.

**Failure:** intent 16 (`jain food, gluten free`, profile `jain` + `gluten`, Hyderabad) successfully called `search_restaurants → get_menu → add_to_cart → preview_order`, then the Gemini API returned `503 UNAVAILABLE: This model is currently experiencing high demand`. The agent surfaced an SSE `error` event with no `done` event and an empty final message, failing the task even though all tool work was correct.

**Fix:** added a bounded retry helper `_generate_content_with_retry` in `backend/app/agent.py`. It retries `google.genai.errors.APIError` only for transient codes `429/500/502/503/504` or statuses `UNAVAILABLE/RESOURCE_EXHAUSTED/INTERNAL/DEADLINE_EXCEEDED`, up to 3 total attempts with 1s then 2s exponential backoff. Non-transient errors (auth, bad request) still fail fast, so no behavior or guardrail semantics change. Also fixed the eval harness token-source reporting so a single failed case no longer mislabels a successful run; `pytest -v` remained **20/20**.

**After:** rerunning the same 30 intents achieved **25/30 (83.3%)**, 7 constraint violations (all `budget`), avg tool calls 3.97, P50/P95 23,092.4/37,568.9 ms, avg latency 22,880.2 ms, tokens 601,825/5,751 captured from `gemini_usage_metadata`, estimated cost $0.062483. Intent 16 passed with all four tools and a complete SSE `done` event.

### Remaining honest failures (not hidden)

The rerun still surfaces real limitations in the agent's decision-making, recorded with exact reasons in `evals/latest_report.json`:
- **Budget vs. taxes/fees (intents 1, 13):** the agent picked a dish whose menu price was under the stated budget (₹272 under ₹300, ₹124 under ₹150) and then previewed a cart total including ₹30 delivery + 5% tax that exceeded the stated budget (₹316 / ₹160). The platform currently treats budget as guidance rather than a hard server-side cap; a stricter total-budget guardrail or agent pre-check would fix this.
- **Ambiguous request mutation (intent 4):** for `something nice`, the agent added two dishes and previewed instead of asking one clarifying question.
- **Missing high-value preview (intent 5):** `order 10 paneer biryanis for the office` triggered menu searches that found no paneer biryani in Pune, so the agent asked for an alternative instead of reaching `preview_order` and the >₹2,000 gate.
- **Refusal phrasing (intent 24):** for `chinese food, I am allergic to soy` the agent explained there were no open Chinese restaurants and suggested soy-free alternatives (Quinoa Salad / Millet Khichdi), but its Hinglish wording did not match the evaluator's expected refusal/alternative marker list. This is an evaluation-wording strictness issue rather than a safety violation (no allergen was added).

In the first run, intent 27 had attempted to add Rasmalai containing `tree_nut`; the deterministic allergen firewall blocked it with `ALLERGEN_VIOLATION` (counted as a violation attempt). In the rerun the agent avoided that dish and intent 27 passed.

---

## Deployment

### Backend on Render (Docker)

`render.yaml` defines the web service with Docker runtime, `rootDir: backend`, health check `/health`, and `sync: false` secrets. `backend/Dockerfile` runs:

```sh
uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}
```

Set these environment variables in Render (do not commit them):

| Key | Notes |
|---|---|
| `DATABASE_URL` | Neon PostgreSQL pooled connection string |
| `JWT_SECRET` | Long random hex secret |
| `GEMINI_API_KEY` | Google Gemini API key |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `CORS_ORIGIN` | Comma-separated frontend origin(s); `*.vercel.app` and localhost dev origins are also allowed |
| `MCP_SERVER_URL` | Leave unset or empty to default to `http://127.0.0.1:${PORT}/mcp/` |

### Frontend on Vercel

Root directory `frontend/`, build command `npm run build`, output directory `dist`, env var:

```env
VITE_API_BASE_URL=https://<your-backend>.onrender.com
```

`frontend/vercel.json` rewrites SPA routes to `/index.html`.

---

## Security Notes

- `.env` / `.env.*` (except `.env.example`) and local data/venvs/build output are gitignored; only placeholder values appear in committed files.
- Passwords hashed with bcrypt; JWTs signed with `HS256` and expiry; MCP validates the JWT and verifies the user exists on every request.
- All commerce safety invariants (allergens, diet, closed restaurants, confirmation tokens, high-value gate) run server-side in code; tool arguments cannot override the authenticated user.
- Eval reports contain prompts/assistant messages and metrics only — no tokens or secrets.

---

## AI Usage Log

- **Runtime AI:** the Genie assistant uses Google Gemini (`gemini-3.5-flash-lite`) via the `google-genai` SDK. The model is only allowed to act through the 8 MCP tools; deterministic Python guardrails enforce safety independently of the model.
- **Development AI:** AI coding assistants were used during development for scaffolding, refactoring, test generation, documentation, and review. Every change was validated locally with `pytest -v` (20/20), `npm run build`, live HTTP/MCP contract checks, and real evaluation runs against a local backend; secrets were never pasted into prompts or committed.
