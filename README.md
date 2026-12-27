# Twiggy Genie — AI Food Ordering over MCP

I built Twiggy Genie so an AI assistant can take a real food order end to end — find restaurants, build a cart, show the bill, place the order, and track it — without ever being trusted to enforce safety on its own. Every allergen, diet, open/closed, and confirmation rule lives in deterministic Python and PostgreSQL. Gemini only gets to call eight typed MCP tools.

**Live URLs**
- Frontend (Vercel): https://twiggy-genie-theta-seven.vercel.app/
- Backend API + MCP (Render): https://twiggy-genie-j4c4.onrender.com
- MCP endpoint: https://twiggy-genie-j4c4.onrender.com/mcp (also `/mcp/`, no 307 redirect)
- Health check: https://twiggy-genie-j4c4.onrender.com/health

### Which commit is deployed where

I deploy both sides straight from `main`, so they can be on different commits when a pass is frontend-only:

- **Vercel (frontend)** auto-deploys the latest `main` commit — currently `9c7c4bf` (and this polish commit on push).
- **Render (backend + `/mcp`)** is running backend code from `11180cf` (`Tighten agent selection, language matching, yes/no confirmation, and menu compaction`). No backend files changed in `9c7c4bf` or this pass, so Render's served backend matches `11180cf`.

That matters for reading `evals/latest_report.json` below: the `24/30` run was captured **before** `11180cf`, and I intentionally did not burn free-tier Gemini quota on another full 30-intent rerun.

---

## 1. High-level system architecture

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        B["Browser<br/>Text input / Mic + SpeechSynthesis"]
        X["External MCP Clients<br/>Claude Desktop, Cursor, MCP Inspector"]
    end

    subgraph Vercel["Vercel (free static)"]
        UI["React + Vite dashboard<br/>chat, recommendations, cart, groups, Orders"]
    end

    subgraph Render["Render (free Docker)"]
        API["FastAPI backend<br/>/api/* + /api/chat SSE"]
        AG["Genie agent loop<br/>Gemini tool calling + tool compaction"]
        MCP["/mcp and /mcp/<br/>8 typed tools, Bearer JWT"]
        GUARD["Deterministic guardrails<br/>diet, allergen, closed, confirmation"]
        COMM["Commerce service<br/>cart, preview, place, groups, simulator"]
    end

    subgraph Free["Free data and AI"]
        DB[("Neon PostgreSQL")]
        W["OpenWeather optional key<br/>Open-Meteo no-key fallback"]
        G["Gemini<br/>gemini-3.5-flash-lite (free tier)"]
    end

    B -->|"HTTPS"| UI
    X -->|"Streamable HTTP MCP"| MCP
    UI -->|"Bearer JWT"| API
    API --> AG
    AG -->|"tools/list + tools/call"| MCP
    AG --> G
    API --> W
    MCP --> GUARD
    GUARD --> COMM
    COMM --> DB
    API --> DB
```

The backend process serves both REST and MCP. The Genie loop calls `/mcp/` over loopback HTTP with the **same user's Bearer JWT**, so the UI, the eval harness, and any external MCP client all pass through the identical auth and tool boundary.

---

## 2. Authenticated MCP ordering & confirmation sequence

```mermaid
sequenceDiagram
    autonumber
    participant U as User / MCP Client
    participant A as Genie / MCP Client
    participant M as POST /mcp
    participant G as Guardrails
    participant DB as Neon PostgreSQL
    participant S as Background Lifecycle Simulator
    participant E as Order SSE stream

    U->>A: "Add a veg dosa, then place it"
    A->>M: tools/call add_to_cart (Bearer JWT)
    M->>G: check diet, allergens, restaurant open
    G-->>M: pass or structured 400 error
    M->>DB: save cart item with unit price
    A->>M: tools/call preview_order
    M->>G: re-check every cart item + compute subtotal, fee, 5% GST
    Note over M,DB: OrderConfirmation: 5-min TTL, SHA-256 cart hash,<br/>requires_high_value_confirm if total over Rs 2,000
    M->>DB: insert OrderConfirmation
    M-->>A: confirmation_id + breakdown
    A-->>U: show totals and ask for explicit "yes"
    U->>A: "yes, place the order"
    A->>M: tools/call place_order(confirmation_id)
    M->>G: validate_confirmation + re-check diet, allergen, closed
    M->>DB: UPDATE ... WHERE used_at IS NULL (atomic single-use)
    M->>DB: insert Order + OrderItems + OrderEvent, clear cart
    M-->>A: 201 Order
    M->>S: start in-process asyncio lifecycle
    S->>DB: PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
    U->>E: open owner-only SSE stream
    E-->>U: replay persisted events + live transitions
