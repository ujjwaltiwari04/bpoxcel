// BPOXCEL resume upload Worker — Cloudflare Workers + R2 + D1.
// Plain JS module worker, no build step. See README.md for deployment.
//
// Routes:
//   GET    /                          health check
//   POST   /upload                    multipart resume upload (public, rate-limited, Turnstile)
//   GET    /admin/candidates          list recent candidates   (Bearer ADMIN_TOKEN)
//   GET    /download/:id              download one resume      (Bearer ADMIN_TOKEN)
//   DELETE /admin/candidates/:id      delete resume + record   (Bearer ADMIN_TOKEN)
//   scheduled                         retention sweep (cron in wrangler.toml)
//
// Bindings (wrangler.toml): RESUMES (R2), DB (D1)
// Vars: ALLOWED_ORIGINS, RETENTION_DAYS, MAX_FILE_BYTES
// Secrets (wrangler secret put): ADMIN_TOKEN, TURNSTILE_SECRET
// No PII is logged.

import {
  MAX_FILE_BYTES_DEFAULT,
  normalizeIndianPhone,
  isValidEmail,
  validateResumeFile,
  sanitizeFilename,
  timingSafeEqual,
  isConsentGiven,
  cleanText,
} from './lib/validate.js';

const RATE_LIMITS = [
  // key prefix, max uploads, window seconds
  { prefix: 'ip', max: 10, windowSec: 3600 },
  { prefix: 'phone', max: 3, windowSec: 86400 },
];

function allowedOrigins(env) {
  const raw = env.ALLOWED_ORIGINS ||
    'https://bpoxcel.com,https://www.bpoxcel.com,http://localhost:8000,http://127.0.0.1:8000';
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin && allowedOrigins(env).includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function json(request, env, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(request, env) },
  });
}

function fail(request, env, status, error, message) {
  return json(request, env, status, { ok: false, error, message });
}

function isAdmin(request, env) {
  if (!env.ADMIN_TOKEN) return false;
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return !!match && timingSafeEqual(match[1].trim(), env.ADMIN_TOKEN);
}

async function checkRateLimit(env, key, max, windowSec) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    'SELECT window_start, count FROM rate_limits WHERE key = ?'
  ).bind(key).first();
  if (!row || now - row.window_start >= windowSec) {
    await env.DB.prepare(
      'INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ' +
      'ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1'
    ).bind(key, now).run();
    return true;
  }
  if (row.count >= max) return false;
  await env.DB.prepare(
    'UPDATE rate_limits SET count = count + 1 WHERE key = ?'
  ).bind(key).run();
  return true;
}

async function verifyTurnstile(request, env, token) {
  if (!env.TURNSTILE_SECRET) {
    console.log('turnstile: secret not set, skipping verification (dev mode)');
    return true;
  }
  if (!token) return false;
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET);
  body.append('response', token);
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) body.append('remoteip', ip);
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
    });
    const data = await res.json();
    return data.success === true;
  } catch {
    return false;
  }
}

