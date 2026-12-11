// ─── SHARED JS — Studio Luminant ───
// Custom cursor, scroll reveal
// Note: Nav, mobile menu, and cursor elements are injected by components.js
// Cursor init is deferred until components.js has run.

// ─── JS-PRESENT FLAG ───
// Mark the document as JS-enabled so the CSS reveal rule only hides content
// when JS is confirmed running (fail-open if JS is blocked/errors/races paint).
document.documentElement.classList.add('js');

// ─── GA4 CUSTOM EVENTS ───
// Event + param names are documented in docs/ga4-events.md — keep them in sync.
// No-op when gtag is absent (no consent, internal traffic, blocked script).
function slTrack(name, params) {
  if (typeof gtag === 'function') gtag('event', name, params);
}

// ─── LEAD ATTRIBUTION (WB-08) ───
// The session's first touch (utm_*, landing_path, external referrer) and the service line,
// kept in sessionStorage so a form on a later page can carry them. Read by slAttribution();
// sent only when a visitor submits a form. service_line: a ?service_line= key wins
// (QR / DM links), else the last door page seen, else «Diğer».
var SL_SERVICE_LINES = { 'ozel-uretim': 'Özel Üretim', 'atolye': 'Atölye Tasarımları', 'dosya': 'Dosya talebi', 'diger': 'Diğer' };
var SL_UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
(function () {
  var KEY = 'sl_attr';
  function slPath(p) { try { return decodeURIComponent(p); } catch (e) { return p; } }
  var store;
  try { store = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { store = null; }
  var params = new URLSearchParams(location.search);
  if (!store) {
    store = { landing_path: slPath(location.pathname) };
    // only an external referrer says where the visitor came from; origin + path, no query
    try {
      var ref = document.referrer ? new URL(document.referrer) : null;
      if (ref && ref.host !== location.host) store.referrer = ref.origin + slPath(ref.pathname);
    } catch (e) { /* malformed referrer: leave it out */ }
  }
  // a later campaign landing in the same session replaces the whole utm set, never mixes it
  if (SL_UTM_KEYS.some(function (k) { return params.get(k); })) {
    SL_UTM_KEYS.forEach(function (k) { var v = params.get(k); if (v) store[k] = v.slice(0, 160); else delete store[k]; });
  }
  var file = location.pathname.split('/').pop();
  var asked = SL_SERVICE_LINES[params.get('service_line')];
  if (asked) store.service_line = asked;
  // tasarim-dosyasi is the Specifier Kit, not a design page
  else if (/^(sistemler|systems|sistem-|system-|tasarimlar|designs|tasarim-(?!dosyasi)|design-)/.test(file)) store.service_line = SL_SERVICE_LINES.atolye;
  else if (/^(surec|process|vaka-tufetto|case-study-tufetto)/.test(file)) store.service_line = SL_SERVICE_LINES['ozel-uretim'];
  try { sessionStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* storage blocked: this page still works */ }
  window.slAttribution = function () {
    var out = { service_line: store.service_line || SL_SERVICE_LINES.diger, landing_path: store.landing_path || slPath(location.pathname), referrer: store.referrer || '' };
    SL_UTM_KEYS.forEach(function (k) { if (store[k]) out[k] = store[k]; });
    return out;
  };
})();

// ─── SITE STEPS (cookie-free funnel counts) ───
// GA4 waits for cookie consent, which most ad visitors never give, so the funnel is also counted here:
// one row per step per browser session in Supabase `site_steps` (migration 010_site_steps.sql).
// Each row is the step, the page path and the session's utm_* set: no cookie, no visitor id, no IP.
// sessionStorage only stops a step counting twice. Steps: land, engaged, page2, form_view, form_start, lead, contact (a WhatsApp or phone tap; migration 011, tel: added 2026-12-01), seen_5s, scroll_25/50/75 (depth; migration 014).
var SL_STEPS_URL = 'https://mjmeqgljpyenuqorarte.supabase.co/rest/v1/rpc/log_site_step';
var SL_STEPS_KEY = 'sb_publishable_vCLQ5AGLhXUCRzbR-XDtxA_ds5-h_R5'; // Supabase publishable key (public by design); empty = counting off
function slStep(step) {
  if (!SL_STEPS_KEY) return;
  try {
    if (localStorage.getItem('sl_internal') === '1') return;
    var done = JSON.parse(sessionStorage.getItem('sl_steps') || '[]');
    if (done.indexOf(step) !== -1) return;
    done.push(step);
    sessionStorage.setItem('sl_steps', JSON.stringify(done));
  } catch (e) { return; } // storage blocked: count nothing rather than count twice
  // Umami counts the landing itself as a page view; depth steps stay out of it (site_steps only)
  if (step !== 'land' && !/^(seen_|scroll_)/.test(step) && window.umami) window.umami.track(step);
  var a = window.slAttribution ? window.slAttribution() : {};
  fetch(SL_STEPS_URL, {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json', 'apikey': SL_STEPS_KEY },
    body: JSON.stringify({
      p_step: step,
      p_path: location.pathname.slice(0, 200),
      p_utm_source: a.utm_source || null,
      p_utm_medium: a.utm_medium || null,
      p_utm_campaign: a.utm_campaign || null,
      p_utm_content: a.utm_content || null,
      p_is_test: location.hostname !== 'studioluminant.com.tr'
    })
  }).catch(function () {});
}
(function () {
  var seen;
  try { seen = JSON.parse(sessionStorage.getItem('sl_steps') || '[]'); } catch (e) { seen = []; }
  if (seen.indexOf('land') === -1) slStep('land');
  else if (window.slAttribution().landing_path !== decodeURIComponent(location.pathname)) slStep('page2'); // a reload is not a second page

  var ENGAGED_MS = 15000;
  var timer = setTimeout(function () { slStep('engaged'); }, ENGAGED_MS);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) clearTimeout(timer);
  });
  function onScroll() {
    var max = document.documentElement.scrollHeight - window.innerHeight;
    if (max > 0 && window.scrollY / max >= 0.5) {
      slStep('engaged');
      window.removeEventListener('scroll', onScroll);
    }
  }
  window.addEventListener('scroll', onScroll, { passive: true });

  // depth (migration 014): when do visitors leave? seen_5s = 5 s of visible time, paused while the tab is hidden;
  // scroll_25/50/75 = share of the page scrolled. `engaged` above keeps its definition so its trend stays comparable.
  var seenLeft = 5000, seenStart = 0, seenTimer = null;
  function seenRun() {
    if (seenTimer || seenLeft <= 0) return;
    seenStart = Date.now();
    seenTimer = setTimeout(function () { seenLeft = 0; slStep('seen_5s'); }, seenLeft);
  }
  function seenPause() {
    if (!seenTimer) return;
    clearTimeout(seenTimer); seenTimer = null;
    seenLeft -= Date.now() - seenStart;
  }
  if (!document.hidden) seenRun();
  document.addEventListener('visibilitychange', function () { if (document.hidden) seenPause(); else seenRun(); });
  var depthMarks = [25, 50, 75];
  function onDepth() {
    var max = document.documentElement.scrollHeight - window.innerHeight;
    if (max <= 0) return;
    while (depthMarks.length && window.scrollY / max * 100 >= depthMarks[0]) slStep('scroll_' + depthMarks.shift());
    if (!depthMarks.length) window.removeEventListener('scroll', onDepth);
  }
  window.addEventListener('scroll', onDepth, { passive: true });

  var forms = document.querySelectorAll('form[data-form-type]');
  if (!forms.length) return;
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      if (entries.some(function (en) { return en.isIntersecting; })) { slStep('form_view'); io.disconnect(); }
    });
    forms.forEach(function (f) { io.observe(f); });
  }
  forms.forEach(function (f) {
    f.addEventListener('focusin', function () { slStep('form_start'); }, { once: true });
  });
})();