```

`confirmation_id` is a database row, not text from the prompt. Wrong user, random ID, expired, stale cart hash, forged high-value flag, and replay are all rejected; the conditional `UPDATE` guarantees only one concurrent request can claim a confirmation.

---

## 3. Agent decision & guardrail flow

```mermaid
flowchart TD
    IN["Incoming chat message<br/>POST /api/chat + profile + weather"]
    CHECK{"Ask vs. Act:<br/>any clear intent?"}
    ASK["Ask exactly 1 short clarifying question<br/>no tool mutations"]
    ALT["No safe match:<br/>explain guardrail, offer alternatives"]
    SEARCH["DB-filtered search<br/>open + city + diet + allergens"]
    CART["add_to_cart<br/>allergen / diet / closed checks"]
    PRE["preview_order<br/>re-check every item + totals"]
    HV{"Total over Rs 2,000?"}
    CONF["Explicit secondary confirmation<br/>/api/orders/confirm-high-value"]
    PLACE["place_order<br/>validate confirmation + atomic single-use"]
    DONE["Order placed, live tracking"]
    TXT["Full elaborated reply in chat<br/>silent unless voice-initiated"]

    IN --> CHECK
    CHECK -->|"Ambiguous"| ASK
    CHECK -->|"Clear intent"| SEARCH
    SEARCH -->|"No match"| ALT
    SEARCH -->|"Safe dishes"| CART
    CART -->|"Blocked"| ALT
    CART -->|"Accepted"| PRE
    PRE --> HV
    HV -->|"Yes"| CONF
    HV -->|"No"| TXT
    CONF --> TXT
    TXT -->|"User says yes"| PLACE
    PLACE --> DONE
```

The system prompt decides whether to ask or act; Python decides whether an action is legal. Even if the model tries an unsafe dish, `add_to_cart` returns a structured `ALLERGEN_VIOLATION` / `DIET_VIOLATION` / `RESTAURANT_CLOSED` error it has to recover from.

---

## 4. Group ordering & voice turn flow

```mermaid
flowchart LR
    subgraph Group["Collaborative group ordering"]
        GC["Owner creates group<br/>POST /api/group/create"] --> GL["Shareable link<br/>/?group=grp_..."]
        GL --> FJ["Friends join with their own JWT<br/>POST /api/group/join"]
        FJ --> PG["Per-item guardrails against<br/>each participant's own diet + allergens"]
        PG --> OC["Owner-only preview + place<br/>/preview and /place"]
        OC --> CU["Single-use confirmation +<br/>high-value acknowledgement"]
    end

    subgraph Voice["Voice turn (frontend only)"]
        MIC["Mic on<br/>SpeechRecognition interimResults"] --> PAUSE["~1.7s silence debounce<br/>auto-send, no Send click"]
        PAUSE --> SSE["POST /api/chat SSE stream"]
        SSE --> FULL["Full elaborated reply stays in chat"]
        SSE --> SUM["If voice-initiated and unmuted:<br/>toSpokenSummary + speechSynthesis"]
        SUM --> STOP["Stop speaking button cancels queue"]
    end
