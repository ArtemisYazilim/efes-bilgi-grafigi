// Varlık bağlama: question_answering/question_entity_linker.py EntityLinker'ın karşılığı.
// Yöntemin gerekçesi (önek, yumuşama, IDF, kapsama) o dosyanın başında.

import { canon, isDigits, isNumeral, pySum, uniq, words } from "./text_normalization.js";

const MIN_PREFIX = 4;
const DICE_MIN = 0.8;
const MIN_COVERAGE = 0.5;
const MIN_SCORE = 2.5;
const FULL_COVERAGE = 0.9;
const SOFTENING = new Set(["kg", "pb", "td"]);

const bigrams = (word) => {
  const out = new Set();
  for (let i = 0; i < word.length - 1; i++) out.add(word.slice(i, i + 2));
  return out;
};

function computeSimilarity(a, b) {
  if (a === b) return 1;
  if (isDigits(a) || isDigits(b)) return 0;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const n = short.length;
  if (n >= MIN_PREFIX) {
    if (long.startsWith(short)) return 0.95;
    if (long.startsWith(short.slice(0, -1)) && SOFTENING.has(short[n - 1] + long[n - 1])) return 0.95;
  }
  if (n >= 5) {
    const ba = bigrams(a), bb = bigrams(b);
    let common = 0;
    for (const g of ba) if (bb.has(g)) common++;
    const dice = (2 * common) / (ba.size + bb.size);
    if (dice >= DICE_MIN) return dice;
  }
  return 0;
}

export class EntityLinker {
  /** rows: [[id, etiket, sınıf, [adlar]]]; sıra, eşit skorda sonucu belirler. */
  constructor(rows, nameStopwords) {
    this.stopwords = new Set(nameStopwords.map(canon));
    this.entities = rows.map(([id, label, cls, names]) => ({ id, label, class: cls, names }));
    this.cache = new Map();
    const df = new Map();
    let docs = 0;
    for (const ent of this.entities) {
      for (const name of ent.names) {
        docs++;
        for (const w of new Set(this.nameWords(name))) df.set(w, (df.get(w) ?? 0) + 1);
      }
    }
    const idf = (w) => Math.log((docs + 1) / (df.get(w) + 1)) + 1;
    this.names = [];
    this.entities.forEach((ent, i) => {
      for (const name of ent.names) {
        const weighted = this.nameWords(name).map((w) => [w, idf(w)]);
        const total = pySum(weighted.map(([, x]) => x));
        const last = ent.class === "E21_Person" ? this.surname(name) : null;
        if (total > 0) this.names.push([i, name, weighted, total, last]);
      }
    });
  }

  nameWords(name) {
    return words(name).filter((w) => !this.stopwords.has(w));
  }

  /** Kişi adının soyadı; sayılı ("Mehmed II") ve yer bildiren ("Eunapius of Sardes") adlarda yok. */
  surname(name) {
    const all = words(name);
    if (all.includes("of") || all.some(isNumeral)) return null;
    const own = this.nameWords(name);
    return own.length > 1 ? own.findLast((w) => w.length > 2) ?? null : null;
  }

  similarity(a, b) {
    const key = a + " " + b;
    let value = this.cache.get(key);
    if (value === undefined) {
      if (this.cache.size > 200_000) this.cache.clear();
      value = computeSimilarity(a, b);
      this.cache.set(key, value);
    }
    return value;
  }

  /** skip: eşleşmeye katılmayacak kelimelerin words(question) indeksleri. */
  link(question, k = 3, skip = new Set()) {
    const all = words(question);
    const qWords = uniq(all.filter((_, i) => !skip.has(i)));
    const best = new Map();
    for (const [i, name, weighted, total, last] of this.names) {
      let matched = 0;
      for (const [w, idf] of weighted) {
        let top = 0;
        for (const q of qWords) top = Math.max(top, this.similarity(w, q));
        matched += idf * top;
      }
      const coverage = matched / total;
      if (coverage < MIN_COVERAGE) continue;
      const score = matched * coverage ** 2;
      if (score < MIN_SCORE && coverage < FULL_COVERAGE && !qWords.includes(last)) continue;
      if (!best.has(i) || score > best.get(i).score) best.set(i, { score, coverage, name });
    }
    return [...best].sort((a, b) => b[1].score - a[1].score).slice(0, k)
      .map(([i, { score, coverage, name }]) => {
        const { id, label, class: cls } = this.entities[i];
        return { id, label, class: cls, score, coverage, matched_name: name,
                 tokens: this.matchedTokens(all, name).filter((t) => !skip.has(t)) };
      });
  }

  /** Adla eşleşen kelimelerin indeksleri; aradaki bağlaçlar ("Library of Celsus") dahil. */
  matchedTokens(questionWords, name) {
    const nameWs = this.nameWords(name);
    const hits = new Set();
    questionWords.forEach((q, i) => {
      if (nameWs.some((w) => this.similarity(w, q) > 0)) hits.add(i);
    });
    if (!hits.size) return [];
    const tokens = [];
    let run = [];
    const flush = () => {
      while (run.length && this.stopwords.has(questionWords[run[0]])) run.shift();
      while (run.length && this.stopwords.has(questionWords[run.at(-1)])) run.pop();
      tokens.push(...run);
      run = [];
    };
    for (let i = Math.min(...hits); i <= Math.max(...hits); i++) {
      if (!hits.has(i) && !this.stopwords.has(questionWords[i])) continue;
      if (run.length && i !== run.at(-1) + 1) flush();
      run.push(i);
    }
    flush();
    return tokens;
  }
}
