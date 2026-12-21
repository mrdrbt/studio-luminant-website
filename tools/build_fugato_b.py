"""Build tasarim-fugato-b.htm (paid A/B variant: new first screen) from tasarim-fugato.htm.
Everything below the first screen stays byte-identical to the live page, except the one
sentence that points at the removed light hero. Re-run after any edit to the live page.

    python tools/build_fugato_b.py            # from the website repo root, or pass the repo path
A/B plan and decision rule: VAULT/04 — Content & Marketing/Ad Reports/2026-12-21_Paid_Strategy_Reset_Read_v1.md §8d."""
import re
import sys
from pathlib import Path

SITE = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent
src = (SITE / "tasarim-fugato.htm").read_text(encoding="utf-8")


def replace_once(text, old, new, label):
    n = text.count(old)
    if n != 1:
        sys.exit(f"{label}: expected 1 match, found {n}")
    return text.replace(old, new)


CARDS = [
    ("kayma", "Kayma", "Fugato’nun Kayma dizilimi, her sırada kaydırılarak dizilmiş plakalarla açık gri bir duvar; konsept görsel."),
    ("sepet", "Sepet örgü", "Fugato’nun Sepet örgü dizilimi, yatay ve dikey yönlü plakaların dönüşümlü sıralandığı adaçayı yeşili bir duvar; konsept görsel."),
    ("portal", "Portal", "Fugato’nun Portal dizilimi, dikey olukların duvarın ortasında bir şerit oluşturduğu kiremit rengi bir duvar; konsept görsel."),
    ("balik", "Balık sırtı", "Fugato’nun Balık sırtı dizilimi, plakaların zikzak bir düzende sıralandığı koyu gri bir duvar; konsept görsel."),
]
SIZES = "(min-width: 821px) and (orientation: landscape) 15vw, 44vw"


def card(i, slug, name, alt):
    lazy = 'fetchpriority="high"' if i == 0 else 'loading="lazy"'
    base = f"assets/designs/fugato/layout-{slug}"
    return (f'    <figure class="fsb__card"><img src="{base}-720.webp" srcset="{base}-360.webp 360w, {base}-720.webp 720w" '
            f'sizes="{SIZES}" width="720" height="1280" {lazy} decoding="async" alt="{alt}">'
            f'<figcaption><span class="fsb__label">{name}</span><span class="fsb__count">Örnek yerleşim {i + 1} / 4</span></figcaption></figure>')


HERO = f'''<section class="fsb" aria-label="Fugato">
  <div class="fsb__head">
    <a class="sys-back" href="tasarimlar.htm"><span aria-hidden="true">←</span> Atölye Tasarımları</a>
    <h1 class="sys-name">Fugato</h1>
    <p class="fsb__promise">İki plaka, onlarca duvar.</p>
  </div>
  <div class="fsb__show">
    <h2 class="fsb__h">Dört dizilim</h2>
    <div class="fsb__rail">
{chr(10).join(card(i, *c) for i, c in enumerate(CARDS))}
    </div>
    <p class="fsb__note">Konsept görseller. Dördünde de aynı iki plaka var; renkler boyayla verildi.</p>
  </div>
  <p class="fsb__desc">60&nbsp;×&nbsp;40&nbsp;cm’lik iki plaka, iki yönde de takılabilir; sıraların dizilimi değiştikçe duvarın deseni de değişir. Restoran, otel, ofis ve konut duvarları için elde dökülür.</p>
  <div class="sys-ctas fsb__ctas">
      <a href="tasarla/?d=fugato&amp;l=tr" class="btn-primary">Duvarınız için fiyat isteyin</a>
      <a href="iletisim.htm?design=fugato#numune" class="sys-link">Numune kutusunu isteyin</a>
      <a class="sys-link" data-wa-msg="Merhaba, sitenizde Fugato tasarımını gördüm. Bir sorum var:" hidden>WhatsApp’tan sorun</a>
      <button type="button" class="sys-link" data-shr-href="tasarim-fugato-paylas.htm">Paylaş</button>
  </div>
</section>
'''

