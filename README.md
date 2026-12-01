# Basil & Brass — Headcount Agent

Upload a guest list (Excel), press **Start RSVPs**, and the agent emails every guest, reminds non-repliers, reads free-text replies, seats people within capacity, and emails the **host** a Final headcount + dietary summary. Nobody on the team chases a single guest. The caterer is never contacted.

## Five pre-build decisions
1. **Outcome** — the host receives a Final headcount whose total equals the actual seated guests, for every event, with zero executive time spent chasing.
2. **Baseline** — headcount wrong for ~1 event in 3; ₹40–60k caterer over-order each time (≈ ₹2–3 lakh/month).
3. **Workflow change** — host uploads + presses Start; agent does invites/reminders/reading/seating; host checks one email and orders food themselves.
4. **Measurement** — host enters actual turnout on the report page → Insights shows % of events within 5%, reply rate, AI cost.
5. **Kill criterion** — 2 of the first 10 events off by >5%, or any capacity breach → pause automation, human reviews every reply.

## Stack
Next.js 15 (App Router, TypeScript, Tailwind) · Neon Postgres + Drizzle · Gemini (`@google/genai`, structured JSON output, temperature 0) · Gmail SMTP (nodemailer) + IMAP (imapflow, mailparser) · exceljs · Vitest + PGlite.

## Setup (local)
```bash
npm install
cp .env.example .env.local      # fill in every value (see below)
npm run db:migrate              # creates tables in Neon
npm run dev                     # http://localhost:3000
```
| Variable | What |
|---|---|
| `DATABASE_URL` | Neon **pooled** connection string |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | AI Studio key; model defaults to `gemini-3.5-flash-lite` |
| `GMAIL_USER` / `GMAIL_APP_PASSWORD` | dedicated bot Gmail + 16-char App Password (needs 2-Step Verification; IMAP is on by default) |
| `CRON_SECRET` | long random string protecting `/api/cron` |
| `APP_ACCESS_CODE`, `REQUIRE_ACCESS_CODE` | optional dashboard passcode — the login is **off** unless `REQUIRE_ACCESS_CODE=true` |
| `APP_BASE_URL`, `TIMEZONE` | `https://<app>.vercel.app`, `Asia/Kolkata` |

## Deploy
1. Push to GitHub → import in Vercel → add all env vars → deploy. Run `npm run db:migrate` once locally against the production `DATABASE_URL`.
2. **cron-job.org** → new job, every 1 minute, `GET https://<app>.vercel.app/api/cron?key=<CRON_SECRET>`. (Vercel Hobby cron is daily-only.) The open dashboard also runs the agent every 30 s, and has **Run agent now**.

## How to test
- **No inbox needed:** open an event → *Testing tools* → pick a guest, type a reply. It goes through the same `processReply()` as real email (logged as `source=test`). *Run reply-reading test set* runs the 44-reply eval.
- **Real inboxes:** use plus-addresses of one Gmail (`me+g001@gmail.com`…) as guest emails. Every guest email has `Reply-To: <bot>+<event>-<guest>@gmail.com`, so replies from any inbox route correctly. Routing order: plus-tag → In-Reply-To/References → sender address.
- `npm test` — 60 tests: validator (all 6 files + tolerance), allocation, report exact format, opt-out, quote stripping, bounce detection, subject prefixes, caps, reminder timing, concurrency, AI outage queueing (20 concurrent), and a full end-to-end simulation of the demo file with a fake clock.
- `npm run eval` — runs `evals/replies.json` (44 labelled replies incl. Hinglish and injection) against real Gemini; target ≥ 90% intent and plus-ones.

## Retry / abort table
| Tool | Transient failure | Permanent failure |
|---|---|---|
| Send guest email | 3 tries with backoff, then retried next tick (same Message-ID, dedupe key) | 5xx/bounce → guest marked `undeliverable`, shown in UI, counts NO_REPLY, listed in host notes |
| IMAP poll | retried next tick | auth failure → red banner "Email inbox not connected" |
| Gemini classify | backoff 1s/2s/4s + jitter, 4 tries, then reply `queued_for_ai` and retried every tick | malformed JSON twice → unclear (→ one clarifying email) |
| Send host email | retried every tick until it succeeds; red banner in UI | never silently dropped; Final waits until all escalations are sent |

## Cost & safety
- Every AI call logged in `ai_calls` (tokens, latency, ₹ estimate, prompt version). Shown per event and in Insights. Expect well under ₹5 for 120 guests.
- Hard cap: 4 AI reads per guest per event → reading pauses, host is told.
- Max 5 emails per guest (1 invite, 2 reminders, 1 clarification, 1 waitlist), enforced inside `sendGuestEmail`.
- Cache: identical cleaned reply + prompt version → reused result.
- Only the cleaned reply text and our question go to Gemini — never names, emails, VIP flags or other guests.
- `email_log` is the audit trail of every email.

See `DECISIONS.md` for judgement calls.
