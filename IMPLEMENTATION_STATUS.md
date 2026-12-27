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

## Phase 8: Adversarial Security Audit, Hidden-Test Hardening & Evals (IN PROGRESS)
- [ ] Audit & fix guardrail re-checks at place_order / group place_order
- [ ] Atomic single-use confirmation consumption (WHERE used_at IS NULL)
- [ ] Allergen alias/name defense & novel prompt-injection patterns
- [ ] Offline adversarial pytest suite covering all hidden-test traps
- [ ] Run ≥25 eval intents only if quota allows; report real numbers
## Phase 9: Zero-Paid-Service Requirement (PENDING)
## Phase 10: Docs (README.md, ARCHITECTURE.md, IMPLEMENTATION_STATUS.md) (PENDING)

---
Last updated: Phase 6 complete, Phase 7 next