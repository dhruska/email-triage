# Email Triage — Spec

A private, self-hosted companion to Gmail. It runs on an always-on Mac at home and is reached from your phone and laptop over Tailscale. It sorts incoming mail with rules and a local LLM, shows what needs you today with suggestions for what to clear, turns unsubscribing into a one-tap decision, keeps a log of recruiter outreach, and can send receipts to a budgeting app. Email content goes only to Google, which already has it.

## Goals

- Triage from phone or laptop: read, categorize, archive and bulk-archive
- A Today page: what needs you now, with suggestions for what to clear
- One-tap unsubscribe from senders you approve
- A passive recruiter log, with alerts for roles that match your criteria
- Receipts captured for an optional budgeting-app integration
- Questions about your mail, old and new, answered by the local model with links to the emails it used

## Non-goals

- Sending or composing mail
- Replacing Gmail: the Gmail app keeps working, and this app's archives and read state show up there
- Deleting mail: the app only labels and archives
- Other mail providers: Gmail only, one account per install

## Principles

- **Suggest, don't act.** The app labels mail on its own, but every archive is a suggestion you confirm, one at a time or as a batch. Unsubscribing always needs your tap. Nothing is ever deleted.
- **Local only.** Classification runs on a local model. No email text goes to a cloud AI service.
- **Store as little as possible.** Full message text is read to classify, then discarded, and fetched live from Gmail when you open an email.

## Architecture

| Layer    | Choice                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------- |
| Client   | React, Vite, TanStack Query, React Router, Tailwind, shadcn/ui; installable to a phone's home screen |
| Server   | Node, Fastify, Drizzle                                                                               |
| Worker   | A separate Node process for sync and classification, so a slow model never blocks the UI             |
| Database | Postgres 17, with its own database and user                                                          |
| Model    | Ollama, listening on localhost only                                                                  |
| Service  | launchd: starts at login, restarts if it stops                                                       |
| Access   | Tailscale Services, at an address such as `mail.your-tailnet.ts.net`                                 |
| Sign-in  | A single password, set from the command line                                                         |

```
Phone / laptop ──(Tailscale)──> Web app ──> Gmail API (read live, archive, label)
                                   │
                                Postgres <── Worker <──> Gmail API (sync every minute)
                                               │
                                               ├──> Ollama (local model)
                                               └──> Budgeting app webhook (optional)
```

The web app and the worker are separate processes. Only the worker talks to the model: anything that needs it, such as sorting or answering a question, is queued in the database for the worker.

## Gmail integration

Use the Gmail API with the `gmail.modify` scope. It can read, label and archive but can't permanently delete. It technically allows sending, so the app simply has no code that sends.

- **Sign-in:** Each user creates their own Google Cloud project with an OAuth desktop client and signs in once on the Mac. The refresh token is stored in the macOS Keychain.
- **Token expiry:** Projects left in "Testing" status get refresh tokens that expire after 7 days. Publish the project as an unverified personal-use app to avoid weekly sign-ins. If that doesn't hold up, fall back to IMAP with an app password.
- **Sync:** Every minute, poll `users.history.list` from the last saved `historyId`. If the history has a gap, fall back to a full inbox list. No Pub/Sub needed.
- **Backfill:** On first run, the model reads the inbox mail that rules couldn't sort, plus mail rules put in Needs you, Bills, Security or Receipts (for summaries and flags). The rest keeps its rule category. Nothing scans All Mail: the unsubscribe queue counts only mail the app has stored, which is everything that has reached the inbox since the first sync.
- **Shows up in Gmail:** Archiving removes the `INBOX` label and reading removes `UNREAD`. Archives made in Gmail come back in the next sync. Categories live in the app; copying them to Gmail as labels (`Triage/Recruiter` and so on) is a possible later option.
- **Reading:** Opening an email shows its whole conversation, fetched live from Gmail in one request: every email in the thread, oldest first, including your replies and emails archived earlier (drafts and trash left out). The email you opened, unread ones and the newest start open, and the rest are one line until tapped. Each shows in its own sandboxed frame. Remote images are blocked by default to stop tracking pixels. Opening a conversation marks it read in Gmail, as the Gmail app does. On an iPhone, iPad or Mac, a Mail button opens the email in Apple Mail, by its `Message-ID` header (read live, not stored), for when you want to reply or act on it there.

