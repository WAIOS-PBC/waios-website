# Wellbeing assessment

Clients take the wellbeing assessment at `waios.com/individual-assessment`. Each client gets a one-time invitation code; on first sign-in they create their own login (email and password), and after that the code no longer works. Forgotten passwords are reset by an emailed link (valid one hour), and clients get an email with a link to their results each time they submit (no scores in the email). Emails come from assessment@waios.com through Cloudflare Email Sending (the MAILER binding), with replies going to Danielle. Their results are saved, and they can sign back in with the same code anytime to see them, print them, or take the assessment again (every attempt is kept, with the date).

- **Questions:** 103 statements, word for word from the original assessment, in six areas: Life Evaluation, Work, Relationships, Money, Body, Community. They live in `src/assessment-questions.js`. Clients see them numbered 1 to 103, one area per page, with a progress bar that shows only how far along they are (no statement counts). Answers are stored under the original numbers (Q2 to Q104) so past spreadsheets line up.
- **Scale:** shown left to right from Strongly disagree to Strongly agree; scored Strongly agree 4, Agree 3, Neutral 2, Disagree 1, Strongly disagree 0.
- **Reverse-scored (21):** Q4, 10, 11, 24, 42, 43, 46, 48, 49, 50, 58, 61, 63, 65, 66, 72, 74, 76, 81, 85, 96. For these, Strongly disagree earns 4.
- **Area score:** points earned divided by the maximum (4 x statements in the area).
- **Overall score:** all points earned divided by all possible points (412), pooled across the six areas, matching the original reports.
- **Results page:** overall score ring, a six-area wellbeing wheel (with the previous assessment as a dashed line), area bars with the change since last time, and, once there are two or more assessments, a progress chart and a first-to-latest change table.
- **Levels (same words as across WAIOS):** Thriving 75% and up, Sustaining 50% to 74%, Struggling below 50%, shown for the overall score and each area.
- **Insights page:** a short, encouraging written summary worked out from the answers (overall level, spread between areas, change since the last assessment), then for each area the statements that are strengths (most favorable answer) and the ones that need work (one of the two least favorable answers), plus the statements that moved the most since last time.
- **Submit and permission:** after the last area, clients see a "Submit your assessment" step with a checkbox giving their coach (Danielle Posa unless the entry sets "coach") permission to review their results. Without it, results stay private to the client, and they can share later from their results page.
- **Notification:** when a client finishes, Danielle gets an email. It includes their scores only if they gave permission.

Nothing about a client lives in this public repository. Each client is one entry in the `CLIENTS` KV namespace, under `assess:<hash of their code>`, and only a hash of the code is stored. It uses the same `CLIENT_COOKIE_SECRET` as the private client pages, so there is no extra setup.

## Adding a client

Pick a code of at least 10 letters or numbers (like `CEDAR-5193-HARBOR`), then run from the repository folder (after `npx wrangler login`):

```
node tools/assessment/add-participant.mjs "Client Name" "CEDAR-5193-HARBOR"
```

It prints two commands: one to check the code is not already taken, and one to upload. Run them, then send the client the link and their code. No deploy needed.

**Turning access off:** edit the entry's `"active"` to `false` (download it with `npx wrangler kv key get`, edit, and upload again), or delete the entry (this also deletes their results).

**Seeing a client's answers:** `npx wrangler kv key get --binding=CLIENTS --remote assess:<hash>` shows every attempt, with each answer and score.

## Loading past assessments

Past results from the old spreadsheets can be loaded with a client's entry, so their progress shows from day one. Each attempt in the entry needs its date and answers (0 to 4 as chosen, before reverse scoring); Claude can convert a client's spreadsheet into a ready entry.

## Good to know

- A code can be forwarded, and anyone with it sees that client's results. Give each client their own code and do not reuse codes.
- Signing in lasts 30 days on that browser. Clients can sign out from the top of the page.
- Answers in progress are saved on the client's own device until they submit, so they can finish later.
- Pages tell search engines not to index them.
