/* ─── PROCESS SEQUENCE — crossfades the sticky stage's layers as the steps scroll past (process.css) ───
 * Layer i (i ≥ 1) fades in while step i's top crosses an anchor line: 55% down the viewport on wide screens,
 * halfway between the pinned stage and the bottom on phones. Opacity only, so no layout shift. Under
 * prefers-reduced-motion the layers swap at the midpoint without a fade.
 */
(function () {
  'use strict';
  var sec = document.querySelector('[data-pseq]');
  if (!sec) return;
  var stage = sec.querySelector('.pseq__stage');
  var layers = sec.querySelectorAll('.pseq__layer');
  var caps = sec.querySelectorAll('.pseq__cap');
  var steps = sec.querySelectorAll('.pseq__step');
  var relief = sec.querySelector('[data-relief-light]');
  var REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var NARROW = window.matchMedia('(orientation: portrait), (max-width: 820px)');
  var BAND = 0.12;  // crossfade half-width, fraction of the viewport height
  var queued = false;

  function ease(e0, e1, x) {
    var t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return REDUCED ? (t >= 0.5 ? 1 : 0) : t * t * (3 - 2 * t);
  }

  function update() {
    queued = false;
    var vh = window.innerHeight, band = vh * BAND;
    var anchor = NARROW.matches ? (stage.getBoundingClientRect().bottom + vh) / 2 : vh * 0.55;
    var f = [1], active = -1;
    for (var i = 1; i < steps.length; i++) f[i] = ease(-band, band, anchor - steps[i].getBoundingClientRect().top);
    for (i = 0; i < steps.length; i++) {
      if (steps[i].getBoundingClientRect().top < anchor) active = i;
      if (layers[i]) layers[i].style.opacity = f[i];
      if (caps[i]) caps[i].style.opacity = f[i] * (1 - (f[i + 1] || 0));
    }
    for (i = 0; i < steps.length; i++) steps[i].classList.toggle('is-active', i === active);
    // the live relief sleeps while its layer is transparent
    if (relief && relief.reliefLight && relief.reliefLight.hold) relief.reliefLight.hold(!(f[layers.length - 1] > 0.01));
  }

  function request() {
    if (!queued) { queued = true; window.requestAnimationFrame(update); }
  }

  // Layers 1-2 ship as <noscript><img></noscript> (so no-JS readers still get the 2x2 grid) and are only fetched
  // once their step is within half a viewport of the fold (the crossfade is ~1 viewport of scroll after that). All layers are stacked inside the viewport, so
  // loading="lazy" alone would fetch them at load.
  function fill(layer) {
    var ns = layer && layer.querySelector('noscript');
    if (!ns) return;
    layer.innerHTML = ns.textContent;
    request();
  }
  // The live relief (last layer) waits too: relief-light.js mounts it, textures and all, only on relieflight:wake.
  function wake() {
    if (!relief || relief.hasAttribute('data-wake')) return;
    relief.setAttribute('data-wake', '');
    relief.dispatchEvent(new CustomEvent('relieflight:wake'));
  }
  var reliefStep = relief ? steps[Array.prototype.indexOf.call(layers, relief.closest('.pseq__layer'))] : null;
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        io.unobserve(e.target);
        if (e.target === reliefStep) wake();
        fill(layers[Array.prototype.indexOf.call(steps, e.target)]);
      });
    }, { rootMargin: '0px 0px 50% 0px' });
    for (var s = 1; s < steps.length; s++) if ((layers[s] && layers[s].querySelector('noscript')) || steps[s] === reliefStep) io.observe(steps[s]);
  } else {
    for (var k = 1; k < layers.length; k++) fill(layers[k]);
    wake();
  }
  if (relief && !reliefStep) wake();   // relief not on a step: never leave it asleep

  window.addEventListener('scroll', request, { passive: true });
  window.addEventListener('resize', request);
  if (relief) relief.addEventListener('relieflight:ready', request);
  update();
})();
