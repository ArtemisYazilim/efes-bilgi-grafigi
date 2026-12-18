// Soru tipi tahmini: question_answering/question_type_classifier.py'nin tahmin tarafı (TF-IDF + LR, JSON model).

import { isDigits, pySum, wordSpans, words } from "./text_normalization.js";

const ENTITY_MASK = "x";
const TIME_MASK = "t";

function timeTokens(question, spans) {
  const out = new Set();
  wordSpans(question).forEach(([, start, end], i) => {
    if (spans.some(([a, b]) => start < b && a < end)) out.add(i);
  });
  return out;
}

/** Varlık kelimeleri "x", zaman ifadesi "t"; art arda aynı maske teke iner. */
export function maskedText(question, entityTokens, spans) {
  const entity = new Set(entityTokens), timed = timeTokens(question, spans), out = [];
  wordSpans(question).forEach(([word], i) => {
    const mask = timed.has(i) ? TIME_MASK : entity.has(i) ? ENTITY_MASK : null;
    if (!(mask && out.at(-1) === mask)) out.push(mask ?? word);
  });
  return out.join(" ");
}

/** Soru -> {masked, candidates, entity, years}. */
export function prepare(question, linker, time) {
  const spans = time.timeSpans(question);
  const timed = timeTokens(question, spans);
  // Rakamlar kalır: "Excavations 1968" gibi adların ayırt edici parçası yıldır.
  const qWords = words(question);
  const skip = new Set([...timed].filter((i) => !isDigits(qWords[i])));
  const candidates = linker.link(question, 3, skip);
  const entity = candidates.find((c) => c.tokens.some((t) => !timed.has(t))) ?? null;
  return { masked: maskedText(question, entity?.tokens ?? [], spans), candidates, entity,
           years: time.yearRange(question) };
}

/** Kelime 1-2 gram ("w:") + kelime başına " kelime " dilimleri, 3-5 harf ("c:"). */
export function features(masked) {
  const ws = masked.split(/\s+/).filter(Boolean);
  const out = ws.map((w) => "w:" + w);
  for (let i = 0; i + 1 < ws.length; i++) out.push(`w:${ws[i]} ${ws[i + 1]}`);
  for (const w of ws) {
    const padded = ` ${w} `;
    for (const n of [3, 4, 5]) {
      for (let i = 0; i + n <= padded.length; i++) out.push("c:" + padded.slice(i, i + n));
    }
  }
  return out;
}

/** [en olası tip, olasılığı]. excluded: varlığın sınıfına uymayan tipler (QA.impossibleTypes). */
export function predict(masked, model, excluded = new Set()) {
  const counts = new Map();
  for (const f of features(masked)) {
    if (Object.hasOwn(model.vocab, f)) counts.set(model.vocab[f], (counts.get(model.vocab[f]) ?? 0) + 1);
  }
  let x = [...counts].map(([j, c]) => [j, c * model.idf[j]]);
  const norm = Math.sqrt(pySum(x.map(([, v]) => v * v)));
  if (norm) x = x.map(([j, v]) => [j, v / norm]);
  const scores = model.coef.map((row, t) => model.intercept[t] + pySum(x.map(([j, v]) => row[j] * v)));
  const top = Math.max(...scores);
  const exp = scores.map((s) => Math.exp(s - top));
  const all = pySum(exp);
  const kept = model.types.map((type, t) => [type, exp[t] / all]).filter(([type]) => !excluded.has(type));
  const total = pySum(kept.map(([, p]) => p));
  const [type, p] = kept.reduce((best, item) => (item[1] > best[1] ? item : best));
  return [type, p / total];
}
