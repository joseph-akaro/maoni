# Phase 2 gate report: decision tools (2026-12-08)

Branch `phase-2`, commits `47941ef` to `f75c365`, on top of `main` at `136dd5a` (phase 1 merged). Pushed to
`origin/phase-2`; no pull request yet.

Gate (CLAUDE.md section 13): the pilot confirms the dashboard changes a decision. The BRD makes the end of phase 2
the first release, and the phase 1 pilot gate was moved here by the owner on 2026-12-08 (see
`docs/version-check.md`). So **one pilot now covers both gates**: phase 1 (a paired tablet collecting for two
weeks) and phase 2 (the dashboard changes a decision).

## Scope

| Step | Commit | What | BRD |
|---|---|---|---|
| 1 | `47941ef` | Admin-set small-sample minimum; device and source filters; questions ranked lowest first; change against the previous period | BR-30, BR-32, BR-34, BR-35 |
| 2 | `c55b1bf` | Compare: locations ranked on CSAT or NPS with counts, small-sample warnings, the organisation average and change against the previous period | BR-27 to BR-29 |
| 3 | `a830ca4` | When: weekday × hour heatmap, by-day and by-hour charts, weakest times (only from samples above the minimum) | BR-33 |
| 4 | `c6a4c90` | Trend by day, week or month, with markers for survey publishes and new devices | BR-31 |
| 5 | `31bb11d` | CSV export of responses under the current filter, formula-safe, personal details masked | BR-11, NFR-08 |
| 6 | `f75c365` | Comments with masked details and an audited admin reveal; Held aside (release or delete, audited); Audit log page | BR-09, BR-13, audit log |

Every metric is defined once (`src/modules/analytics/metrics.ts`), and every analytics view resolves its filter and
member scope in one place (`resolveFilter`, `scopeFor` in `src/modules/analytics/service.ts`).

### Decisions made in this phase

- **Members can export CSV** for their assigned locations. BR-11 names admins; the BRD roles table gives members
  "view and export results for assigned locations only". The BRD wins. Making export admin-only is a one-line change.
- **Releasing a held-aside response is audited** (new action `response.released`), since it changes figures and
  billing. It is counted in usage once, in the month the response arrived.
- **Exported free text stays masked.** A reveal is admin-only and audited, and that cannot be enforced once a
  file has been downloaded.
- **Resolved-issue markers** on the trend (BR-31) wait for issues in phase 3.

## Acceptance (CLAUDE.md section 13, phase 2)

| Criterion | Status | Evidence |
|---|---|---|
| Metrics match hand calculations | Met in tests | Integration tests (PGlite, all migrations applied) check CSAT, NPS, distributions, the trend, previous-period change, comparison ranking and averages, the weekday/hour cells and the weakest times against hand-worked data, including the Nairobi day boundary. **Not yet compared against real Neon data in the app.** |
| Members see only assigned locations | Met in tests | Every analytics view, Comments and the export reject another location (`NOT_FOUND`) and return only assigned locations. Comparison averages use the whole organisation but list only the member's locations. **No member account checked in a browser.** |
| Export formula-safe | Met in tests | Cells starting with `=`, `+`, `-`, `@`, tab or carriage return get a leading apostrophe; quoting and the BOM are unit-tested; an exported `=HYPERLINK(...)` answer and an `=Front` option label are neutralised. **Not yet opened in Excel or Google Sheets.** |

BRD first-release criterion "Results, CSV export and the audit log match the requirements marked Must": met in code
and tests for BR-09, BR-10, BR-11 and BR-13 and the audit log, subject to the browser check below.

## Verification run on 2026-12-08

- `npm run lint`, `npm run typecheck`, `npm run build`: clean.
- `npm test`: 199 tests across 13 files, all passing. The tenancy test file now runs 52 tests, with phase 2 matrix cases for
  the sample setting, the device filter, comparison, the weekday/hour view, trend markers, export, comments,
  reveal, and held-aside list, release and delete.
- Neon: migration `20261208000000_phase2_min_sample` applied to the production branch (through the port-443
  script, since port 5432 is unreachable from this machine). No other schema change in phase 2.

## Not verified, or known gaps

1. **No phase 2 page has been checked in a browser.** Results, Compare, When, Comments, Held aside, Audit log,
   the CSV download and the reveal button are verified by tests and the build only. A browser pass with an admin
   account, then a member account, is the next check.
2. **Held aside will be empty in the pilot:** nothing creates suspicious responses until public links and their
   abuse checks arrive in phase 3. The page and actions are tested with responses created directly in the test
   database.
3. **Deleting ordinary (accepted) responses** (BRD "admins can delete responses", Should) and a retention period
   are not built; only held-aside responses can be deleted.
4. **Audit log** shows the newest 200 entries with no paging or filter; enough for a pilot.
5. **CSV export** stops at 50,000 rows and builds the file in memory; fine at pilot volume.
6. Carried over from phase 1 and still open: offline cold start on a real tablet (service worker), the attempt
   limit on `/api/v1/kiosk/pair`, deployment, the fixed East Africa Time zone, customer logos, and over-quota
   flagging (phase 4).

## Before the pilot

- Merge `phase-2` to `main` after review.
- Run the browser check (gap 1) and open one export in Excel and in Google Sheets.
- Deploy to a Vercel preview, then production, in the Neon region; set `APP_URL` to the real domain.
- Add the Vercel firewall rate limit on `/api/v1/kiosk/pair` (and later on public routes).
- Confirm Neon's restore window is at least 7 days on the paid plan and rehearse a restore.
- Pair the pilot tablet, pin the app (`/k/help`), and run one offline-then-online check on it.
- Remove the development test data listed in `docs/phase-1-gate.md`.
- Agree with the pilot site which decision the dashboard should inform, so the gate can be judged at the end.
