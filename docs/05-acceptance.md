# Acceptance criteria

Use local Supabase and mock provider with deterministic stream/patch fixtures. Live provider smoke test opt-in only with user's own key. Test actual DB RLS, not merely mocks. Include seed demo project for local development only.

| ID | Test | Expected |
|---|---|---|
| A01 | Signup/confirm/login/logout/reset | Valid sessions; protected routes deny anonymous users |
| A02 | Two users A/B access IDs across projects, threads, events, credential endpoints | Denied, no data leakage including via direct DB API |
| A03 | Save/test/replace/remove provider key | Encrypted DB, masked UI, no plaintext in response/logs/browser storage; removed key cannot be used |
| A04 | Missing/invalid key, quota, timeout | Clear error, no fallback billing, manual edit still works |
| G01 | Chat about new topic | Real streamed response; auto-created meaningful node with source link |
| G02 | Discuss same topic again | Existing node updated, no duplicate |
| G03 | UX linked to Data, ask UX about Data | Relevant Data revision included, response source link opens original |
| G04 | Edit Data manually then ask UX | Updated Data is used; old decision not silently reused |
| G05 | Cycles and large graph | Bounded traversal, no infinite loop or cross-project retrieval |
| G06 | Conflicting linked decisions | Conflict shown; both sources retained |
| G07 | Manual create/edit/link/unlink/move/pin | Persist after reload, valid audit and graph revision |
| G08 | Agent command create/edit/link | Same operation pipeline, user-visible actual outcome |
| G09 | Merge/archive/remove | Preview and confirmation; source preservation and safe undo |
| G10 | Concurrent manual/Agent update | 409 or safe replan, no silent lost update |
| G11 | Malformed patch or foreign ID | Reject atomically, no partial commit |
| G12 | Retry or reconnect same request | No duplicate turn/graph patch; persisted status recoverable |
| G13 | Successful chat, graph failure | Answer kept; graph retry available without recharging chat call |
| G14 | Cancel/interrupted stream | Accurate state, no partial answer treated as verified evidence |
| G15 | Prompt injection in linked node | No credential disclosure or unauthorized mutation |
| G16 | Confirmed decision vs AI suggestion | Confirmed decision unchanged unless explicitly superseded/confirmed |
| U01 | Desktop and mobile | Readable responsive UI, keyboard navigation, no major overflow |
| U02 | Export and deletion | JSON/Markdown excludes secrets; deletion scoped to owner |

Definition of done: reproducible setup README, .env.example, migrations, seed, typed code, lint/typecheck, unit/integration/E2E test commands and actual results, production build. List skipped tests and remaining risks. No placeholder success, mock mode visibly labeled, no automatic live spend. Manual verification of UI and real provider integration if environment permits; otherwise document exactly what remains.

## Open-source release gates
- O01: fresh local install launches without Supabase, email, billing or API key; manual graph edits survive restart; no outbound calls in offline/manual mode.
- O02: local vault persistence and wrong-key/tamper failure; export/import excludes secrets; migration/backup restore works.
- O03: run G01–G16 on both adapters, including revision conflicts and idempotency.
- O04: multi-user A01–A04 and RLS isolation pass against actual PostgreSQL; local routes cannot be used to bypass hosted authentication.
- O05: dependency/license review, clean setup and Docker smoke tests; no payment or feature entitlement; public documentation, contribution guide, security reporting instructions, sample graph and demo screenshots.
- O06: update dependency, flag affected nodes with reason and source revision; do not change confirmed downstream decisions; latest context immediately visible; cycles terminate.
- O07: English/Vietnamese UI, no default telemetry, no secrets or user data in fixtures and release assets. Test import with invalid IDs and malicious content, and explicit destructive confirmation.
- O08: real provider integration opt-in; explicitly distinguish unverified live integration from passing mocks. No publication or deployment until maintainer approves.
