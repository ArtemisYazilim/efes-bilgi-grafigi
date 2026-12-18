// Sorudaki zaman ifadesi -> yıl aralığı: pipeline_agents/time_span_agent.py'nin soru tarafı.
// MÖ yıllar negatiftir. Dönem adları question_answering_settings.json'dan (data/historical_period_years.json) gelir.

import { fold } from "./text_normalization.js";

const CENTURY_WORDS = Object.fromEntries(
  ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
   "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth",
   "eighteenth", "nineteenth", "twentieth"].map((w, i) => [w, i + 1]));

// Python'un \w'si Unicode, JS'inki ASCII; sınır denetimleri açık sınıfla yazılır.
const W = "\\p{L}\\p{N}_";
const ERA_BC = "(?:m\\.?\\s?o\\.?|milattan once|b\\.?\\s?c\\.?(?:\\s?e\\.?)?)";
const ERA_AD = "(?:m\\.?\\s?s\\.?|milattan sonra|a\\.?\\s?d\\.?|c\\.?\\s?e\\.?)";
const ERA_BEFORE = new RegExp(`(?<![${W}.])(?:(?<bc>${ERA_BC})|(?<ad>${ERA_AD}))\\s*$`, "u");
const ERA_AFTER = new RegExp(`^(?:'[a-z]{1,4})?\\s*(?:(?<bc>${ERA_BC})|(?<ad>${ERA_AD}))(?![${W}])`, "u");

const Q_DECADE = new RegExp(`(?<![${W}.])([0-9]{3,4})\\s*'?\\s*(?:l[iu]\\s+yil|ler|lar|s\\b)[a-z]*`, "gu");
const Q_CENTURY_TR = new RegExp(
  `(?<![${W}.])([0-9]{1,2}|[ivxl]{1,5})\\s*(?:\\.|'?\\s*(?:inci|nci|uncu|ncu|ci|cu))\\s*(?:yuzyil|yy|asir)[a-z]*`, "gu");
const Q_CENTURY_EN = new RegExp(
  `(?<![${W}.])(?:([0-9]{1,2})(?:st|nd|rd|th)|(${Object.keys(CENTURY_WORDS).join("|")}))\\s+centur[a-z]*`, "gu");
const Q_YEAR = new RegExp(`(?<![${W}.])([0-9]{1,4})(?![0-9])`, "gu");
// Ölçü ya da adet bildiren sayılar yıl değildir ("2500 kişilik tiyatro").
const NOT_A_YEAR = /^\s*(?:kisi|seyirci|metre|m\b|m2|km|cm|ton|adet|tane|people|persons|seats|met(?:er|re)s?|feet|ft|kg)/;

const FRACTION_AFTER = /^\s*(ilk|birinci|ikinci|ucuncu|dorduncu|son)\s+(yari|ceyre)/;
const MODIFIER_AFTER = /^\s*(bas|orta|son)/;
const FRACTION_BEFORE = /\b(first|second|third|fourth|last)\s+(half|quarter|third)\s+of\s+(?:the\s+)?$/;
const MODIFIER_BEFORE = /\b(early|late|mid|middle|beginning of|end of|erken|gec)\s*-?\s*(?:the\s+)?$/;
const MODIFIER_WORD = {
  bas: "early", orta: "mid", son: "late", early: "early", late: "late", mid: "mid", middle: "mid",
  "beginning of": "early", "end of": "late", erken: "early", gec: "late",
};
const ORDER = { first: 0, ilk: 0, birinci: 0, second: 1, ikinci: 1, third: 2, ucuncu: 2,
                fourth: 3, dorduncu: 3, last: null, son: null };
const PARTS = { half: 2, yari: 2, quarter: 4, ceyre: 4, third: 3 };

const PERIOD_MODIFIERS = [
  ["early", /\b(?:early|beginning|start|erken)\b/], ["late", /\b(?:late|end|gec)\b/], ["mid", /\b(?:mid|middle)\b/],
];
const SEGMENT_SPLIT = /\bor\b|\band\b|\bto\b|[–—/,-]/;
// "Roma döneminde" zaman, "Roma tiyatrosu" bir yapının adı.
const CUE_AFTER = /^(?:donem|devir|devr|cag|zaman|hakimiyet|egemenl|yonetim|idare|hukumdarl|hukumranl|period|time|era\b|eras\b|age\b|ages\b|rule|reign|dynast|hanedan)/;
const CUE_SKIP = /^(?:imparator|empire|devlet|krall|kingdom|the$)/;
const CUE_BEFORE = /\b(?:during|under|reign of|time of|age of|era of)\s+(?:the\s+)?$/;

const centuryRange = (n, era) => (era === "bc" ? [-100 * n, -100 * (n - 1) - 1] : [100 * (n - 1) + 1, 100 * n]);

function applyModifier([start, end], word) {
  const span = end - start;
  if (word === "early") return [start, start + Math.floor(span / 2)];
  if (word === "late") return [start + Math.floor(span / 2), end];
  if (word === "mid") return [start + Math.floor(span / 4), end - Math.floor(span / 4)];
  return [start, end];
}

function slice([start, end], orderWord, partWord) {
  const parts = PARTS[partWord];
  const index = ORDER[orderWord] ?? parts - 1;
  const size = (end - start + 1) / parts;
  return [start + Math.trunc(index * size), start + Math.trunc((index + 1) * size) - 1];
}

function romanToInt(text) {
  const values = { i: 1, v: 5, x: 10, l: 50 };
  let total = 0, highest = 0;
  for (const ch of [...text].reverse()) {
    const value = values[ch];
    total += value < highest ? -value : value;
    highest = Math.max(highest, value);
  }
  return total;
}

