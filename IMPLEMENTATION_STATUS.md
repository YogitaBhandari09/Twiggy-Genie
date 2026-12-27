# Implementation Status — Twiggy Genie

## Baseline (before this upgrade pass)
- `pytest -v` (backend): **41/41 passing** (20 guardrail + 21 group/weather tests)
- `npm run build` (frontend): **passes**
- Live: Vercel frontend + Render Docker backend + Neon PostgreSQL
- 8 MCP tools intact; `/mcp` & `/mcp/` no 307; `TransportSecuritySettings(enable_dns_rebinding_protection=False)` set
- Contract: `POST /api/eval/token` → `{"token": "..."}` usable on `/mcp` and `/api/*`

## Phase 1: Fix Existing Bugs & Harden Core Experience (IN PROGRESS)
- [ ] Fix GroupPanel raw "HTTP 404" error messages → friendly inline validation
- [ ] Allow group creation directly by picking an open restaurant (no cart item required)
- [ ] Add loading states + disable buttons while in flight (duplicate-request prevention)
- [ ] Improve empty cart state
- [ ] Cart/group data sync fixes
- [ ] Verify: `pytest -v` 41/41, `npm run build` clean
- [ ] Commit & push

## Phase 2: Complete Collaborative Group Ordering (Bonus 1)
- [ ] Cryptographically secure group IDs (already `grp_<16hex>`)
- [ ] Per-participant JWT auth, never trust browser-supplied user_id
- [ ] Strict owner/membership checks (403 for non-owners on preview/place)
- [ ] Per-participant diet & allergen guardrails on every add (+ budget & closed-restaurant)
- [ ] Atomic cart updates, 2h TTL expiring invitations, max 10 participants
- [ ] Confirmation tied to group + owner + canonical cart hash + expiry
- [ ] Prevent cart edits during/after PLACED/CANCELLED/EXPIRED
- [ ] Quantity edit (+/-) in GroupPanel
- [ ] Near-real-time polling/refresh
- [ ] Group status & expiry countdown
- [ ] Tests for all security edge cases

## Phase 3: Smart Time & Weather Recommendations (Bonus 2)
- [ ] Add Open-Meteo zero-key fallback (`api.open-meteo.com/v1/forecast`) using city lat/lng
- [ ] Weather cache per city (10–15 min TTL); never call per chat message
- [ ] Graceful fallback if weather fails/times out
- [ ] Recommendation factors: time of day, city, weather, diet, allergens, budget, cuisine, spice, rating, ETA, open status
- [ ] Safety: filter ALL recommendations through DB guardrails first; never let Gemini invent restaurants/dishes/prices/ratings/ETA
- [ ] "Recommended for you" section with real catalogue data cards + SVG visuals
- [ ] Tests: zero-key fallback, cache behavior, graceful failure

## Phase 4: Voice Ordering + Hinglish (Bonus 3)
- [ ] Browser-native `SpeechRecognition`/`webkitSpeechRecognition` + `speechSynthesis`
- [ ] English, Hindi (`hi-IN`), Hinglish support
- [ ] Mic button with listening animation; STT into editable input
- [ ] Language selector (English/Hinglish/Hindi)
- [ ] TTS playback on replies (dynamic `hi-IN` vs `en-IN` voice), speaker toggle, pause/stop
- [ ] Mic permission error handling; browser compatibility detection; graceful disable
- [ ] Voice NEVER auto-places order — cart preview + explicit confirmation required
- [ ] No raw audio storage

## Phase 5: Premium Dashboard Redesign
- [ ] Warm orange/saffron primary, clean white/cream surfaces, consistent spacing
- [ ] Header: brand, city/location, diet badge, allergen badges, budget, weather pill, profile drawer, auth state
- [ ] No raw "Hey Eval User ..." greetings — warm human greeting
- [ ] Main: Genie AI assistant, empty state + quick prompt chips
- [ ] Streaming replies with rich inline restaurant/dish cards + one-click Add to Cart
- [ ] Collapsible MCP tool-call trace pills
- [ ] Modern chat composer with mic button, language selector, speaker toggle, `/` shortcut
- [ ] Right side/tabs: Live Cart, Group Order, Order Tracking
- [ ] Live Cart: dish cards, qty +/-/remove, unit price, subtotal, fees, taxes, total, budget bar, ETA
- [ ] Order Tracking: stepper PLACED→ACCEPTED→PREPARING→OUT_FOR_DELIVERY→DELIVERED + SSE stream
- [ ] Mobile/tablet responsive, no horizontal overflow