// ─── CONTACT CLICKS (WB-08) ───
// tel: / mailto: / WhatsApp links anywhere on the page (nav, footer, contact rows).
document.addEventListener('click', function (e) {
  var a = e.target.closest && e.target.closest('a[href]');
  if (!a) return;
  var href = a.getAttribute('href');
  var method = /^tel:/i.test(href) ? 'tel' : /^mailto:/i.test(href) ? 'mail' : /^https:\/\/(wa\.me|api\.whatsapp\.com)\//i.test(href) ? 'whatsapp' : '';
  if (!method) return;
  if (method === 'whatsapp' || method === 'tel') slStep('contact'); // cookie-free count: most ad visitors never give GA4 consent
  slTrack('contact_click', { contact_method: method, link_location: a.closest('footer') ? 'footer' : a.closest('#mainNav, #mobileMenu') ? 'nav' : a.classList.contains('wa-float') ? 'float' : 'body' });
});

// ─── CURSOR ───
// Called by components.js after cursor elements are injected.
// The dot and ring appear only where the pointer holds the light: over a relief-light stage, never
// over a control. Everywhere else, reading pages included, the OS cursor alone.
function initCursor() {
  if (!window.matchMedia('(pointer: fine)').matches) return;
  if (window.matchMedia('(hover: none)').matches) return;
  if (window.matchMedia('(pointer: coarse)').matches) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const STAGE = '[data-relief-light]';
  const CONTROL = 'a, button, input, select, textarea, label, summary, [role="button"]';
  if (!document.querySelector(STAGE)) return;
  const dot = document.getElementById('cursorDot');
  const ring = document.getElementById('cursorRing');
  if (!dot || !ring) return;
  const root = document.documentElement;

  let mx = 0, my = 0, rx = 0, ry = 0, live = false;

  document.addEventListener('mousemove', e => {
    mx = e.clientX; my = e.clientY;
    const t = e.target;
    const on = !!(t.closest && t.closest(STAGE) && !t.closest(CONTROL));
    if (on && !live) { rx = mx; ry = my; }   // the ring starts at the pointer, it does not fly in
    if (on !== live) { live = on; root.classList.toggle('cursor-live', on); }
    if (!on) return;
    dot.style.transform = 'translate3d(' + mx + 'px,' + my + 'px,0) translate(-50%,-50%)';
    if (!running) { running = true; requestAnimationFrame(animateRing); }
  }, { passive: true });

  // transform-only; the loop sleeps once the ring has caught up with the pointer
  let running = false;
  function animateRing() {
    rx += (mx - rx) * 0.12;
    ry += (my - ry) * 0.12;
    ring.style.transform = 'translate3d(' + rx + 'px,' + ry + 'px,0) translate(-50%,-50%)';
    if (Math.abs(mx - rx) > 0.1 || Math.abs(my - ry) > 0.1) requestAnimationFrame(animateRing);
    else running = false;
  }
}

