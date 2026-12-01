# Email Triage

A private, self-hosted companion to Gmail: it sorts mail with rules and a local model, builds digests, queues unsubscribes, and logs recruiter outreach and receipts. It runs on an always-on Mac and is reached over Tailscale.

**For any feature work, read [docs/spec.md](docs/spec.md) first.** It is the source of truth for behavior, non-goals, principles and the milestone order. If a request conflicts with the spec, say so before building.

## Hard rules

### Never send or delete mail

- The app reads, labels and archives. Archiving means removing the `INBOX` label. It never sends, drafts, trashes or deletes.
- Never call `messages.send`, anything under `drafts`, `messages.trash`/`untrash`, `messages.delete`, `messages.batchDelete`, or `threads.trash`/`delete`, and never make an HTTP `DELETE` request to Gmail. The `gmail.modify` scope technically allows sending, so the absence of this code is the protection.
- All Gmail access goes through `server/src/gmail/api.ts`, which exposes only the operations the app needs. It's the only file allowed to import `@googleapis/gmail`. `server/src/repo-guards.test.ts` fails the build if either rule is broken. Don't weaken that test to get something working.
- Moving mail to Spam is only ever a suggestion the user confirms, never automatic, because Gmail deletes spam after 30 days.
- Unsubscribing never sends mail: one-click (RFC 8058) requests are HTTP; `mailto:` unsubscribes are shown to the user to act on.

### Keep email content private

- No email text goes to any cloud AI service. Classification runs on Ollama, on localhost only.
- Logs and error messages never include message text, tokens or secrets. Register secrets with `keepSecret()` (`server/src/cli.ts`) so command output redacts them.
- Store as little as possible: full bodies are read to classify, then discarded (see the spec's data table).

## Keep personal data out

This is a public repo. Code and generic defaults go here. Anything about a specific person stays on their own machine.

- **Settings live in the database.** Never hard-code a person's senders, criteria or schedule. Add a setting with a neutral default instead.
- **No real email in the repo.** Test fixtures, prompt examples and screenshots use made-up mail only (`example.com`, Acme). A test fails if any file contains an email address outside `example.com`, `example.org`, `example.net` or `.example`.
- **Local data lives outside the repo,** in `~/Library/Application Support/Email Triage/`: the OAuth client file, labeled test sets, learned examples, logs, dumps and backups.
- **Credentials are never committed.** `.env` and the OAuth client file are gitignored. `.env.example` ships with dummy values. The Gmail refresh token lives only in the macOS Keychain.
- **Scan before you commit.** `.githooks/pre-commit` runs gitleaks (`brew install gitleaks`) and blocks any term in your own gitignored `.personal-terms.txt` (one per line, `#` for comments). `npm install` turns the hook on. Never bypass it with `--no-verify`.

## Stack

Modeled on Pretty Penny (`dhruska/pretty-penny`): same structure and conventions.

| Part            | Choice                                                                      | Status      |
| --------------- | --------------------------------------------------------------------------- | ----------- |
| Workspaces      | npm workspaces: `server` now; `client` arrives in Milestone 2               | In place    |
| Language        | TypeScript, ESM, NodeNext (`.js` suffixes on relative imports), Node 22     | In place    |
| Gmail           | `google-auth-library` (OAuth, PKCE) and `@googleapis/gmail`                 | In place    |
| Tests           | Vitest; MSW fakes Google and fails any request that would reach it          | In place    |
| Lint and format | ESLint (typescript-eslint) and Prettier                                     | In place    |
| Server          | Fastify, Drizzle, Postgres 17 (its own database and user)                   | Milestone 2 |
| Worker          | A separate Node process for sync and classification                         | Milestone 2 |
| Client          | React, Vite, TanStack Query, React Router, Tailwind, shadcn/ui; installable | Milestone 2 |
| Browser tests   | Playwright                                                                  | Milestone 2 |
| Service         | launchd, with install, update and status scripts in `deploy/`               | Milestone 2 |
| Access          | Tailscale Services                                                          | Milestone 2 |
| Model           | Ollama on localhost                                                         | Milestone 3 |

## Conventions

- Clients for outside services take their transport as a parameter or are faked with MSW, so tests never touch the network. Tests never contact Google, Ollama or a budgeting app.
- Environment variables are read through small getters (Pretty Penny's `server/src/env.ts` pattern), never `process.env` scattered through the code.
- Command-line scripts run with `tsx`, keep their logic in an exported function that takes its dependencies, and fail with a `UserError` whose message says what to do next.
- Messages people read are plain sentences that say what happened and what to do.
- Test names describe behavior in plain language.

## Commands

| Command                  | What it does                                                     |
| ------------------------ | ---------------------------------------------------------------- |
| `npm test`               | Runs the unit tests                                              |
| `npm run lint`           | Checks code with ESLint and Prettier                             |
| `npm run format`         | Formats code with Prettier                                       |
| `npm run build`          | Type-checks and builds                                           |
| `npm run gmail:sign-in`  | Signs in to Gmail in the browser and saves the token to Keychain |
| `npm run gmail:inbox`    | Prints the 10 newest inbox subjects                              |
| `npm run gmail:sign-out` | Revokes the token at Google and removes it from Keychain         |
