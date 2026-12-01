# Email Triage

A private, self-hosted companion to Gmail. It runs on an always-on Mac at home, reached from your phone and laptop over Tailscale. It sorts incoming mail with rules and a local model, builds a morning and evening digest, turns unsubscribing into a one-tap decision, keeps a log of recruiter outreach, and can send receipts to a budgeting app. It never sends or deletes mail, and email content goes only to Google, which already has it.

This project is in early development. The [spec](docs/spec.md) describes what it will do and the order it's being built in. Milestone 1, Gmail sign-in, is in place.

## Setup

You'll need macOS, [nvm](https://github.com/nvm-sh/nvm) and Homebrew.

1. Install the project's Node version, the dependencies, and gitleaks, which the pre-commit hook uses to keep secrets out of commits.

   ```sh
   nvm install
   npm install
   brew install gitleaks
   ```

2. Create a Google Cloud project and a Desktop OAuth client, and save its file as `~/Library/Application Support/Email Triage/client_secret.json`. Follow [Setting up Google Cloud](docs/google-cloud-setup.md).

3. Sign in, then check it worked by listing your newest inbox subjects. Sign-in opens your browser, so on the always-on Mac do it at the Mac or over Screen Sharing, not over SSH.

   ```sh
   npm run gmail:sign-in
   npm run gmail:inbox
   ```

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

## Keeping data private

Never commit real email, `.env` files, the OAuth client file or anything from `~/Library/Application Support/Email Triage/`. Test fixtures use made-up mail at `example.com`. To block your own personal terms (names, addresses, employers) from ever being committed, list them one per line in `.personal-terms.txt`; git ignores that file. See [CLAUDE.md](CLAUDE.md) for the full rules.
