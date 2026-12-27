# Implementation Status — Twiggy Genie

## Baseline (before this upgrade pass)
- `pytest -v` (backend): **41/41 passing** (20 guardrail + 21 group/weather tests)
- `npm run build` (frontend): **passes**
- Live: Vercel frontend + Render Docker backend + Neon PostgreSQL
- 8 MCP tools intact; `/mcp` & `/mcp/` no 307; `TransportSecuritySettings(enable_dns_rebinding_protection=False)` set
- Contract: `POST /api/eval/token` → `{"token": "..."}` usable on `/mcp` and `/api/*`

## Phase 1: Fix Existing Bugs & Harden Core Experience (DONE)
- [x] Fix GroupPanel raw "HTTP 404" error messages → friendly inline validation
- [x] Allow group creation directly by picking an open restaurant (no cart item required)
- [x] Add loading states + disable buttons while in flight (duplicate-request prevention)
- [x] Improve empty cart state
- [x] Cart/group data sync fixes
- [x] Verify: `pytest -v` 41/41, `npm run build` clean
- [x] Commit & push (08f1dab)

## Phase 2: Complete Collaborative Group Ordering (Bonus 1) (DONE)
- [x] Cryptographically secure group IDs (`grp_<16hex>`)
- [x] Per-participant JWT auth, never trust browser-supplied `user_id`
- [x] Strict owner & membership checks (`403` for non-owners on preview/place)
- [x] Per-participant diet & allergen guardrails on every add (+ budget & closed-restaurant)
- [x] Atomic cart updates, 2h TTL expiring invitations, max participant cap
- [x] Confirmation tied to group, owner, canonical cart hash, and expiry
- [x] Prevent cart edits during/after checkout (`PLACED` / `CANCELLED` / `EXPIRED`)
- [x] Quantity edit (+/-) in GroupPanel
- [x] Near-real-time polling/refresh
- [x] Group status & expiry countdown
- [x] Owner leaving cancels whole group + clears all items
- [x] All 21 group/weather tests pass

## Phase 3: Smart Time & Weather Recommendations (Bonus 2) (DONE)
- [x] Open-Meteo zero-key fallback (`api.open-meteo.com/v1/forecast`) using city lat/lng
- [x] OpenWeather when key set; Open-Meteo fallback otherwise
- [x] Weather cache per city (15 min TTL); never called per chat message
- [x] Graceful fallback if weather fails/times out
- [x] Recommendation factors: time of day, city, weather, diet, allergens, budget, cuisine, spice, rating, ETA, open status
- [x] Safety: filter ALL recommendations through DB guardrails first
- [x] `/api/recommendations` endpoint returns real catalogue dish cards
- [x] Weather wired into greeting + agent system prompt with lat/lng
- [x] Tests: zero-key fallback, cache behavior, graceful failure

## Phase 4: Voice Ordering + Hinglish (Bonus 3) (DONE)
- [x] Browser-native `SpeechRecognition`/`webkitSpeechRecognition` + `speechSynthesis`
- [x] English, Hindi (`hi-IN`), Hinglish (`en-US`) via language selector
- [x] Mic button with listening animation; STT into editable input box
- [x] TTS playback on assistant replies (dynamic `hi-IN` vs `en-IN` voice)
- [x] Mic permission error handling; browser compatibility detection; graceful disable
- [x] Voice NEVER auto-places order — STT to editable input, user presses Send
- [x] No raw audio storage

## Phase 5: Premium Dashboard Redesign (DONE)
- [x] Warm orange/saffron primary, clean white/cream surfaces, consistent spacing
- [x] Header: brand, city/location, diet badge, allergen badges, budget, live weather pill
- [x] No raw "Hey Eval User ..." greetings — warm, human greeting from backend
- [x] Main: Genie AI assistant, empty state + quick prompt chips
- [x] Streaming replies with rich inline restaurant/dish cards + one-click Add to Cart
- [x] Collapsible MCP tool-call trace pills
- [x] Modern chat composer with mic button, language selector (English/Hinglish/Hindi), speaker toggle, `/` shortcut
- [x] Right sidebar tabs: Live Cart, Group Order, Order Tracking
- [x] Live Cart: dish cards, qty +/-/remove, unit price, subtotal, fees, taxes, total, ETA
- [x] Order Tracking: visual stepper PLACED→ACCEPTED→PREPARING→OUT_FOR_DELIVERY→DELIVERED
- [x] Mobile/tablet responsive, no horizontal overflow
- [x] "Recommended for you" section with real catalogue data + SVG food visuals
- [x] Design system in index.css (skeletons, scrollbar, animations)