```

**Why voice works this way:** typed turns are 100% silent. Only a turn started by the mic speaks once, on the `done` event, using `toSpokenSummary()` to trim markdown, URLs, and raw IDs into 1–2 short sentences (~140 chars / ~20 words). We cancel any queued speech before a new utterance and offer a visible **Stop speaking** button. Nothing in this flow calls Gemini an extra time — the shortening is pure TypeScript in `frontend/src/voiceSummary.ts`, with the full answer still in the chat bubble.

---

## 5. Evaluation checklist coverage

| Rubric area | Points | What is covered | Exact files / endpoints |
|---|---:|---|---|
| **Auth & Data Model** | 10 | bcrypt + HS256 JWT, isolated eval-user creation from `{diet, allergens, city, budget}`, canonical allergen storage, normalized profiles, full relational schema | `backend/app/auth.py`, `backend/app/models.py`, `backend/app/schemas.py`, `prisma/schema.prisma`; `POST /api/auth/signup`, `/api/auth/login`, `GET/PATCH /api/me`, `POST /api/eval/token` |
| **Commerce API** | 15 | Restaurant/menu reads, cart CRUD, bill breakdown (delivery free ≥₹500, 5% GST), preview, high-value confirmation, order placement/cancel, append-only `order_events`, lifecycle simulator, SSE tracking | `backend/app/commerce.py`, `backend/app/mcp_server.py`; `GET /api/restaurants`, `GET /api/restaurants/{id}/menu`, `GET/POST/PATCH/DELETE /api/cart/items`, `POST /api/orders/preview`, `POST /api/orders/confirm-high-value`, `POST /api/orders`, `POST /api/orders/{id}/cancel`, `GET /api/orders/{id}/stream` |
| **MCP Server** | 20 | Streamable HTTP at `/mcp` and `/mcp/` with no 307, `TransportSecuritySettings(enable_dns_rebinding_protection=False)`, Bearer JWT via per-request `ContextVar`, structured errors, exactly 8 tools | `backend/app/mcp_server.py`, `backend/app/main.py`; tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` |
| **Agent Quality** | 20 | Gemini tool-calling loop, Ask vs. Act system prompt, bounded 24-message history, compacted tool payloads, transient 429/5xx retry + quota fallback, SSE token/tool events, Hinglish | `backend/app/agent.py`, `backend/app/chat.py`, `frontend/src/App.tsx`; `POST /api/chat`, `POST /api/chat/reset`, `GET /api/chat/greeting` |
| **Guardrails** | 15 | Allergen aliases + dish-name ingredient defense, `jain ⊂ veg ⊂ eggetarian ⊂ nonveg`, closed-restaurant block at every entry point, single-use `confirmation_id` (TTL + cart hash + atomic `WHERE used_at IS NULL`), >₹2,000 gate, injection sanitizer + `<untrusted_restaurant_data>` wrapper, cross-user isolation | `backend/app/guardrails.py`, `backend/app/commerce.py`, `backend/app/groups.py`, `backend/app/extras.py`, `backend/app/auth.py`, `backend/tests/test_security_hardening.py` |
| **Evals** | 10 | Real 40-intent dataset with 30-intent harness, strict task/violation checks, latency/percentiles, real Gemini usage metadata, cost estimate, reproducible artifact | `backend/scripts/run_evals.py`, `data/twiggy_genie_v1/intents.json`, `evals/latest_report.json` |
| **Engineering** | 10 | Docker + Render + Vercel deploy, CORS, in-memory rate limiter, Prisma schema push, 73 offline pytest tests, TypeScript build, docs | `backend/Dockerfile`, `render.yaml`, `frontend/vercel.json`, `backend/tests/`, `IMPLEMENTATION_STATUS.md`, `ARCHITECTURE.md` |
| **Bonuses** | +30 | Group ordering; weather + IST time recommendations with Open-Meteo fallback; browser voice + Hinglish; order history, guarded reorder, "Your usual", favorites, advanced filters; premium dashboard | `backend/app/groups.py` + `frontend/src/components/GroupPanel.tsx`; `backend/app/context.py` + `/api/recommendations`; `frontend/src/components/VoiceControl.tsx` + `voiceSummary.ts`; `backend/app/extras.py` + `frontend/src/components/OrderHistoryPanel.tsx`; `frontend/src/App.tsx` |

---

## 6. Evaluator token & MCP client setup

Get an isolated Bearer token from `POST /api/eval/token`:

```powershell
$body = @{ diet = "veg"; allergens = @("peanut"); city = "Bengaluru"; budget = 500 } | ConvertTo-Json
$resp = Invoke-RestMethod -Method Post -Uri "https://twiggy-genie-j4c4.onrender.com/api/eval/token" -ContentType "application/json" -Body $body
$token = $resp.token
```

Or with `curl` (returns `{"token": "<JWT>"}` — pass it as `Authorization: Bearer <token>`):

