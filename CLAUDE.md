# Sikia — Development Instructions

Markdown copy of "Sikia — Development Instructions for Claude Code" (2026-12-04). The Sikia BRD is the source of requirements (BR-xx, NFR-xx); **the BRD wins** if the two disagree on behaviour. Both PDFs sit in the repository root.

## 1. How to use this document

1. Read the BRD first.
2. Work one phase at a time (section 13). Do not start a phase until the previous gate is met.
3. Before writing code in a phase, inspect the repository, re-verify the versions in section 3, and state a short plan.
4. Never claim something works unless you ran it. Report what you ran and what you could not run.

## 2. Working rules

- **Inspect before changing.** Read structure, scripts, dependencies, config, schema and tests. Do not invent files, functions, packages or config keys; check the installed version and its official docs.
- **Fix root causes.** Never silence a type error with `any`, a non-null assertion or a weakened compiler setting.
- **Modular and explicit.** Strict TypeScript, thin controllers, business rules in services, database access only in repositories, Zod at every boundary. Follow existing conventions.
- **Secure by default.** AuthN, authZ, validation, secrets and tenant scoping are core, not later additions.
- **Small, focused changes.** No unrelated rewrites, no new dependencies without a clear reason, no destructive Git operations without permission, no edits to generated files.
- **Do not over-build.** MVP: skip abstractions the requirements do not need, but never skip tenant isolation, idempotency or input validation.
- **Ask only when it matters.** Ambiguous or costly-to-undo: ask once. Otherwise state an assumption and continue.

**Definition of done:** problem solved; types and contracts agree; validation and errors handled; security considered; relevant tests run; build passes where the environment allows; nothing unrelated changed; unverified items listed.

**Final report format:** What changed, Why, Verification (commands actually run and results), Remaining issues.

## 3. Stack and pinned versions

Stable releases only, exact pins, no caret ranges. Re-verify at the start of each phase; see `docs/version-check.md` for the latest check.

| Area | Choice | Pinned |
|---|---|---|
| Runtime | Node.js LTS (Prisma 7 needs 20.19+, 22.12+ or 24+) | `engines: ^22.12.0 \|\| ^24.0.0`, `.nvmrc` 24 |
| Framework | Next.js App Router, TypeScript | next 16.4.6 |
| ORM | Prisma 7 + Neon driver adapter | prisma / @prisma/client / @prisma/adapter-neon 7.10.1 (never Prisma 8 RC) |
| DB driver | @neondatabase/serverless | 1.2.2 (adapter major = Prisma major) |
| Validation | Zod | 4.6.7 |
| Auth | Clerk with Organizations | @clerk/nextjs 7.10.11 (Core 3: use `<Show>`, not `<SignedIn>`) |
| Tests | Vitest (+ Playwright for E2E later) | vitest 5.1.2, vite 8.4.1 |
| Lint | ESLint + eslint-config-next | 10.16.0 / 16.4.6 |
| Language | TypeScript strict | 6.0.3 (7.x not supported by typescript-eslint / eslint-config-next) |

**Prisma 7 specifics:** generator `prisma-client` with explicit `output` (`src/generated/prisma`, git-ignored, never edited); the client needs a driver adapter; the connection URL lives in `prisma7.config.ts` (created by `prisma init` on 7.10), not in `schema.prisma`; IDs use `@default(uuid(7))` (Prisma 8 changes this to `@onCreate(uuid(7))`); pooled Neon URL at runtime, direct URL for migrations. Note: the npm `latest` tag for `prisma` points at the 8.0 RC — always install `prisma@7.10.1` explicitly.

**Hosting:** Vercel, functions in the same region as Neon (Frankfurt or London). Separate Neon projects/branches for dev, staging, production; paid Neon plan in production (≥7-day restore).

## 4. Architecture

Two planes share one tenant-safe service layer:

