// Where the website's data comes from: the ShubhKaPrateek API (v2/api). Every public page loads this file first.
window.SKP_API = "https://skp-api.shubhkaprateek.workers.dev";

// stored photos come back as /media/<key> → full address
window.SKP_MEDIA = function (u) { return u && u.indexOf("/media/") === 0 ? window.SKP_API + u : u || ""; };

// GET /public/site → what the shop pages render (products with their variants, reels with their products)
window.SKP_SITE_VIEW = function (d) {
  var m = window.SKP_MEDIA, s = d.site || {};
  var cat = function (c) { return { id: c.id, name: c.name, emoji: c.emoji, theme: c.theme, keywords: c.keywords, cover: m(c.cover), sub: (c.sub || []).map(cat) }; };
  return {
    site: { site: Object.assign({}, s.site || {}, { featured: d.featured || [], reportApi: window.SKP_API + "/public" }), contact: s.contact || {} },
    categories: (d.categories || []).map(cat),
    products: (d.products || []).map(function (p) {
      return { id: p.id, name: p.name, brand: p.brand || "", category: p.categories || [], coupon: p.coupon || undefined, added: p.added,
        variants: (p.links || []).map(function (l) { return { name: l.label || "Default", link: l.url, image: m(l.image) }; }) };
    }),
    reels: (d.reels || []).map(function (r) { return { id: r.id, reel: r.url, title: r.title || "", cover: m(r.cover), products: r.products || [] }; }),
    brands: d.brands || []
  };
};

// GET /public/mediakit → what the media kit pages render
window.SKP_KIT_VIEW = function (k) {
  var m = window.SKP_MEDIA, out = Object.assign({}, k);
  out.brandCollabs = (k.collabs || []).map(function (c) { return { brand: c.brand, code: c.code, views: c.views || "", cover: m(c.cover) }; });
  var b = function (x) { return { name: x.name, link: x.link || "", logo: m(x.logo) }; };
  out.brands = (k.brands || []).map(b); out.current = (k.current || []).map(b);
  out.covers = {}; Object.keys(k.covers || {}).forEach(function (c) { out.covers[c] = m(k.covers[c]); });
  out.ugc = Object.assign({}, k.ugc || {}, { packages: k.ugcPackages || [] });
  return out;
};