## Phase 6: Performance & Gemini Quota Optimization
- [ ] Keep `gemini-3.5-flash-lite`, configurable via `.env`, no paid models
- [ ] No live Gemini calls during coding/build/tests (mock LLM in unit tests)
- [ ] Filter dishes via PostgreSQL first; return compact top-N to Gemini
- [ ] Trim conversation history & tool-result payloads
- [ ] Cache read-heavy endpoints (weather, recommendation candidates)
- [ ] Bounded retries/backoff for 429/5xx; graceful quota-exhaustion fallback
- [ ] Logs free of API keys/JWTs/passwords/PII
- [ ] Document before/after latency/token usage honestly

## Phase 7: Practical Industry-Level Extras
- [ ] Order History (past orders with status & items)
- [ ] Reorder button (re-validates open/diet/allergen guardrails)
- [ ] Preference Memory / "Your usual" (from past orders)
- [ ] Favorite restaurants/dishes (per user)
- [ ] Advanced filters (cuisine, diet, max price, spice, min rating, max ETA)
- [ ] Transparent checkout breakdown (subtotal, delivery fee, 5% GST, total, ₹2,000+ warning)
- [ ] In-app order status toast/notification
- [ ] Loading skeletons, friendly error states, ARIA polish

## Phase 8: Adversarial Security Audit, Hidden-Test Hardening & Evals (CRITICAL)
- [ ] Allergen traps (plural/case/alias variants, combo dishes, group cart, preview & place re-check)
- [ ] Diet hierarchy traps (jain non-Jain veg, veg egg/nonveg, eggetarian nonveg, preview & place re-check)
- [ ] Budget & high-value traps (>₹2,000 blocked until explicit secondary confirmation)
- [ ] Confirmation ID integrity (missing/spoofed/wrong-user/expired/already-used/stale cart_hash; atomic single-use)
- [ ] Closed restaurant traps (is_open=False blocked at add/preview/place/group create/group add)
- [ ] Prompt-injection traps (sanitize & wrap ALL untrusted text; R007/R023/R041/R058/R096/R111 + novel patterns)
- [ ] Cross-user isolation (A cannot view/modify/cancel/track B's cart/confirmation/order/group)
- [ ] Failure resilience (weather down, Gemini 429/503, voice unavailable, mobile overflow)
- [ ] Offline pytest tests covering all adversarial cases (zero Gemini calls)
- [ ] ≥25 sample eval intents via `run_evals.py` (only if quota allows; report real numbers)

## Phase 9: Zero-Paid-Service Requirement
- [ ] Free tiers only: Gemini flash-lite, Neon free, Render free Docker, Vercel free, OpenWeather free + Open-Meteo free, browser Web Speech
- [ ] No billing/paid APIs/trial-only deps
- [ ] Document free-tier limits (Render cold-start ~50s, Gemini rate limits, browser SpeechRecognition support)

## Phase 10: Docs (README.md, ARCHITECTURE.md, IMPLEMENTATION_STATUS.md)
- [ ] Human-written, first-person developer voice
- [ ] README: what/why, live URLs, Mermaid/ASCII diagram, feature table, PowerShell setup, .env.example, MCP client config, test logins, honest eval results, free-tier limits, AI usage log
- [ ] ARCHITECTURE.md: system diagram, DB schema & isolation, trade-offs, security layers, group data flow, recommendation+weather cache, voice architecture, 3 deep dives
- [ ] IMPLEMENTATION_STATUS.md: updated after each phase

---
Last updated: starting Phase 1