- **Management plane** — dashboard for signed-in staff, protected by Clerk (`src/proxy.ts` protects `/dashboard`).
- **Ingestion plane** — kiosks and public links under `/api/v1/*`; never uses Clerk. Device or link tokens only.

Clerk webhooks enter through the API layer and are verified by signature.

```
src/app/(dashboard)/...            dashboard pages (server components, server actions)
src/app/(public)/s/[token]/...     public survey page                 (phase 1)
src/app/(kiosk)/k/...              kiosk PWA                          (phase 1)
src/app/api/v1/kiosk/...           kiosk API                          (phase 1)
src/app/api/v1/public/...          public-link API                    (phase 1)
src/app/api/webhooks/clerk/        Clerk webhook
src/app/api/health/                health check
src/modules/<domain>/              service.ts repository.ts schemas.ts types.ts
src/lib/                           db, transaction, auth, tenancy, config, errors, http, log, brand
prisma/                            schema and migrations
tests/                             unit, integration (PGlite), e2e (later)
```

**Tenancy rules (non-negotiable):**

1. The tenant key is our own `organizationId` (UUID). Clerk's org ID is mapped once, at the auth boundary (`src/lib/auth.ts`), and never used elsewhere (the Clerk webhook is the other place it is read).
2. Every request builds a `Principal`: user ID, organization ID, role (ADMIN/MEMBER), location scope.
3. Every repository function takes the organization ID and filters by it. Importing `@/lib/db` or the generated Prisma client outside `src/modules/**/repository.ts` is an ESLint error (type-only imports allowed).
4. No dashboard REST API in the first release: server components/actions call services directly. REST only for kiosk, public links, webhooks, health.
5. The tenancy test matrix (`tests/integration/tenancy.test.ts`) proves org A can never read or change org B's data. **Every new service or endpoint adds cases to `CROSS_TENANT_CASES`.**
6. Database row-level security is deferred; app-level scoping plus tests is the first release's protection.

## 5. Data model

Organisation → Locations, Devices, Surveys, Responses. Every tenant-owned table carries `organizationId`.

| Entity | Key fields | Notes |
|---|---|---|
| Organization | clerkOrgId (unique), name, plan, status, freeTextEnabled (default false) | Plan: FREE_PILOT, STARTER, GROWTH, BUSINESS. Status: ACTIVE, SUSPENDED |
| OrganizationMember | clerkUserId, role | Mirror of Clerk memberships (added in phase 0; see docs/version-check.md) |
| Location | name | Unique per organisation by name |
| MemberLocation | clerkUserId, locationId | Which locations a member may see; admins see all |
| Survey | name, status | Draft, published, archived |
| SurveyVersion | survey, version number, published time | Unique per survey+number; responses link here |
| Question | version, order, type, text, required, max length | smiley, rating, NPS, single choice, multiple choice, text |
| QuestionOption | question, order, label | Choice types |
| Device | location, survey, name, last seen, queue depth, app version | Queue depth reported by device |
| DeviceSession | pairing code, expiry, token prefix, token hash, paired/revoked times | Token stored as HMAC only |
| PublicLink | survey, optional location, token (unique), active, daily cap, expiry | |
| Response | version, location, device or link, source, status, idempotencyKey, occurred/received times | accepted or suspect; unique (organizationId, idempotencyKey) |
| Answer | response, question, number value, text value, option IDs, piiFlag | Unique per response+question |
| Issue | location, response, status, assignee, due date, notes, resolved time | Phase 3 (BR-24–26) |
| UsageCounter | period start, completed responses | Unique per org+period; accepted only |
| Branding | display name, primary colour, logo key and size, thank-you text | One per org |
| AuditLog | actor, action, target type and ID, time | Sensitive actions only |
| ProcessedWebhook | source, event ID, received time | Makes webhooks idempotent |

**Database rules:** UUID v7 PKs, no sequences. Index for real dashboard queries (org+status+received time; location+received time; question for distributions). A response and its answers are written in one transaction; usage counting idempotent per response. Server sets received time; device occurred time accepted only within sensible bounds. No respondent personal data, no IP addresses. Migrations versioned, reviewed, tested, expand-then-contract; never edit an applied migration.

