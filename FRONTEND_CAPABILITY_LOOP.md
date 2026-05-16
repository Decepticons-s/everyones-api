# Frontend Capability Implementation Loop

## Operating Rules

- Main window owns progress management only: update this tracker, dispatch dev/review agents, validate outcomes, and coordinate commits when ready.
- Dev agents own implementation and tests for a single slice at a time.
- Review agents own independent code review and validation notes after each dev slice.
- Each slice must move through: `Planned -> Dev In Progress -> Review Pending -> Review In Progress -> Changes Requested | Complete`.
- Keep slices small enough to review independently.

## Capability Target

Build a new-api-inspired frontend MVP that turns the current static shells into working operational surfaces for buyers, admins, and suppliers.

## Status Legend

- `Planned`: scoped but not assigned
- `Dev In Progress`: assigned to a dev agent
- `Review Pending`: dev reported complete, awaiting review
- `Review In Progress`: assigned to review agent
- `Changes Requested`: review found blocking issues
- `Complete`: implemented, reviewed, and validated

## Implementation Slices

| ID | Capability | Scope | Status | Dev Owner | Review Owner | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| FE-001 | Buyer API Console | Replace `/buyer` static copy with a working console: API key input, prompt input, model selector, submit action, response/error display, and OpenAI-compatible endpoint guidance. | Complete | dev-fe-001-buyer-console | review-fe-001-buyer-console | Approved with no blocking findings. Typecheck and lint passed; targeted Playwright remained blocked by an existing dev server on port 3001. |
| FE-002 | Model Discovery | Fetch `/api/v1/models` with the provided bearer token, render available models, and feed them into the buyer console selector. | Complete | dev-fe-001-buyer-console | review-fe-001-buyer-console | Completed as part of FE-001 buyer console implementation. |
| FE-003 | Dev API Key Onboarding | Add dev/MVP key bootstrap guidance or action using `/api/auth/dev-buyer-bootstrap` where safe, with clear non-production labeling. | Complete | dev-fe-003-key-onboarding | review-fe-003-key-onboarding | Approved with no blocking findings. Typecheck, lint, and diff-check passed; targeted Playwright blocked by existing dev server on port 3001. |
| FE-004 | Health and Readiness Panel | Replace admin/supplier placeholder status cards with live `/api/health` and `/api/ready` status badges and timestamps. | Complete | dev-fe-004-health-panel-fix | review-fe-004-health-panel-rereview | Approved after security fix. Typecheck, lint, unit and integration tests passed; targeted Playwright blocked by existing dev server on port 3001. |
| FE-005 | Admin Operational Overview | Show real connector/job/model readiness data once backing endpoints exist; otherwise document missing API contracts. | Complete | dev-fe-005-admin-overview | review-fe-005-admin-overview | Approved. No browser-safe read endpoints found; admin page documents missing contracts instead of rendering fake operational data. |
| FE-006 | Supplier Operational Overview | Show supplier connector setup/status/job information once backing endpoints exist; otherwise document missing API contracts. | Complete | dev-fe-006-supplier-overview | review-fe-006-supplier-overview | Approved. No browser-safe supplier read endpoints found; supplier page documents missing contracts instead of rendering fake operational data. |
| FE-007 | Usage/Quota/Billing Surface | Add new-api-like usage/quota/billing views once backing endpoints exist. | Complete | dev-fe-007-usage-scope | review-fe-007-usage-scope | Approved. Internal storage exists for usage/quota/billing concepts, but no browser-safe read routes exist; buyer/admin/supplier pages document missing contracts instead of rendering fake data. |

## Current Loop Iteration

- Active slice: none; final post-E2E review approved.
- Goal: frontend MVP now exposes real supported workflows and explicitly documents missing browser-safe contracts instead of fake operational data.
- Next action: prepare focused commit with frontend loop files only; exclude unrelated automation/docs and local Claude runtime artifacts.

## Review Checklist Per Slice

- Automated checks relevant to the slice pass.
- UI behavior is manually exercised in browser when possible.
- Errors are visible and actionable for users.
- No secrets are hardcoded or logged.
- Code is small, focused, and immutable patterns are used.

## Progress Log

| Date | Event |
| --- | --- |
| 2026-05-02 | Created tracker and selected FE-001 as the first implementation slice. |
| 2026-05-02 | FE-001 Buyer API Console and FE-002 Model Discovery approved; FE-003 Dev API Key Onboarding dispatched. |
| 2026-05-02 | FE-003 Dev API Key Onboarding approved; FE-004 Health and Readiness Panel dispatched. |
| 2026-05-02 | FE-004 Health and Readiness Panel approved after public health/ready response hardening; FE-005 Admin Operational Overview dispatched. |
| 2026-05-02 | FE-005 scoped and approved: no browser-safe admin overview read APIs found; admin page states missing overview contracts instead of rendering placeholder operational data. |
| 2026-05-02 | FE-006 Supplier Operational Overview dispatched with the same real-endpoint-or-missing-contract constraint. |
| 2026-05-02 | FE-006 scoped and approved: no browser-safe supplier overview read APIs found. Supplier page documents missing setup, account health, recent work, model readiness, and account settings read contracts while preserving live status probes. |
| 2026-05-02 | FE-007 Usage/Quota/Billing Surface dispatched with the real-endpoint-or-missing-contract constraint. |
| 2026-05-02 | FE-007 scoped and approved: internal usage/quota/billing storage exists, but no browser-safe read routes are exposed. Buyer/admin/supplier pages document missing contracts instead of rendering fake usage/quota/billing data. |
| 2026-05-02 | Frontend capability loop FE-001 through FE-007 completed. |
| 2026-05-02 | Final buyer error-detail hardening approved: buyer-visible error paths no longer render raw response JSON; details are whitelisted and sensitive-looking values are filtered. |
| 2026-05-02 | Targeted Playwright E2E passed after validation fixes: buyer-visible-flow and shell-routes completed 14/14. |
| 2026-05-02 | Final post-E2E review approved with no CRITICAL/HIGH/MEDIUM findings; only commit-scope/local artifact LOW notes remain. |