// ─── SCROLL REVEAL ───
// Starts before the block enters the screen, with no delay and a fast-start ease: a fast scroll never lands on a blank block.
const observer = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      entry.target.classList.add('visible');
      observer.unobserve(entry.target);
    }
  });
}, { threshold: 0, rootMargin: '0px 0px 15% 0px' });

document.querySelectorAll('.reveal').forEach(el => observer.observe(el));

// ─── OVERLAY SHELLS ─────────────────────────────────────────────────────────
// Inject <dialog> and <aside> shells once into <body>.
// Pages never include this markup — SLModal / SLDrawer manage it.
document.addEventListener('DOMContentLoaded', () => {
  const closeLabel = document.documentElement.lang === 'en' ? 'Close' : 'Kapat';
  if (!document.querySelector('.sl-modal')) {
    const dlg = document.createElement('dialog');
    dlg.className = 'sl-modal';
    dlg.setAttribute('aria-label', '');
    dlg.innerHTML =
      '<button class="sl-overlay-close" aria-label="' + closeLabel + '">✕</button>' +
      '<div class="sl-modal-body"></div>';
    document.body.appendChild(dlg);
  }

  if (!document.querySelector('.sl-drawer')) {
    const bd = document.createElement('div');
    bd.className = 'sl-drawer-backdrop';
    bd.setAttribute('aria-hidden', 'true');

    const aside = document.createElement('aside');
    aside.className = 'sl-drawer';
    aside.setAttribute('aria-label', '');
    aside.setAttribute('aria-hidden', 'true');
    aside.setAttribute('role', 'dialog');
    aside.setAttribute('aria-modal', 'true');
    aside.innerHTML =
      '<button class="sl-overlay-close" aria-label="' + closeLabel + '">✕</button>' +
      '<div class="sl-drawer-body"></div>';

    document.body.appendChild(bd);
    document.body.appendChild(aside);
  }
});

