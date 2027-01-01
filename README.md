# Bible in 1 Year 2027

A phone web app for Queenstown Baptist Church's 2027 reading plan, in English, Simplified Chinese and Traditional Chinese.

- Opens on today's readings. Sunday shows the service passage, the weekly overview and the reflection question.
- Readings open in Bible Gateway (default), YouVersion, or inside the app with no connection.
- Journal by typing or speaking. Speech is turned into text on the phone by TinyASR; recordings are never sent anywhere or kept.
- Listen, calendar, daily reminder, back up and restore, and a shared group shelf with no names.

Journals and reading marks stay on each phone. The server holds only group codes with the chapters added to them, and, for people who turn reminders on, a push address, time zone and time.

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
- `tools/build_data.py` turns those, the booklets and the Bible texts into `public/plan.json`, `public/i18n.json` and `public/bible/`. It needs the extracted booklet text, which is not in this project, so for a small change edit the JSON files directly. Each entry is `[English, Simplified, Traditional]`.

## Sources

- Plan, overviews and questions: the church's 2027 booklets, used with permission.
- English text in the app: Berean Standard Bible (public domain). Chinese: Chinese Union Version (public domain), with 神 for 上帝 to match the church.
- Audio: streamed from audio.bible.helloao.org.
- Speech recognition: TinyASR (Apache 2.0, see `vendor/tinyasr/LICENSE`).
- Fonts: Instrument Serif, Inter and Noto Serif SC/TC (SIL Open Font License).
