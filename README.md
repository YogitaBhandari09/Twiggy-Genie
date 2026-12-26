# Twiggy Genie — AI Food Ordering over MCP

Production-style food delivery commerce platform, remote **Streamable HTTP MCP server (`/mcp/`)**, deterministic code-level guardrails, and streaming **Genie** web agent (English & Hinglish).

## Architecture
`React (Vite + Tailwind v4)` --(SSE)--> `FastAPI /api/chat (gemini-3.5-flash-lite)` --(JSON-RPC 2.0 + Bearer JWT)--> `/mcp/` (8 typed MCP tools) --> `Commerce + Guardrails` --> `PostgreSQL (Neon)`

- **Eval Token Contract:** `POST /api/eval/token` accepts `{"diet", "allergens", "city", "budget"}` and returns `{"token": "<jwt>"}` usable as `Authorization: Bearer <token>` on both `/api/*` and `/mcp/`.
- **8 MCP Tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- **Deterministic Guardrails (`backend/app/guardrails.py`):**
  - Allergen firewall (normalized plural/case-insensitive blocking)
  - Strict diet hierarchy (`jain < veg < eggetarian < nonveg`)
  - Closed-restaurant hard block
  - High-value (> Rs 2,000) secondary confirmation gate
  - Server-side single-use `confirmation_id` (5-min TTL + SHA-256 cart hash)
  - `<untrusted_restaurant_data>` delimiter + prompt-injection sanitizer
- **Unit Tests:** `20/20` passing in `backend/tests/test_guardrails.py`.

## Environment Setup
Copy `.env.example` to `.env` (never commit `.env`):
```env
DATABASE_URL="postgresql://..."
JWT_SECRET="your-random-hex-secret"
GEMINI_API_KEY="your-gemini-api-key"
GEMINI_MODEL="gemini-3.5-flash-lite"
MCP_SERVER_URL="[http://127.0.0.1:8000/mcp/](http://127.0.0.1:8000/mcp/)"