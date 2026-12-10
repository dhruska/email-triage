# Email Triage

A private, self-hosted companion to Gmail. It runs on an always-on Mac at home, and you reach it from your phone or laptop over Tailscale. It sorts your mail with rules and a model running on the Mac, shows what needs you today, suggests what to clear in one go, and makes unsubscribing a one-tap decision. It never sends or deletes mail, and email text never goes to a cloud AI service.

<p align="center">
  <img src="docs/images/today.png" alt="The Today screen: a Priority strip with alerts for a direct question, a new sign-in, a bill due soon and a password reset, then a link to Needs you and a batch of mail suggested to clear, grouped by category." width="300">
  &nbsp;&nbsp;
  <img src="docs/images/inbox.png" alt="The Inbox: conversations newest first, each with its category and a one-sentence summary from the local model." width="300">
</p>

<p align="center"><em>Today and the Inbox on a phone, with made-up mail.</em></p>

## What it does

- **Sorts mail** into categories such as Needs you, Bills, Security, Recruiter, Receipts and Newsletters, using your VIP list and sender rules first, then built-in rules and a local model in [Ollama](https://ollama.com). Corrections you make teach it.
- **Today** shows Priority alerts (VIPs, new sign-ins, bills due soon, direct questions with a deadline, recruiter outreach that meets your criteria), and a batch of everything else that's safe to clear, archived with one tap. Keep anything you want to leave in the inbox and it stops being suggested.
- **Inbox** lists conversations newest first, each with a one-sentence summary. Swipe to archive, select several to archive, keep or recategorize them, and read conversations in a sandboxed view with remote images blocked.
- **Unsubscribe** ranks senders by how much of their mail goes unread. One-click unsubscribe runs only after Gmail confirms the sender signed the request; otherwise you get the link.
- **Ask** answers questions about your mail, old and new ("What did the roofer quote us last spring?"). The local model searches Gmail, reads what it finds and answers with links to the emails it used, in a minute or two.
- **Recruiter log** records every recruiter conversation: company, role, level, pay, location and whether it's remote.
- **Push notifications** for alerts, saying only why and who from, never the subject or text.

### Privacy

- The app reads, labels and archives. It never sends, drafts, trashes or deletes mail.
- Sorting and Ask run on Ollama on the Mac itself; the app refuses cloud models.
- It stores headers, labels, Gmail's snippet and the model's summary, not email bodies. Bodies are fetched live when you read or sort an email, or when Ask reads one. Ask's questions and answers are kept for 6 months.
- It's reachable only over your tailnet, behind a password.

The [spec](docs/spec.md) has the full design. Everything in it is built except sending receipts to a budgeting app, which is on hold.

## Setup

You'll need macOS, [nvm](https://github.com/nvm-sh/nvm), Homebrew and Postgres 17.

1. Install Postgres and gitleaks, which the pre-commit hook uses to keep secrets out of commits, then create the databases.

   ```sh
   brew install postgresql@17 gitleaks
   brew services start postgresql@17
   /opt/homebrew/opt/postgresql@17/bin/createdb email_triage_dev
   /opt/homebrew/opt/postgresql@17/bin/createdb email_triage_test
   ```

2. Install the project's Node version and dependencies, and create your local environment file. Git ignores it.

   ```sh
   nvm install
   npm install
   npx playwright install chromium
   cp .env.example .env
   ```

3. **Try it without a Google account.** This runs everything against a fake Gmail full of made-up mail, on its own database. The first time, it prints the command to set that database's password.

   ```sh
   npm run dev:fake-gmail
   ```

   Then open <http://localhost:5273>. To have a new made-up email arrive, run `curl -X POST http://127.0.0.1:4841/control/deliver`; the worker picks it up within a minute.

4. **Use your own Gmail.** Follow [Setting up Google Cloud](docs/google-cloud-setup.md), then sign in, set the app's password, and start it. On your development machine, use a test Gmail account; your real mail belongs only on the always-on Mac. Sorting with the model needs [Ollama](https://ollama.com) running with a model downloaded (`ollama pull qwen3.6:35b`, or set `OLLAMA_MODEL` in `.env` to a smaller one); without it, mail is sorted by rules alone. The fake Gmail in step 3 comes with a fake model, so it needs neither.

   ```sh
   npm run gmail:sign-in
   npm run db:migrate
   npm run set-password
   npm run dev
   ```

   Then open <http://localhost:5173>.

To run it at home and use it from your phone, follow [Running Email Triage at home](docs/self-hosting.md).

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
| `npm run model:check`    | Checks Ollama and the model on made-up emails, including job details   |
| `npm run model:eval`     | Measures the model against mail you sorted by hand; prints counts only |
| `npm run backup`         | Backs up the database to `BACKUP_DIRS` now                             |
| `npm run backup:check`   | Restores the newest backup into a throwaway database to prove it works |

## Keeping data private

Never commit real email, `.env` files, the OAuth client file or anything from `~/Library/Application Support/Email Triage/`. Test fixtures use made-up mail at `example.com`. To block your own personal terms (names, addresses, employers) from ever being committed, list them one per line in `.personal-terms.txt`; git ignores that file. See [CLAUDE.md](CLAUDE.md) for the full rules.
