# Email Triage

A private, self-hosted companion to Gmail: it sorts mail with rules and a local model, shows what needs you today, queues unsubscribes, and logs recruiter outreach and receipts. It runs on an always-on Mac and is reached over Tailscale.

**For any feature work, read [docs/spec.md](docs/spec.md) first.** It is the source of truth for behavior, non-goals, principles and the milestone order. If a request conflicts with the spec, say so before building.

## Hard rules

### Never send or delete mail

- The app reads, labels and archives. Archiving means removing the `INBOX` label. It never sends, drafts, trashes or deletes.
- Never call `messages.send`, anything under `drafts`, `messages.trash`/`untrash`, `messages.delete`, `messages.batchDelete`, or `threads.trash`/`delete`, and never make an HTTP `DELETE` request to Gmail. The `gmail.modify` scope technically allows sending, so the absence of this code is the protection.
- All Gmail access goes through `server/src/gmail/api.ts`, which exposes only the operations the app needs. It's the only file allowed to import `@googleapis/gmail` (type-only imports aside) and the only one that changes labels. It may change only `INBOX` (archive, undo) and `UNREAD` (mark read), because adding `TRASH` or `SPAM` is how Gmail trashes mail. `server/src/repo-guards.test.ts` fails the build if any of this is broken. Don't weaken it to get something working.
- Moving mail to Spam is only ever a suggestion the user confirms, never automatic, because Gmail deletes spam after 30 days.
- Unsubscribing never sends mail: one-click (RFC 8058) requests are HTTP; `mailto:` unsubscribes are shown to the user to act on.
- A request to an address taken from an email goes only through `server/src/unsubscribe/one-click.ts`: HTTPS on port 443, only to public internet addresses (never this Mac, the home network or Tailscale), pinned to the checked address, no redirects, a 10-second timeout. It's sent only after Gmail's own DKIM result shows the sender signed the unsubscribe headers (`unsubscribe/dkim.ts`); otherwise the link is shown instead. `repo-guards.test.ts` lists every file allowed to make HTTP requests.

### Keep email content private

- No email text goes to any cloud AI service. Classification runs on Ollama, on localhost only. `server/src/model/ollama.ts` is the only code that talks to it: it refuses addresses off this machine and Ollama's cloud models (which pass prompts to ollama.com), and only the worker and command-line scripts use it, never the web app. `repo-guards.test.ts` checks this.
- Push notifications say only why and who from ("VIP · Jordan Lee"), never the subject or email text. Only `server/src/push/send.ts` sends them, encrypted, and only to the platforms' push services (Apple, Google, Mozilla, Microsoft). The signing key stays in the Keychain.
- Logs and error messages never include message text, tokens or secrets. Register secrets with `keepSecret()` (`server/src/cli.ts`) so command output redacts them.
- Store as little as possible: sync stores headers, labels and Gmail's snippet only, and the model adds a one-line summary, flags and extracted details. Bodies are fetched live to read or classify, and never stored or cached (see the spec's data table). Summaries and snippets of archived mail are cleared after the retention period (`server/src/classify/retention.ts`). Learned examples hold the sender, subject and snippet, never the body.
- Emails are shown only in the sandboxed frame built by `client/src/lib/emailFrame.ts`: no scripts, remote content stripped before it reaches the frame, and a content policy as a backstop. Never render email HTML anywhere else.

## Keep personal data out

This is a public repo. Code and generic defaults go here. Anything about a specific person stays on their own machine.

- **Settings live in the database.** Never hard-code a person's senders, criteria or schedule. Add a setting with a neutral default instead.
- **No real email in the repo.** Test fixtures, prompt examples and screenshots use made-up mail only (`example.com`, Acme). A test fails if any file contains an email address outside `example.com`, `example.org`, `example.net` or `.example`.
- **Local data lives outside the repo,** in `~/Library/Application Support/Email Triage/`: the OAuth client file, labeled test sets, learned examples, logs, dumps and backups.
- **Credentials are never committed.** `.env` and the OAuth client file are gitignored. `.env.example` ships with dummy values. The Gmail refresh token lives only in the macOS Keychain.
- **Scan before you commit.** `.githooks/pre-commit` runs gitleaks (`brew install gitleaks`) and blocks any term in your own gitignored `.personal-terms.txt` (one per line, `#` for comments). `npm install` turns the hook on. Never bypass it with `--no-verify`.

