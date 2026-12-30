/* =====================================================
   BPOXCEL resume upload (Cloudflare Worker + R2 + D1)
   Used inside the job-application flows:
     - apply.html application form
     - job-details.html Apply modal (job_id + job_title passed)
   The resume is OPTIONAL. If the upload fails or the
   Worker is not configured yet, the application/lead
   submission still proceeds; the candidate is told to
   WhatsApp the resume instead. No lead is ever lost
   because of a resume problem.

   >>> OWNER SETUP (after deploying worker/, see worker/README.md):
   paste the deployed Worker URL and Turnstile site key below.
   Until then the forms show a graceful WhatsApp fallback.
   ===================================================== */
(function () {
  'use strict';

  var WORKER_URL = 'https://bpoxcel-resume-upload.<account>.workers.dev';
  var TURNSTILE_SITE_KEY = 'REPLACE_WITH_TURNSTILE_SITE_KEY';
  var MAX_FILE_BYTES = 5 * 1024 * 1024;
  var WHATSAPP_URL = 'https://wa.me/918588931044?text=' +
    encodeURIComponent('Hi BPOXCEL, I applied on the website. Sharing my resume here.');

  function isConfigured() {
    return WORKER_URL.indexOf('<account>') === -1 && /^https:\/\//.test(WORKER_URL);
  }
  function turnstileConfigured() {
    return TURNSTILE_SITE_KEY.indexOf('REPLACE_') !== 0 && TURNSTILE_SITE_KEY.length > 10;
  }

  function validateFile(file) {
    if (!file) return { ok: true, empty: true };
    var ext = (file.name.split('.').pop() || '').toLowerCase();
    if (['pdf', 'doc', 'docx'].indexOf(ext) === -1) {
      return { ok: false, message: 'Only PDF, DOC or DOCX resumes are accepted.' };
    }
    if (file.size === 0) return { ok: false, message: 'That file is empty. Please choose your resume again.' };
    if (file.size > MAX_FILE_BYTES) return { ok: false, message: 'Resume must be 5 MB or smaller.' };
    return { ok: true };
  }

  var turnstileWidgetIds = {};
  function loadTurnstile() {
    if (!turnstileConfigured() || window.turnstile) return;
    if (document.getElementById('bpx-turnstile-script')) return;
    var s = document.createElement('script');
    s.id = 'bpx-turnstile-script';
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.defer = true;
    s.onload = renderTurnstiles;
    document.head.appendChild(s);
  }
  function renderTurnstiles() {
    if (!window.turnstile) return;
    document.querySelectorAll('[data-bpx-turnstile]').forEach(function (el) {
      if (turnstileWidgetIds[el.id] !== undefined) return;
      turnstileWidgetIds[el.id] = window.turnstile.render(el, {
        sitekey: TURNSTILE_SITE_KEY,
        theme: 'light'
      });
    });
  }
  function turnstileToken(containerId) {
    if (!turnstileConfigured() || !window.turnstile) return '';
    var id = turnstileWidgetIds[containerId];
    return id !== undefined ? (window.turnstile.getResponse(id) || '') : '';
  }

  /**
   * Upload one resume. Always resolves (never rejects):
   *   { ok:true, id } | { ok:false, skipped:true } (no file / not configured)
   *   | { ok:false, message }
   * opts: { file, name, phone, email, city, jobId, jobTitle,
   *         turnstileContainerId, onProgress(percent) }
   */
  function uploadResume(opts) {
    return new Promise(function (resolve) {
      if (!opts || !opts.file) return resolve({ ok: false, skipped: true });
      var check = validateFile(opts.file);
      if (!check.ok) return resolve({ ok: false, message: check.message });
      if (!isConfigured()) return resolve({ ok: false, skipped: true, notConfigured: true });

      var fd = new FormData();
      fd.append('name', opts.name || '');
      fd.append('phone', opts.phone || '');
      if (opts.email) fd.append('email', opts.email);
      if (opts.city) fd.append('city', opts.city);
      if (opts.jobId) fd.append('job_id', opts.jobId);
      if (opts.jobTitle) fd.append('job_title', opts.jobTitle);
      fd.append('consent', 'true');
      var token = turnstileToken(opts.turnstileContainerId);
      if (token) fd.append('cf-turnstile-response', token);
      fd.append('resume', opts.file, opts.file.name);

      var xhr = new XMLHttpRequest();
      xhr.open('POST', WORKER_URL.replace(/\/+$/, '') + '/upload', true);
      xhr.timeout = 60000;
      if (xhr.upload && typeof opts.onProgress === 'function') {
        xhr.upload.onprogress = function (e) {
          if (e.lengthComputable) opts.onProgress(Math.round((e.loaded / e.total) * 100));
        };
      }
      xhr.onload = function () {
        var data = null;
        try { data = JSON.parse(xhr.responseText); } catch (e) { /* non-JSON */ }
        if (xhr.status >= 200 && xhr.status < 300 && data && data.ok) {
          resolve({ ok: true, id: data.id });
        } else {
          resolve({
            ok: false,
            message: (data && data.message) || 'Resume upload failed. Please WhatsApp your resume to +91 85889 31044.'
          });
        }
      };
      xhr.onerror = xhr.ontimeout = function () {
        resolve({ ok: false, message: 'Resume upload failed. Please WhatsApp your resume to +91 85889 31044.' });
      };
      xhr.send(fd);
    });
  }

  // Wire a resume field block: file input + drop zone + status line.
  // Markup contract (ids prefixed per form):
  //   <prefix>-resume (file input), <prefix>-resume-drop (label/zone),
  //   <prefix>-resume-name, <prefix>-resume-err, <prefix>-resume-note
  function wireField(prefix) {
    var input = document.getElementById(prefix + '-resume');
    if (!input) return;
    var drop = document.getElementById(prefix + '-resume-drop');
    var nameEl = document.getElementById(prefix + '-resume-name');
    var errEl = document.getElementById(prefix + '-resume-err');
    var noteEl = document.getElementById(prefix + '-resume-note');

    function showFile() {
      var file = input.files && input.files[0];
      var check = validateFile(file);
      if (errEl) {
        errEl.textContent = check.ok ? '' : check.message;
        errEl.classList.toggle('hidden', check.ok);
        errEl.classList.toggle('bpx-show', !check.ok);
      }
      if (nameEl) {
        nameEl.textContent = file
          ? file.name + ' (' + Math.max(1, Math.round(file.size / 1024)) + ' KB)'
          : 'PDF, DOC or DOCX, up to 5 MB';
      }
      if (drop) drop.style.borderColor = check.ok ? '' : '#dc2626';
    }
    input.addEventListener('change', showFile);
    if (drop) {
      ['dragover', 'dragenter'].forEach(function (ev) {
        drop.addEventListener(ev, function (e) {
          e.preventDefault();
          drop.style.borderColor = '#0891b2';
          drop.style.background = '#ecfeff';
        });
      });
      ['dragleave', 'drop'].forEach(function (ev) {
        drop.addEventListener(ev, function (e) {
          e.preventDefault();
          drop.style.borderColor = '';
          drop.style.background = '';
        });
      });
      drop.addEventListener('drop', function (e) {
        var files = e.dataTransfer && e.dataTransfer.files;
        if (files && files.length) {
          try { input.files = files; } catch (err) { /* older browsers */ }
          showFile();
        }
      });
    }
    if (noteEl && !isConfigured()) {
      noteEl.innerHTML = 'Resume upload is opening soon — you can still apply now and ' +
        '<a href="' + WHATSAPP_URL + '" target="_blank" rel="noopener" class="underline font-semibold">WhatsApp your resume</a> ' +
        'to +91 85889 31044. Candidates never pay us a fee.';
      noteEl.classList.remove('hidden');
    }
    showFile();
  }

  function init() {
    wireField('apply');
    wireField('bpx-modal');
    loadTurnstile();
    renderTurnstiles();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.BpxResume = {
    configured: isConfigured,
    validateFile: validateFile,
    uploadResume: uploadResume,
    whatsappUrl: WHATSAPP_URL
  };
})();
