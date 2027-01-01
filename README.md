# Bible in 1 Year 2027

A phone web app for Queenstown Baptist Church's 2027 reading plan, in English, Simplified Chinese and Traditional Chinese.

- Opens on today's readings. Sunday shows the service passage, the weekly overview and the reflection question.
- Readings open in Bible Gateway (default), YouVersion, or inside the app with no connection.
- ESV, NIV, 和合本 and 新译本.
- Journal by typing or speaking. Speech is turned into text on the phone by TinyASR; recordings are never sent anywhere or kept.
- Listen, calendar, reminder on chosen days and time, back up and restore, and a shared group shelf with no names.

Journals and reading marks stay on each phone unless the person creates an account. The server holds group codes with the chapters added to them; for people who turn reminders on, a push address, time zone, days and time; and for people with an account, their email and a readable copy of their journal, marks and settings.

## How accounts and sync work

- The app works without an account. Creating one (email and password) turns on sync between that person's phones. There are no names or profiles, and the group page never shows who has an account.
- The phone turns the password into a key with 600,000 rounds of PBKDF2 and sends only that. The server hashes it again with a random salt. Ten wrong tries lock an account for 15 minutes.
- Phones stay signed in until the person signs out. Signing in on another phone signs nobody out. Changing or resetting the password signs out every other phone, and a reset also removes passkeys.
- A passkey is optional, for signing in on a new phone without typing. The server keeps its public half and checks a signed, single-use challenge (`worker/accounts.js`).
- **Journals are stored as plain JSON** in `sync_rows` (`settings`, `ticks`, `entry-<id>`), linked to the email in `accounts`. Anyone who can open the site's database can read them, and the app says so on the account screen. Deleting an entry replaces its contents with `null`; deleting the account removes everything.
- A forgotten password is reset with a code, sent by email if an email service is set up, or made by hand otherwise (see `AGENTS.md`).
- Each phone merges by comparing with what it last agreed with the server. If two phones change one entry, both texts are kept as two entries.
- The code is in `public/js/sync.js` and the `sync` function in `worker/index.js`; `test/sync.test.mjs` runs random use on three phones with dropped connections.

## Commands

Node 22 or later.

| | |
|---|---|
| `npm run build` | Writes `dist/`. The first run downloads two speech models (about 71 MB) and checks their hashes. |
| `npm test` | Plan, links, calendar, server and reminder tests. |
| `npm install && npm run dev` | Runs the app at http://localhost:8787 with a local database. |
| `npm run e2e` | With the app running: drives it in Chromium as a phone. Needs Playwright. |

## Changing the content

- Wording: `data/strings.txt`. Book notes: `data/notes.txt`. Each line is `key | English | Simplified`; Traditional is generated from Simplified.
- `python3 tools/build_data.py` turns those and `sources/` (the booklets' text and the Bible texts) into `public/plan.json`, `public/i18n.json`, `public/bible/` and `worker/books.js`. It needs `pip install opencc-python-reimplemented`.
- New Chinese characters in large headings need adding to the two `public/fonts/serif-*.woff2` files, which hold only the characters in use. Until then the phone's own font fills in.
- `npm run build && node tools/trial.mjs` makes `dist-trial/`, a version that runs as a Claude artifact.

## Sources

- Plan, overviews and questions: the church's 2027 booklets, used with permission.
- English text in the app: Berean Standard Bible (public domain). Chinese: Chinese Union Version (public domain), with 神 for 上帝 to match the church.
- Audio: streamed from audio.bible.helloao.org.
- Speech recognition: TinyASR (Apache 2.0, see `vendor/tinyasr/LICENSE`).
- Fonts: Instrument Serif, Inter and Noto Serif SC/TC (SIL Open Font License).