async function handleUpload(request, env) {
  const maxBytes = parseInt(env.MAX_FILE_BYTES, 10) || MAX_FILE_BYTES_DEFAULT;
  const contentLength = parseInt(request.headers.get('Content-Length') || '0', 10);
  if (contentLength > maxBytes + 65536) {
    return fail(request, env, 413, 'file_too_large', 'Resume must be 5 MB or smaller.');
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return fail(request, env, 400, 'bad_request', 'Expected a multipart form submission.');
  }

  const name = cleanText(form.get('name'), 100);
  const phone = normalizeIndianPhone(form.get('phone'));
  const email = cleanText(form.get('email'), 120);
  const city = cleanText(form.get('city'), 80);
  const jobId = cleanText(form.get('job_id'), 40);
  const jobTitle = cleanText(form.get('job_title'), 160);
  const consent = isConsentGiven(form.get('consent'));
  const file = form.get('resume');

  if (name.length < 2) return fail(request, env, 400, 'invalid_name', 'Please enter your full name.');
  if (!phone) return fail(request, env, 400, 'invalid_phone', 'Please enter a valid 10-digit Indian mobile number.');
  if (email && !isValidEmail(email)) return fail(request, env, 400, 'invalid_email', 'Please enter a valid email address.');
  if (!consent) return fail(request, env, 400, 'consent_required', 'Please agree so we can contact you about suitable opportunities.');
  if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
    return fail(request, env, 400, 'missing_file', 'Please attach your resume (PDF, DOC or DOCX).');
  }

  const turnstileOk = await verifyTurnstile(request, env, form.get('cf-turnstile-response'));
  if (!turnstileOk) {
    return fail(request, env, 403, 'turnstile_failed', 'Bot check failed. Please retry.');
  }

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  for (const rule of RATE_LIMITS) {
    const key = rule.prefix === 'ip' ? `ip:${ip}` : `phone:${phone}`;
    const ok = await checkRateLimit(env, key, rule.max, rule.windowSec);
    if (!ok) {
      return fail(request, env, 429, 'rate_limited', 'Too many uploads. Please try again later or WhatsApp your resume to +91 85889 31044.');
    }
  }

  const buffer = await file.arrayBuffer();
  const head = new Uint8Array(buffer.slice(0, 8));
  const check = validateResumeFile({
    filename: file.name,
    mime: file.type,
    size: buffer.byteLength,
    head,
    maxBytes,
  });
  if (!check.ok) {
    const messages = {
      file_too_large: 'Resume must be 5 MB or smaller.',
      unsupported_file_type: 'Only PDF, DOC or DOCX resumes are accepted.',
      mime_mismatch: 'That file does not look like a PDF, DOC or DOCX resume.',
      content_mismatch: 'That file does not look like a PDF, DOC or DOCX resume.',
      empty_file: 'That file is empty. Please choose your resume again.',
      missing_file: 'Please attach your resume (PDF, DOC or DOCX).',
    };
    return fail(request, env, 400, check.error, messages[check.error] || 'Invalid resume file.');
  }

  const id = crypto.randomUUID();
  const now = new Date();
  const key = `resumes/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${id}.${check.ext}`;
  const originalName = sanitizeFilename(file.name, check.ext);

  await env.RESUMES.put(key, buffer, {
    httpMetadata: { contentType: check.mime },
  });
  try {
    await env.DB.prepare(
      `INSERT INTO candidates
         (id, name, phone, email, city, job_id, job_title, file_key,
          original_filename, file_type, file_size, consent_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id, name, phone, email || null, city || null, jobId || null, jobTitle || null,
      key, originalName, check.ext, buffer.byteLength,
      now.toISOString(), now.toISOString()
    ).run();
  } catch (err) {
    await env.RESUMES.delete(key).catch(() => {});
    console.log('upload: metadata insert failed');
    return fail(request, env, 500, 'storage_failed', 'Upload failed. Please try again or WhatsApp your resume to +91 85889 31044.');
  }

  return json(request, env, 201, {
    ok: true,
    id,
    message: 'Resume received. Our recruitment team will contact you about suitable opportunities. Candidates never pay us a fee.',
  });
}

async function handleList(request, env) {
  const url = new URL(request.url);
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit'), 10) || 50, 1), 100);
  const { results } = await env.DB.prepare(
    `SELECT id, name, phone, email, city, job_id, job_title,
            original_filename, file_type, file_size, created_at
       FROM candidates ORDER BY created_at DESC LIMIT ?`
  ).bind(limit).all();
  return json(request, env, 200, { ok: true, candidates: results });
}

async function handleDownload(request, env, id) {
  const row = await env.DB.prepare(
    'SELECT file_key, original_filename, file_type FROM candidates WHERE id = ?'
  ).bind(id).first();
  if (!row) return fail(request, env, 404, 'not_found', 'Candidate not found.');
  const object = await env.RESUMES.get(row.file_key);
  if (!object) return fail(request, env, 404, 'file_missing', 'Resume file not found.');
  const filename = sanitizeFilename(row.original_filename, row.file_type);
  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      ...corsHeaders(request, env),
    },
  });
}

async function handleDelete(request, env, id) {
  const row = await env.DB.prepare(
    'SELECT file_key FROM candidates WHERE id = ?'
  ).bind(id).first();
  if (!row) return fail(request, env, 404, 'not_found', 'Candidate not found.');
  await env.RESUMES.delete(row.file_key);
  await env.DB.prepare('DELETE FROM candidates WHERE id = ?').bind(id).run();
  return json(request, env, 200, { ok: true, deleted: id });
}

async function retentionSweep(env) {
  const days = parseInt(env.RETENTION_DAYS, 10) || 365;
  const cutoff = new Date(Date.now() - days * 86400 * 1000).toISOString();
  const { results } = await env.DB.prepare(
    'SELECT id, file_key FROM candidates WHERE created_at < ? LIMIT 500'
  ).bind(cutoff).all();
  for (const row of results) {
    await env.RESUMES.delete(row.file_key).catch(() => {});
    await env.DB.prepare('DELETE FROM candidates WHERE id = ?').bind(row.id).run();
  }
  const staleBefore = Math.floor(Date.now() / 1000) - 86400;
  await env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?')
    .bind(staleBefore).run();
  console.log(`retention: deleted ${results.length} resume(s) older than ${days} days`);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    if (path === '/' && request.method === 'GET') {
      return json(request, env, 200, { ok: true, service: 'bpoxcel-resume-upload' });
    }
    if (path === '/upload' && request.method === 'POST') {
      return handleUpload(request, env);
    }

    const downloadMatch = path.match(/^\/download\/([A-Za-z0-9-]+)$/);
    const deleteMatch = path.match(/^\/admin\/candidates\/([A-Za-z0-9-]+)$/);
    const isAdminRoute =
      (path === '/admin/candidates' && request.method === 'GET') ||
      (downloadMatch && request.method === 'GET') ||
      (deleteMatch && request.method === 'DELETE');
    if (isAdminRoute) {
      if (!env.ADMIN_TOKEN) {
        return fail(request, env, 503, 'admin_not_configured', 'Admin token is not configured.');
      }
      if (!isAdmin(request, env)) {
        return fail(request, env, 401, 'unauthorized', 'Admin authorization required.');
      }
      if (path === '/admin/candidates') return handleList(request, env);
      if (downloadMatch) return handleDownload(request, env, downloadMatch[1]);
      return handleDelete(request, env, deleteMatch[1]);
    }

    return fail(request, env, 404, 'not_found', 'Not found.');
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(retentionSweep(env));
  },
};
