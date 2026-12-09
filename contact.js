// ─── CONTACT FORMS — iletisim.htm / en/contact.htm ───
// Wires every <form data-form-type> on the page (the project form and the sample-box form).
// Each submit posts to Formspree (the form's own action; email backup, never awaited) and to the
// CRM through window.slLeadPost (defined inline on the page, next to the lead-intake endpoint).
// A captured lead fires GA4 `generate_lead` with `form_type` (project | sample), `source` and the
// attribution set (service_line, landing_path, referrer, utm_*) and, when one is chosen, `design` (a slug) — see docs/ga4-events.md. Each state's copy lives on the form as data-msg-* attributes, so TR and
// EN share this file.
(function () {
  var ATTR_KEYS = ['service_line', 'landing_path', 'referrer', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];

  function trackLead(formType, data) {
    var params = { form_type: formType, source: data.source || '' };
    ATTR_KEYS.forEach(function (k) { if (data[k]) params[k] = data[k]; });
    if (data.design) params.design = data.design;
    if (typeof gtag === 'function') gtag('event', 'generate_lead', params);
    if (typeof fbq === 'function') fbq('track', 'Lead');
    if (typeof slStep === 'function') slStep('lead');
  }

  // Hidden inputs, so Formspree's copy carries the attribution too (shared.js → slAttribution).
  function addAttribution(form) {
    var attr = typeof window.slAttribution === 'function' ? window.slAttribution() : {};
    ATTR_KEYS.forEach(function (k) {
      if (!attr[k]) return;
      var input = form.querySelector('input[name="' + k + '"]') ||
        form.appendChild(Object.assign(document.createElement('input'), { type: 'hidden', name: k }));
      input.value = attr[k];
    });
  }

  // lead-intake has no design, drawing_link, service_line, landing_path, referrer or found_via column: carry them inside
  // the message so the CRM task shows them (utm_source…utm_content have their own columns).
  function leadPayload(form) {
    var data = Object.fromEntries(new FormData(form).entries());
    if (data.drawing_link) {
      data.message = (data.message ? data.message + '\n\n' : '') + form.dataset.linkLabel + ': ' + data.drawing_link;
    }
    // the sample form's project gate has no lead-intake column either
    var gate = ['project', 'area_m2', 'timeline'].filter(function (k) { return data[k]; })
      .map(function (k) { return k + ': ' + data[k]; }).join(' · ');
    if (gate) data.message = (data.message ? data.message + '\n\n' : '') + gate;
    if (data.design) data.message = (data.message ? data.message + '\n\n' : '') + 'Design: ' + data.design;
    var meta = ['service_line', 'landing_path', 'referrer', 'found_via'].filter(function (k) { return data[k]; })
      .map(function (k) { return k + ': ' + data[k]; }).join(' · ');
    if (meta) data.message = (data.message ? data.message + '\n\n' : '') + '[' + meta + ']';
    return data;
  }

  // The status node is an always-present live region: it is emptied at load and only its text changes.
  // (A `hidden` attribute from the markup is dropped so the region exists in the a11y tree from the start;
  // contact.css collapses it while empty.)
  function showStatus(el, text, isError) {
    el.classList.toggle('is-error', isError);
    el.textContent = '';
    // set the text on the next frame so assistive tech sees a change, not an insertion
    requestAnimationFrame(function () {
      el.textContent = text;
      el.focus({ preventScroll: true });
      var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    });
  }

  function wire(form) {
    var btn = form.querySelector('button[type="submit"]');
    var status = form.querySelector('.ct-status');
    // the button holds label text + an arrow svg: only the text node is ever rewritten
    var labelNode = Array.prototype.find.call(btn.childNodes, function (n) { return n.nodeType === 3 && n.nodeValue.trim(); });
    var idleLabel = labelNode ? labelNode.nodeValue : '';
    function setLabel(t) { if (labelNode) labelNode.nodeValue = t; }
    var msg = form.dataset;
    var busy = false;

    status.hidden = false;
    status.textContent = '';
    status.setAttribute('tabindex', '-1');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (busy) return;           // double-submit guard; the button keeps focus (aria-disabled, not disabled)
      busy = true;
      btn.setAttribute('aria-disabled', 'true');
      setLabel(msg.msgSending);
      status.textContent = '';
      addAttribution(form);
      var data = leadPayload(form);
      fetch(form.action, { method: 'POST', body: new FormData(form), headers: { 'Accept': 'application/json' } }).catch(function () {});
      try {
        if (typeof window.slLeadPost !== 'function') throw new Error('slLeadPost missing');
        var res = await window.slLeadPost(data);
        if (!res.ok) throw new Error('lead-intake ' + res.status);
        trackLead(msg.formType, data);
        showStatus(status, msg.msgOk, false);
        form.reset();
        setLabel(msg.msgSent);
      } catch (err) {
        showStatus(status, msg.msgError, true);
        setLabel(idleLabel);
      } finally {
        busy = false;
        btn.removeAttribute('aria-disabled');   // re-enabled after success as well as failure
      }
    });
  }

  // The sample-box section's own id on each page; a link to it (#numune / #sample) is a sample request, not a layout request.
  var SAMPLE_IDS = ['numune', 'sample'];
  var sampleHash = SAMPLE_IDS.indexOf(window.location.hash.slice(1)) !== -1;

  // A layout request (?ask=layout, or any ?design=) lands on the Studio Designs door: swap the heading and lede, both on the page's header.
  (function () {
    var q = new URLSearchParams(window.location.search);
    var intro = document.querySelector('.ct-intro');
    if (sampleHash || !intro || !intro.dataset.layoutH || !(q.get('ask') === 'layout' || q.get('design'))) return;
    var parts = intro.dataset.layoutH.split('|');
    var h = intro.querySelector('.ct-title');
    h.textContent = parts[0];
    h.appendChild(document.createElement('br'));
    h.appendChild(document.createElement('em')).textContent = parts[1];
    intro.querySelector('.ct-lede').textContent = intro.dataset.layoutLede;
  })();

  // ?design=<slug> (the design pages' enquiry links) preselects that design on both forms; an unknown slug is ignored.
  function prefillDesign() {
    var slug = new URLSearchParams(window.location.search).get('design');
    if (!slug) return;
    document.querySelectorAll('form[data-form-type] select[name="design"]').forEach(function (sel) {
      var known = Array.prototype.some.call(sel.options, function (o) { return o.value === slug; });
      if (known) sel.value = slug;
    });
  }

  prefillDesign();
  document.querySelectorAll('form[data-form-type]').forEach(wire);

  // Arriving on #numune / #sample: the browser's own jump is lost when html's smooth scrolling meets the nav and
  // consent bar being inserted during load, so the visitor stayed at the top. Jump once after load, instantly.
  if (sampleHash) {
    window.addEventListener('load', function () {
      var target = document.getElementById(window.location.hash.slice(1));
      if (target) target.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  }
})();