STYLE = '''<style>
/* A/B variant B (2026-12-21): first screen continues the W ad (the four layouts it names). Page-scoped on purpose. */
/* phone first: the name, the four walls, one line on what it is and the price button all sit above the cookie bar */
.fsb { --fsb-pad: var(--pad-x-sm); max-width: var(--maxw); margin: 0 auto; box-sizing: border-box; padding: 72px var(--fsb-pad) var(--s-6);
  display: grid; grid-template-columns: minmax(0, 1fr); grid-template-areas: "head" "show" "desc" "ctas"; gap: var(--s-4); }
.fsb__head { grid-area: head; } .fsb__show { grid-area: show; min-width: 0; } .fsb__desc { grid-area: desc; } .fsb__ctas { grid-area: ctas; }
.fsb .sys-back { display: none; }
.fsb .sys-name { margin: 0 0 var(--s-2); }
.fsb__promise { font-family: var(--font-display); font-size: clamp(22px, 2.3vw, 34px); line-height: 1.2; color: var(--ink); margin: 0; }
.fsb__h { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.fsb__rail { display: flex; gap: var(--s-3); overflow-x: auto; scroll-snap-type: x mandatory; overscroll-behavior-x: contain;
  margin: 0 calc(-1 * var(--fsb-pad)); padding: 0 var(--fsb-pad); scroll-padding: 0 var(--fsb-pad); scrollbar-width: none; }
.fsb__rail::-webkit-scrollbar { display: none; }
.fsb__card { flex: 0 0 42vw; max-width: 240px; margin: 0; position: relative; scroll-snap-align: start; }
.fsb__card img { display: block; width: 100%; height: auto; aspect-ratio: 9 / 16; object-fit: cover; background: var(--bg-alt); }
.fsb__card figcaption { position: absolute; inset: 0 0 auto 0; padding: 10px 10px 32px; color: #F4EFE4;
  background: linear-gradient(rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0)); }
.fsb__label { display: block; font-family: var(--font-display); font-size: 21px; line-height: 1.1; }
.fsb__count { display: block; font-size: 11px; letter-spacing: 0.04em; margin-top: 2px; }
.fsb__note { font-size: 13px; line-height: 1.4; color: var(--ink-muted); margin: var(--s-2) 0 0; }
.fsb__desc { font-size: var(--t-body); line-height: 1.55; color: var(--ink-2); margin: 0; max-width: 520px; }
@media (min-width: 821px) and (orientation: landscape) {
  .fsb { --fsb-pad: var(--pad-x); grid-template-columns: minmax(0, 0.75fr) minmax(0, 1.6fr); grid-template-areas: "head show" "desc show" "ctas show";
    grid-template-rows: auto auto 1fr; column-gap: var(--s-8); row-gap: var(--s-5); padding-top: 104px; align-items: start; }
  .fsb .sys-back { display: block; margin-bottom: calc(var(--s-5) - 4px); }
  .fsb__rail { overflow: visible; margin: 0; padding: 0; }
  .fsb__card { flex: 1 1 0; max-width: none; }
  .fsb__card img { max-height: 70svh; }
}
.fsb-lede { max-width: var(--maxw); margin: 0 auto; box-sizing: border-box; padding: var(--s-7) var(--pad-x-sm) 0; }
@media (min-width: 821px) and (orientation: landscape) { .fsb-lede { padding: var(--s-8) var(--pad-x) 0; } }
.fsb-lede p { max-width: 620px; margin: 0; }
</style>
'''

out = src
# head: noindex, no hreflang/structured data (the live page owns them), preload the first card
out = replace_once(out, '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n',
                   '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n<meta name="robots" content="noindex">\n', "robots")
out = re.sub(r'\s*<link rel="alternate" hreflang="[^"]+" href="[^"]+">', "", out)
out = re.sub(r'<link rel="preload" as="image" href="assets/relief/093-fugato/poster-1680\.webp"[^>]*>',
             '<link rel="preload" as="image" href="assets/designs/fugato/layout-kayma-720.webp" '
             'imagesrcset="assets/designs/fugato/layout-kayma-360.webp 360w, assets/designs/fugato/layout-kayma-720.webp 720w" '
             f'imagesizes="{SIZES}" type="image/webp" fetchpriority="high">', out, count=1)
out = re.sub(r'<script type="application/ld\+json">.*?</script>\n', "", out, flags=re.S)
out = replace_once(out, "</head>", STYLE + "</head>", "style")
# first screen
out, n = re.subn(r'<section class="sys-hero relief-light".*?</section>\n', HERO, out, count=1, flags=re.S)
if n != 1:
    sys.exit("hero not found")
# the maker paragraph moves below the room
lede = re.search(r'<p class="sys-lede">(.*?)</p>', src, flags=re.S).group(1)
out = replace_once(out, '<section class="sys-body">',
                   f'<section class="fsb-lede"><p class="sys-lede">{lede}</p></section>\n\n<section class="sys-body">', "lede")
# the light hero is gone, so the sentence that points at it goes too
out = replace_once(out, "Sayfanın başındaki görüntüde ışığı bilgisayarda imleciniz, telefonda sayfayı kaydırmanız yönlendirir. ", "", "light sentence")
out = re.sub(r'<script src="relief-light\.js\?v=[0-9a-f]+" defer></script>\n', "", out)

(SITE / "tasarim-fugato-b.htm").write_text(out, encoding="utf-8")
print("wrote", len(out), "bytes")
