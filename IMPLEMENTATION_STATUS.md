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

## Phase 3: Smart Time & Weather Recommendations (Bonus 2) (IN PROGRESS)
- [ ] Add Open-Meteo zero-key fallback (`api.open-meteo.com/v1/forecast`) using city lat/lng
- [ ] Weather cache per city (10–15 min TTL); never call per chat message
- [ ] Graceful fallback if weather fails/times out
- [ ] Recommendation factors: time of day, city, weather, diet, allergens, budget, cuisine, spice, rating, ETA, open status
- [ ] Safety: filter ALL recommendations through DB guardrails first; never let Gemini invent restaurants/dishes/prices/ratings/ETA
- [ ] "Recommended for you" section with real catalogue data cards + SVG visuals
- [ ] Tests: zero-key fallback, cache behavior, graceful failure

## Phase 4: Voice Ordering + Hinglish (Bonus 3) (PENDING)
## Phase 5: Premium Dashboard Redesign (PENDING)
## Phase 6: Performance & Gemini Quota Optimization (PENDING)
## Phase 7: Practical Industry-Level Extras (PENDING)
## Phase 8: Adversarial Security Audit, Hidden-Test Hardening & Evals (PENDING)
## Phase 9: Zero-Paid-Service Requirement (PENDING)
## Phase 10: Docs (README.md, ARCHITECTURE.md, IMPLEMENTATION_STATUS.md) (PENDING)

---
Last updated: Phase 2 complete, Phase 3 in progress