// Grafikteki İngilizce tarih ve adların Türkçe görünüşü. Yalnız gösterim içindir:
// cevabı sparql_template_answerer.js bulur, burası metni değiştirir. Tarihler kuralla çevrilir; kurala
// uymayanlar ve olay adları translations/turkish.json'da. Çevrilemeyen değer olduğu gibi kalır.

import { fold } from "./text_normalization.js";

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth"];
const ROMAN = { I: 1, V: 5, X: 10 };
const MONTHS = { january: "Ocak", february: "Şubat", march: "Mart", april: "Nisan", may: "Mayıs", june: "Haziran", july: "Temmuz",
  august: "Ağustos", september: "Eylül", october: "Ekim", november: "Kasım", december: "Aralık" };
const MONTH = Object.keys(MONTHS).join("|");
const THIN_LAR = new Set(["1", "3", "4", "6", "9"]); // on, otuz, kırk, altmış, doksan

/** "in ilk yarısı": yüzyılın bölümü. */
const PARTS = [
  [/^(?:the )?first half of (?:the )?/, "ilk yarısı"], [/^(?:the )?second half of (?:the )?/, "ikinci yarısı"],
  [/^first quarter of (?:the )?/, "ilk çeyreği"], [/^third quarter of (?:the )?/, "üçüncü çeyreği"],
  [/^first third of (?:the )?/, "ilk üçte biri"], [/^(?:the )?(?:middle of (?:the )?|mid-)/, "ortası"],
  [/^(?:the )?(?:beginning of (?:the )?|early )/, "başı"], [/^(?:the )?(?:end of (?:the )?|late )/, "sonu"],
];
const ERA = { bc: "MÖ", bce: "MÖ", ad: "MS", ce: "MS" };

const plural = (decade) => `${decade}'${THIN_LAR.has(decade.at(-2)) ? "lar" : "ler"}`;
const roman = (s) => [...s].reduce((n, ch, i, all) => n + (ROMAN[ch] < (ROMAN[all[i + 1]] ?? 0) ? -ROMAN[ch] : ROMAN[ch]), 0);

/** "3rd/4th", "11th and 10th", "second" -> "3./4.", "11. ve 10.", "2." */
function ordinals(text) {
  const out = text.replace(/\b(\d+)(?:st|nd|rd|th)\b/g, "$1.")
    .replace(/[a-z]+/g, (w) => (ORDINALS.includes(w) ? `${ORDINALS.indexOf(w) + 1}.` : w === "and" ? "ve" : w))
    .replace(/\s*(?:–|\bto(?: the)?\b)\s*/g, "–");
  return /^\d+\.(?:(?:–|\/| ve )\d+\.)*$/.test(out) ? out : null;
}

/** Çağ bilgisi ayrılmış tek zaman: yıl, yıl aralığı, on yıl, yüzyıl. */
function moment(text) {
  let part = "";
  for (const [rx, name] of PARTS) {
    if (rx.test(text)) { text = text.replace(rx, ""); part = name; break; }
  }
  if (/^\d{1,4}(?:\/\d{1,4})?(?:–\d{1,4})?$/.test(text)) return part ? null : text;
  if (/^\d+0s$/.test(text)) {
    const decade = plural(text.slice(0, -1));
    return part ? `${decade}${decade.endsWith("ar") ? "ın" : "in"} ${part}` : decade;
  }
  const century = text.match(/^(.+?) (?:century|centuries|c\.)$/);
  const number = century && ordinals(century[1]);
  return number ? `${number} yüzyıl${part ? `ın ${part}` : ""}` : null;
}

/** "114–135 AD", "CE 242–378", "cal AD 432–600" -> [çağ, kalan, kalibre mi]. */
function splitEra(text) {
  const cal = /\bcal ?(?=ad|bc|\d)|(?<=\d )cal\b/.test(text);
  text = text.replace(/\bcal ?(?=ad|bc|\d)|(?<=\d )cal\b/g, "").replace(/\s+/g, " ").trim();
  const m = text.match(/^(.*\S)\s*\b(bce?|ad|ce)$/) ?? text.match(/^(.*\d)(bce?|ad|ce)$/);
  if (m) return [ERA[m[2]], m[1].trim(), cal];
  const pre = text.match(/^(bce?|ad|ce)\s*(\d.*)$/);
  return pre ? [ERA[pre[1]], pre[2], cal] : ["", text, cal];
}

function dateByRule(label) {
  const iso = label.match(/^(\d{4})-(\d\d)-(\d\d)$/);
  if (iso) return `${Number(iso[3])} ${Object.values(MONTHS)[iso[2] - 1]} ${iso[1]}`;
  const numeral = label.match(/^([IVX]+)_century$/);
  if (numeral) return `${roman(numeral[1])}. yüzyıl`;

  let text = label.replace(/\s*[-–—]\s*(?=\S)/g, (m, i) => (/^mid/i.test(label.slice(Math.max(0, i - 3), i)) ? "-" : "–"))
    .replace(/A\.D\./g, "AD").toLowerCase().trim();
  let m = text.match(new RegExp(`^(${MONTH}) (?:(\\d{1,2}), )?(\\d{4})$`));
  if (m) return [m[2], MONTHS[m[1]], m[3]].filter(Boolean).join(" ");
  m = text.match(/^(\d+)(?:–(\d+))? cal yr bp$/);
  if (m) return `günümüzden ${m[1]}${m[2] ? `–${m[2]}` : ""} yıl önce`;

  let wrap = (s) => s;
  for (const [rx, after] of [[/^(?:around|approx\.|ca?\.) ?/, " dolayı"], [/^(?:before|prior to) /, " öncesi"],
    [/^after /, " sonrası"], [/(?:^from | onwards$)/, " ve sonrası"]]) {
    if (rx.test(text)) { text = text.replace(rx, ""); wrap = (s) => s + after; break; }
  }
  // İki ucun çağı farklıysa ("1st century BC to 3rd century AD") uçlar ayrı çevrilir.
  const sides = text.split(/\s*(?:–|\bto (?:the )?)\s*/);
  if (sides.length === 2) {
    const [a, b] = sides.map(splitEra);
    if (a[0] && b[0] && a[0] !== b[0]) {
      const [x, y] = [moment(a[1]), moment(b[1])];
      return x && y ? wrap(`${a[0]} ${x} – ${b[0]} ${y}${a[2] || b[2] ? " (kalibre)" : ""}`) : null;
    }
  }
  const [era, rest, cal] = splitEra(text);
  const body = moment(rest);
  return body ? wrap([era, body].filter(Boolean).join(" ")) + (cal ? " (kalibre)" : "") : null;
}

export class Turkish {
  constructor({ dates, names }, byLabel = {}) {
    const index = (table) => new Map(Object.entries(table).map(([k, v]) => [fold(k), v]));
    this.dates = index(dates);
    this.names = index(names);
    this.byLabel = byLabel; // varlıkların Türkçe adları (question_answering_settings.json)
  }

  date(label) {
    return this.dates.get(fold(label)) ?? dateByRule(label) ?? label;
  }

  name(label) {
    const key = fold(label);
    const own = this.names.get(key) ?? this.byLabel[key];
    if (own) return own;
    const sample = label.match(/^Production of sample (Eph\S*)$/i);
    return sample ? `${sample[1]} numunesi` : dateByRule(label) ?? label; // dönem düğümü: "130–210 CE"
  }
}
