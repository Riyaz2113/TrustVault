# TrustVault AI prompts and work journal

Riyaz supplied the assessment brief and directed the later PostgreSQL restructuring. Codex performed the original implementation in a separate workspace and later restructured the project in this repository.

**Source and attribution.** The historical user requests below are summaries from the existing journal. The original wording is unavailable in the repository. Review questions summarize Codex's engineering reasoning. Test outcomes come from the recorded Codex sessions. Independent verification by Riyaz is undocumented.

## Scope and deployment

**Request summary (Riyaz).** Help finish the secure sharing assessment from an Antigravity terminal.
**Finding and response.** Workspace inspection found only a screenshot. Start an original project and retain a transferable copy. Hosting's default access is owner-only, so a deployed version still needs a stranger-access check.

## Audit ordering

**Review question.** Does linking each event to the latest hash suffice?
**Finding.** Concurrent requests could choose the same predecessor, and checking adjacent hashes alone could miss deletion of the final event.
**Change.** Lock a singleton ledger head, allocate the next number and digest in the action transaction, verify the head, length, sequence and contents, and reject update, delete and truncate with database triggers.

## Immediate revocation

**Review question.** Could an old file link survive a permission change?
**Finding.** A storage URL could bypass current permissions. Separate authorization and content queries could split the decision across transactions.
**Change.** Store originals and previews in PostgreSQL. Resolve the session, lock the document, load current permissions and write the event in one function call. Retain the owner/document stub after deletion for audit history.

## Authentication and restricted previews

**Review question.** Can an inline PDF or a client-side login callback satisfy the gates?
**Finding.** Inline PDFs expose original bytes. A deferred client-side login callback can lose audit evidence.
**Change.** Use raster previews, enforce separate preview and download permissions, verify passwords server-side, and atomically create session digests and login events. Never log passwords, salts, session tokens or document content.

## Workspace and previews

**Change.** Built the owner workspace and raster previews for PDF, text and image uploads.

## Hosting compatibility

**Review question.** Will the same PDF.js module that works in a browser deploy as a static module?
**Observed failure.** The host rejected pinned PDF.js modules with `Cannot use 'import.meta' outside a module` in its validator. An API-only deployment had not exposed this.
**Change.** Serve byte-identical modules as static assets, check their SHA-256 digests in the browser, and retain the third-party license.

## Security and browser tests

**Change.** Added coverage for access controls, ledger corruption, audit rollback and the two-account browser journey.

## PDF compatibility and verification

**Observed failures.** The browser test's close button accessible name was `Close dialog`, not `Close`. Chromium then reported `getOrInsertComputed is not a function` while rendering a real PDF.
**Change.** Use PDF.js's pinned legacy build, update both integrity values, and test PDF upload and preview, exact text download bytes, and stale access after revocation.
**Recorded verification (Codex).** The walkthrough exercised a real PDF upload and raster preview, checked the exact bytes of a text download, and tested a stale View control after revocation. The hosting handler responded successfully. Public access to the permanent hosting URL remained unverified.

## PostgreSQL restructuring and data disposition

**Request summary (Riyaz).** Restructure the existing app around managed PostgreSQL, remove PGlite, retain security controls, and verify the functionality.
**Change.** Moved frontend assets, backend modules, migrations and the threat model into their current folders. The Node service uses `pg.Pool`, verified hosted TLS, migration locking and required `DATABASE_URL`. Both test suites use isolated schemas in the same Neon database. Removed PGlite from application dependencies.
**Data disposition.** Inspected a copy of the old vault and verified its ledger. The old records were not imported. Riyaz said the data was unimportant and explicitly asked to remove local storage. The local directory was deleted without importing those records.
**Recorded verification (Codex).** Neon reported four applied migrations and a valid ledger. `npm test` passed all seven database gates. `npm run test:browser` passed the Chromium walkthrough, including restart persistence, sharing, revocation, deletion and logout. The startup smoke check served the UI with security headers.
