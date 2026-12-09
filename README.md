# TrustVault

TrustVault is a private document workspace. Owners can upload, preview, download, share and delete documents. Recipients receive view-only or view-and-download access. Changes take effect on the recipient's next request, and owners can inspect a hash-chained audit trail.

## Architecture

The frontend uses HTML, CSS, browser JavaScript and PDF.js. It generates raster previews in the uploader's browser. Node.js serves a fixed set of static assets and handles all actions at `POST /api/workspace`. PostgreSQL stores accounts, session digests, documents, permissions and the audit ledger. The app uses one `pg.Pool` per server process. Playwright drives the Chromium acceptance walkthrough.

```Shell
frontend/
  index.html
  css/style.css
  js/{workspace,preview}.js
  vendor/pdfjs-LICENSE.txt
backend/
  api/workspace.js
  services/service.js
  database/database.js
database/migrations/
  0001_tables.sql
  0002_ledger.sql
  0003_actions.sql
  0004_identity.sql
scripts/{server,database}.mjs
tests/{gates.test,browser,database}.mjs
docs/THREATS.md
.env.example
.gitignore
package.json
package-lock.json
PROMPTS.md
README.md
```

The local `.env` is ignored by Git. The PDF.js module and worker are served from the locked package at `/vendor/pdf.min.txt` and `/vendor/pdf.worker.min.txt`. The browser verifies both assets before loading them.

## Install and run

Install Node.js 22.13 or newer. Provision a PostgreSQL database and obtain its direct connection URL. For example, open **Connect** in the Neon console, select the database and role, and turn off connection pooling to copy the direct URL. Enable verified TLS and use the provider hostname. [Neon connection strings](https://github.com/neondatabase/website/blob/main/content/faqs/find-database-connection-string-url.md)

```powershell
npm ci
Copy-Item .env.example .env
```

Set `DATABASE_URL` in `.env` using your provider's URL. The migrator needs permission to create tables, functions, indexes and triggers in the target schema. PostgreSQL stores originals and raster pages, so include the database in your backup policy.

| Variable              | Purpose                                                                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`      | Required. PostgreSQL URL of the form `postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=verify-full`. URL-encode special characters in credentials. |
| `NODE_ENV`          | Use `production` for hosted deployments.                                                                                                                |
| `PORT`              | HTTP port, defaults to `3000`.                                                                                                                          |
| `DATABASE_POOL_MAX` | Connections per process, defaults to five. Size it against the provider's connection limit and the number of app processes.                               |
| `PGSSLROOTCERT`     | Optional path to a provider-supplied CA PEM when the issuer is outside Node's trust store.                                                                |
| `CHROME_PATH`       | Optional Chromium executable for browser tests.                                                                                                           |

Managed connections verify the certificate and hostname. Provider URLs with `sslmode=require` still receive full verification in this app. Add `sslmode=disable` only for a non-production PostgreSQL service on loopback that does not offer TLS. Node loads `.env` if present, with already exported variables taking precedence.

If Neon includes `channel_binding=require`, use `channel_binding=prefer` with the current `pg` driver. The app enables channel binding when the server offers it and always verifies hosted TLS.

```powershell
npm run db:migrate
npm start
```

Open http://127.0.0.1:3000. Startup also applies pending migrations. An advisory transaction lock serializes migrators and `tv_migration` records applied files. A failed migration rolls back the current batch. Startup requires a successful database connection before listening.

## Production deployment

Use a Node host that supports a long-running process. Configure `DATABASE_URL` and any CA path through the host's secret settings. Terminate HTTPS at the host and send requests to the port assigned to the app. Keep the Node process behind the HTTPS endpoint.

```sh
npm ci --omit=dev
npm run start:production
```

The production command binds on all interfaces and uses a Secure, host-only cookie. The new layout uses the Node HTTP entry point for deployment. The previous Hatchable-specific entry point was replaced by the Node adapter, so deploy this revision as a Node service.

## API and security

All actions use a JSON POST with `X-TrustVault-Request: 1` on `/api/workspace`.

| Actions                            | Behavior                                                                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `signup`, `login`, `logout`  | Create an account, start a session or invalidate it.                                                                      |
| `list`, `upload`               | List visible documents or store an original and raster preview. Uploads support UTF-8 TXT, PDF, JPEG and PNG up to 2 MiB. |
| `view`, `download`             | Retrieve the permitted raster preview or original.                                                                        |
| `sharing`, `share`, `revoke` | Inspect, grant or revoke document access as owner.                                                                        |
| `delete`, `trail`              | Remove document bytes and grants, or read the owner's paginated audit history.                                            |

Password verifiers use PBKDF2-SHA-256 with 600,000 iterations and a random salt. Session tokens stay in HttpOnly, SameSite=Strict cookies and PostgreSQL stores only token digests. Sessions expire after eight hours. The API rate-limits authentication attempts by username, rejects cross-site requests, disables caching for private responses and sets browser security headers.

The service delegates document authorization and changes to `tv_act()`. A single database statement runs in a transaction that holds the document row lock where applicable and writes the corresponding audit event via `tv_record()`. A failed audit write rolls back the operation. The ledger trigger blocks updates, deletes and truncation. `tv_verify()` checks SHA-256 fingerprints, predecessor hashes, sequence and ledger head. [Threat model](docs/THREATS.md)

## Test

Both suites use `DATABASE_URL`. Each creates a uniquely named schema and drops only that schema on exit. Use a direct connection that supports PostgreSQL startup options and a role with permission to create schemas. Install Google Chrome for the browser suite, or set `CHROME_PATH` for another Chromium executable.

```sh
npm test
npm run test:browser
```

The gates cover authorization, access changes, audit integrity, rollback and session controls. The browser walkthrough exercises signup and login, preview and download, stale access after revocation, persistence across server restart, deletion and logout.

The application uses PostgreSQL as its only database. See [PROMPTS.md](PROMPTS.md) for the original engineering journal.
