// Metin katlama ve kelimeler: question_answering/question_entity_linker.py'nin üst yarısının karşılığı.
// tests/test_site_vs_python.py iki tarafın aynı sonucu verdiğini denetler.

const FOLD = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u", "’": "'", "‘": "'" };

export function fold(text) {
  return (text ?? "").replaceAll("İ", "i").replaceAll("I", "ı").toLowerCase()
    .replace(/[çğıöşüâîû’‘]/g, (ch) => FOLD[ch]);
}

// Kelsos ~ Celsus, Androklos ~ Androclus: çeviri yazısı farkları tek biçime iner.
const CANON_STEPS = [
  [/ph/g, "f"], [/[kc]h/g, "k"], [/ae/g, "e"], [/x/g, "ks"], [/c/g, "k"], [/[yj]/g, "i"],
  [/w/g, "v"], [/([a-z])\1/g, "$1"], [/os$/, "us"],
];
// Theodosius I / II: çift harf teke inerse ikisi aynı ad olur.
const KEEP_AS_IS = /^(?:[0-9]+|[ivx]{2,})$/;

export function canon(word) {
  if (KEEP_AS_IS.test(word)) return word;
  for (const [rx, repl] of CANON_STEPS) word = word.replace(rx, repl);
  return word;
}

/** [kanonik kelime, başlangıç, bitiş]; konumlar orijinal metinle aynı. */
export function wordSpans(text) {
  const folded = fold(text).replace(/'[a-z]+/g, (m) => " ".repeat(m.length));
  return Array.from(folded.matchAll(/[a-z0-9]+/g), (m) => [canon(m[0]), m.index, m.index + m[0].length]);
}

export const words = (text) => wordSpans(text).map(([w]) => w);

/** 1904, II: canon()'un dokunmadığı sayılar. */
export const isNumeral = (word) => KEEP_AS_IS.test(word);

export const isDigits = (word) => /^[0-9]+$/.test(word);

/** Python 3.12+ sum(): yuvarlama hatası telafili. Skorlar iki tarafta aynı çıksın diye. */
export function pySum(values) {
  let total = 0, carry = 0;
  for (const x of values) {
    const t = total + x;
    carry += Math.abs(total) >= Math.abs(x) ? (total - t) + x : (x - t) + total;
    total = t;
  }
  return carry && Number.isFinite(carry) ? total + carry : total;
}

export const uniq = (values) => [...new Set(values)];

/** Python'un str.format'ı: yalnız {ad} yerleri dolar. */
export const format = (template, fields) => template.replace(/\{(\w+)\}/g, (_, key) => fields[key]);
