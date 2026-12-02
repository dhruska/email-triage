# Setting up Google Cloud

Email Triage reads your Gmail through Google's Gmail API, using a Google Cloud project and OAuth client that you own. Nobody else's servers are involved. This takes about 15 minutes, costs nothing, and needs no billing account.

Google's console changes its labels from time to time. If a name below doesn't match what you see, look for the closest equivalent; Google's own guide is [Configure the OAuth consent screen](https://developers.google.com/workspace/guides/configure-oauth-consent).

## Before you start: choose a project type

Decide this first, because Google doesn't let you change it later.

| Type         | Who can sign in                                  | Sign-in lasts                                                                                             |
| ------------ | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| **Personal** | Only the Google account that created the project | No 7-day limit and no unverified-app warning                                                              |
| **External** | Any account you add as a test user, up to 100    | 7 days while the project is in **Testing**. Longer once you publish it, after an "unverified app" warning |

- **Personal** suits one Gmail account per project, such as your real account on the always-on Mac. It isn't one of the choices on the consent screen's **Audience** step, which offers only Internal and External; Google sets it up from its own page. Follow [Personal setup](#personal-setup) below instead of steps 1 to 5.
- **External** lets one project serve several accounts, such as your real one and a test one. Steps 1 to 5 describe it.
- **Internal** is only for Google Workspace organizations, so it isn't available to a regular Gmail account.

Google describes the types in [Manage app audience](https://support.google.com/cloud/answer/15549945). Either way, sign in to the console with the Google account that will use Email Triage, and that you'll keep long term.

## Personal setup

Google's [quick setup for personal use](https://support.google.com/cloud/answer/15544987#personal-mode-onboarding) creates the project and its OAuth client in one go.

1. Signed in as the Gmail account Email Triage will read, open the [Personal mode onboarding page](https://console.cloud.google.com/auth/overview/personal).
2. If you have no Personal project yet, Google creates one when you continue (named `personal-mode-app` unless you change it).
3. For **Application type**, choose **Desktop app**.
4. Accept the terms and choose **Continue**.
5. In **OAuth client created**, choose **Download JSON**. Google won't show the full client secret again after you close this.
6. Select the new project in the project picker at the top of the console, then turn on the Gmail API as in [step 2](#2-turn-on-the-gmail-api).
7. Move the file into place as in [step 4](#4-create-the-desktop-oauth-client), item 4.
8. Skip the consent screen, test users and publishing, and [sign in](#6-sign-in).

Google's pages don't say whether Personal projects accept Gmail's restricted scopes such as `gmail.modify`; that's checked at your first sign-in. If Google refuses Gmail access, add the scope under **Data Access** as in step 3 and sign in again. If it still refuses, use an External project instead.

## 1. Create the project

1. Open the [Google Cloud console](https://console.cloud.google.com/) and sign in.
2. Open the project picker at the top of the page and choose **New project**.
3. Name it something like `Email Triage`, then choose **Create**, and make sure the new project is selected.

You don't need a billing account. Every project starts on Gmail's free Standard Tier; don't enroll in the paid Scaled Tier.

## 2. Turn on the Gmail API

1. Go to **APIs & Services**, then **Library**.
2. Search for **Gmail API**, open it, and choose **Enable**.

If you skip this, `npm run gmail:inbox` says the Gmail API isn't enabled.

## 3. Set up the consent screen

This is the page Google shows when you sign in. It's under **Google Auth Platform** (older consoles called it **OAuth consent screen**).

1. Open **Google Auth Platform**. If it says it isn't configured yet, choose **Get started**.
2. **App information:** enter `Email Triage` as the app name and choose your address as the user support email.
3. **Audience:** choose **External**.
4. **Contact information:** enter your email address.
5. Agree to the Google API Services User Data Policy and choose **Create**.

### Add the Gmail scope

1. Go to **Data Access** and choose **Add or remove scopes**.
2. Find `https://www.googleapis.com/auth/gmail.modify`, select it, and save.

Google describes this scope as reading, composing and sending email. Email Triage uses it to read, label and archive only. It has no code that sends or deletes mail, and the scope can't permanently delete anything. Google classes it as a restricted scope, which is why an unpublished or unverified app shows warnings.

### Add test users (External projects)

1. Go to **Audience**, then **Test users**, and choose **Add users**.
2. Add every Gmail address you'll sign in with, such as your real address and your test address, and save.

A Gmail address that isn't on this list gets "Access blocked" when it signs in.

## 4. Create the Desktop OAuth client

1. Go to **Google Auth Platform**, then **Clients**, and choose **Create client**.
2. For **Application type**, choose **Desktop app**. It must be Desktop app, not Web application. Name it something like `Email Triage desktop`.
3. Choose **Create**, then download the client's JSON file from the confirmation, or later from the client's details page.
4. Move the file into place and make it readable only by you. Google names it something like `client_secret_123-abc.apps.googleusercontent.com.json`; rename it to `client_secret.json`.

   ```sh
   mkdir -p ~/Library/Application\ Support/Email\ Triage
   mv ~/Downloads/client_secret_*.json ~/Library/Application\ Support/Email\ Triage/client_secret.json
   chmod 600 ~/Library/Application\ Support/Email\ Triage/client_secret.json
   ```

Do this on each Mac that runs Email Triage. Never put this file in the repo; git ignores it.

## 5. Testing or published (External projects)

While an External project's publishing status is **Testing**, Google makes sign-ins expire after 7 days, so you'd have to sign in every week.

To avoid that, go to **Audience** and choose **Publish app** to move it to **In production**. You don't need Google's verification for an app only you use. Instead, sign-in shows a warning that Google hasn't verified the app. Choose **Advanced**, then continue to Email Triage. Google limits unverified apps to 100 users in total, which is plenty for one person.

Milestone 1 includes checking that a published, unverified sign-in really lasts past 7 days. `npm run gmail:inbox` prints how long the current sign-in has lasted.

## 6. Sign in

From the repo:

```sh
npm run gmail:sign-in
npm run gmail:inbox
```

- Sign-in opens Google's sign-in page in your browser. Choose the Gmail account, allow Gmail access, and the token is saved to your login Keychain as **Email Triage**.
- The inbox command prints your 10 newest subjects.
- Sign-in has to finish in a browser on the same Mac, so on the always-on Mac use it directly or over Screen Sharing, not SSH.

## Signing out and revoking access

```sh
npm run gmail:sign-out
```

This tells Google to stop accepting the token and removes it from the Keychain. You can also remove Email Triage's access at any time from your Google account's [third-party connections](https://myaccount.google.com/connections), for example if a Mac is lost.

Any software running under your macOS account can read the Keychain item, as with any command-line app's Keychain items. Revoking it is how you cut off access.

## Troubleshooting

| Message or symptom                                 | What to do                                                                                                 |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| "Couldn't find the Google OAuth client file"       | Save the Desktop client's JSON as `~/Library/Application Support/Email Triage/client_secret.json` (step 4) |
| "…is for a Web application client"                 | Create a client whose type is Desktop app (step 4)                                                         |
| "Access blocked" in the browser                    | Add that Gmail address as a test user (step 3)                                                             |
| "The Gmail API isn't enabled"                      | Turn on the Gmail API (step 2)                                                                             |
| "Gmail access wasn't allowed"                      | Sign in again and leave Gmail access ticked on Google's consent screen                                     |
| "Google no longer accepts the saved Gmail sign-in" | Sign in again. If it happens every 7 days, the project is still in Testing (step 5)                        |

Google also ends a sign-in if it goes unused for six months, if you change your Google password (for Gmail access), or if you revoke it.