## Phase 6: Performance & Gemini Quota Optimization (DONE)
- [x] `gemini-3.5-flash-lite` configurable via `.env`, no paid models
- [x] No live Gemini calls during coding/build/tests (unit tests mock LLM — zero Gemini calls)
- [x] Dishes filtered via PostgreSQL (diet/price/cuisine/open) before reaching Gemini; compact top-N only
- [x] Conversation history bounded (`MAX_HISTORY_MESSAGES = 24`)
- [x] Tool-result payloads compacted for the model (`_compact_tool_result`: cap lists: search 5, menu 8, cart 15; strings 220 chars). UI/SSE still gets full result; guardrails run server-side on full data.
- [x] Bounded retries/backoff for 429/5xx in `agent.py` (`GEMINI_MAX_ATTEMPTS = 3`)
- [x] `/api/recommendations` cached per user/city for 5 min (`_RECS_CACHE`); weather cached 15 min
- [x] Graceful quota-exhaustion fallback message in agent (429/RESOURCE_EXHAUSTED/quota/rate limit)
- [x] App code has no logger/print of API keys, JWTs, passwords or PII; error SSE does not echo secrets
- [x] Tests: 41/41 pass; frontend build clean
- [x] Honest measurement note: no before/after live Gemini token runs were recorded in this pass because free-tier quota is limited; the changes are structural bounds (list/string caps, history cap, caches), not claimed latency numbers.

## Phase 7: Practical Industry-Level Extras (DONE)
- [x] Order History endpoint (`GET /api/orders`) + UI (Orders tab: status, items, totals, dates)
- [x] Reorder button (`POST /api/orders/{id}/reorder`) — re-validates closed/diet/allergen guardrails against current profile, reports skipped items
- [x] "Your usual" (`GET /api/orders/usual`) derived from own non-cancelled order history, guardrail-filtered, shown in Orders tab + starter prompt
- [x] Favorites (`favorites` table, `GET/POST/DELETE /api/favorites`) per user; dish heart toggle on cards; restaurant favorite on past orders; favorites list in Orders tab
- [x] Advanced filters on `/api/recommendations` (cuisine, max price, max spice, min rating, max ETA, veg only) + filter bar UI
- [x] Transparent checkout breakdown (subtotal, delivery fee, 5% GST, total, ₹2,000+ warning) + remaining budget bar
- [x] Functional cart qty +/-/remove wired to backend with pending/disabled states
- [x] In-app toast for order status transitions, reorder, favorites, cart errors (aria-live)
- [x] Loading skeletons, friendly inline errors, ARIA tablist/progressbar/labels
- [x] Fixed Phase 3/6 `/api/recommendations` runtime bugs found during smoke test (missing `time` and `get_time_of_day_context` imports)
- [x] Prisma schema `favorites` pushed to Neon additively (`npx prisma db push --skip-generate`)
- [x] Tests: backend 41/41 pass; frontend `npm run build` clean

## Phase 8: Adversarial Security Audit, Hidden-Test Hardening & Evals (DONE, commit `3c42171`)
- [x] Audit & re-check guardrails at every mutation/placement path:
  - `place_order`: validates confirmation identity/single-use/expiry/high-value/cart-hash first, then re-checks closed restaurant + diet + allergens for every cart item at placement.
  - `update_cart_item`: re-checks restaurant open + diet + allergen when quantity increases.
  - `reorder`: checks dish exists, belongs to the original restaurant, restaurant open; skips dishes unsafe for the current profile. `usual` applies the same current-profile filters.
  - Group preview + place: re-check restaurant open and each participant's own diet/allergen profile; profile changed after preview blocks the old confirmation. Group create uses the shared `RESTAURANT_CLOSED` code.
  - Group place fixed to return `_serialize_order(order)` (was crashing on `OrderOut.model_validate(<ORM Order>)`).
