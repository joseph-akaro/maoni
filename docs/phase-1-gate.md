# Phase 1 gate report: collection MVP (2026-12-05)

Branch `phase-1`, commits `fda0838` to `e398c13`, on top of `21c7d2e` (Neon and Clerk wiring, not yet on `main`).
Gate (CLAUDE.md section 13): a real pilot at one site for two weeks.

## Scope

Built as the BRD defines the first release. The BRD wins over CLAUDE.md, so **public links, QR codes and their
abuse controls are deferred to phase 3** (BRD section 5; see `docs/version-check.md`). Owner confirmed on
2026-12-05: stop at the gate, no public links in phase 1.

| Step | Commit | What |
|---|---|---|
| 1 | `fda0838` | Data model: surveys with frozen published versions, devices, responses, answers, usage, branding |
| 2 | `c8fd290` | Dashboard: locations, member location access, survey builder, publish, settings (free text) |
| 3 | `90badd3` | Device pairing codes, HMAC-stored device tokens, revocation, kiosk survey API with ETag, branding per plan |
| 4 | `d2db7a1` | Response ingestion: single, batch, heartbeat; idempotency; usage counting; personal-detail flags |
| 5 | `dc60518` | Kiosk PWA at `/k`: offline IndexedDB queue, batch sync with backoff, staff panel, help, service worker |
| 6 | `e398c13` | Results: counts, CSAT, NPS, distributions, trend, sample sizes, member scope |

## Acceptance (CLAUDE.md section 13, phase 1)

| Criterion | Status | Evidence |
|---|---|---|
| Paired tablet works offline and syncs once with no duplicates | Met, with one gap | Browser: server stopped, two respondents saved, page reloaded, server restarted; Neon held exactly 3 responses with 3 distinct keys. Unit tests cover lost replies, retries, overlap, reload. **Gap:** a cold start with no network uses the service worker, which the in-app browser cannot run; check on a real Android tablet. |
| Revoked device stops | Met | Integration tests; on Neon a revoked token got 401 at once. |
| Link caps work | Not applicable | Public links deferred to phase 3 by the BRD. |
| Every figure shows its sample size | Met | Results and Overview show `n` on every figure and flag n < 30. Neon figures matched a hand count. |

## Verification run on 2026-12-05

- `npm run lint`, `npm run typecheck`, `npm run build`, `npx prisma validate`: clean.
- `npm test`: 145 tests, all passing: unit, PGlite integration with every migration applied, and the tenancy
  matrix (organisation A never reads or changes organisation B's data).
- Against the Neon production branch (local app on port 3202): pairing, survey download and 304, single and
  batch submission, duplicates, heartbeat, revocation, offline queue and the results figures.

## Not verified, or known gaps

1. **Offline cold start on a real tablet** (service worker): test on the pilot's Android tablet before go-live.
2. **Pairing has no attempt limit** in code: add a Vercel firewall rate limit on `/api/v1/kiosk/pair` before
   the pilot (BRD section 10), or a database-backed limit if the firewall is not available.
3. **Deployment not done:** no Vercel preview or production yet. The section 11 checklist is open: region
   next to Neon, HTTPS, domain, `APP_URL`, firewall rules, a ≥7-day restore window, and a real kiosk pairing.
4. **Reporting time zone** is fixed to East Africa Time; it becomes an organisation setting later.
5. **Small-sample minimum** is fixed at 30; admin-set in phase 2.
6. **Free-text answers** are stored, flagged and counted, but not yet readable in the dashboard (masked
   reading and audited reveal come with phase 2 per-question analysis).
7. **Customer logos** are not built (logo upload needs the type checks in section 7); branding falls back to the
   organisation name.
8. **Over-quota flagging** waits for plan limits (BRD: to be set; phase 4). Usage is already counted.
9. **No member-account check in a browser**; member scope is covered by integration tests only.
10. Cosmetic: the pairing hint uses `APP_URL` (`http://localhost:3000` locally); the survey builder's status line
    refreshes only on reload.

## Before the pilot

- Deploy to a Vercel preview, then production, in the Neon region; set `APP_URL` to the real domain.
- Add the firewall rate limit on `/api/v1/kiosk/pair`.
- Pair the pilot tablet, pin the app (see `/k/help`), and run one offline-then-online check on it.
- Remove the test data created during development: "Test location (Claude)", "Test survey (Claude)",
  "Test kiosk (Claude)", two revoked test tablets, and their responses.