## Stack

Modeled on Pretty Penny (`dhruska/pretty-penny`): same structure and conventions.

| Part          | Choice                                                                            | Status   |
| ------------- | --------------------------------------------------------------------------------- | -------- |
| Workspaces    | npm workspaces: `server` (API, worker, scripts) and `client`                      | In place |
| Language      | TypeScript, ESM, NodeNext on the server (`.js` suffixes on relative imports)      | In place |
| Gmail         | `google-auth-library` (OAuth, PKCE) and `@googleapis/gmail`, only in `gmail/`     | In place |
| Server        | Fastify, Drizzle, Postgres 17 (its own database and user)                         | In place |
| Push          | `web-push` (Web Push with VAPID), sent by the worker; a service worker shows them | In place |
| Dates         | `date-fns` and `@date-fns/tz`: due dates and quiet hours in the Mac's time zone   | In place |
| Worker        | `server/src/worker.ts`, a separate process that syncs Gmail every minute          | In place |
| Client        | React, Vite, TanStack Query, React Router, Tailwind; installable to a phone       | In place |
| Tests         | Vitest; MSW and a fake Gmail (`server/src/fake-gmail/`) stand in for Google       | In place |
| Browser tests | Playwright, against the fake Gmail, at desktop and phone sizes                    | In place |
| Service       | Two launchd agents (web app, worker), with scripts in `deploy/`                   | In place |
| Access        | Tailscale Services, limited to the owner; see `docs/self-hosting.md`              | In place |
| CI            | GitHub Actions: secrets scan, lint, build, unit and browser tests                 | In place |
| Model         | Ollama on localhost, through the official `ollama` package, in the worker         | In place |

## Conventions

- Develop against the fake Gmail (`npm run dev:fake-gmail`) or a test Gmail account; real mail belongs only on the always-on Mac.

- Clients for outside services take their transport as a parameter or are faked with MSW, so tests never touch the network. Tests never contact Google, Ollama or a budgeting app.
- Environment variables are read through small getters (Pretty Penny's `server/src/env.ts` pattern), never `process.env` scattered through the code.
- Command-line scripts run with `tsx`, keep their logic in an exported function that takes its dependencies, and fail with a `UserError` whose message says what to do next.
- Messages people read are plain sentences that say what happened and what to do.
- Test names describe behavior in plain language.

## Commands

| Command                  | What it does                                                           |
| ------------------------ | ---------------------------------------------------------------------- |
| `npm run dev`            | Starts the API, the worker and the app, using your Gmail sign-in       |
| `npm run dev:fake-gmail` | Starts everything against a fake Gmail full of made-up mail            |
| `npm test`               | Runs all unit, API and browser tests                                   |
| `npm run test:unit`      | Runs unit and API tests only                                           |
| `npm run test:e2e`       | Runs Playwright browser tests only                                     |
| `npm run lint`           | Checks code with ESLint and Prettier                                   |
| `npm run format`         | Formats code with Prettier                                             |
| `npm run build`          | Type-checks and builds the app, server and worker                      |
| `npm run db:generate`    | Generates a migration from schema changes                              |
| `npm run db:migrate`     | Applies migrations to `DATABASE_URL`                                   |
| `npm run set-password`   | Sets or changes the app's sign-in password                             |
| `npm run gmail:sign-in`  | Signs in to Gmail in the browser and saves the token to the Keychain   |
| `npm run gmail:inbox`    | Prints the 10 newest inbox subjects                                    |
| `npm run gmail:sign-out` | Revokes the token at Google and removes it from the Keychain           |
| `npm run model:check`    | Checks Ollama and the model, and times three made-up emails            |
| `npm run model:eval`     | Measures the model against mail you sorted by hand; prints counts only |
| `npm run backup`         | Backs up the database to `BACKUP_DIRS` now                             |
| `npm run backup:check`   | Restores the newest backup into a throwaway database to prove it works |