- [x] Atomic single-use confirmation consumption in both individual and group placement: `UPDATE order_confirmations SET used_at=now() WHERE id=? AND used_at IS NULL`, `rowcount != 1` → `409 CONFIRMATION_ALREADY_USED`; unique FK `orders.confirmation_id` is the DB backstop.
- [x] High-value gate (>₹2,000 incl. delivery fee + 5% GST) cannot be spoofed by extra JSON fields; single-user flow uses `POST /api/orders/confirm-high-value`; group flow requires re-preview with `{"high_value_confirmed": true}` and frontend checkbox acknowledgement before placing.
- [x] Allergen defense expanded: aliases (`groundnut`, `moong phali`, `lactose`, `wheat`, `prawns`, `crustacean`, `seafood`, `soya`, etc.) canonicalized in both guardrails and `/api/me` normalization; dish-name ingredient scan as defense-in-depth (`badam`/`kaju`/`pista`, `paneer`/`butter`/`chaas`, `anda`, `naan`/`puri`/`suji`, `prawn`, `tofu`, ...).
- [x] Diet hierarchy `jain ⊂ veg ⊂ eggetarian ⊂ nonveg` strictly enforced (unknown fails closed).
- [x] Prompt-injection defense expanded: patterns for R007/R023/R041/R058/R096/R111 plus override/fake-status/address/diet/confirmation forgery patterns; sanitizer strips any remaining `untrusted_restaurant_data` tag variant (attributes/whitespace/case/unclosed), neutralizes raw angle brackets, and wraps output exactly once in `<untrusted_restaurant_data>...</untrusted_restaurant_data>`.
- [x] Offline adversarial pytest suite `backend/tests/test_security_hardening.py` (32 tests): allergen aliases/name defense, diet hierarchy, high-value boundary and forged flags, real dataset injection payloads + breakout attempts, confirmation missing/random/wrong-user/expired/reused/stale-hash attacks, cross-user isolation for orders/history/reorder/usual/favorites/streams, closed restaurant at all entry points including groups, group profile-change revalidation, reorder/usual revalidation, Gemini missing-key/MCP-discovery/quota failure resilience + history rollback, tool-result compaction. All LLM/weather dependencies mocked; zero live Gemini calls in tests.
- [x] Test results: 41/41 existing guardrail + group/weather tests pass; 32/32 security tests pass → **73/73 backend tests passing**. Frontend `npx tsc --noEmit` + `npm run build` clean.
- [x] Fresh 30-intent eval run on final Phase 8 code (`2026-12-27T11:15:28Z`, Gemini quota allowed):
  - Success **24/30 (80.0%)**; failed intents 1, 4, 5, 13, 27, 28.
  - Constraint violations **12** (`budget: 10`, `diet: 1`, `allergen: 1`). On intent 27 the model attempted Chocolate Brownie (`egg`) against a `veg` profile and Rasmalai (`tree_nut`) against a nut-allergic profile; deterministic guardrails blocked both with `DIET_VIOLATION` / `ALLERGEN_VIOLATION`.
  - Avg tool calls/task **5.27**; latency P50 **30,509.2 ms**, P95 **44,718.0 ms**, avg **29,108.1 ms**.
  - Tokens in/out **541,369 / 6,273** (`gemini_usage_metadata`); estimated LLM cost **$0.056646** (actual free-tier bill $0).
  - Historical comparison: after the intent-16 retry fix the same 30 intents previously scored 25/30 (83.3%), 7 budget violations, 3.97 avg tool calls, P50/P95 23,092.4/37,568.9 ms, 601,825/5,751 tokens, est. $0.062483. Both runs are reported honestly; the fresh run above is what `evals/latest_report.json` now contains.
## Phase 9: Zero-Paid-Service Requirement (DONE)
- [x] Audited dependencies/config: no paid services (no Stripe/Twilio/OpenAI/AWS/S3/Firebase/Redis/Sentry). Runtime uses only Render free Docker, Vercel free static, Neon free PostgreSQL, Gemini `gemini-3.5-flash-lite` free tier, browser Web Speech APIs, and optional OpenWeather free key with keyless Open-Meteo fallback.
- [x] Documented free-tier limits and failure modes in `README.md`: Render idle sleep/cold start ~50s, Neon idle suspend, Gemini free-tier RPM/TPM/RPD quotas + graceful 429/unavailable message, OpenWeather optional/Open-Meteo limits, browser SpeechRecognition/SpeechSynthesis compatibility, in-memory state lost on restart.
- [x] No live Gemini calls during coding/build/unit tests; `evals/latest_report.json` is the only artifact requiring quota.
## Phase 10: Docs (README.md, ARCHITECTURE.md, IMPLEMENTATION_STATUS.md) (DONE)
- [x] Rewrote `README.md` in genuine first-person developer voice: overview, features, free-only stack limits, project structure, local setup, test/eval commands, MCP client configs (Cursor, Claude Desktop via `mcp-remote`, MCP Inspector, raw JSON-RPC), real eval numbers and honest failures, Render/Vercel/Prisma deployment, security notes, trade-offs, AI usage log.
- [x] Rewrote `ARCHITECTURE.md` with Mermaid system + sequence + ER diagrams, DB schema/constraint table, guardrail architecture, API surface, trade-offs, testing/verification, known limitations, and three deep dives: (1) why `confirmation_id` lives in server-side code/DB, (2) how Genie decides Ask vs. Act, (3) real intent-16 Gemini `503 UNAVAILABLE` failure and the exact retry fix.
- [x] Final `IMPLEMENTATION_STATUS.md` updated with all 10 phases.

---
Last updated: all 10 phases complete (Phase 8 commit `3c42171`; docs committed separately)