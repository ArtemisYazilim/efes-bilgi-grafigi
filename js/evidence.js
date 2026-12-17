// Köken: bir cevabın dayandığı kayıtlar ve o kayıtların geldiği yayınlar.
// Veri evidence.json'dan (pipeline'ın PROV kaydı): her iddia kaynaklarını taşır.

import { fold } from "./text.js";

const norm = (text) => fold(String(text ?? "")).replace(/\s+/g, " ").trim();

export class Evidence {
  constructor({ sources, facts }) {
    this.sources = sources;
    this.sourceById = new Map(sources.map((s) => [s.id, s]));
    this.facts = facts.map(([subject, predicate, object, status, refs, options = []]) => ({
      subject, predicate, object, status,
      refs: options.length ? options.flatMap((o) => o[2]) : refs,
      options: options.map(([value, weight, optionRefs]) => ({ value, weight, refs: optionRefs })),
    }));
    for (const fact of this.facts) {
      fact.subjectKey = norm(fact.subject);
      fact.objectKeys = (fact.options.length ? fact.options.map((o) => o.value) : [fact.object]).map(norm);
    }
  }

  get conflicts() {
    return this.facts.filter((f) => f.options.length);
  }

  /**
   * Cevaptaki satırların karşılığı olan iddialar, satır sırasında.
   * labels: bağlanan varlığın (ve çift düğümlerinin) etiketleri.
   */
  supporting({ type, rows }, labels) {
    const about = new Set(labels.map(norm)); // cevabın hakkında olduğu düğümler
    const values = new Map();                // cevapta geçen değer -> satır sırası
    rows.forEach((row, i) => {
      if (row.viaLabel) about.add(norm(row.viaLabel));
      if (type === "time_range" || type === "events_at") about.add(norm(row.valueLabel));
      for (const value of [row.valueLabel, row.timeLabel]) {
        if (value && !values.has(norm(value))) values.set(norm(value), i);
      }
    });
    // Yapının tarihi ve yapanı, yapım olayının üzerinde durur.
    for (const fact of this.facts) {
      if (fact.predicate === "P108i_was_produced_by" && about.has(fact.subjectKey)) about.add(fact.objectKeys[0]);
    }
    const hits = [];
    for (const fact of this.facts) {
      const object = fact.objectKeys.find((key) => values.has(key));
      let order;
      if (object !== undefined && about.has(fact.subjectKey)) order = values.get(object);
      else if (values.has(fact.subjectKey) && fact.objectKeys.some((key) => about.has(key))) order = values.get(fact.subjectKey);
      else continue;
      if (type === "time_range" && fact.predicate !== "P4_has_time-span") continue;
      hits.push({ fact, order });
    }
    return hits.sort((a, b) => a.order - b.order).map((h) => h.fact);
  }
}
