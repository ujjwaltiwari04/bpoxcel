// Pure validation helpers shared by the Worker and unit tests.
// No dependencies; safe to import in Workers and Node.

export const MAX_FILE_BYTES_DEFAULT = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_TYPES = {
  pdf: {
    mime: 'application/pdf',
    // %PDF-
    magic: [0x25, 0x50, 0x44, 0x46, 0x2d],
  },
  doc: {
    mime: 'application/msword',
    // OLE2 compound file header
    magic: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
  },
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    // ZIP local file header (DOCX is a zip container)
    magic: [0x50, 0x4b, 0x03, 0x04],
  },
};

/** Normalise an Indian mobile to 10 digits, or return null. */
export function normalizeIndianPhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || '').trim());
}

/** Lowercase extension without dot, or '' when absent. */
export function fileExtension(filename) {
  const base = String(filename || '').split(/[\\/]/).pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

function startsWithBytes(bytes, magic) {
  if (!bytes || bytes.length < magic.length) return false;
  for (let i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic[i]) return false;
  }
  return true;
}

/**
 * Validate a resume file by extension + declared MIME + magic bytes.
 * `head` is a Uint8Array of at least the first 8 bytes.
 * Returns { ok:true, ext, mime } or { ok:false, error }.
 * A missing/generic MIME ('' or application/octet-stream, common on some
 * phones) is accepted when extension and magic bytes agree; a specific
 * MIME that contradicts the extension is rejected.
 */
export function validateResumeFile({ filename, mime, size, head, maxBytes }) {
  const limit = maxBytes || MAX_FILE_BYTES_DEFAULT;
  if (!filename) return { ok: false, error: 'missing_file' };
  if (!size || size <= 0) return { ok: false, error: 'empty_file' };
  if (size > limit) return { ok: false, error: 'file_too_large' };

  const ext = fileExtension(filename);
  const spec = ALLOWED_TYPES[ext];
  if (!spec) return { ok: false, error: 'unsupported_file_type' };

  const declared = String(mime || '').toLowerCase().split(';')[0].trim();
  if (declared && declared !== 'application/octet-stream' && declared !== spec.mime) {
    return { ok: false, error: 'mime_mismatch' };
  }
  if (!startsWithBytes(head, spec.magic)) {
    return { ok: false, error: 'content_mismatch' };
  }
  return { ok: true, ext, mime: spec.mime };
}

/** Make a filename safe for Content-Disposition and storage metadata. */
export function sanitizeFilename(filename, fallbackExt) {
  let base = String(filename || '').split(/[\\/]/).pop() || '';
  base = base.replace(/[\u0000-\u001f\u007f]/g, '');
  base = base.replace(/[^A-Za-z0-9._ -]+/g, '_');
  base = base.replace(/\s+/g, ' ').replace(/^\.+/, '').trim();
  if (!base || base === '.' || base === '..') {
    base = 'resume' + (fallbackExt ? '.' + fallbackExt : '');
  }
  if (base.length > 120) {
    const ext = fileExtension(base);
    const stem = ext ? base.slice(0, base.length - ext.length - 1) : base;
    base = stem.slice(0, 120 - (ext ? ext.length + 1 : 0)) + (ext ? '.' + ext : '');
  }
  return base;
}

/** Constant-time string comparison (length difference still leaks length only). */
export function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const ba = enc.encode(String(a || ''));
  const bb = enc.encode(String(b || ''));
  const len = Math.max(ba.length, bb.length);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ba[i] || 0) ^ (bb[i] || 0);
  }
  return diff === 0 && ba.length > 0;
}

export function isConsentGiven(value) {
  return ['true', 'on', 'yes', '1'].includes(String(value || '').trim().toLowerCase());
}

/** Trim + length-cap a text field; returns '' for non-strings. */
export function cleanText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen || 200);
}
