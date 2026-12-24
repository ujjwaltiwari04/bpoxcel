/* =====================================================
   BPOXCEL shared live form validation
   Keeps submit disabled until every field is valid and
   shows an inline error as soon as a touched field is
   invalid. Works for static forms and forms injected
   later (lead popup / job application modal).
   Server-side validation is still required: contact
   posts to Formspree, applications/leads post to a
   Google Apps Script endpoint.
   ===================================================== */
(function () {
  'use strict';

  var EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function isValidEmail(value) {
    return EMAIL_REGEX.test(String(value || '').trim());
  }

  function isValidPhone(value) {
    var raw = String(value || '').trim();
    if (!raw) return false;
    var hasPlus = raw.charAt(0) === '+';
    var digits = raw.replace(/\D/g, '');
    if (hasPlus && digits.indexOf('91') !== 0) {
      // International number: country code + subscriber number.
      return digits.length >= 8 && digits.length <= 15 && digits.charAt(0) !== '0';
    }
    // Indian mobile: optional +91 / 91 / 0 prefix, then 10 digits starting 6-9.
    if (digits.length === 12 && digits.indexOf('91') === 0) digits = digits.slice(2);
    if (digits.length === 11 && digits.charAt(0) === '0') digits = digits.slice(1);
    return /^[6-9]\d{9}$/.test(digits);
  }

  // Allow the pure validators to be unit-tested outside a browser.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { isValidEmail: isValidEmail, isValidPhone: isValidPhone };
  }
  if (typeof window !== 'undefined') {
    window.BpxValidate = { isValidEmail: isValidEmail, isValidPhone: isValidPhone };
  }
  if (typeof document === 'undefined') return;

  function isHidden(field) {
    return !!(field.closest && field.closest('.hidden'));
  }

  // includeHidden: bind listeners to fields inside a closed modal too,
  // so live validation works the moment the modal opens. Validation
  // itself still only considers currently visible fields.
  function fieldsOf(form, includeHidden) {
    return Array.prototype.slice.call(
      form.querySelectorAll('input, select, textarea')
    ).filter(function (field) {
      var type = (field.getAttribute('type') || '').toLowerCase();
      return type !== 'hidden' && type !== 'submit' && type !== 'button' &&
        type !== 'reset' && !field.disabled &&
        (includeHidden || !isHidden(field));
    });
  }

  function labelFor(field) {
    var label = field.id &&
      document.querySelector('label[for="' + field.id + '"]');
    var text = label ? label.textContent.replace(/\*/g, '').trim() : '';
    return text || field.getAttribute('placeholder') || 'This field';
  }

  function fieldError(field) {
    var type = (field.getAttribute('type') || field.tagName).toLowerCase();
    var value = typeof field.value === 'string' ? field.value.trim() : '';

    if (type === 'checkbox') {
      return field.required && !field.checked
        ? 'Please tick this box to proceed.' : '';
    }
    if (type === 'radio') {
      if (!field.required || !field.name || !field.form) return '';
      var group = field.form.querySelectorAll(
        'input[type="radio"][name="' + field.name + '"]');
      var anyChecked = Array.prototype.some.call(group, function (r) {
        return r.checked;
      });
      return anyChecked ? '' : 'Please choose an option.';
    }
    if (field.required && !value) {
      return field.tagName === 'SELECT'
        ? 'Please select an option.'
        : labelFor(field) + ' is required.';
    }
    if (value && type === 'email' && !isValidEmail(value)) {
      return 'Please enter a valid email address.';
    }
    if (value && type === 'tel' && !isValidPhone(value)) {
      return 'Please enter a valid 10-digit Indian mobile number.';
    }
    var minLength = parseInt(field.getAttribute('minlength') || '', 10);
    if (value && minLength && value.length < minLength) {
      return 'Please enter at least ' + minLength + ' characters.';
    }
    var pattern = field.getAttribute('pattern');
    if (value && pattern) {
      try {
        if (!new RegExp('^(?:' + pattern + ')$').test(value)) {
          return field.getAttribute('title') || 'Please check this field.';
        }
      } catch (e) { /* ignore an invalid pattern attribute */ }
    }
    return '';
  }

  function errorElement(field, create) {
    // Reuse the form's own error element (modal/popup pattern:
    // #field-id-err) instead of adding a second, duplicate message.
    var own = field.id && document.getElementById(field.id + '-err');
    if (own) return own;
    var id = (field.id || field.name || 'field') + '-live-err';
    var el = document.getElementById(id);
    if (!el && create) {
      el = document.createElement('p');
      el.id = id;
      el.className = 'bpx-live-error';
      el.setAttribute('role', 'alert');
      el.style.cssText =
        'color:#dc2626;font-size:0.75rem;font-weight:500;margin-top:0.25rem;';
      var anchor = field.closest && field.closest('label')
        ? field.closest('label') : field;
      if (anchor.parentNode) {
        anchor.parentNode.insertBefore(el, anchor.nextSibling);
      }
      var describedBy = field.getAttribute('aria-describedby');
      field.setAttribute('aria-describedby',
        describedBy ? describedBy + ' ' + id : id);
    }
    return el;
  }

  function renderField(field, showError) {
    var message = fieldError(field);
    var el = errorElement(field, !!message && showError);
    if (el) {
      var visible = !!(showError && message);
      // Only overwrite text we generated or generic placeholders;
      // field-specific copy already in the markup is kept.
      if (el.classList.contains('bpx-live-error') || visible) {
        if (message) el.textContent = message;
      }
      el.classList.toggle('bpx-show', visible);
      el.classList.toggle('hidden', !visible);
      el.style.display = visible ? 'block' : 'none';
    }
    if (showError && message) {
      field.setAttribute('aria-invalid', 'true');
      field.style.borderColor = '#f87171';
    } else {
      field.removeAttribute('aria-invalid');
      if (!message) field.style.borderColor = '';
    }
    return message;
  }

  function submitButtons(form) {
    return Array.prototype.slice.call(form.querySelectorAll(
      'button[type="submit"], input[type="submit"]'));
  }

  function validateForm(form, showAll) {
    var firstInvalid = null;
    fieldsOf(form).forEach(function (field) {
      var touched = showAll || field.dataset.bpxTouched === 'true';
      var message = renderField(field, touched);
      if (message && !firstInvalid) firstInvalid = field;
    });
    var valid = !firstInvalid;
    submitButtons(form).forEach(function (btn) {
      btn.disabled = !valid;
      btn.classList.toggle('opacity-50', !valid);
      btn.classList.toggle('cursor-not-allowed', !valid);
      btn.setAttribute('aria-disabled', String(!valid));
    });
    return { valid: valid, firstInvalid: firstInvalid };
  }

  function attach(form) {
    if (!form || form.dataset.bpxLiveValidation === 'true') return;
    form.dataset.bpxLiveValidation = 'true';
    fieldsOf(form, true).forEach(function (field) {
      ['input', 'change'].forEach(function (eventName) {
        field.addEventListener(eventName, function () {
          field.dataset.bpxTouched = 'true';
          // Run after any consent-only handler registered earlier.
          window.setTimeout(function () { validateForm(form, false); }, 0);
        });
      });
      field.addEventListener('blur', function () {
        field.dataset.bpxTouched = 'true';
        validateForm(form, false);
      });
    });
    form.addEventListener('reset', function () {
      window.setTimeout(function () {
        fieldsOf(form, true).forEach(function (field) {
          delete field.dataset.bpxTouched;
        });
        validateForm(form, false);
      }, 0);
    });
    validateForm(form, false);
  }

  function attachAll(root) {
    if (root && root.tagName === 'FORM') attach(root);
    if (root && root.querySelectorAll) {
      root.querySelectorAll('form').forEach(attach);
    }
  }

  // Block implicit (Enter key) submission of an invalid form before
  // any page-specific submit handler can send it.
  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!form || form.tagName !== 'FORM') return;
    attach(form);
    var result = validateForm(form, true);
    if (!result.valid) {
      event.preventDefault();
      event.stopPropagation();
      if (result.firstInvalid && result.firstInvalid.focus) {
        result.firstInvalid.focus();
      }
    }
  }, true);

  function init() {
    attachAll(document);
    if (typeof MutationObserver !== 'undefined' && document.body) {
      new MutationObserver(function (mutations) {
        mutations.forEach(function (mutation) {
          mutation.addedNodes.forEach(function (node) {
            if (node.nodeType === 1) attachAll(node);
          });
        });
      }).observe(document.body, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
