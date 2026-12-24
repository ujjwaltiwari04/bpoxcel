// Sticky navbar shadow on scroll
const navbar = document.getElementById('navbar');
if (navbar) {
  window.addEventListener('scroll', () => {
    navbar.classList.toggle('navbar-scrolled', window.scrollY > 20);
  });
}

// Hamburger menu toggle for mobile/tablet navigation (<1024px)
const hamburger = document.getElementById('hamburger');
const navMenu = document.getElementById('nav-menu');
if (hamburger && navMenu) {
  const closeMenu = () => {
    navMenu.classList.remove('open');
    hamburger.classList.remove('open');
    hamburger.setAttribute('aria-expanded', 'false');
  };
  hamburger.addEventListener('click', () => {
    const open = navMenu.classList.toggle('open');
    hamburger.classList.toggle('open', open);
    hamburger.setAttribute('aria-expanded', String(open));
  });
  navMenu.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', closeMenu);
  });
  document.addEventListener('click', (e) => {
    if (navMenu.classList.contains('open') &&
        !navMenu.contains(e.target) && !hamburger.contains(e.target)) {
      closeMenu();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && navMenu.classList.contains('open')) {
      closeMenu();
      hamburger.focus();
    }
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth >= 1024) closeMenu();
  });

  // Mobile navigation "More" dropdown toggle
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.mobile-more-btn');
    if (btn) {
      const dropdown = btn.nextElementSibling;
      const arrow = btn.querySelector('.mobile-more-arrow');
      if (dropdown) {
        const nowHidden = dropdown.classList.toggle('hidden');
        btn.setAttribute('aria-expanded', String(!nowHidden));
        if (arrow) {
          arrow.classList.toggle('rotate-180', !nowHidden);
        }
      }
    }
  });
}

// Desktop "More" dropdown: click + keyboard, not hover-only
document.querySelectorAll('.nav-more').forEach(wrap => {
  const btn = wrap.querySelector('.nav-more-btn');
  if (!btn) return;
  const close = () => {
    wrap.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
  };
  btn.addEventListener('click', () => {
    const open = wrap.classList.toggle('open');
    btn.setAttribute('aria-expanded', String(open));
  });
  wrap.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', close);
  });
  document.addEventListener('click', (e) => {
    if (!wrap.contains(e.target)) close();
  });
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      close();
      btn.focus();
    }
  });
  wrap.addEventListener('focusout', (e) => {
    if (!wrap.contains(e.relatedTarget)) close();
  });
});

// Floating Back to Top Button
const backToTopBtn = document.getElementById('back-to-top');
if (backToTopBtn) {
  window.addEventListener('scroll', () => {
    backToTopBtn.classList.toggle('show', window.scrollY > 300);
  });
  backToTopBtn.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

// Intersection Observer and Email Decryption on DOM Content Loaded
document.addEventListener('DOMContentLoaded', () => {
  // Current year in footers (static 2026 fallback in HTML)
  document.querySelectorAll('.js-year').forEach(el => { el.textContent = new Date().getFullYear(); });

  // Intersection Observer for scroll-reveal animations, with a
  // fallback so content can never stay invisible.
  const revealElements = document.querySelectorAll('.reveal');
  const revealAll = () => {
    revealElements.forEach(el => el.classList.add('active'));
  };
  if (!('IntersectionObserver' in window)) {
    revealAll();
  } else {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('active');
          observer.unobserve(entry.target);
        }
      });
    }, {
      threshold: 0.05,
      rootMargin: '0px 0px 40px 0px'
    });
    window.revealObserver = observer;
    revealElements.forEach(el => observer.observe(el));
    // Safety net: anything still hidden after 2.5s is shown anyway.
    window.setTimeout(revealAll, 2500);
  }

  // Email Decryption for obfuscated email addresses
  document.querySelectorAll('[data-user][data-domain]').forEach(el => {
    const user = el.getAttribute('data-user');
    const domain = el.getAttribute('data-domain');
    const email = `${user}@${domain}`;

    if (el.tagName === 'A') {
      const subject = el.getAttribute('data-subject');
      const body = el.getAttribute('data-body');
      let mailto = `mailto:${email}`;
      const params = [];
      if (subject) params.push(`subject=${encodeURIComponent(subject)}`);
      if (body) params.push(`body=${encodeURIComponent(body)}`);
      if (params.length > 0) {
        mailto += `?${params.join('&')}`;
      }
      el.setAttribute('href', mailto);
    }

    if (!el.textContent.trim()) {
      el.textContent = email;
    }
  });
});
