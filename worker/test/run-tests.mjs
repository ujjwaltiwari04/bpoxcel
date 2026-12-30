// Unit tests for worker/lib/validate.js — plain Node, no dependencies.
// Run: node worker/test/run-tests.mjs
import assert from 'node:assert';
import {
  normalizeIndianPhone,
  isValidEmail,
  validateResumeFile,
  sanitizeFilename,
  timingSafeEqual,
  isConsentGiven,
  cleanText,
} from '../lib/validate.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

// Phone
check('phone: plain 10-digit', () => assert.equal(normalizeIndianPhone('9876543210'), '9876543210'));
check('phone: +91 prefix', () => assert.equal(normalizeIndianPhone('+91 98765 43210'), '9876543210'));
check('phone: 0 prefix', () => assert.equal(normalizeIndianPhone('09876543210'), '9876543210'));
check('phone: rejects landline-ish start', () => assert.equal(normalizeIndianPhone('1234567890'), null));
check('phone: rejects short', () => assert.equal(normalizeIndianPhone('98765'), null));
check('phone: rejects empty', () => assert.equal(normalizeIndianPhone(''), null));

// Email
check('email: valid', () => assert.equal(isValidEmail('a.b@example.co.in'), true));
check('email: invalid', () => assert.equal(isValidEmail('not-an-email'), false));

// File validation
const pdfHead = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const docxHead = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]);
const docHead = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

check('file: valid pdf', () =>
  assert.deepEqual(
    validateResumeFile({ filename: 'cv.pdf', mime: 'application/pdf', size: 1000, head: pdfHead }),
    { ok: true, ext: 'pdf', mime: 'application/pdf' }));
check('file: valid docx, generic mime from phone', () =>
  assert.equal(validateResumeFile({ filename: 'CV.DOCX', mime: 'application/octet-stream', size: 1000, head: docxHead }).ok, true));
check('file: valid doc, empty mime', () =>
  assert.equal(validateResumeFile({ filename: 'cv.doc', mime: '', size: 1000, head: docHead }).ok, true));
check('file: renamed exe as pdf rejected by magic', () =>
  assert.equal(validateResumeFile({ filename: 'cv.pdf', mime: 'application/pdf', size: 1000, head: new Uint8Array([0x4d, 0x5a, 0x90, 0x00]) }).error, 'content_mismatch'));
check('file: zip renamed pdf rejected', () =>
  assert.equal(validateResumeFile({ filename: 'cv.pdf', mime: 'application/pdf', size: 1000, head: docxHead }).ok, false));
check('file: exe extension rejected', () =>
  assert.equal(validateResumeFile({ filename: 'cv.exe', mime: '', size: 1000, head: pdfHead }).error, 'unsupported_file_type'));
check('file: mime mismatch rejected', () =>
  assert.equal(validateResumeFile({ filename: 'cv.pdf', mime: 'image/png', size: 1000, head: pdfHead }).error, 'mime_mismatch'));
check('file: too large rejected', () =>
  assert.equal(validateResumeFile({ filename: 'cv.pdf', mime: 'application/pdf', size: 6 * 1024 * 1024, head: pdfHead }).error, 'file_too_large'));
check('file: empty rejected', () =>
  assert.equal(validateResumeFile({ filename: 'cv.pdf', mime: 'application/pdf', size: 0, head: pdfHead }).error, 'empty_file'));

// Filename sanitising
check('filename: path stripped', () => assert.equal(sanitizeFilename('../../etc/passwd.pdf'), 'passwd.pdf'));
check('filename: windows path stripped', () => assert.equal(sanitizeFilename('C:\\Users\\x\\My Resume.pdf'), 'My Resume.pdf'));
check('filename: quotes/controls removed', () => assert.ok(!/["\u0000-\u001f]/.test(sanitizeFilename('a"b\u0007c.pdf'))));
check('filename: empty falls back', () => assert.equal(sanitizeFilename('', 'pdf'), 'resume.pdf'));
check('filename: length capped with ext kept', () => {
  const out = sanitizeFilename('a'.repeat(200) + '.docx');
  assert.ok(out.length <= 120 && out.endsWith('.docx'));
});

// Admin token compare
check('auth: equal tokens', () => assert.equal(timingSafeEqual('s3cret-token', 's3cret-token'), true));
check('auth: wrong token', () => assert.equal(timingSafeEqual('s3cret-token', 's3cret-tokem'), false));
check('auth: empty never matches', () => assert.equal(timingSafeEqual('', ''), false));
check('auth: prefix does not match', () => assert.equal(timingSafeEqual('s3cret', 's3cret-token'), false));

// Consent + cleanText
check('consent: true/on/yes', () => {
  assert.equal(isConsentGiven('true'), true);
  assert.equal(isConsentGiven('on'), true);
  assert.equal(isConsentGiven(''), false);
  assert.equal(isConsentGiven(undefined), false);
});
check('cleanText: trims and caps', () => {
  assert.equal(cleanText('  hello  ', 10), 'hello');
  assert.equal(cleanText('x'.repeat(50), 10).length, 10);
  assert.equal(cleanText(null, 10), '');
});

console.log(`\n${passed} tests passed`);
