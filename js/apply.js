/* =====================================================
   BPOXCEL Job Application Form Logic & Google Apps Script Integration
   Pure Vanilla JS - No external dependencies required
   ===================================================== */

(function () {
  'use strict';

  // ── Google Apps Script Endpoint ──
  var APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbyGqFduHDu50rSn2i-_qbZYt1_Q8cR4FDo2imab0C9gH-Y4sK78LZ-qLCjTnm8GGrw3/exec';

  // ── 7-Day Submission Cache & Cookie Helpers ──
  var SUBMISSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (1 week)
  var COOKIE_NAME = 'bpoxcel_lead_submitted';
  var STORAGE_KEY = 'bpoxcelLeadSubmitted';
  var STORAGE_TIME_KEY = 'bpoxcelLeadSubmittedAt';
  var STORAGE_PHONES_KEY = 'bpoxcelSubmittedPhones';

  function normalizePhone(phoneStr) {
    if (!phoneStr) return '';
    var digits = String(phoneStr).replace(/\D/g, '');
    return digits.length > 10 ? digits.slice(-10) : digits;
  }

  function hasAlreadySubmitted(candidatePhone) {
    var now = Date.now();

    // 1. Check 7-day cookie
    try {
      if (document.cookie && document.cookie.split(';').some(function (c) {
        return c.trim().indexOf(COOKIE_NAME + '=true') === 0;
      })) {
        return true;
      }
    } catch (e) {}

    // 2. Check global 7-day submission timestamp in localStorage & sessionStorage
    try {
      var submitted = localStorage.getItem(STORAGE_KEY) || sessionStorage.getItem(STORAGE_KEY);
      var submittedAt = parseInt(localStorage.getItem(STORAGE_TIME_KEY) || sessionStorage.getItem(STORAGE_TIME_KEY) || '0', 10);
      if (submitted === 'true') {
        if (submittedAt > 0) {
          if (now - submittedAt < SUBMISSION_TTL_MS) {
            return true;
          } else {
            // Expired after 1 week - clear so candidate can apply again
            localStorage.removeItem(STORAGE_KEY);
            localStorage.removeItem(STORAGE_TIME_KEY);
            sessionStorage.removeItem(STORAGE_KEY);
            sessionStorage.removeItem(STORAGE_TIME_KEY);
          }
        } else {
          return true;
        }
      }
    } catch (e) {}

    // 3. Check candidate phone against previously submitted phone numbers
    if (candidatePhone) {
      var cleanPhone = normalizePhone(candidatePhone);
      if (cleanPhone) {
        try {
          var phonesMap = JSON.parse(localStorage.getItem(STORAGE_PHONES_KEY) || '{}');
          if (phonesMap[cleanPhone]) {
            var phoneSubmittedAt = parseInt(phonesMap[cleanPhone], 10);
            if (now - phoneSubmittedAt < SUBMISSION_TTL_MS) {
              return true;
            } else {
              delete phonesMap[cleanPhone];
              localStorage.setItem(STORAGE_PHONES_KEY, JSON.stringify(phonesMap));
            }
          }
        } catch (e) {}
      }
    }

    return false;
  }

  function markAsSubmitted(candidatePhone) {
    var now = Date.now();
    try {
      var expires = new Date(now + SUBMISSION_TTL_MS).toUTCString();
      document.cookie = COOKIE_NAME + '=true; expires=' + expires + '; max-age=604800; path=/; SameSite=Lax';
    } catch (e) {}
    try {
      sessionStorage.setItem(STORAGE_KEY, 'true');
      sessionStorage.setItem(STORAGE_TIME_KEY, String(now));
      localStorage.setItem(STORAGE_KEY, 'true');
      localStorage.setItem(STORAGE_TIME_KEY, String(now));
    } catch (e) {}
    if (candidatePhone) {
      var cleanPhone = normalizePhone(candidatePhone);
      if (cleanPhone) {
        try {
          var phonesMap = JSON.parse(localStorage.getItem(STORAGE_PHONES_KEY) || '{}');
          phonesMap[cleanPhone] = now;
          localStorage.setItem(STORAGE_PHONES_KEY, JSON.stringify(phonesMap));
        } catch (e) {}
      }
    }
  }

  // ── Source & Job URL Parameter Parsing ──
  function getUrlParams() {
    var searchParams = new URLSearchParams(window.location.search);
    
    // Parse source parameter (e.g., ?source=whatsapp, ?source=instagram, ?source=physical-resources)
    var rawSource = searchParams.get('source');
    var sourceParam = (rawSource && rawSource.trim() !== '') ? rawSource.trim() : '';

    // Parse referrer for additional attribution when no explicit source is given
    var referrerInfo = '';
    try {
      if (document.referrer) {
        var refUrl = new URL(document.referrer);
        if (refUrl.hostname === window.location.hostname) {
          referrerInfo = refUrl.pathname.replace(/\/+$/, '').split('/').pop() || 'Homepage';
        } else {
          referrerInfo = refUrl.hostname.replace(/^www\./, '');
        }
      }
    } catch (e) {}

    // Build human-readable, descriptive source page
    var sourcePage = 'Apply Page';
    if (sourceParam) {
      sourcePage = 'Apply Page - ' + sourceParam;
    } else if (referrerInfo) {
      sourcePage = 'Apply Page - from ' + referrerInfo;
    }

    // Parse job parameter (e.g., ?job=customer-support-001)
    var rawJob = searchParams.get('job');
    var job = ''; // Default job parameter
    if (rawJob && rawJob.trim() !== '') {
      job = rawJob.trim();
    }

    return {
      rawSource: sourceParam,
      source: sourcePage,
      sourcePage: sourcePage,
      referrer: referrerInfo,
      job: job
    };
  }

  var params = getUrlParams();

  // Expose captured parameters in global state for debugging & reference
  window.BPOXCEL_APPLICATION_STATE = {
    source: params.source,
    job: params.job
  };

  document.addEventListener('DOMContentLoaded', function () {
    var form = document.getElementById('apply-form');
    var formCard = document.getElementById('form-card');
    var successCard = document.getElementById('success-card');
    var submitBtn = document.getElementById('submit-btn');
    var submitBtnText = document.getElementById('submit-btn-text');
    var submitBtnSpinner = document.getElementById('submit-btn-spinner');
    var serverErrorBanner = document.getElementById('server-error-banner');

    // Experience conditional fields
    var priorExpYes = document.getElementById('exp-yes');
    var priorExpNo = document.getElementById('exp-no');
    var totalExpContainer = document.getElementById('total-exp-container');
    var totalExpSelect = document.getElementById('total-experience');

    // Inputs for validation
    var nameInput = document.getElementById('full-name');
    var phoneInput = document.getElementById('mobile-number');
    var emailInput = document.getElementById('email-address');
    var locationInput = document.getElementById('current-location');
    var qualSelect = document.getElementById('qualification');
    var availSelect = document.getElementById('notice-period');
    var agreeCheckbox = document.getElementById('apply-agree-assistance');
    var agreeErr = document.getElementById('agree-assistance-err');

    function updateSubmitButtonState() {
      if (!submitBtn) return;
      if (agreeCheckbox && agreeCheckbox.checked) {
        submitBtn.disabled = false;
        submitBtn.classList.remove('opacity-50', 'cursor-not-allowed');
        submitBtn.classList.add('cursor-pointer', 'hover:opacity-95', 'active:scale-[0.99]');
      } else {
        submitBtn.disabled = true;
        submitBtn.classList.add('opacity-50', 'cursor-not-allowed');
        submitBtn.classList.remove('cursor-pointer', 'hover:opacity-95', 'active:scale-[0.99]');
      }
    }

    if (agreeCheckbox) {
      updateSubmitButtonState();
      agreeCheckbox.addEventListener('change', function () {
        updateSubmitButtonState();
        if (this.checked && agreeErr) {
          agreeErr.classList.add('hidden');
        }
      });
    }

    // ── Conditional Experience Field Handler ──
    function toggleExperienceField() {
      if (priorExpYes && priorExpYes.checked) {
        totalExpContainer.classList.remove('hidden');
        totalExpSelect.setAttribute('required', 'true');
      } else {
        totalExpContainer.classList.add('hidden');
        totalExpSelect.removeAttribute('required');
        totalExpSelect.value = '';
        clearFieldError(totalExpSelect, 'total-exp-err');
      }
    }

    if (priorExpYes && priorExpNo) {
      priorExpYes.addEventListener('change', toggleExperienceField);
      priorExpNo.addEventListener('change', toggleExperienceField);
    }

    // ── Validation Helpers ──
    function showError(inputEl, errorId, message) {
      if (inputEl) {
        inputEl.classList.add('border-red-400', 'focus:ring-red-400', 'bg-red-50/20');
        inputEl.classList.remove('border-gray-300', 'focus:ring-brand-cyan');
      }
      var errEl = document.getElementById(errorId);
      if (errEl) {
        if (message) errEl.textContent = message;
        errEl.classList.remove('hidden');
      }
    }

    function clearFieldError(inputEl, errorId) {
      if (inputEl) {
        inputEl.classList.remove('border-red-400', 'focus:ring-red-400', 'bg-red-50/20');
        inputEl.classList.add('border-gray-300', 'focus:ring-brand-cyan');
      }
      var errEl = document.getElementById(errorId);
      if (errEl) {
        errEl.classList.add('hidden');
      }
    }

    // Phone regex validation (Indian mobile number: optional +91, 10 digits starting with 6-9)
    function isValidIndianPhone(phoneStr) {
      var cleaned = phoneStr.replace(/[\s\-\(\)\+]/g, '');
      if (cleaned.startsWith('91') && cleaned.length === 12) {
        cleaned = cleaned.substring(2);
      }
      return /^[6-9]\d{9}$/.test(cleaned);
    }

    // Email regex validation
    function isValidEmail(emailStr) {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailStr);
    }

    // Clear error highlights on user input
    var fieldsToClear = [
      { input: nameInput, err: 'name-err' },
      { input: phoneInput, err: 'phone-err' },
      { input: emailInput, err: 'email-err' },
      { input: locationInput, err: 'location-err' },
      { input: totalExpSelect, err: 'total-exp-err' },
      { input: qualSelect, err: 'qual-err' },
      { input: availSelect, err: 'avail-err' }
    ];

    fieldsToClear.forEach(function (item) {
      if (item.input) {
        item.input.addEventListener('input', function () {
          clearFieldError(item.input, item.err);
          if (serverErrorBanner) serverErrorBanner.classList.add('hidden');
        });
        item.input.addEventListener('change', function () {
          clearFieldError(item.input, item.err);
          if (serverErrorBanner) serverErrorBanner.classList.add('hidden');
        });
      }
    });

    if (priorExpYes && priorExpNo) {
      priorExpYes.addEventListener('change', function () {
        var errEl = document.getElementById('prior-exp-err');
        if (errEl) errEl.classList.add('hidden');
        if (serverErrorBanner) serverErrorBanner.classList.add('hidden');
      });
      priorExpNo.addEventListener('change', function () {
        var errEl = document.getElementById('prior-exp-err');
        if (errEl) errEl.classList.add('hidden');
        if (serverErrorBanner) serverErrorBanner.classList.add('hidden');
      });
    }

    // ── Form Submit Listener ──
    if (form) {
      form.addEventListener('submit', async function (e) {
        e.preventDefault();

        if (serverErrorBanner) serverErrorBanner.classList.add('hidden');

        var isValid = true;
        var firstErrorField = null;

        // 1. Full Name
        var nameVal = nameInput ? nameInput.value.trim() : '';
        if (!nameVal) {
          showError(nameInput, 'name-err', 'Please enter your full name');
          isValid = false;
          if (!firstErrorField) firstErrorField = nameInput;
        } else {
          clearFieldError(nameInput, 'name-err');
        }

        // 2. Mobile Number
        var phoneVal = phoneInput ? phoneInput.value.trim() : '';
        if (!phoneVal) {
          showError(phoneInput, 'phone-err', 'Please enter your mobile number');
          isValid = false;
          if (!firstErrorField) firstErrorField = phoneInput;
        } else if (!isValidIndianPhone(phoneVal)) {
          showError(phoneInput, 'phone-err', 'Please enter a valid 10-digit Indian mobile number');
          isValid = false;
          if (!firstErrorField) firstErrorField = phoneInput;
        } else {
          clearFieldError(phoneInput, 'phone-err');
        }

        // 3. Email Address (Optional)
        var emailVal = emailInput ? emailInput.value.trim() : '';
        if (emailVal !== '' && !isValidEmail(emailVal)) {
          showError(emailInput, 'email-err', 'Please enter a valid email address');
          isValid = false;
          if (!firstErrorField) firstErrorField = emailInput;
        } else {
          clearFieldError(emailInput, 'email-err');
        }

        // 4. Current Location
        var locationVal = locationInput ? locationInput.value.trim() : '';
        if (!locationVal) {
          showError(locationInput, 'location-err', 'Please enter your current city/location');
          isValid = false;
          if (!firstErrorField) firstErrorField = locationInput;
        } else {
          clearFieldError(locationInput, 'location-err');
        }

        // 5. Any Prior Work Experience?
        var priorExpVal = '';
        if (priorExpYes && priorExpYes.checked) priorExpVal = 'YES';
        else if (priorExpNo && priorExpNo.checked) priorExpVal = 'NO';

        if (!priorExpVal) {
          var priorExpErr = document.getElementById('prior-exp-err');
          if (priorExpErr) priorExpErr.classList.remove('hidden');
          isValid = false;
          if (!firstErrorField) firstErrorField = priorExpYes;
        } else {
          var priorExpErr = document.getElementById('prior-exp-err');
          if (priorExpErr) priorExpErr.classList.add('hidden');
        }

        // 6. Total Experience (Required ONLY if Prior Experience is YES)
        var totalExpVal = totalExpSelect ? totalExpSelect.value : '';
        if (priorExpVal === 'YES' && !totalExpVal) {
          showError(totalExpSelect, 'total-exp-err', 'Please select your total experience');
          isValid = false;
          if (!firstErrorField) firstErrorField = totalExpSelect;
        } else {
          clearFieldError(totalExpSelect, 'total-exp-err');
        }

        // 7. Highest Qualification
        var qualVal = qualSelect ? qualSelect.value : '';
        if (!qualVal) {
          showError(qualSelect, 'qual-err', 'Please select your highest qualification');
          isValid = false;
          if (!firstErrorField) firstErrorField = qualSelect;
        } else {
          clearFieldError(qualSelect, 'qual-err');
        }

        // 8. Notice Period / Availability
        var availVal = availSelect ? availSelect.value : '';
        if (!availVal) {
          showError(availSelect, 'avail-err', 'Please select your notice period / availability');
          isValid = false;
          if (!firstErrorField) firstErrorField = availSelect;
        } else {
          clearFieldError(availSelect, 'avail-err');
        }

        // 8b. Resume file (optional; if chosen it must be PDF/DOC/DOCX <= 5MB)
        var resumeInput = document.getElementById('apply-resume');
        var resumeFile = resumeInput && resumeInput.files && resumeInput.files[0];
        if (resumeFile && window.BpxResume) {
          var resumeCheck = window.BpxResume.validateFile(resumeFile);
          if (!resumeCheck.ok) {
            showError(resumeInput, 'apply-resume-err', resumeCheck.message);
            isValid = false;
            if (!firstErrorField) firstErrorField = resumeInput;
          }
        }

        // 9. Assistance Agreement Checkbox
        if (!agreeCheckbox || !agreeCheckbox.checked) {
          if (agreeErr) agreeErr.classList.remove('hidden');
          isValid = false;
          if (!firstErrorField && agreeCheckbox) firstErrorField = agreeCheckbox;
        } else {
          if (agreeErr) agreeErr.classList.add('hidden');
        }

        if (!isValid) {
          if (firstErrorField && typeof firstErrorField.focus === 'function') {
            firstErrorField.focus();
          }
          return;
        }

        // Form is valid! Build application data payload object
        var jobSuffix = params.job ? ' (Job: ' + params.job + ')' : '';
        var baseSource = params.sourcePage || (params.rawSource ? 'Apply Page - ' + params.rawSource : 'Apply Page');
        var sourcePageVal = baseSource + jobSuffix;
        var applicationData = {
          name: nameVal,
          phone: phoneVal,
          email: emailVal,
          location: locationVal,
          priorExperience: priorExpVal,
          totalExperience: priorExpVal === 'YES' ? totalExpVal : '',
          qualification: qualVal,
          availability: availVal,
          source: sourcePageVal,
          sourcePage: sourcePageVal,
          source_page: sourcePageVal,
          SourcePage: sourcePageVal,
          'Source Page': sourcePageVal,
          page: sourcePageVal,
          pageSource: sourcePageVal,
          page_source: sourcePageVal,
          campaignSource: params.rawSource || (params.referrer ? 'Referrer: ' + params.referrer : 'Direct'),
          campaign_source: params.rawSource || (params.referrer ? 'Referrer: ' + params.referrer : 'Direct'),
          pageUrl: window.location.href,
          url: window.location.href,
          job: params.job,
          lookingFor: 'Looking for a Job',
          looking_for: 'Looking for a Job',
          LookingFor: 'Looking for a Job'
        };

        // Visual loading state
        if (submitBtn) submitBtn.disabled = true;
        if (submitBtnText) submitBtnText.textContent = 'Submitting Application...';
        if (submitBtnSpinner) submitBtnSpinner.classList.remove('hidden');

        // Resume upload first (optional). Failure never blocks the
        // application: we note it and still submit the lead below.
        var resumeWarning = '';
        if (resumeFile && window.BpxResume) {
          if (submitBtnText) submitBtnText.textContent = 'Uploading resume...';
          var resumeResult = await window.BpxResume.uploadResume({
            file: resumeFile,
            name: nameVal,
            phone: phoneVal,
            email: emailVal,
            city: locationVal,
            jobId: params.job || '',
            jobTitle: params.job || '',
            turnstileContainerId: 'apply-turnstile',
            onProgress: function (pct) {
              if (submitBtnText) submitBtnText.textContent = 'Uploading resume... ' + pct + '%';
            }
          });
          if (resumeResult.ok) {
            applicationData.resume_id = resumeResult.id;
            applicationData.resume_status = 'uploaded';
          } else if (resumeResult.notConfigured) {
            applicationData.resume_status = 'pending_whatsapp';
            resumeWarning = 'Your application is received. Resume upload is opening soon — please WhatsApp your resume to +91 85889 31044 so we can process you faster.';
          } else if (!resumeResult.skipped) {
            applicationData.resume_status = 'upload_failed';
            resumeWarning = 'Your application is received, but the resume upload did not go through. Please WhatsApp your resume to +91 85889 31044.';
          }
          if (submitBtnText) submitBtnText.textContent = 'Submitting Application...';
        }
        function showResumeWarning() {
          var note = document.getElementById('success-resume-note');
          if (note && resumeWarning) {
            note.textContent = resumeWarning;
            note.classList.remove('hidden');
          }
        }

        // If user has already submitted ANY job application within 1-week tenure:
        // Show application submitted success screen immediately without triggering Google Sheet!
        if (hasAlreadySubmitted(phoneVal)) {
          setTimeout(function () {
            if (formCard) formCard.classList.add('hidden');
            if (successCard) {
              successCard.classList.remove('hidden');
              showResumeWarning();
              successCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          }, 400);
          return;
        }

        // If APPS_SCRIPT_URL is not set yet, fallback gracefully for local testing
        if (!APPS_SCRIPT_URL || APPS_SCRIPT_URL === 'YOUR_GOOGLE_APPS_SCRIPT_URL_HERE') {
          console.warn('Apps Script URL is not configured yet. Simulating success for local preview.', applicationData);
          setTimeout(function () {
            markAsSubmitted(phoneVal);
            if (formCard) formCard.classList.add('hidden');
            if (successCard) {
              successCard.classList.remove('hidden');
              showResumeWarning();
              successCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          }, 600);
          return;
        }

        // Real fetch POST request to Google Apps Script Web App
        // mode: 'no-cors' prevents browser CORS blocking on Google Apps Script 302 redirects
        fetch(APPS_SCRIPT_URL, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(applicationData)
        })
          .then(function () {
            markAsSubmitted(phoneVal);
            if (formCard) formCard.classList.add('hidden');
            if (successCard) {
              successCard.classList.remove('hidden');
              showResumeWarning();
              successCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          })
          .catch(function (err) {
            console.error('Application submission error:', err);

            // Reset button state
            if (submitBtn) submitBtn.disabled = false;
            if (submitBtnText) submitBtnText.textContent = 'Apply Now';
            if (submitBtnSpinner) submitBtnSpinner.classList.add('hidden');

            // Show server error message
            if (serverErrorBanner) {
              serverErrorBanner.textContent = (err && err.message) ? err.message : 'Unable to submit your application right now. Please try again.';
              serverErrorBanner.classList.remove('hidden');
              serverErrorBanner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
          });
      });
    }
  });
})();
