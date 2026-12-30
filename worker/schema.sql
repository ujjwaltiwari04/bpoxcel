-- BPOXCEL resume upload — D1 schema.
-- Apply: wrangler d1 execute bpoxcel-db --remote --file=worker/schema.sql

CREATE TABLE IF NOT EXISTS candidates (
  id                TEXT PRIMARY KEY,          -- random UUID, also the R2 object name stem
  name              TEXT NOT NULL,
  phone             TEXT NOT NULL,             -- normalised 10-digit Indian mobile
  email             TEXT,
  city              TEXT,
  job_id            TEXT,                      -- listing id when applied from a job page
  job_title         TEXT,
  file_key          TEXT NOT NULL,             -- R2 key, e.g. resumes/2026/12/<uuid>.pdf
  original_filename TEXT NOT NULL,             -- sanitised, for download naming only
  file_type         TEXT NOT NULL,             -- pdf | doc | docx
  file_size         INTEGER NOT NULL,          -- bytes
  consent_at        TEXT NOT NULL,             -- ISO timestamp of consent
  created_at        TEXT NOT NULL              -- ISO timestamp; retention counts from here
);

CREATE INDEX IF NOT EXISTS idx_candidates_created_at ON candidates (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_candidates_phone      ON candidates (phone);
CREATE INDEX IF NOT EXISTS idx_candidates_job_id     ON candidates (job_id);

-- Fixed-window counters for upload rate limiting (per IP and per phone).
-- Rows are cleaned up by the scheduled retention sweep.
CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,               -- e.g. ip:1.2.3.4 or phone:9876543210
  window_start INTEGER NOT NULL,               -- unix seconds
  count        INTEGER NOT NULL DEFAULT 0
);