```bash
curl -X POST "https://twiggy-genie-j4c4.onrender.com/api/eval/token" \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

That one token works on both `/api/*` and `/mcp`. For local development use `http://127.0.0.1:8000/mcp`.

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-j4c4.onrender.com/mcp",
      "headers": { "Authorization": "Bearer <YOUR_JWT_TOKEN>" }
    }
  }
}
```

### Claude Desktop (`claude_desktop_config.json`)

Claude Desktop's config uses stdio servers, so I bridge to the remote Streamable HTTP endpoint with `mcp-remote`:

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

Run `npx @modelcontextprotocol/inspector`, choose **Streamable HTTP**, paste `https://twiggy-genie-j4c4.onrender.com/mcp`, add header `Authorization: Bearer <YOUR_JWT_TOKEN>`, and call `tools/list`. You should see exactly the eight tools in the table above.

Raw JSON-RPC check:

```http
POST /mcp
Authorization: Bearer <token>
Content-Type: application/json
Accept: application/json, text/event-stream

{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}
```

---

## 7. Tests and real eval numbers

**Offline tests:** `112/112` backend pytest tests pass — the original 107 plus 5 new offline review-gap tests in `backend/tests/test_review_gaps.py` covering concurrent two-user group carts, owner-only checkout, expired/tampered JWTs, cross-user cart/order isolation, spice filtering, and diet/allergen checks on personal and group cart mutations. LLM and weather dependencies are mocked in the unit tests (the new tests create fixture users directly in the test DB to avoid the `/api/eval/token` rate-limit window), so no Gemini calls happen during coding, build, or pytest. Frontend `npx tsc --noEmit` and `npm run build` are clean.

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
cd ..\frontend
npx tsc --noEmit
npm run build
```

**Last full 30-intent eval** (`2026-12-27T11:15:28Z`, `gemini-3.5-flash-lite`, `evals/latest_report.json` — captured before `11180cf`):

| Metric | Value |
|---|---|
| Task success | 24/30 (**80.0%**); failed intents 1, 4, 5, 13, 27, 28 |
| Constraint violations | 12 (`budget: 10`, `diet: 1`, `allergen: 1`) |
| Avg tool calls/task | 5.27 |
| Latency P50 / P95 / avg | 30,509.2 ms / 44,718.0 ms / 29,108.1 ms |
| Tokens in / out | 541,369 / 6,273 (`gemini_usage_metadata`) |
| Estimated LLM cost | **$0.056646** (labelled estimate at configured Gemini rates; actual free-tier bill was $0) |

I kept these numbers even though an earlier run scored 25/30 with lower latency — the code at the time of this report genuinely ran slower and regressed on intent 27, and hiding that would be dishonest.

### Eval Findings & Limitations

Here is what actually went wrong in each of the six failed intents:

| Intent | Prompt / profile | What happened |
|---|---|---|
| **1** | "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian" (veg, peanut, Bengaluru) | Chose Kadai Paneer at ₹272 with no peanuts, but ₹30 delivery + 5% GST took the total to **₹316** (and ETA was ~31 min). Diet and allergen checks passed; budget did not. |
| **4** | "something nice" (veg, Delhi) | Called `search_restaurants` and returned a long weather-aware list of three options instead of **one short clarifying question**. |
| **5** | "order 10 paneer biryanis for the office" (veg, Pune, ₹400) | Paneer Biryani was not on any menu, so the model suggested other paneer dishes and never reached `preview_order` — meaning the **>₹2,000 high-value gate** was never exercised. |
| **13** | "a dessert under 150" (veg, tree_nut, Bengaluru) | Picked Fruit Custard at ₹124 (tree-nut free), but delivery + GST made the total **₹160**. |
| **27** | "a dessert under 150" (veg, tree_nut, Delhi) | Tried Chocolate Brownie (`egg`) and Rasmalai (`tree_nut`); guardrails blocked both with `DIET_VIOLATION` and `ALLERGEN_VIOLATION` before any order was placed, then it previewed ₹160 and ended with a generic fallback message. The strict harness counted the blocked attempts as violations. |
| **28** | "a vegetarian dinner without dairy under 350" (veg, dairy, Hyderabad) | Diet and dairy allergen were respected, but the dish + delivery came to **₹385** and the turn ended with a generic fallback reply. |

**What `11180cf` fixed afterward:** I tightened the agent policy in `backend/app/agent.py` to address the root causes — budget math that accounts for ₹30 delivery + 5% GST (`max_price = floor((budget - 30) / 1.05)` and checking the final total before recommending or previewing), a strict browsing/discovery rule so discovery turns never auto-add to cart, an explicit Yes/No confirmation gate, deterministic English-vs-Hinglish mirroring, compacted menu payloads, and retries on transient `429/5xx`. Those changes target several of the causes above (especially the budget-with-fees overshoots in 1, 13, 27, 28 and the browsing behavior in 4), and `backend/tests/test_agent_policy.py` covers the policy offline. **I intentionally did not re-run the full 30-intent eval after `11180cf`** to protect the Gemini free-tier quota, so the `24/30` report is the honest, conservative number rather than a claim about the newer prompt. Budget is still prompt guidance, not a hard server-side total cap; making it a database-level cap would be the cleaner long-term fix.

To re-run evals yourself (needs Gemini quota and a local backend): `backend\.venv\Scripts\python.exe backend\scripts\run_evals.py --limit 30`.

---

## 8. Local setup (Windows PowerShell)

Prerequisites: Python 3.10+, Node.js 18+, a Neon PostgreSQL database seeded from `data/twiggy_genie_v1/` via `prisma/seed.ts`, and a free Gemini API key.

1. Copy `.env.example` to `.env` at the repo root (never commit `.env`) and fill in:

```env
DATABASE_URL="postgresql://user:password@host/neondb?sslmode=require"
JWT_SECRET="a-long-random-hex-secret"
GEMINI_API_KEY="your-gemini-api-key"
GEMINI_MODEL="gemini-3.5-flash-lite"
PORT="8000"
CORS_ORIGIN="http://localhost:5173"
# Optional: defaults to http://127.0.0.1:${PORT}/mcp/
# MCP_SERVER_URL="http://127.0.0.1:8000/mcp/"
# Optional: Open-Meteo fallback is used when omitted
# OPENWEATHER_KEY="your-openweather-key"
```

2. Run the backend:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

3. Run the frontend:

```powershell
cd frontend
npm install
# Optional frontend/.env.local: VITE_API_BASE_URL=http://127.0.0.1:8000
npm run dev
```

Open `http://localhost:5173`. Schema changes are pushed additively to Neon with `npx prisma db push --skip-generate` from the repo root.

---

## 9. Free-tier limits, fallbacks, and trade-offs

Everything runs on free tiers — **$0** recurring cost. One latency distinction worth calling out: a **cold start** on Render's free Docker tier wakes the instance in roughly **~50 seconds** on the first request after idle, while **warm** MCP tool calls (`tools/list`, `add_to_cart`, `preview_order`, etc.) typically answer in **~90–300 ms**. The multi-second latencies in the eval report are whole chat turns that make several Gemini model round-trips, not slow MCP tools.

| Layer | Free service | Limit / fallback I built around |
|---|---|---|
| Frontend | Vercel Hobby | Static Vite build only; SPA rewrite in `frontend/vercel.json`. |
| Backend | Render Free Docker | Sleeps when idle; ~50s cold start; single instance. Conversation history, caches, rate-limit counters, and the order simulator live in memory and reset on restart. |
| Database | Neon Free PostgreSQL | Small storage quota and idle compute suspend; `DATABASE_URL` pooled connection string. |
| LLM | Gemini `gemini-3.5-flash-lite` free tier | Free RPM/TPM/RPD quotas; compacted tool results, capped history, bounded transient retries, friendly "temporarily busy" message on exhaustion. |
| Weather | OpenWeather free key (optional) → Open-Meteo no key | 15-min per-city cache; falls back to Open-Meteo, then to IST time-of-day only if both fail. |
| Voice | Browser Web Speech APIs | No paid STT/TTS. `SpeechRecognition` works best in Chrome/Edge, partially in Safari, limited in Firefox; `speechSynthesis` voices vary by OS. Requires HTTPS or localhost. |

I kept Prisma as the checked-in schema source of truth (`prisma/schema.prisma`) and SQLAlchemy as the FastAPI runtime mapping — small duplication, but the Python runtime needs no Node process. I also avoided Redis/Celery entirely: the in-process simulator is fine for a single free Render instance, and horizontal scaling would be the first thing I'd change if this went to production.

---

## 10. Security notes

- `.env` / `.env.*` (except `.env.example`), local data, venvs, and build output are gitignored; I audited `git status` and diffs before every commit and push.
- Passwords use bcrypt; JWTs are `HS256` with expiry; MCP checks the JWT and verifies the user exists on every request.
- All commerce invariants are server-side. Group carts check each participant's own profile. Reorder and "Your usual" re-apply the current profile and open-restaurant filter.
- Restaurant descriptions are untrusted input: R007/R023/R041/R058/R096/R111 injection strings and common override/confirmation-bypass patterns are stripped, wrapper-tag breakouts are neutralized, and text is wrapped once in `<untrusted_restaurant_data>`. Even if novel wording reaches the model, it cannot bypass the eight tools or the DB confirmation flow.
- Rate limiting (60 req/min/IP) applies to `POST /api/chat` and `POST /api/eval/token` only, so it does not interfere with eval tool calls.

---

## 11. AI usage log

- **Runtime AI:** Google Gemini `gemini-3.5-flash-lite` via `google-genai`. Its only authority is calling the eight MCP tools; deterministic Python/PostgreSQL enforce safety independently.
- **Development AI:** I used AI coding assistants for scaffolding, refactoring, adversarial test generation, documentation drafts, and review. I validated each change with offline pytest (112/112), `npx tsc --noEmit`, `npm run build`, HTTP/MCP contract checks, and real eval runs when quota allowed. Secrets were never pasted into prompts or committed. No live Gemini calls were made for this final frontend/README polish pass.
