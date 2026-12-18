// steps.js -- the cookie-free funnel counter for the designer (Supabase site_steps, migration 010/011).
// The designer does not load ../shared.js, so this repeats its two blocks: the `sl_attr` first-touch attribution and slStep().
// Same sessionStorage keys (sl_attr, sl_steps), endpoint, key, is_test rule and sl_internal skip, so a visitor who moves to
// a normal page keeps one attribution and is never counted twice. Keep in step with shared.js if either changes.
// Steps here: land / page2, engaged (15 s visible), contact (WhatsApp or tel tap), lead (app.js calls window.slStep('lead')), seen_5s and scroll_25/50/75 (depth; migration 014),
// form_view / form_start on the quote panel only (#quote-form, plus the wall size fields for form_start). A focus elsewhere in the tool only means playing with it, so it counts nothing.
// Also loaded by the A-00 / A-03 sheets (material.html, laying.html), so moving to one counts as page2.
(function () {
  var UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
  function slPath(p) { try { return decodeURIComponent(p); } catch (e) { return p; } }

  var store;
  try { store = JSON.parse(sessionStorage.getItem('sl_attr') || 'null'); } catch (e) { store = null; }
  var params = new URLSearchParams(location.search);
  if (!store) {
    store = { landing_path: slPath(location.pathname) };
    try {
      var ref = document.referrer ? new URL(document.referrer) : null;
      if (ref && ref.host !== location.host) store.referrer = ref.origin + slPath(ref.pathname);
    } catch (e) { /* malformed referrer: leave it out */ }
  }
  // a later campaign landing in the same session replaces the whole utm set, never mixes it
  if (UTM_KEYS.some(function (k) { return params.get(k); })) {
    UTM_KEYS.forEach(function (k) { var v = params.get(k); if (v) store[k] = v.slice(0, 160); else delete store[k]; });
  }
  try { sessionStorage.setItem('sl_attr', JSON.stringify(store)); } catch (e) { /* storage blocked */ }

  if (window.slStep) return; // shared.js (or an earlier copy) already counts this page

  var URL_ = 'https://mjmeqgljpyenuqorarte.supabase.co/rest/v1/rpc/log_site_step';
  var KEY = 'sb_publishable_vCLQ5AGLhXUCRzbR-XDtxA_ds5-h_R5'; // Supabase publishable key (public by design)
  function slStep(step) {
    try {
      if (localStorage.getItem('sl_internal') === '1') return;
      var done = JSON.parse(sessionStorage.getItem('sl_steps') || '[]');
      if (done.indexOf(step) !== -1) return;
      done.push(step);
      sessionStorage.setItem('sl_steps', JSON.stringify(done));
    } catch (e) { return; } // storage blocked: count nothing rather than count twice
    // Umami counts the landing itself; app.js already sends its own richer 'lead' event
    if (step !== 'land' && step !== 'lead' && !/^(seen_|scroll_)/.test(step) && window.umami) window.umami.track(step);
    fetch(URL_, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', 'apikey': KEY },
      body: JSON.stringify({
        p_step: step,
        p_path: location.pathname.slice(0, 200),
        p_utm_source: store.utm_source || null,
        p_utm_medium: store.utm_medium || null,
        p_utm_campaign: store.utm_campaign || null,
        p_utm_content: store.utm_content || null,
        p_is_test: location.hostname !== 'studioluminant.com.tr'
      })
    }).catch(function () {});
  }
  window.slStep = slStep;

  var seen;
  try { seen = JSON.parse(sessionStorage.getItem('sl_steps') || '[]'); } catch (e) { seen = []; }
  if (seen.indexOf('land') === -1) slStep('land');
  else if (store.landing_path !== slPath(location.pathname)) slStep('page2'); // a reload is not a second page

  // engaged: 15 s with the tab visible; the timer restarts when the tab returns
  var timer = null;
  function arm() { if (!timer) timer = setTimeout(function () { slStep('engaged'); }, 15000); }
  function disarm() { clearTimeout(timer); timer = null; }
  if (!document.hidden) arm();
  document.addEventListener('visibilitychange', function () { if (document.hidden) disarm(); else arm(); });

  // depth (migration 014), same as shared.js: seen_5s = 5 s of visible time, paused while hidden; scroll_25/50/75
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

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (a && /^(tel:|https:\/\/(wa\.me|api\.whatsapp\.com)\/)/i.test(a.getAttribute('href'))) slStep('contact');
  });

  // form_view / form_start on the quote panel (this script runs in <head>, before the form exists).
  // form_view: the form is on screen AFTER the visitor has scrolled. A quote-mode ad link opens with the form already in
  // the first phone screen, so counting on load made form_view equal land (2026-12-18).
  // form_start: the first typed-in field of the panel, the wall width / height (#q-wall) included; they sit outside #quote-form.
  function watchQuoteForm() {
    var form = document.getElementById('quote-form');
    var panel = document.getElementById('quote');
    if (!form || !panel) return;
    if ('IntersectionObserver' in window) {
      // checked from both sides: the observer reports after the scroll events end, so either one may be last
      var visible = false;
      var check = function () {
        if (!visible || window.scrollY <= 0) return;
        slStep('form_view');
        io.disconnect();
        window.removeEventListener('scroll', check);
      };
      var io = new IntersectionObserver(function (entries) {
        visible = entries.some(function (en) { return en.isIntersecting; });
        check();
      });
      io.observe(form);
      window.addEventListener('scroll', check, { passive: true });
    }
    var onFocus = function (e) {
      if (!/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      slStep('form_start');
      panel.removeEventListener('focusin', onFocus);
    };
    panel.addEventListener('focusin', onFocus);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchQuoteForm);
  else watchQuoteForm();
})();
