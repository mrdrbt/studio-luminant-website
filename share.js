/* Share a design (tools/build_designs.py). On a design page the Paylaş panel builds a link to the design's plain share view;
   an optional project name and preparer ride in the URL hash, so they never reach a server log. On the share view they are
   filled in as text (never HTML) and the page prints to PDF. */
(function () {
  "use strict";
  var LIMIT = 80;

  function clean(v) { return (v || "").replace(/\s+/g, " ").trim().slice(0, LIMIT); }

  // One cookie-free `share_view` row per share view per browser session, so an opened sheet is counted
  // (share pages load no consent.js and no shared.js). Same endpoint, key and opt-out as slStep in shared.js;
  // only the page path is sent — the project name and preparer stay in the hash.
  function countView() {
    var key = "sl_share_views", path = location.pathname.slice(0, 200), done;
    try {
      if (localStorage.getItem("sl_internal") === "1") return;
      done = JSON.parse(sessionStorage.getItem(key) || "[]");
      if (done.indexOf(path) !== -1) return;
      done.push(path);
      sessionStorage.setItem(key, JSON.stringify(done));
    } catch (e) { return; }  // storage blocked: count nothing rather than count twice
    fetch("https://mjmeqgljpyenuqorarte.supabase.co/rest/v1/rpc/log_site_step", {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json", "apikey": "sb_publishable_vCLQ5AGLhXUCRzbR-XDtxA_ds5-h_R5" },
      body: JSON.stringify({ p_step: "share_view", p_path: path, p_is_test: location.hostname !== "studioluminant.com.tr" })
    }).catch(function () {});
  }

  function shareLink(href, form, print) {
    var url = new URL(href, location.href), h = new URLSearchParams();
    ["p", "by"].forEach(function (k) { var v = clean(form.elements[k].value); if (v) h.set(k, v); });
    if (print) h.set("print", "1");
    url.hash = h.toString();
    return url.href;
  }

  // design page: the Paylaş button and its panel
  var open = document.querySelector("[data-shr-href]"), dlg = document.getElementById("shr-dialog");
  if (open && dlg) {
    var href = open.getAttribute("data-shr-href");
    if (!dlg.showModal) {
      open.addEventListener("click", function () { location.href = href; });
    } else {
      var form = dlg.querySelector("form"), status = dlg.querySelector("[data-copied]"), send = dlg.querySelector("[data-shr-send]");
      var copy = function () {
        var url = shareLink(href, form);
        if (!navigator.clipboard) { status.textContent = url; return; }
        navigator.clipboard.writeText(url).then(
          function () { status.textContent = status.getAttribute("data-copied"); },
          function () { status.textContent = url; });  // clipboard refused: show the link to copy by hand
      };
      if (navigator.share) send.hidden = false;
      open.addEventListener("click", function () { status.textContent = ""; dlg.showModal(); });
      send.addEventListener("click", function () {
        navigator.share({ title: document.title, url: shareLink(href, form) }).catch(function (e) {
          if (e.name !== "AbortError") copy();  // the user closing the share sheet is not an error
        });
      });
      dlg.querySelector("[data-shr-copy]").addEventListener("click", copy);
      dlg.querySelector("[data-shr-pdf]").addEventListener("click", function () {
        window.open(shareLink(href, form, true), "_blank", "noopener");
      });
    }
  }

  // the share view's lower images load lazily: load them all, then print, so the PDF is never missing one
  function allLoaded(done) {
    var imgs = [].slice.call(document.querySelectorAll('img[loading="lazy"]')), left = 0;
    imgs.forEach(function (i) {
      i.loading = "eager";
      if (i.complete) return;
      left++;
      var one = function () { if (--left === 0) done(); };
      i.addEventListener("load", one, { once: true });
      i.addEventListener("error", one, { once: true });
    });
    if (!left) done();
  }

  // share view: project name and preparer from the hash, the PDF button, and the print a PDF request opened it for
  var meta = document.querySelector(".shr-meta");
  if (meta) {
    var h = new URLSearchParams(location.hash.slice(1)), shown = [];
    ["p", "by"].forEach(function (k) {
      var v = clean(h.get(k)), row = meta.querySelector('[data-shr="' + k + '"]');
      if (!v) return;
      row.querySelector("dd").textContent = v;
      row.hidden = false;
      shown.push(v);
    });
    meta.hidden = !shown.length;
    if (h.get("p")) document.title = clean(h.get("p")) + " — " + document.title;  // names the saved PDF
    var printAll = function () { allLoaded(function () { window.print(); }); };
    document.querySelector("[data-shr-print]").addEventListener("click", printAll);
    window.addEventListener("beforeprint", function () { allLoaded(function () {}); });  // the browser's own Print: best effort
    if (h.get("print") !== "1") countView();  // the PDF button's own print tab is the sharer, not a reader
    if (h.get("print") === "1") {
      if (document.readyState === "complete") printAll();
      else window.addEventListener("load", printAll);
    }
  }
})();
