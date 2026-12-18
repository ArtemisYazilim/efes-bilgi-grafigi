// Köken: bir cevabın dayandığı kayıtlar ve o kayıtların geldiği yayınlar.
// Veri answer_provenance.json'dan (pipeline'ın PROV kaydı): her iddia kaynaklarını taşır.

import { fold } from "./text_normalization.js";

export const norm = (text) => fold(String(text ?? "")).replace(/\s+/g, " ").trim();

export class Evidence {
  constructor({ sources, facts }) {
    this.sources = sources;
    this.bySubject = new Map();
    this.facts = facts.map(([subject, predicate, object, status, refs, options = []]) => ({
      subject, predicate, object, status,
      refs: options.length ? options.flatMap((o) => o[2]) : refs,
      options: options.map(([value, weight, optionRefs]) => ({ value, weight, refs: optionRefs })),
    }));
    for (const fact of this.facts) {
      fact.subjectKey = norm(fact.subject);
      fact.objectKeys = (fact.options.length ? fact.options.map((o) => o.value) : [fact.object]).map(norm);
      if (!this.bySubject.has(fact.subjectKey)) this.bySubject.set(fact.subjectKey, []);
      this.bySubject.get(fact.subjectKey).push(fact);
    }
  }

  get conflicts() {
    return this.facts.filter((f) => f.options.length);
  }

  /** Yapının tarihi ve yapanı, yapım olayının üzerinde durur: etiketler + yapım olayları. */
  withProductions(labels) {
    const events = labels.flatMap((label) => this.bySubject.get(norm(label)) ?? [])
      .filter((fact) => fact.predicate === "P108i_was_produced_by").map((fact) => fact.object);
    return [...labels, ...events];
  }

  /** Özne etiketlerinden değere giden iddialar; predicate verilmezse herhangi bir ilişki. */
  between(subjects, value, predicate) {
    const key = norm(value);
    return [...new Set(subjects.map(norm))].flatMap((subject) => this.bySubject.get(subject) ?? [])
      .filter((fact) => fact.objectKeys.includes(key) && (!predicate || fact.predicate === predicate));
  }

  /** İddiaların kaynakları; çelişkide yalnız bu değeri söyleyenler. En güvenilir kaynak önce. */
  refsOf(facts, value) {
    const key = norm(value);
    const refs = facts.flatMap((fact) => (fact.options.length && fact.objectKeys.includes(key)
      ? fact.options.filter((o) => norm(o.value) === key).flatMap((o) => o.refs) : fact.refs));
    return [...new Set(refs)].sort((a, b) => this.sources[b].weight - this.sources[a].weight);
  }
}
