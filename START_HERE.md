# Start here

1. Replace `YOURINBOX` in every file in `test_files/` with your Gmail username (Excel → Find & Replace).
2. `cp .env.example .env.local` and fill in every value.
3. In this folder: `git init`, then connect to your GitHub repo and push.
4. Open Claude Code in this folder and paste the kickoff message below.

## Kickoff message for Claude Code
Read CLAUDE.md fully, then look at docs/BasilBrass_Input_Template.xlsx and every file in test_files/.
Execute the BUILD ORDER in CLAUDE.md phase by phase. After each phase: run the tests, fix failures,
and git commit with a clear message. Record every judgement call in DECISIONS.md.
Credentials are in .env.local — never print or commit them. Start with Phase 1 now.

## After Phase 9 (deploy)
- Vercel: import the GitHub repo, add all env vars, deploy.
- cron-job.org: new job, every 1 minute, URL https://<app>.vercel.app/api/cron?key=<CRON_SECRET>
- Live rehearsal: upload the ORIGINAL template with real addresses swapped in, reply from those inboxes, wait for close.
- Submit: GitHub link + live URL + APP_ACCESS_CODE.
