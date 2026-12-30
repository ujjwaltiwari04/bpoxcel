# BPOXCEL resume upload — Cloudflare R2 + Worker + D1

Candidates can attach a resume (PDF/DOC/DOCX, max 5 MB) inside the
job-application flows: the Apply page form and the Apply modal on each
job-details page (tagged with that job's ID + title). Resumes go to a
**private** R2 bucket; candidate details go to a D1 database. Nothing is
publicly listable or downloadable — recruiters use an admin token.

Until the steps below are done, the site forms show a graceful
"upload opening soon — WhatsApp your resume" note and applications still
work exactly as before. So this code is safe to merge before setup.

## Owner setup (one time, ~15 minutes)

1. **Create a Cloudflare account** at https://dash.cloudflare.com/sign-up
   (free plan). Verify the email.
2. **Enable R2**: dashboard → R2 → "Purchase R2 plan" / enable. R2 has a
   free tier (10 GB storage, 1M writes, 10M reads per month, free
   downloads), but Cloudflare may ask for a payment method to activate
   R2 even on the free tier. No charge unless you exceed the free tier.
3. **Install Wrangler** (Cloudflare CLI) on a computer with Node.js:
   `npm install -g wrangler`
4. **Log in**: `wrangler login` (opens the browser; approve).
5. From this repo root, create the bucket and database:
   ```
   wrangler r2 bucket create bpoxcel-resumes
   wrangler d1 create bpoxcel-db
   ```
   The D1 command prints a `database_id` — paste it into
   `worker/wrangler.toml` replacing `REPLACE_WITH_D1_DATABASE_ID`.
6. **Create the tables** (remote = the real database):
   ```
   wrangler d1 execute bpoxcel-db --remote --file=worker/schema.sql
   ```
7. **Set the admin token** (invent a long random password; recruiters
   will use it to list/download resumes — keep it private):
   ```
   wrangler secret put ADMIN_TOKEN --config worker/wrangler.toml
   ```
8. **Turnstile (bot check)**: dashboard → Turnstile → Add site →
   domain `bpoxcel.com` (add `www.bpoxcel.com` too), widget type
   "Managed". Copy the **Site Key** and **Secret Key**, then:
   ```
   wrangler secret put TURNSTILE_SECRET --config worker/wrangler.toml
   ```
   (paste the Secret Key when prompted)
9. **Deploy the Worker**:
   ```
   wrangler deploy --config worker/wrangler.toml
   ```
   It prints a URL like `https://bpoxcel-resume-upload.<your-account>.workers.dev`.
10. **Connect the website**: open `js/resume-upload.js` and replace the
    two placeholders at the top:
    - `WORKER_URL` → the URL from step 9
    - `TURNSTILE_SITE_KEY` → the Site Key from step 8

    Then rebuild the minified JS (`npm install && npm run build:js`,
    after adding `resume-upload` to the build if needed — or ask sanu)
    and deploy the site as usual (push to main). Bump the `?v=` asset
    version in `apply.html`, `apply/index.html` and `job-details.html`.

That's it. Uploads now land in R2 + D1 automatically.

## Recruiter workflow (list / download / delete)

There is deliberately **no public page** listing candidates. Use the
admin token from step 7. Easiest options:

- **Cloudflare dashboard**: R2 → `bpoxcel-resumes` to browse/download
  files; D1 → `bpoxcel-db` → Console / table browser to see candidate
  rows (name, phone, job, date). No token needed — dashboard login only.
- **API with curl** (replace `<WORKER>` and `<TOKEN>`):
  ```
  # List latest 50 candidates
  curl -H "Authorization: Bearer <TOKEN>" <WORKER>/admin/candidates

  # Download one resume (id from the list)
  curl -H "Authorization: Bearer <TOKEN>" <WORKER>/download/<id> -o resume.pdf

  # Delete a candidate + resume (delete-on-request)
  curl -X DELETE -H "Authorization: Bearer <TOKEN>" <WORKER>/admin/candidates/<id>
  ```
  A browser can't send the Authorization header by itself, so plain
  download links won't work — use the dashboard or curl (or a REST
  client like Postman/Insomnia with the Bearer header set).

## How it works

- `POST /upload` (multipart): name, phone (Indian mobile), optional
  email/city/job_id/job_title, consent required, resume file.
  Server checks extension + MIME + magic bytes (a renamed .exe fails),
  5 MB cap, Turnstile, and rate limits (10 uploads/hour/IP,
  3/day/phone, counted in D1). File stored in R2 under a random UUID
  key (`resumes/YYYY/MM/<uuid>.pdf` — never the candidate's name);
  metadata row in D1 `candidates`.
- If the resume upload fails for any reason, the website still submits
  the application lead as before and tells the candidate to WhatsApp
  the resume. No lead is lost.
- **Retention**: a daily cron (02:30 UTC) deletes resumes older than
  `RETENTION_DAYS` (default 365) from R2 + D1, matching the privacy
  policy. Delete-on-request via the DELETE endpoint above.
- CORS only allows `https://bpoxcel.com`, `https://www.bpoxcel.com`
  and localhost dev origins (see `ALLOWED_ORIGINS` in wrangler.toml).
- No PII in Worker logs.

## Free-tier limits (checked Dec 2026)

- R2: 10 GB-month storage (~30,000 typical resumes), 1M writes,
  10M reads/month, free egress.
- Workers: 100,000 requests/day. D1: 5 GB, 5M row reads/day,
  100k row writes/day. Turnstile: free.
- At BPOXCEL's scale this should stay ₹0; the only possible card
  prompt is R2 activation (step 2).

## Testing checklist (use a fictional resume)

1. `node worker/test/run-tests.mjs` — validation unit tests.
2. `wrangler dev --config worker/wrangler.toml` then open the printed
   local URL: `GET /` returns `{"ok":true,...}`.
3. After deploy: apply on bpoxcel.com with a test PDF → success
   message; candidate appears in D1; file appears in R2.
4. Try a `.exe` renamed to `.pdf` → rejected. Try a 6 MB PDF →
   rejected. Upload 4 times with the same phone in a day → 4th is
   rate-limited.
5. `curl` the admin list/download/delete with the token; confirm
   requests without the token get 401.
6. Delete the test candidate afterwards.

## Files

- `worker/index.js` — the Worker (routes above).
- `worker/lib/validate.js` — pure validation helpers (unit-tested).
- `worker/schema.sql` — D1 tables (`candidates`, `rate_limits`).
- `worker/wrangler.toml` — bindings, vars, cron. No secrets in here.
- `js/resume-upload.js` — website side (config placeholders at top).