## 6. API contract

All routes under `/api/v1`. Errors: `{ "error": { "code", "message", "details?" } }` — no stack traces or DB details. Zod-validate every body, query and path param.

| Method and path | Caller | Behaviour |
|---|---|---|
| POST /kiosk/pair | Kiosk, pairing code | Exchanges a single-use code for a device token, returned once |
| GET /kiosk/survey | Kiosk, device token | Published survey with resolved branding; ETag/304 |
| POST /kiosk/responses | Kiosk, device token | 201 created, 200 duplicate (same idempotency key), 422 invalid |
| POST /kiosk/responses/batch | Kiosk, device token | Per-item result: created, duplicate, rejected |
| POST /kiosk/heartbeat | Kiosk, device token | Last seen, queue depth, app version |
| GET /public/links/{token} | Anyone | Survey + branding if active, unexpired, under daily cap |
| POST /public/links/{token}/responses | Anyone | Caps, honeypot, minimum-time checks |
| POST /webhooks/clerk | Clerk | Verify signature, ignore duplicates, sync orgs and members |
| GET /health | Monitoring | App and DB status, no secrets |

Contract rules: a device token = one device + one org, can submit responses and read its survey only. A repeated idempotency key never creates a second response or counts twice. A replaced survey version is accepted for a grace period. Over-quota responses are accepted and flagged; collection is never blocked by quota. Do not change a response shape without checking every consumer.

## 7. Security requirements

(BR-01, BR-08, BR-09, BR-13, NFR-01–03, NFR-08)

- Authorization on the server, always — role and location access checked in services, not just the UI. Admins manage everything; members read results for assigned locations only.
- Device tokens: random, shown once, stored only as HMAC with `DEVICE_TOKEN_HMAC_KEY`, looked up by prefix, revocable. Pairing codes: 6 chars, single-use, short expiry, attempt limits.
- Public links: random tokens, daily cap, expiry, off switch; Vercel firewall + code-level rate limits; hidden honeypot and minimum completion time; suspicious → `suspect`, excluded from results, not billed. CAPTCHA only if abuse appears.
- No IP addresses stored. Rate-limit counters use short-lived hashed keys.
- Webhooks: verify Clerk signature on the raw body, then dedupe by event ID.
- Free text off by default per org; when on, flag phones/emails/ID-like numbers; flagged text masked; reveal is admin-only and audited.
- CSV export: neutralise cells starting with `=`, `+`, `-`, `@`.
- Logo upload: PNG/JPEG/WebP only (no SVG); check real type, cap size/dimensions, re-encode, store under content hash.
- Secrets only in env vars, validated at startup (`src/lib/config.ts`), never in source or logs; redact in logs (`src/lib/log.ts`).
- Generic error messages to clients; detail logged server-side.
- Audit log: plan changes, tenant suspension, branding disablement, device revocation, response deletion, masked-text reveals.

## 8. Kiosk app

PWA at `/k` for a dedicated tablet/phone; must never lose a response (BR-05–07, NFR-04–06).

- Pairing via a short code shown in the dashboard; no technical support needed.
- Submit once per respondent with a generated idempotency key, then reset; never show earlier answers.
- Offline queue in IndexedDB; send on submit, on `online`, on visibility, at start, on a timer with exponential backoff + jitter; batch endpoint; remove only after server confirms.
- Survey fetch with ETag; keep working from the last survey offline.
- Heartbeat every few minutes (also on submits): last seen, queue size, app version. Keep it infrequent (cost driver).
- Large touch targets, bright-light readable, hidden unsynced count for staff, server-resolved branding.
- Android + Chrome officially supported; iPads with limits — dashboard must show silent/backlogged devices.
- Help page: lock-down guidance (kiosk / pinned-app mode).