// ─── SLModal ─────────────────────────────────────────────────────────────────
// SLModal.open({ mode, src, alt, title, el, html })
//   mode   : 'image' | 'content' | 'lightbox'  (default: 'content')
//   image  : src + alt
//   content: el (DOM node) OR html (string)
//   lightbox: html (string) — collection two-panel layout
//   title  : aria-label for content/lightbox modes
// SLModal.close()
const SLModal = (() => {
  let dialog, body, _trigger;

  function _init() {
    dialog = document.querySelector('.sl-modal');
    if (!dialog) return;
    body   = dialog.querySelector('.sl-modal-body');
    // Backdrop click (click on dialog itself, not its children)
    dialog.addEventListener('click', e => { if (e.target === dialog) close(); });
    dialog.querySelector('.sl-overlay-close').addEventListener('click', close);
    // 'close' event fires for native ESC too — ensures scroll lock and focus always clean up
    dialog.addEventListener('close', () => {
      document.body.style.overflow    = '';
      document.body.style.touchAction = '';
      _trigger?.focus();
    });
  }

  function open({ mode = 'content', src, alt, title, el, html } = {}) {
    if (!dialog) _init();
    if (!dialog) return;
    // Only capture trigger on first open — not on navigation re-opens
    if (!dialog.open) _trigger = document.activeElement;
    dialog.dataset.mode = mode;
    dialog.setAttribute('aria-label',
      mode === 'image' ? (alt || '') : (title || ''));
    body.innerHTML = '';
    if (mode === 'image') {
      const img = document.createElement('img');
      img.src = src; img.alt = alt || '';
      body.appendChild(img);
    } else if (typeof html === 'string') {
      body.innerHTML = html;
    } else if (el) {
      body.appendChild(el.cloneNode(true));
    }
    document.body.style.overflow    = 'hidden';
    document.body.style.touchAction = 'none';
    // Guard: showModal() throws InvalidStateError if dialog is already open
    if (!dialog.open) dialog.showModal();
  }

  function close() {
    if (!dialog || !dialog.open) return;
    dialog.close();
    // Synchronous cleanup — also in 'close' event listener for native ESC path
    document.body.style.overflow    = '';
    document.body.style.touchAction = '';
    _trigger?.focus();
  }

  return { open, close };
})();

// ─── SLDrawer ────────────────────────────────────────────────────────────────
// SLDrawer.open({ el, html, label })
//   el    : DOM node to inject (cloned)
//   html  : HTML string alternative to el
//   label : aria-label for the <aside> (default: 'Panel')
// SLDrawer.close()
const SLDrawer = (() => {
  let aside, backdrop, body, _trap, _trigger;

  function _init() {
    aside    = document.querySelector('.sl-drawer');
    if (!aside) return;
    backdrop = document.querySelector('.sl-drawer-backdrop');
    if (!backdrop) { aside = null; return; }
    body     = aside.querySelector('.sl-drawer-body');
    backdrop.addEventListener('click', close);
    aside.querySelector('.sl-overlay-close').addEventListener('click', close);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && aside.classList.contains('is-open')) close();
    });
  }

  function _makeTrap(el) {
    const sel = 'a[href],button:not([disabled]),[tabindex]:not([tabindex="-1"]),input,select,textarea';
    return e => {
      if (e.key !== 'Tab') return;
      const nodes = [...el.querySelectorAll(sel)];
      if (!nodes.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    };
  }

  function open({ el, html, label = 'Panel' } = {}) {
    if (!aside) _init();
    if (!aside) return;
    if (!aside.classList.contains('is-open')) _trigger = document.activeElement;
    body.innerHTML = '';
    if (typeof html === 'string') {
      body.innerHTML = html;
    } else if (el) {
      body.appendChild(el.cloneNode(true));
    }
    aside.setAttribute('aria-label', label);
    aside.setAttribute('aria-hidden', 'false');
    document.body.style.overflow    = 'hidden';
    document.body.style.touchAction = 'none';
    aside.classList.add('is-open');
    backdrop.classList.add('is-open');
    aside.querySelector('.sl-overlay-close')?.focus();
    _trap = _makeTrap(aside);
    document.addEventListener('keydown', _trap);
  }

  function close() {
    if (!aside || !aside.classList.contains('is-open')) return;
    aside.classList.remove('is-open');
    backdrop.classList.remove('is-open');
    aside.setAttribute('aria-hidden', 'true');
    document.body.style.overflow    = '';
    document.body.style.touchAction = '';
    document.removeEventListener('keydown', _trap);
    _trigger?.focus();
  }

  return { open, close };
})();
