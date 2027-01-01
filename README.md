# Bible in 1 Year 2027

A phone web app for Queenstown Baptist Church's 2027 reading plan, in English, Simplified Chinese and Traditional Chinese.

- Opens on today's readings. Sunday shows the service passage, the weekly overview and the reflection question.
- Readings open in Bible Gateway (default), YouVersion, or inside the app with no connection.
- ESV, NIV, 和合本 and 新译本.
- Journal by typing or speaking. Speech is turned into text on the phone by TinyASR; recordings are never sent anywhere or kept.
- Listen, calendar, reminder on chosen days and time, back up and restore, and a shared group shelf with no names.

Journals and reading marks stay on each phone unless the person turns on sync. The server holds group codes with the chapters added to them; for people who turn reminders on, a push address, time zone, days and time; and for people who sync, their encrypted copy.

## How sync works

- There is no account. Turning on sync makes a random 128-bit secret on the phone and stores it in a passkey (as the passkey's user handle), which iCloud Keychain or Google Password Manager carries to the person's other phones. The same secret can be shown as a 28-character code, for moving between iPhone and Android.
- The phone derives an encryption key and a server token from the secret. Entries, marks and settings are encrypted with AES-GCM before they are sent. The server stores a hash of the token, scrambled row names, and the encrypted rows, and can see how many rows there are, their sizes and when they change, but not what they say.
- The passkey's provider (Apple, Google or a password manager) holds the secret along with the passkey.
- Nobody can reset a lost secret. Someone with no passkey, no code and no phone still signed in loses the online copy.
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