### Quota and cost

Free. Every Google Cloud project starts on the Standard Tier, which costs nothing and has published limits. Don't enroll in the paid Scaled Tier, and no billing account is needed. The limit that matters is 6,000 quota units per user per minute.

| Call                      | Units | Typical use                                               |
| ------------------------- | ----- | --------------------------------------------------------- |
| `history.list`            | 2     | Check for new mail once a minute                          |
| `messages.get` (full)     | 60    | Classify a new email                                      |
| `threads.get` (full)      | 120   | Open a conversation to read                               |
| `messages.get` (metadata) | 20    | Sync, and checking headers before a one-click unsubscribe |
| `messages.modify`         | 5     | Archive or label one email                                |

Day-to-day use stays far under the limit. The first backfill doesn't: 5,000 inbox emails is about 300,000 units. The worker therefore:

- runs a rate limiter capped at about 5,000 units a minute, leaving room for the web app's live reads (about 7 conversations a minute)
- backs off exponentially and retries on HTTP 429
- shows backfill progress in the UI

See [Gmail API usage limits](https://developers.google.com/workspace/gmail/api/reference/quota).

## Classification

Each email gets one category plus a few flags. Rules sort what they can, and the local model handles the rest.

| Category             | What lands there                                                     | Default action                                             |
| -------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------- |
| Needs you            | VIP senders, real people writing to you, school and family logistics | Stays in inbox                                             |
| Bills & statements   | Bills, statements, autopay notices                                   | Stays in inbox                                             |
| Security             | Sign-in alerts, password resets, 2FA codes                           | Stays in inbox; alert if unexpected                        |
| Recruiter            | Outreach about jobs                                                  | Logged, then suggested for archive                         |
| Receipts             | Purchase and payment confirmations                                   | Logged, then suggested for archive                         |
| Orders & shipping    | Order updates and tracking                                           | Suggested for archive                                      |
| Newsletters & promos | Bulk mail with a `List-Unsubscribe` header                           | Suggested for archive; counts toward the unsubscribe queue |
| FYI                  | Other automated notifications                                        | Suggested for archive                                      |
| Spam                 | Junk that got past Gmail's filter                                    | Pointed out on Today, to mark as spam in Gmail             |

**Flags:** `priority`, `deadline` (with the date) and `amount` (with the value).

**Pipeline**

1. **Rules:** Gmail's spam label, the user's VIP list and sender rules they've taught it, then built-in header and subject rules (`List-Unsubscribe`, bulk headers, Gmail's tabs, common receipt, order, bill and security subjects).
2. **Local model:** after the first run, every new email except mail Gmail put in Spam. Its input is the sender, subject, date and plain-text body, with quoted replies and signatures removed, cut to about 4,000 characters. Its output is JSON that has to match a schema (Ollama's structured output).
3. **Who decides:** the user's own rules (VIPs, sender rules) and Gmail's spam label always decide the category. Otherwise the model decides when its confidence is at or above the threshold (0.7, a setting); below it, a built-in rule's category stands, and mail no rule matched goes to an Unsorted list to be labeled by hand, with the model's guess offered as one tap. The model adds a summary and flags either way.
4. **Conversations:** every email in a Gmail thread is in the same category. A category chosen by hand covers the whole conversation, including later replies. Otherwise the newest email that has been sorted decides for all of it: by the user's own rules, the model when it's sure enough, or a built-in rule. A reply still waiting for the model, or one the model wasn't sure about that no rule matched, doesn't move the conversation.
5. **Learning:** when the user changes a category, the app offers "always for this sender" (a rule) or saves the email as a prompt example. An example holds the sender, subject, Gmail's snippet and the category, never the body. Learned examples are stored in the database, never in the repo.

The model never triggers an action, so an email that tries to talk it into a category can at worst be mis-sorted. The prompt marks the email as data and tells the model to ignore instructions inside it.

```json
{
  "category": "recruiter",
  "confidence": 0.92,
  "summary": "Acme recruiter asking about a Staff PM role, remote.",
  "flags": { "priority": false, "deadline": null, "amount": null },
  "recruiter": {
    "company": "Acme",
    "role": "Staff PM",
    "level": "Staff",
    "pay": null,
    "location": null,
    "remote": true
  }
}
```

**Default model:** Qwen3.6 35B in Ollama (`qwen3.6:35b`, about 23 GB). The model is chosen on the Mac (`OLLAMA_MODEL` in `.env`), so users can swap in another one, such as Hermes 4.3; Settings shows which is in use. Recommended: an Apple silicon Mac with 32 GB of memory or more.

## Screens

| Screen            | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Today (home)      | A Priority strip, a link to the Inbox's "Needs you" mail with its count, and a suggested batch to clear with one "Archive all" button, one row per conversation. Each conversation in the batch has Keep, which leaves its conversation in the inbox and stops suggesting it, until a new email arrives in it. The batch leaves out kept mail, mail with an alert, mail the model marked priority unless you cleared its alert, and mail with a deadline still to come. Worked out live from inbox mail whenever it's opened; only Keep and cleared alerts are saved. New mail shows in the Inbox as it's sorted                                                                                                                                                                                                                                             |
| Inbox             | The Gmail inbox, one row per conversation, newest first, each labeled with its category: swipe to archive, multi-select to bulk-archive or Keep (with a Kept label and filter, and Stop keeping), filter by category, tap to read the conversation. Archiving or moving a conversation covers all its emails, and counts are of conversations. Group by sender, a toggle remembered on each device, lists senders instead, most emails first, counted over the whole inbox: Archive on a row (or on several chosen senders) clears that sender's emails in the chosen category, with Undo. It covers only that sender's emails, not other people's in the same conversations, and only those shown, so mail that has just arrived isn't archived unseen. Kept emails are left out unless ticked by hand; opening a sender lists its emails to tick or untick |
| Unsubscribe queue | Senders ranked by volume, with Unsubscribe, Keep or Snooze                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Recruiter log     | Every Recruiter email, archived ones too, one row per conversation: company, role, level, pay, location, remote or not, and date. Filterable, each row linking to its email, with details correctable by hand. Not a tab: it opens from the Inbox's Recruiter category and from Settings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Receipts          | Merchant, amount, date and status (pending, sent, skipped)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Ask               | A tab: type a question about your mail and get a short answer with links to the emails it came from, which open in the reader. Shows progress while the worker works ("Searching: roof quote", "Reading 3 emails") and lists your recent questions, each removable, with Clear all                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Settings          | VIP senders, sender rules, alert rules, recruiter criteria, notifications, the model in use (read-only) and its confidence threshold, retention, and the running version with an Update button                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

## Unsubscribe flow

The queue is built from mail the app already stores: everything that has been in the inbox in the last 90 days, including mail archived since. All Mail is never scanned, so a new install's queue starts small and fills in as mail arrives. A sender appears once it has sent two or more emails with a `List-Unsubscribe` header, and only while some of its mail is still in the inbox: once it's all archived, the sender drops off until more arrives. Senders are ranked by how much of it was never read, then by volume. VIP senders never appear. Nothing is unsubscribed without a tap.

1. A sender appears in the queue with its volume, the share left unread, and a sample subject line.
2. The user taps Unsubscribe, Keep or Snooze.
3. If the email has `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058), the server sends the one-click request itself, but only after reading the email's headers live and finding Gmail's own DKIM result says the sender signed both unsubscribe headers. The request goes only over HTTPS, only to public internet addresses (never this Mac, the home network or Tailscale), to the address that was checked, without following redirects. Otherwise the link is shown instead. If a DNS filter such as NextDNS blocked the address (it answered `0.0.0.0` or `::`), the request is still refused, and the app names the blocked address, ready to copy into the filter's allowlist.
4. If it only offers a `mailto:` address or a web link, the app shows it for the user to open, since the app never sends mail.
5. Either way, unsubscribing archives that sender's mail in the inbox (with Undo), and anything else from them is suggested for archive on Today.
6. If mail keeps arriving 10 days later, the sender is marked as ignoring unsubscribes. The app suggests blocking them in Gmail, and offers a sender rule so their mail lands in Today's batch to clear.
7. Keep hides a sender for good; Snooze hides it for 30 days. Both can be undone.

Spam never goes in the queue, because unsubscribing from real spam confirms the address is live. Mark it as spam in Gmail instead.

## Priority alerts

Alerts appear in the Priority strip at the top of Today. Each kind can be turned off in Settings. An alert lasts until the email leaves the inbox or the alert is cleared; reading it doesn't clear it. Each alert has two buttons, each covering its whole conversation and offering Undo: Clear, which removes the alert and keeps the mail in the inbox, and Archive, which also archives it.

**Push notifications.** Each new alert can also reach a phone or computer that turned notifications on in Settings, once per email, within a minute or two. They use standard Web Push through the device's own push service (Apple's for an iPhone, with the app on the Home Screen): no account or third-party relay, and the content is encrypted so only the device can read it. The push service sees only that a small encrypted message went to the device, and when. A notification says why and who from, such as "VIP · Jordan Lee," never the subject or any email text, since it can show on a locked screen. More than two new alerts at once arrive as one notification. Each kind can be turned off for notifications alone, and optional quiet hours hold alerts until they end. Signing out of a device turns its notifications off.

| Trigger              | Rule                                                                                                                                                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VIP sender           | Any sender on the VIP list (empty by default)                                                                                                                                                                                     |
| Security alert       | A new sign-in or password reset. Verification and two-factor codes don't alert, since you asked for them                                                                                                                          |
| Bill due soon        | A due date within 3 days (a setting, 1–14), until the end of the due date                                                                                                                                                         |
| Recruiter match      | Meets the recruiter criteria: minimum yearly pay in one currency, places, and whether remote is fine. No criteria are set by default. Outreach that doesn't state pay gets no alert, but stays in the log with pay marked unknown |
| Model marks priority | A real person with a deadline or a direct question, but not cold outreach such as a recruiter's first message or its follow-ups                                                                                                   |

**Recruiter criteria.** A match is judged on the whole conversation, as the recruiter log shows it: each detail comes from the newest email that states it, so pay in a first email and "remote" in a follow-up count together. A conversation alerts once, on its newest email in the inbox. A match needs every criterion that's set, and stated pay. Pay is compared per year using the top of the range: hourly pay counts as 2,080 hours, monthly as 12 months. Pay in a currency other than the one chosen counts as not stated, since converting would mean asking an outside service. A place matches when the job's location mentions it, ignoring case. With "remote is fine" on, a remote role matches wherever it's based. A hybrid role, with set days in an office, isn't remote; a remote role with an optional office is. Details corrected by hand are used as they are and never overwritten by the model.

## Ask your mail

Ask a question in plain words, such as "When does my car registration expire?" or "What did the roofer quote us last spring?", and the local model finds the answer in your mail. It uses Gmail's own search, which already covers every email in the account, archived ones included, so the app keeps no index of its own.

**How a question is answered**

1. The web app saves the question and the worker picks it up within a couple of seconds, one question at a time. Only the worker talks to the model. A question being answered when the worker stops is answered again when it starts.
2. The model chooses what to do, one step at a time, with read-only tools:
   - **Search Gmail** with a Gmail search query (`from:`, `subject:`, `after:` and so on), returning up to 20 results as sender, subject, date and Gmail's snippet. Drafts, Spam and Trash are left out.
   - **Read emails** from those results, fetched live and prepared as for sorting: plain text, quoted replies and signatures removed, cut to about 4,000 characters each.
   - **Look up the app's own data:** stored mail by category, sender and date, the recruiter log and due dates, for questions such as "How many recruiters wrote this month?" These need no Gmail searches.
3. If a search finds nothing useful, the model tries other words. Each question is limited to 4 searches, 10 emails read (3 at a time) and 3 minutes of searching and reading. When a limit is reached, the model gets one last turn with no tools and answers from what it has, so a question always ends with an answer or with "couldn't find it".
4. The answer is short and names the emails it came from; the model refers to emails by short references (e1, e2…) rather than Gmail IDs, and only emails it was shown in a search, a read or a lookup can be sources, so it can't cite one it made up. A source opens in the reader even if it never reached the inbox, for as long as its answer is kept. When the mail doesn't say, the answer says it couldn't find it rather than guessing.

Each question starts fresh: follow-up questions that build on an earlier answer aren't supported yet. The model thinks before answering here, unlike sorting, since planning searches benefits from it. An answer takes from about 20 seconds to 2 minutes on the default model.

**How it's built.** The answer loop uses Ollama's own tool calling, so each tool call arrives as JSON checked against the tool's definition rather than text to parse. A tool call with bad arguments comes back to the model as a plain error and uses up a step. There's no agent framework: the loop is the app's own code, and it reaches the model only through `server/src/model/ollama.ts`, so the localhost and no-cloud-model checks cover it too.

**Safety.** The tools only search and read, so an email that tries to steer the model can at worst produce a wrong answer, and the sources are there to check. The model can't archive, label, send or change settings from a question. Mail is shown to the model as data, with instructions inside it to be ignored, as for sorting. A question costs at most a few dozen Gmail quota units.

**Notifications.** With notifications on, a finished question sends "Your answer is ready" (or "Your question couldn't be answered"), never the question or the answer, and opens it when tapped. Quiet hours don't hold it, since you just asked.

**Keeping answers.** Questions, answers and the links to their sources are kept for 6 months, then removed. Each can be removed sooner, and Clear all removes them all. Email text read to answer is never stored.

## Budgeting-app integration (optional)

Receipts can be sent to a budgeting app as suggested transactions. It's off unless a webhook URL and API key are set in `.env`. [Pretty Penny](https://github.com/dhruska/pretty-penny) is the first supported target.

- **Payload:** date, payee, amount, memo, a link to the source email, and the Gmail message ID so the same email is never sent twice.
- **Parsers:** dedicated parsers for common senders (Amazon, Venmo) so money amounts come out exact with no LLM involved. For other receipts the local model extracts the details, and those always need approval.
- **Auto-send:** can be turned on per parser once it proves accurate.

## Data, privacy and security

| Data                                            | Stored?                                                                    |
| ----------------------------------------------- | -------------------------------------------------------------------------- |
| Headers (from, to, subject, date, list headers) | Yes                                                                        |
| Gmail's snippet                                 | Yes                                                                        |
| Full body                                       | No: read to classify, then discarded; fetched live when you open the email |
| Summary, category, flags                        | Yes                                                                        |
| Your choices: kept mail, cleared alerts         | Yes, as dates on each email                                                |
| Learned examples (sender, subject, snippet)     | Yes, until removed in Settings                                             |
| Extracted details (company, role, amount)       | Yes                                                                        |
| Questions you ask, their answers and sources    | Yes, for 6 months or until removed                                         |
| Attachments                                     | No                                                                         |
| Gmail refresh token                             | Only in the macOS Keychain                                                 |

- Push notifications go only to the platforms' own push services, encrypted for the device, and carry only the alert's reason and sender. The push signing key is in the macOS Keychain.
- Ollama listens on localhost only, and nothing calls a cloud model. The app refuses an `OLLAMA_URL` off this machine and refuses Ollama's cloud models, which would send the prompt to ollama.com; the self-hosting guide also turns Ollama's cloud features off. Only the worker talks to the model.
- The app is reachable only on the tailnet, and only after signing in. Tailscale's access rules limit its Service to the owner's own user, and the server refuses requests addressed to any host name but its own.
- Its Postgres user can read only its own database.
- Backups hold the same trimmed-down data and nothing more.
- Logs never include message text.
- FileVault should be on, so a stolen Mac doesn't expose the database.
- The summary and Gmail's snippet of archived mail are cleared 12 months after it leaves the inbox, by default (configurable). Headers, categories, sender counts and the recruiter and receipt logs are kept.

## Contributing: keep personal data out

This is a public repo. Code and generic defaults go here. Anything about a specific person stays on their own machine.

- **Settings live in the database.** Never hard-code a person's senders, criteria or schedule. Add a setting with a neutral default instead.
- **No real email in the repo.** Test fixtures, prompt examples and screenshots use made-up mail only (`example.com`, Acme). CI fails if a fixture contains any other email domain.
- **Local data lives outside the repo,** in `~/Library/Application Support/Email Triage/`: labeled test sets, learned examples, logs, dumps and backups.
- **Credentials are never committed.** `.env` and the OAuth client file are gitignored. `.env.example` ships with dummy values.
- **Scan before you commit.** The repo runs gitleaks as a pre-commit hook. Contributors can add their own personal terms to a gitignored blocklist.

## Development setup

Develop on one machine, and run the app on an always-on Mac. Real mail only ever touches the always-on Mac.

|               | Development machine                                                                   | Always-on Mac                                          |
| ------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Gmail account | A test Gmail account                                                                  | Your real account                                      |
| Postgres      | Local dev database                                                                    | Production database                                    |
| Model         | A smaller model in Ollama, or the always-on Mac's Ollama over Tailscale while testing | The default model, localhost only                      |
| Deploy        | Commit and push                                                                       | Settings' Update button, or the update script over SSH |

- **Google Cloud:** one project, owned by the account you'll keep long term. Add both Gmail addresses as test users on the OAuth consent screen.
- **OAuth client file:** `~/Library/Application Support/Email Triage/client_secret.json` on each machine, never in the repo.
- **Agent context:** `CLAUDE.md` points to this spec for feature work and repeats the "keep personal data out" rules.

## Milestones

1. **Gmail sign-in:** OAuth, Keychain storage, and confirming the token stays valid past 7 days. Fall back to IMAP if it doesn't.
2. **Rules-only triage:** sync with the rate limiter and 429 backoff, the first-run backfill with progress shown in the UI, rule-based categories, the inbox view, reading, archiving and bulk-archiving. Also what's needed to use it from a phone: the password sign-in, the launchd service, the Tailscale address, update and status scripts, backups, the installable home-screen app, and CI.
3. **Local model:** Ollama, model-based sorting, the Unsorted list, learning from corrections, settings for the confidence threshold and retention, and clearing summaries and snippets of archived mail after the retention period.
4. **Today and alerts:** the Today page, the Priority strip, and settings for VIP senders, sender rules and alerts. Recruiter-match alerts come with the recruiter criteria in Milestone 6. (First built as a morning and evening digest with set times; changed to a live Today page, since nothing happened at those times and the Inbox already shows new mail.)
5. **Unsubscribe queue:** the queue from stored inbox mail (no All Mail scan), one-click unsubscribe with its safety checks, and the follow-up check.
6. **Recruiter log:** extracted details (read again for mail moved to Recruiter by hand), corrections by hand, filters, the recruiter criteria setting, and recruiter-match alerts.
7. **Budgeting-app integration:** deferred. The webhook, the Amazon and Venmo parsers, and the Receipts screen are on hold; Pretty Penny would first need an endpoint to receive them.
8. **Push notifications** for Priority alerts.
9. **Auto-send** for trusted receipt parsers: deferred with Milestone 7.
10. **Ask your mail:** built in this order:
    1. Gmail search: a read-only `messages.list` with a query in `gmail/api.ts`, and the fake Gmail answering the same queries for tests.
    2. The question queue and the worker's answer loop: tool calls to Ollama with the step, email and time limits, the app-data lookups, checked source links, and `npm run model:check` asking a made-up question.
    3. The Ask tab: asking, progress, the answer with source links, recent questions with Remove and Clear all, removal after 6 months, and the "answer is ready" notification.

Possible later options, not scheduled: category labels in Gmail (`Triage/…`), sorting stored mail again after switching models, follow-up questions in Ask, and a local search index of subjects and snippets if Gmail search proves too literal for Ask.