## 9. Branding, brand config and entitlements

(BR-16, BR-17, BR-23) Platform identity lives only in `src/lib/brand.ts`: name Sikia (lowercase Inter semibold wordmark, tight tracking), light-bulb mark (option B), primary `#C2410C`, ink `#111111`, tint `#FFE8DC`, background `#F4F4F2`. Platform logo may be SVG; customer logos may not.

Entitlements — one code map, nothing else decides branding:

```
FREE_PILOT: { customBranding: false, poweredBy: "full" }
STARTER:    { customBranding: true,  poweredBy: "small" }
GROWTH:     { customBranding: true,  poweredBy: "none" }
BUSINESS:   { customBranding: true,  poweredBy: "none" }
```

- One server function `resolveBranding(organisation)` returns the final theme; kiosk and public survey receive it resolved; survey ETag covers it.
- Branding on kiosk, public survey, alert emails — not dashboard or CSV.
- Auto text colour for ≥4.5:1 contrast; sentiment/rating colours use a fixed accessible palette.
- Downgrade → platform theme immediately; saved customer branding kept. Operators can disable a tenant's branding.
- Logo under a versioned URL; fall back to org name text.

## 10. Dashboard, analytics and issues

(BRD 7A, BR-10, BR-26–37) Define each metric once in the analytics module.

| Metric | Definition |
|---|---|
| Response count | Accepted only; suspect and over-quota excluded and shown separately |
| CSAT | Share of answers scoring 4 or 5 on 1–5; smileys map to the same five points |
| NPS | % 9–10 minus % 0–6 on 0–10 |
| Distribution | Count and share of each answer value per question |
| Trend | CSAT, NPS, counts per day/week/month with event markers |
| Comparison | Locations ranked on CSAT/NPS for a period, with counts and small-sample warning below an admin-set minimum (default 30) |
| Issue metrics | Open issues, share resolved, median time to resolve, by location |

Every figure shows its response count. All views filter by location, survey, device, date range, source, with member scope applied on the server. Direct indexed queries first; rollups only when measured load needs them (NFR-13). Issues auto-created at or below an admin-set threshold, holding scores and permitted text only. Emails need a provider chosen in phase 3. CSV export with formula protection; printable summary in phase 3.

## 11. Environment, configuration and deployment

Validate every variable with Zod at startup and fail fast. Commit `.env.example` only.

| Variable | Purpose |
|---|---|
| DATABASE_URL | Pooled Neon connection (runtime) |
| DATABASE_URL_UNPOOLED | Direct Neon connection (migrations only); name written by `neon env pull` |
| NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, CLERK_SECRET_KEY | Clerk keys |
| CLERK_WEBHOOK_SECRET | Verifies Clerk webhook signatures |
| DEVICE_TOKEN_HMAC_KEY | 32 random bytes, base64 |
| APP_URL | Public base URL |
| Email provider key | Phase 3 |

Deployment checklist: functions in the DB region; `/api/health`; logs without sensitive data. CI runs lint, type check, tests, build on every change; production deploys only from green, via preview/staging first. Migrations from the direct connection as a separate reviewed step, backward compatible. Production Neon ≥7-day restore, rehearsed before the first pilot. Vercel firewall rate limits on kiosk and public routes before any public link goes live. Not "ready" until proxy, HTTPS, domain, DB connection and a real kiosk pairing are checked. Monthly dependency update window.

## 12. Testing and verification

Test in proportion to risk; report only what you ran.