function eraMatch(text, start, end) {
  const low = Math.max(0, start - 20);
  let m = ERA_BEFORE.exec(text.slice(low, start));
  if (m) return [m.groups.bc ? "bc" : "ad", [low + m.index, low + m.index + m[0].length]];
  m = ERA_AFTER.exec(text.slice(end, end + 20));
  if (m) return [m.groups.bc ? "bc" : "ad", [end, end + m[0].length]];
  return [null, null];
}

/** Yüzyıla bağlı parça: "16. yüzyılın başları", "late 2nd century". */
function shape(range, text, start, end) {
  const after = text.slice(end, end + 40), before = text.slice(Math.max(0, start - 30), start);
  let m = FRACTION_AFTER.exec(after) ?? FRACTION_BEFORE.exec(before);
  if (m) return slice(range, m[1], m[2]);
  m = MODIFIER_AFTER.exec(after) ?? MODIFIER_BEFORE.exec(before);
  return m ? applyModifier(range, MODIFIER_WORD[m[1]]) : range;
}

export class TimeParser {
  /** periods: [{start, end, names: {en: [], tr: []}}]; end "present" olabilir. */
  constructor(periods, currentYear = new Date().getFullYear()) {
    this.periods = periods
      .flatMap((p) => Object.values(p.names).flat().map((name) => {
        const folded = fold(name);
        const escaped = folded.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return { length: folded.length, rx: new RegExp(`(?<![a-z])${escaped}`, "g"),
                 range: [p.start, p.end === "present" ? currentYear : p.end] };
      }))
      .sort((a, b) => b.length - a.length); // en uzun ad önce: "late byzantine" > "byzantine"
  }

  periodMatches(text) {
    const out = [], taken = [];
    for (const { rx, range } of this.periods) {
      for (const m of text.matchAll(rx)) {
        const start = m.index, stop = start + m[0].length;
        if (taken.some(([a, b]) => start < b && a < stop)) continue;
        let wordEnd = stop; // Türkçe ekler: "romada", "osmanlılar"
        while (wordEnd < text.length && /\p{L}/u.test(text[wordEnd])) wordEnd++;
        if (!hasTimeCue(text, start, wordEnd)) continue;
        taken.push([start, wordEnd]);
        const segment = text.slice(0, start).split(SEGMENT_SPLIT).at(-1);
        const modifier = PERIOD_MODIFIERS.find(([, mrx]) => mrx.test(segment));
        out.push([modifier ? applyModifier(range, modifier[0]) : range, [start, wordEnd]]);
      }
    }
    return out;
  }

  /** {ranges, spans}: sorudaki zaman ifadeleri ve metindeki konumları. */
  parse(question) {
    const text = fold(question);
    const found = [], taken = [], spans = [];
    const free = (start, end) => !taken.some(([a, b]) => start < b && a < end);
    const add = (m, kind, n, era) => {
      found.push({ start: m.index, end: m.index + m[0].length, kind, n, era });
      taken.push([m.index, m.index + m[0].length]);
    };
    const eraAt = (m) => {
      const [era, span] = eraMatch(text, m.index, m.index + m[0].length);
      if (span) spans.push(span);
      return era;
    };

    for (const m of text.matchAll(Q_DECADE)) add(m, "decade", Number(m[1]), eraAt(m));
    for (const rx of [Q_CENTURY_TR, Q_CENTURY_EN]) {
      for (const m of text.matchAll(rx)) {
        if (!free(m.index, m.index + m[0].length)) continue;
        const raw = m[1] || m[2] || "";
        const n = /^[0-9]+$/.test(raw) ? Number(raw) : CENTURY_WORDS[raw] ?? romanToInt(raw);
        if (n >= 1 && n <= 21) add(m, "century", n, eraAt(m));
      }
    }
    for (const m of text.matchAll(Q_YEAR)) {
      const end = m.index + m[0].length;
      if (!free(m.index, end) || NOT_A_YEAR.test(text.slice(end))) continue;
      const [era, span] = eraMatch(text, m.index, end);
      if (era === null && m[1].length < 3) continue; // "3 katlı yapı"
      if (span) spans.push(span);
      add(m, "year", Number(m[1]), era);
    }
    spans.push(...taken);

    found.sort((a, b) => a.start - b.start);
    const ranges = found.map(({ start, end, kind, n, era }, i) => {
      // "between 100 and 200 AD": çağı komşu ifadeden al
      era ??= found.slice(i + 1).find((f) => f.era)?.era
        ?? found.slice(0, i).findLast((f) => f.era)?.era ?? "ad";
      if (kind === "century") return shape(centuryRange(n, era), text, start, end);
      const span = kind === "year" ? 0 : n % 100 === 0 ? 99 : n % 10 === 0 ? 9 : 0;
      return era === "bc" ? [-(n + span), -n] : [n, n + span];
    });
    for (const [range, span] of this.periodMatches(text)) {
      ranges.push(range);
      spans.push(span);
    }
    return { ranges, spans };
  }

  yearRange(question) {
    const { ranges } = this.parse(question);
    if (!ranges.length) return null;
    return [Math.min(...ranges.map((r) => r[0])), Math.max(...ranges.map((r) => r[1]))];
  }

  timeSpans(question) {
    return this.parse(question).spans;
  }
}

function hasTimeCue(text, start, wordEnd) {
  if (CUE_BEFORE.test(text.slice(0, start))) return true;
  for (const word of (text.slice(wordEnd).match(/[a-z]+/g) ?? []).slice(0, 3)) {
    if (!CUE_SKIP.test(word)) return CUE_AFTER.test(word);
  }
  return false;
}
