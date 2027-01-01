# Deploying to ChatGPT Sites

The app is finished. Deploy it; do not redesign it, reword it, or move it to a framework.

1. `npm run build`, then `npm test`. The build needs to reach huggingface.co once, for the speech models. There is nothing to install for either.
2. Deploy `dist/` with Sites:
   - `dist/server/index.js`: one ES module with a default `fetch`. It answers `/api/*` and passes everything else to `env.ASSETS`.
   - `dist/client/`: static files. Every file is under 11 MB.
   - `.openai/hosting.json`: asks for a D1 database bound as `DB`. The Worker creates its own tables, so there are no migrations.
3. For daily reminders, run `node tools/vapid.mjs` once and put `VAPID_PUBLIC`, `VAPID_PRIVATE` and `CRON_SECRET` in the site's secret settings, plus `VAPID_SUBJECT` set to the site's own https address. Never write them to a file in the repository. Keep the same values for good: changing them stops existing reminders. Without them the app works and hides the reminder setting.
4. For forgotten passwords, set at least one of these secrets:
   - `ADMIN_SECRET` (a long random value): whoever runs the site can make a one-day reset code for someone who asks. Make sure it is really them first, since the code opens their journal.
     `curl -X POST https://<site>/api/account/reset-code -H "Authorization: Bearer <ADMIN_SECRET>" -H "Content-Type: application/json" -d '{"email":"<their email>"}'`
   - `RESEND_KEY` and `MAIL_FROM` (for example `Bible in 1 Year <bible@your-domain>`): the app emails the code itself through resend.com. The domain must be verified there.
5. Settle the site's name and address before anyone installs the app. Each phone's journal, and every passkey, belongs to the address it was made on. After a change of address people must sign in again with email and password, and journals of people without an account stay behind.
6. Set access to public. Otherwise people need a ChatGPT sign-in and the installed app will not open.

## Keep these as they are

- Accounts are the app's own (`worker/accounts.js`), not Sign in with ChatGPT, so nobody needs a ChatGPT account. `/api/sync` and `/api/account` use the ordinary `Authorization` header, which must reach the Worker. Synced journals are readable in the database (`sync_rows`), so open that table only when someone asks for help with their own copy, and never paste its contents into logs, issues or chats.
- `public/_headers` carries the security headers. If Sites ignores that file, add the same headers to the responses. Do not loosen them: `wasm-unsafe-eval` is needed for speech, `https://audio.bible.helloao.org` for audio.
- `/sw.js` must be served from the root and must not be cached for long. The same goes for `/`.
- `.bin` files under `/asr/` must arrive byte for byte, with no added `Content-Encoding`.

## Check after deploying

- `/api/config` returns `{"push":"…","group":true,"sync":true,"mail":false}`. `push` is null or empty until the secrets are set; `mail` is true once email is set up.
- On a phone: the page loads without signing in, adds to the home screen, reopens in flight mode, and Speak works after its download.
- Settings > Sync between phones: create an account, save a journal entry, then on a second phone choose "I already have an account" on the first screen. The entry should appear, and the first phone should stay signed in. Add a passkey and sign in with it once on a real iPhone and a real Android phone.
- Settings > Add the plan to my calendar opens the phone's calendar.
- Create a group, add a chapter, and open the invite link on a second phone.

## The reminder timer

Something must call this every 5 to 15 minutes. Each call sends whatever has come due, once.

    POST https://<site>/api/tick
    Authorization: Bearer <CRON_SECRET>

Use Sites' own schedule if it has one (the Worker also exports `scheduled`), or a free service such as cron-job.org.