| Area | Must be tested |
|---|---|
| Tenant isolation | Matrix: for each service and endpoint, org A cannot read, change or delete org B's data |
| Authorization | Admin vs member; members can't see unassigned locations or reveal masked text |
| Idempotency | Same key twice, including inside a batch → one response, counted once |
| Offline sync | Offline responses arrive once, any order, after reconnect; queue survives reload |
| Quota and quarantine | Over-quota stored and flagged; suspect excluded from results and usage |
| Device and link security | Revoked tokens, expired/reused pairing codes, inactive/capped links fail correctly |
| Webhooks | Bad signature rejected; duplicate ignored |
| Analytics | CSAT, NPS, comparisons match hand-calculated examples; small-sample flags appear |
| Branding | Each plan resolves the right theme and footer; downgrade instant; contrast ≥4.5:1 |
| Export | Formula-injection cells neutralised |
| Input validation | Invalid bodies → 422 with the section 6 error shape |

**Verification order:** `npm ci` → `npm run lint` → `npm run typecheck` → `npm test` → `npx prisma validate` / `npx prisma generate` → `npm run build` → deployment check when relevant. If a command can't run (no DB, key or service), say so plainly.

Integration tests run against PGlite (in-process Postgres) with every committed migration applied (`tests/helpers/db.ts`), so no external database is needed in CI.

E2E (Playwright, later): sign up, create location and survey, pair a kiosk, submit offline then online, see the result on the dashboard.

## 13. Phase plan, gates and acceptance

| Phase | Build | Acceptance | Gate |
|---|---|---|---|
| 0. Foundations | Repo, strict TS, lint, CI, Prisma 7 + Neon adapter, Clerk Orgs, org/member sync webhook, roles, audit log, brand config, health check | Sign-up creates an org once; duplicate webhooks ignored; tenancy matrix runs in CI; green build deploys to preview | Owner reviews architecture and version check |
| 1. Collection MVP | Locations, survey builder (smiley, 1–5, NPS, optional text), kiosk PWA with pairing, offline queue + batch sync, public links with caps, basic dashboard (counts, CSAT, NPS, distribution, trend), branding per plan | Paired tablet works offline and syncs once with no duplicates; revoked device stops; link caps work; every figure shows sample size | Real pilot at one site for two weeks |
| 2. Decision tools | Location comparison with sample warnings, per-question analysis, day/hour view, filters, CSV export, audit log views, member location scoping | Metrics match hand calculations; members see only assigned locations; export formula-safe | Pilot confirms the dashboard changes a decision |
| 3. Close the loop | Low-score issues (status, assignee, due date), alert and summary emails, printable report, issue metrics | Low score creates one issue; status changes audited; emails from verified domain with correct branding | Pilot resolves real issues in the tool |
| 4. Billing and scale | Plan limits and usage, manual invoicing, then Pesapal/IntaSend/Flutterwave, operator console, rollups if needed | Usage counts accepted only; downgrade switches branding at once; over-quota never drops data | Pricing set from measured cost per response |

Every phase: short plan before large changes, focused changes, tests with the change, finish with the section 2 report. Raise adjacent issues instead of expanding scope.

## 14. Starter prompts

- **Phase 1:** Implement phase 1 from section 13 in small steps: locations, survey builder, response ingestion with idempotency and suspect handling, device pairing and tokens, the kiosk PWA with the IndexedDB queue and batch sync, public links with caps and honeypot, the basic dashboard, and resolveBranding with the entitlements map. Follow sections 6 to 10 exactly. Write the isolation, idempotency and offline-sync tests with each step. Stop at the phase gate and summarise what is verified and what is not.
- **Phase 2:** location comparison with the minimum-sample warning, per-question analysis, day and hour view, filters, CSV export with formula protection, audit log views and member location scoping; every metric once in the analytics module, tested against hand-calculated examples.
- **Phase 3:** automatic issues from low scores, alert and summary emails with branding per section 9, printable report, issue metrics. Propose the email provider with trade-offs before adding a dependency.
- **Phase 4:** plan limits and usage counting (accepted only), manual invoicing, operator console, then one payment gateway chosen with the owner. Never drop data over quota. Rollups only if measured query times require them.
- **Any time:** inspect the relevant code, types, schema and tests first; state the root cause and the smallest complete fix; do not weaken type checks or skip failing tests; finish with what changed, why, verification actually run, remaining issues.
