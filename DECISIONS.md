# Decisions

1. **Lease lock instead of `pg_try_advisory_lock`.** Session-level advisory locks are unreliable through Neon's pooled (PgBouncer, transaction mode) endpoint. A tick claims a row in `settings` with one atomic upsert that only succeeds if the previous lease expired (90 s TTL). Idempotency does not depend on the lock: every email has a unique dedupe key in `email_log`, claimed before sending.
2. **Seating never splits a party; a party that doesn't fit is waitlisted and we keep checking later parties** (a later solo guest can take the last seat). Order: VIPs, then non-VIPs, each by the time of the reply that made them attending, tie-break guest_id (natural sort, G2 < G10).
3. **Escalation only for VIPs who never replied** (NO_REPLY, including undeliverable). A VIP who replied unclearly and didn't answer the clarification is DECLINED per the mapping and is listed in host notes instead.
4. **Final headcount waits for escalations.** If an escalation fails to send, the Final is held and both are retried each tick, so escalations always arrive first. The allocation is frozen the first time close runs, so a resumed close sends the same numbers.
5. **Unclear follow-up after a decisive answer keeps the decisive answer** and flags the guest for the host; no email (declined/opted-out guests are never emailed). A new *decisive* reply always wins ("actually I can't come").
6. **Declined guest who later accepts** becomes attending but stays `do_not_contact`; if waitlisted they are not emailed and the host notes say so.
7. **Opt-out = deterministic regex first**, before any AI call. The AI can also return `opt_out`.
8. **Confidence < 0.7** on attending/declined → unclear. Attending with confidence < 0.85 is flagged "please double-check" in the host notes.
9. **Empty `vip` cell → treated as No with a warning** (not an error). Other unknown values are errors.
10. **Same event_id twice:** a second event with an ID already collecting RSVPs cannot be started (replies would be ambiguous). Routing prefers active events.
11. **Sender matching:** exact address first; if none, Gmail-canonical match (dots/+tags ignored) only when it is unique among active events.
12. **First IMAP poll** reads only mail received since the earliest active event started, so old inbox mail is never processed.
13. **Late replies** (after close) are stored and shown in the activity log, never counted.
14. **Rejected upload with no event_id** uses `[UPLOAD]` as the subject prefix.
15. **Gemini model `gemini-3.5-flash-lite`.** The first live run used `gemini-3.8-flash`: ~21 s per call (≈1,000 thinking tokens), which pushed agent runs past Vercel's 60 s limit. Flash-lite answers in ~1 s and still scored 100% on the 44-reply eval. Each AI call is also capped at 10 s, and replies left half-processed by a cut-off run are retried automatically after 2 minutes.
16. **shadcn-style components written by hand** (dialog, hover card, skeleton, buttons on Tailwind tokens) instead of running the shadcn generator, to avoid its Radix dependency tree; same patterns, accessible native <dialog>.
17. **Tests use PGlite** (in-process Postgres) with the same Drizzle migrations, a mock transport/inbox and a fake clock.
18. **Local demo mode** (development only, no DATABASE_URL): in-process Postgres (PGlite) with the real migrations, emails logged instead of sent, keyword reader instead of Gemini, access code `demo`. Lets a reviewer click through every screen before keys exist. Never active in production.
19. **Dashboard login is off by default** (owner decision: student project, reviewers open the URL directly). Anyone with the link can upload a list and start RSVPs. `/api/cron` stays protected by `CRON_SECRET`. Set `REQUIRE_ACCESS_CODE=true` to turn the access-code login back on.
