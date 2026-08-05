# Ledger — a Splitwise-style app backed by your own GitHub repo

No server, no database bill. Every group, expense, and balance is stored as
a single Excel workbook (`ledger-data.xlsx`, one sheet per table — People,
Groups, Expenses, Settlements, ActivityLog) in a **private** GitHub repo
you own. Open it directly in Excel or Numbers any time you want to look at
the raw data. The app itself can be hosted for free too (GitHub Pages), so
you can open it from your phone or any device.

## Part 1 — set up the data store (2 minutes)

1. On GitHub, create a **new private repository** — e.g. `ledger-data`.
   It can start completely empty.
2. Create a token scoped to just that repo:
   - Go to **Settings → Developer settings → Personal access tokens →
     Fine-grained tokens → Generate new token**.
   - Give it a name, set an expiration (or "no expiration" if you don't
     want to redo this later).
   - Under **Repository access**, choose **Only select repositories** and
     pick `ledger-data`.
   - Under **Permissions → Repository permissions**, set **Contents** to
     **Read and write**. Leave everything else as "No access."
   - Generate the token and copy it (`github_pat_...`) — GitHub only shows
     it once.

That's it — no OAuth app, no project registration, no billing page.

## Part 2 — run the app

**Option A — locally (fastest to try):**
```bash
cd ledger-github
python3 -m http.server 5500
```
Open `http://localhost:5500`.

**Option B — free hosting on GitHub Pages, so you can use it from your
phone too:**
1. Create a **second repository — this one public** — e.g. `ledger-app`,
   and push these files (`index.html`, `style.css`, `app.js`, `github.js`,
   `splitter.js`) to it.
   > Public is required for free GitHub Pages hosting. This is safe: the
   > app's code has no secrets in it — your token is typed into the app
   > and stored only in your browser, never committed to this repo. Your
   > actual expense data stays in the *other*, private repo.
2. In that repo, go to **Settings → Pages**, set **Source** to "Deploy
   from a branch," pick `main` and `/ (root)`, save.
3. After a minute, your app is live at
   `https://<your-username>.github.io/ledger-app/`. Open it on any device.

## First run

On first launch you'll be asked for:
- **GitHub username** — your account (the owner of the data repo)
- **Private repo name** — `ledger-data` (or whatever you named it)
- **Personal access token** — the one from Part 1
- **Branch** — `main` (default)

The app verifies the connection, then creates `ledger-data.xlsx` in that
repo automatically. Every change (new group, expense, settlement, edit,
delete) commits an update to that file — so you get a full history of
every change, free, in the repo's commit log, on top of the in-app
activity log described below.

## Using the app

1. **People** tab — add the friends you split expenses with (you're
   automatically included in every group as "You"). Each person can be
   **renamed** or **deleted** (deleting is blocked while they're still in
   a group — remove them from any groups first).
2. **Groups** tab — create a group and pick which people are in it. Open
   a group to **edit** its name/members or **delete** it entirely (this
   also deletes its expenses and settlements, with a confirmation first).
3. **Add expense** — log a cost, who paid, and how to split it:
   - **Equally** among selected people
   - **By exact amount** per person (must add up to the total)
   - **By percentage** per person (must add up to 100%)
   - **By shares** (e.g. 2 shares vs 1 share, for splitting rent by room size)

   Each expense in a group's detail view can be **edited** or **deleted**
   afterward. Note: for percentage/shares splits, editing re-opens the
   form with blank split inputs (the workbook stores the resulting dollar
   amounts, not the original percentages/share counts) — just re-enter
   them if you're changing that expense.
4. **Dashboard** — overall balance, a simplified "who pays whom" list
   (minimum number of transactions), and a running **activity log** of
   everything that's happened (additions, edits, deletions, settlements),
   each with a date and time. Tap **Settle** to record a payment.
5. **Group detail** — besides balances and expenses, each group has its
   own **Settlements** list (with an **Undo** option per entry) and its
   own filtered **Activity log** scoped to just that group.

## Notes and limits

- **This is single-user storage.** Each person using their own token/repo
  sees only their own ledger. If you want two different people's GitHub
  accounts to see and edit the *same* shared ledger live, that needs a
  real backend, not a git-repo-as-database — happy to help build that
  version if you outgrow this one.
- **Rate limits:** a personal access token gets 5,000 requests/hour on
  GitHub's API — far more than normal use requires.
- **Not built for rapid concurrent writes** — each save is a git commit.
  Totally fine at personal-app speed; don't expect it to behave like a
  real-time multi-writer database.
- **Keep your token safe.** Don't paste it into a public repo's code or
  share screenshots that include it. If it ever leaks, revoke it from
  GitHub's token settings and generate a new one.

## Taking this to mobile

`splitter.js` (balance math + debt simplification) has zero dependencies
and no I/O — drop it unchanged into a React Native app. You'd swap
`github.js`'s `fetch` calls for the same GitHub REST API from React Native
(it's just HTTP), storing the token in `expo-secure-store` instead of
`localStorage`. The data model and all the math stay identical.
