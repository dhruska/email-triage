# Running Email Triage at home

This guide sets up Email Triage on a Mac that stays on at home, such as a Mac mini, and makes it reachable from your phone and laptop through [Tailscale](https://tailscale.com). It runs directly on macOS, without Docker. Your real Gmail only ever touches this Mac.

When you're done:

- Postgres, Ollama and Email Triage's two services, the web app and the worker that syncs and sorts Gmail, start on their own whenever you log in to the Mac.
- Mail is sorted by a local model in Ollama, on this Mac. Email text never goes to a cloud AI service.
- Email Triage is reachable only on your tailnet, only by you, at its own HTTPS address like `https://mail.your-tailnet.ts.net`, through [Tailscale Services](https://tailscale.com/docs/features/tailscale-services). Nothing is open to your home network or the internet.
- Updating is a button in Settings, or one command.

You'll need an Apple silicon Mac on macOS 13 or later with 32 GB of memory or more for the default model, a Tailscale account with this Mac and your other devices on it, a Google Cloud project set up as in [Setting up Google Cloud](google-cloud-setup.md), and about half an hour.

## 1. Set up the Mac

In **System Settings**:

- **Energy**: turn on **Prevent automatic sleeping when the display is off** and **Start up automatically after a power failure**. In Terminal, `sudo pmset -a sleep 0` and `sudo pmset -a autorestart 1` do the same.
- **Privacy & Security → FileVault**: turn it on, so a stolen Mac doesn't expose your mail's headers and summaries. The Mac then waits at the login screen after any restart, including after a power cut. Log in, and everything starts. You can lock the screen afterward; it keeps running.

Email Triage runs as you, in your login session, because the worker reads the Gmail sign-in from your login Keychain, which is unlocked only while you're logged in.

## 2. Install the tools

1. Install [Homebrew](https://brew.sh), following the instructions on its home page. It also installs Git.
2. Install [nvm](https://github.com/nvm-sh/nvm#installing-and-updating), following its README, then open a new Terminal window.
3. Install Postgres 17 and gitleaks, and start Postgres. `brew services` starts it whenever you log in.

   ```sh
   brew install postgresql@17 gitleaks
   brew services start postgresql@17
   ```

4. Create a database user with a password, and a database it owns. The user can read only its own database. Choose a long password of letters and numbers, so it can go into a URL as is.

   ```sh
   /opt/homebrew/opt/postgresql@17/bin/createuser --pwprompt email_triage
   /opt/homebrew/opt/postgresql@17/bin/createdb --owner email_triage email_triage
   ```

5. Make Postgres require that password. Open `/opt/homebrew/var/postgresql@17/pg_hba.conf` in a text editor. At the end, in every line starting with `host`, change `trust` to `scram-sha-256`. Then restart Postgres:

   ```sh
   brew services restart postgresql@17
   ```

   Postgres listens only on the Mac itself, so other devices can't reach it.

6. Install [Ollama](https://ollama.com), which runs the model that sorts mail, and start it. Like Postgres, it listens only on the Mac itself; don't set `OLLAMA_HOST`, which would open it to other devices.

   ```sh
   brew install ollama
   brew services start ollama
   ```

7. Turn off Ollama's cloud features. Ollama can run "cloud" models that send what they're given to ollama.com. Email Triage refuses those models anyway; this switches them off in Ollama too. If `~/.ollama/server.json` already exists, add the setting to it instead.

   ```sh
   mkdir -p ~/.ollama
   echo '{"disable_ollama_cloud": true}' > ~/.ollama/server.json
   brew services restart ollama
   ```

8. Download the model, about 23 GB:

   ```sh
   ollama pull qwen3.6:35b
   ```

   To use another model, download it, set `OLLAMA_MODEL` to its name in `.env` (step 3), and restart the services with `deploy/install-service.sh`. **Settings** shows the model in use. Cloud models, whose names end in `cloud`, aren't accepted.

   The model takes memory only while it's sorting: Ollama loads it when mail arrives and frees the memory about a minute after the last email is sorted. On a Mac with less than 32 GB, choose a smaller model such as `qwen3:14b` (about 9 GB).

## 3. Get the code

```sh
git clone https://github.com/dhruska/email-triage.git ~/email-triage
cd ~/email-triage
nvm install
npm ci
cp .env.example .env
chmod 600 .env
```

Edit `.env` so it holds these lines, with your database password and your tailnet's name:

```sh
DATABASE_URL=postgres://email_triage:YOUR_DATABASE_PASSWORD@localhost:5432/email_triage
API_PORT=4740
HOST=127.0.0.1
SECURE_COOKIES=true
# Its address, from step 7: mail, then your tailnet's name, which the Tailscale admin console shows under DNS.
PUBLIC_URL=https://mail.your-tailnet.ts.net
# Filled in under Backing up.
BACKUP_DIRS=
# Optional: the Ollama model that sorts mail, if not the default qwen3.6:35b.
# OLLAMA_MODEL=qwen3.6:35b
```

The server answers only to `PUBLIC_URL`'s host and to this Mac's own addresses, so requests through Tailscale are refused until `PUBLIC_URL` is right.

## 4. Build and set up the database

```sh
npm run build
npm run db:migrate
npm run set-password
npm run model:check
```

`set-password` asks for the password you'll sign in with, twice, without showing it. It must be at least 12 characters. `model:check` confirms Ollama is running with the model, that the model runs on this Mac, and that cloud features are off, then times it on a few made-up emails and checks it reads pay and remote from recruiter mail. The first email is slow while the model loads.

## 5. Sign in to Gmail

Put the Desktop OAuth client file at `~/Library/Application Support/Email Triage/client_secret.json`, as in [Setting up Google Cloud](google-cloud-setup.md), then sign in with your real Gmail account:

```sh
npm run gmail:sign-in
npm run gmail:inbox
```

Sign-in opens a browser on this Mac, so do it at the Mac itself or over Screen Sharing, not over SSH. The token is saved in your login Keychain.

## 6. Start the services

```sh
deploy/install-service.sh
deploy/status.sh
```

Both services start now and whenever you log in, and restart if they stop. The worker's first sync fetches the headers of everything in your inbox; the app shows its progress. Then the local model reads the mail the rules couldn't sort, plus mail in Needs you, Bills, Security and Receipts, newest first. That takes a few seconds per email, so a large inbox can take hours; the app shows how many are left, and new mail goes ahead of the backlog. `status.sh` should show everything OK except Tailscale, which comes next.

## 7. Give it an address through Tailscale

Tailscale Services gives Email Triage its own name on your tailnet, served from this Mac, with an HTTPS certificate. These steps use the name `mail`.

1. **Use Tailscale's standalone app**, version 1.86 or later. The App Store version can't host Services. If you have it, quit and delete it, then install the app from [Tailscale's website](https://tailscale.com/download/mac) and sign in.
2. **Find Tailscale's command line tool.** If `tailscale version` works in Terminal, use `tailscale`. Otherwise add this line to `~/.zshrc` and open a new Terminal window:

   ```sh
   alias tailscale=/Applications/Tailscale.app/Contents/MacOS/Tailscale
   ```

3. **Turn on MagicDNS and HTTPS Certificates** in the [Tailscale admin console](https://login.tailscale.com/admin/dns), under **DNS**.
4. **Allow a server tag, let it serve `mail`, and let only you reach it.** In the admin console's **Access controls**, add these inside the policy's outer braces, merging with any `tagOwners`, `autoApprovers` or `grants` already there, and save. Use the email address you sign in to Tailscale with.

   ```json
   "tagOwners": { "tag:server": [] },
   "autoApprovers": { "services": { "svc:mail": ["tag:server"] } },
   "grants": [
     { "src": ["you@example.com"], "dst": ["svc:mail"], "ip": ["443"] }
   ],
   ```

   A grant only ever adds access. If your policy also has Tailscale's default grant that lets everything reach everything (`"src": ["*"], "dst": ["*"]`), anyone on your tailnet can still reach `mail`. On a tailnet that's only you, that's fine. If you share your tailnet, replace that default with grants for what each person needs, so the one above is the only way to reach `mail`.

5. **Tag this Mac.** On the **Machines** page, open its **⋯** menu, choose **Edit tags**, add `tag:server`, and save. Only tagged devices can host Services. A tagged device belongs to the tailnet rather than to you, its key no longer expires, and it can't go back to having no tags.
6. **Define the Service.** On the **Services** page, choose **Advertise**, then **Define a Service**. Name it `mail`, with the port `tcp:443`.
7. **Serve Email Triage under it**, from its port:

   ```sh
   tailscale serve --service=svc:mail --https=443 127.0.0.1:4740
   tailscale serve status
   ```

   It runs in the background. If the **Services** page shows this Mac as pending, select **Approve**.

8. **Check.** `PUBLIC_URL` in `.env` must be `https://mail.` followed by your tailnet's name and `.ts.net`, with no slash at the end. If you changed it, run `deploy/install-service.sh`. Then `deploy/status.sh` should show everything OK.

## 8. Use it

On your phone and laptop, open `https://mail.your-tailnet.ts.net` and sign in. Your devices need to be connected to Tailscale, which works from anywhere.

On an iPhone, in Safari, tap Share, then **Add to Home Screen**, for an icon that opens Email Triage full screen.

### Notifications

Priority alerts can reach your phone when the app is closed. On an iPhone (iOS 16.4 or later), open Email Triage from the Home Screen icon, go to Settings, tap **Notify this device**, allow notifications, and tap **Send a test**. Each device turns them on for itself.

They come through Apple's push service (Google's or Mozilla's on other devices), encrypted so only your device can read them, with no account to set up. The signing key is made the first time and kept in the Keychain under "Email Triage." Each notification says only why and who from, never the subject.

### Checking how well it sorts

Once you've sorted some mail by hand, or added sender rules, measure the model against your own choices:

```sh
npm run model:eval
```

It fetches each of those emails from Gmail, sorts it, and lets it go, printing only counts: how many it got right, by category and by how sure it was, and how long each took. Nothing is saved. Add `-- --model <name>` to try another downloaded model before switching to it in `.env`, or `-- --limit 200` to measure more. If it's often right when it's unsure, lower **Confidence needed** in Settings; if it's often wrong when it's sure, raise it.

## Updating

In the app, open **Settings → App version** and select **Check for updates**. It lists what's new on GitHub; **Update now** installs it. It takes a few minutes and shows each step, then the page reloads on the new version.

Or, on the Mac:

```sh
cd ~/email-triage
deploy/update.sh
```

Both do the same thing: back up the database (if backups are set up), get the latest code, install, build, update the database, restart the services and check the app answers. If a step fails, the update goes back to the version it started from and restarts that, so the app stays up, and Settings says which step failed. Database changes run all or nothing, and the backup is there if one ever needs undoing.

The button works by starting a background job, the updater, which `deploy/install-service.sh` installs. The web app can't run the update itself, because updating restarts it. Two things to know:

- **Whatever is on GitHub's main branch is what gets installed.** Anyone who can push to the repo can update this Mac with one press, the same as if you ran `deploy/update.sh` yourself.
- **The updater reaches GitHub without a Terminal open,** so its access can't depend on a password prompt. A deploy key without a passphrase or the GitHub CLI's saved sign-in both work. If it can't connect, Settings shows Git's message.

Its log is `~/Library/Logs/EmailTriage/com.emailtriage.updater.log`.

## Backing up

Every night at 3am, Email Triage saves a copy of its database to each backup folder you choose, checks that the copy reads back, and removes old ones. It keeps every backup from the last 30 days, plus the first backup of each month for a year. Backups hold the same trimmed-down data as the database: headers, snippets, summaries, categories and your settings, never full emails or the Gmail token. That's still private, so backups should only go somewhere encrypted.

1. **Choose encrypted folders.** `~/Library/Application Support/Email Triage/backups` is on this Mac's FileVault-encrypted disk. For a copy that survives losing the Mac, add a folder on an external drive formatted **APFS (Encrypted)**, or in iCloud Drive with **Advanced Data Protection** turned on.

2. **Add the folders to `.env`**, separated by a colon. Spaces are fine, and `~` means your home folder.

   ```sh
   BACKUP_DIRS=~/Library/Application Support/Email Triage/backups:/Volumes/YOUR_DRIVE/Email Triage Backups
   ```

3. **Back up once, and check the backup restores.** The check restores the newest backup into a throwaway database, compares it with your data, and deletes it.

   ```sh
   mkdir -p ~/Library/Application\ Support/Email\ Triage/backups
   npm run backup
   npm run backup:check
   ```

4. **Install the nightly job.**

   ```sh
   deploy/install-backups.sh
   ```

   It prints the path of the program that runs backups. macOS doesn't let background jobs write to external drives without permission, so in **System Settings → Privacy & Security → Full Disk Access**, select **+**, press **Command-Shift-G**, paste that path, and add it. After an update that changes the project's Node version, add the new path the same way; `status.sh` shows a failed backup if so.

`deploy/status.sh` shows each folder's newest backup, and fails if one is missing or more than 36 hours old. Every so often, run `npm run backup:check` to confirm backups still restore.

### Restoring a backup

```sh
deploy/restore.sh "/Volumes/YOUR_DRIVE/Email Triage Backups/email-triage-2026-11-21-030000.dump"
```

It asks you to type `restore` to confirm. Then it backs up the current data, stops both services, replaces everything with the backup, and starts them again. Every device is signed out. The next sync catches up with anything that changed in Gmail since the backup.

## Signing out of Gmail

To cut Email Triage off from your Gmail, for example if this Mac is lost, remove Email Triage at your Google account's [third-party connections](https://myaccount.google.com/connections) from any device. At the Mac, `npm run gmail:sign-out` does the same and removes the token from the Keychain.

## Troubleshooting

Start with `deploy/status.sh`, which checks each part.

- **Postgres isn't running**: `brew services restart postgresql@17`.
- **A service isn't loaded**: `deploy/install-service.sh`.
- **Email Triage doesn't answer**: read the end of its log, `~/Library/Logs/EmailTriage/com.emailtriage.server.log`. A wrong `DATABASE_URL` shows up there.
- **Gmail sync shows a problem**: the message says what to do. Signing in again is `npm run gmail:sign-in`, at the Mac. If it happens every 7 days, the Google Cloud project is still in Testing; see [Setting up Google Cloud](google-cloud-setup.md). The worker's log is `~/Library/Logs/EmailTriage/com.emailtriage.worker.log`; it never contains email text.
- **The app says the local model isn't running**: `brew services restart ollama`, then `npm run model:check`. Until it's back, new mail keeps its rule category or waits in Unsorted, and is sorted once the model returns.
- **The model isn't downloaded**: `ollama pull` followed by the model's name, which Settings shows. Or set `OLLAMA_MODEL` in `.env` to one you have, then run `deploy/install-service.sh`.
- **Sorting is slow or the Mac runs out of memory**: switch to a smaller model, such as `qwen3:8b`: download it, set `OLLAMA_MODEL=qwen3:8b` in `.env`, and run `deploy/install-service.sh`. `npm run model:eval -- --model qwen3:8b` shows how well it sorts first.
- **"This address isn't one Email Triage answers to"**: `PUBLIC_URL` in `.env` doesn't match the address you opened. Fix it, then `deploy/install-service.sh`.
- **Tailscale isn't serving**: `tailscale serve status`. If `svc:mail` is missing, run step 7's `tailscale serve --service=…` again.
- **The address doesn't load**: check that Tailscale is connected on the device you're using, and that the grant in step 4 names the address you sign in to Tailscale with.
- **A backup folder fails**: the status line says why. "Doesn't exist" usually means the drive isn't connected. "Not allowed" means the Full Disk Access step under Backing up is needed again.
- **Unsubscribe shows a link instead of unsubscribing**: the app one-clicks only when Gmail confirms the sender signed the unsubscribe headers, and only to a secure public web address. The message says which check failed. Use the link or email it shows, then tap "I've unsubscribed."
- **Unsubscribe says a DNS filter blocked the address**: a filter such as NextDNS or Pi-hole, used by this Mac directly or through Tailscale's DNS settings, blocks that website. Copy the address, add it to the filter's allowlist, then try again. If you open the link yourself instead, the filter on your phone or laptop may block it too.
- **Notifications don't arrive**: send a test from Settings. On an iPhone, the app must be opened from its Home Screen icon, and notifications allowed for it under Settings → Notifications. If the test fails, the worker's log says why; a device whose push address stopped working is removed, so turn notifications on again there. If Apple refuses the signature, set `PUSH_CONTACT` in `.env` to a `mailto:` address of yours and restart the services.
- **Forgot the password**: `npm run set-password` sets a new one and signs out every device.
- **Update now says the update didn't start**: the updater isn't installed. Run `deploy/update.sh` once on the Mac, which installs it.
- **An update stopped partway**: Settings says which step, and the end of `~/Library/Logs/EmailTriage/com.emailtriage.updater.log` says why. If it couldn't go back to the previous version either, run `deploy/update.sh` on the Mac and read what it prints.
- **Stopping Email Triage**: `deploy/uninstall-service.sh` stops and removes the services. Your data stays in Postgres and the Gmail sign-in stays in your Keychain; `deploy/install-service.sh` brings it back.
