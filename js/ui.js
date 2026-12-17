// Sayfaların ortak parçaları: DOM kurucu, veri indirme, kaynak künyesi.

export const $ = (selector) => document.querySelector(selector);

/** DOM kurucu; metinler her zaman düz metin olarak eklenir. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== ""));
  return el;
}

export const load = async (name, folder = "data") => {
  const response = await fetch(new URL(`../${folder}/${name}`, import.meta.url));
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  return response.text();
};

export const decimal = new Intl.NumberFormat("tr", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const integer = new Intl.NumberFormat("tr");

const TIER_EN = { "hakemli dergi": "peer-reviewed journal", "akademik kitap": "academic book", "üniversite yayını": "university press",
  "resmî kurum": "government body", "müze": "museum", "bilim akademisi": "learned society", "gri literatür": "grey literature",
  "topluluk ansiklopedisi": "community encyclopedia" };

/** "Stock vd. 2013": cevapta değerin yanında duran kısa ad. */
export function shortName(source, lang = "tr") {
  const [others, and] = lang === "tr" ? ["vd.", "ve"] : ["et al.", "&"];
  const authors = source.authors ?? [];
  const who = authors.length > 2 ? `${authors[0]} ${others}` : authors.join(` ${and} `) || source.journal || source.title;
  if (who === source.title) return who;
  return [who, source.year].filter(Boolean).join(" ");
}

/** Kaynak listesinin bir maddesi: başlık, altında yazar, dergi ve türü. */
export function citation(source, { tier = true, lang = "tr" } = {}) {
  const by = shortName(source, lang);
  const meta = [by === source.title ? source.year : by, by.startsWith(source.journal) ? null : source.journal, tier ? (lang === "tr" ? source.tier : TIER_EN[source.tier] ?? source.tier) : null];
  return [source.url ? h("a", { href: source.url, rel: "noopener" }, source.title) : h("span", {}, source.title),
    h("span", { className: "meta" }, meta.filter(Boolean).join(" · "))];
}
