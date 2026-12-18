// Cevabın görünüşü: sparql_template_answerer.js'in satırları -> ekranda okunacak parçalar. DOM yok,
// Node testi de bunu çalıştırır (tests/test_site_answer_display.py).
//
//   groups   az sayıda değer, büyük yazılır      "Kim yaptı?"
//   table    etiket | değerler                   "Artemis Tapınağı hakkında bilgi"
//   timeline tarih | olay, eskiden yeniye        "MS 2. yüzyılda ne vardı?"
//   sources  yayın listesi
//
// Her değer, onu söyleyen yayınları (refs) yanında taşır.

import { norm } from "./answer_provenance.js";
import { format, uniq } from "./text_normalization.js";

const TEXT = {
  tr: {
    kind: { who: "Kim yaptı?", when: "Ne zaman?", where: "Nerede?", kept_where: "Nerede korunuyor?", material: "Malzeme",
      dimension: "Ölçüler", depicts: "Tasvirler", inscription: "Yazıt ve işaretler", member_of: "Üyelik",
      events_at: "Olaylar", time_range: "Bu dönemden kayıtlar", sources: "Hakkındaki yayınlar", about: "Genel bilgi",
      works: "Yaptıkları", contents: "İçindekiler" },
    notFound: "Bu soruya karşılık gelen bir kayıt yok.",
    hint: "Bir yapının, kişinin, yerin ya da dönemin adıyla sormayı dene.",
    fallback: "Bu sorunun doğrudan bir cevabı kayıtlarda yok. {name} hakkında bilinenler:",
    unsure: "Soruyu tam anlayamadım. {name} hakkında bilinenler:",
    resolved: "Yayınlar burada anlaşamıyor. En güvenilir yayına göre: {value}.",
    unresolved: "Yayınlar burada anlaşamıyor ve aynı derecede güvenilirler.",
    undated: "tarihsiz",
  },
  en: {
    kind: { who: "By whom?", when: "When?", where: "Where?", kept_where: "Where is it kept?", material: "Material",
      dimension: "Dimensions", depicts: "Depictions", inscription: "Inscriptions and marks", member_of: "Membership",
      events_at: "Events", time_range: "Records from this period", sources: "Publications", about: "Overview",
      works: "Works", contents: "Contents" },
    notFound: "No record matches this question.",
    hint: "Try asking with the name of a building, person, place or period.",
    fallback: "The records hold no direct answer. What is known about {name}:",
    unsure: "I could not fully understand the question. What is known about {name}:",
    resolved: "Publications disagree here. According to the most reliable one: {value}.",
    unresolved: "Publications disagree here and are equally reliable.",
    undated: "undated",
  },
};

const MAX_BIG_GROUPS = 3;   // daha fazla olay varsa zaman çizelgesi daha okunur
const VISIBLE_ROWS = 10;
const VISIBLE_VALUES = 6;
const WEAK = "low_reliability_single_source";

export class Presenter {
  constructor({ qa, evidence, turkish }) {
    this.qa = qa;
    this.evidence = evidence;
    this.turkish = turkish;
  }

  name(label, lang) {
    return lang === "tr" ? this.turkish.name(label) : label;
  }

  date(label, lang) {
    return lang === "tr" ? this.turkish.date(label) : label.replaceAll("_", " ");
  }

  relation(predicate, lang) {
    const own = Object.values(this.qa.qa.templates).map((t) => t.rel_labels?.[predicate]).find(Boolean);
    return own?.[lang] ?? predicate;
  }

  years([a, b], lang) {
    const [bc, ad] = lang === "tr" ? ["MÖ ", "MS "] : ["", ""];
    const tail = (y) => (lang === "tr" ? "" : y < 0 ? " BC" : y < 1000 ? " AD" : "");
    const one = (y) => `${y < 0 ? bc : y < 1000 ? ad : ""}${Math.abs(y)}${tail(y)}`;
    if (a === b) return one(a);
    return (a < 0) === (b < 0) ? one(a).replace(String(Math.abs(a)), `${Math.abs(a)}–${Math.abs(b)}`) : `${one(a)} – ${one(b)}`;
  }

  // ── parçalar ─────────────────────────────────────────────────────────────

  value(text, facts, label) {
    return { text, refs: this.evidence.refsOf(facts, label), weak: facts.length > 0 && facts.every((f) => f.status === WEAK) };
  }

  /** Görünen metni aynı olan değerler (Aquila Polemaeanus = Tiberius Julius Aquila) tek satırda. */
  merge(values) {
    const byText = new Map();
    for (const v of values) {
      const seen = byText.get(v.text);
      if (!seen) byText.set(v.text, { ...v });
      else Object.assign(seen, { refs: uniq([...seen.refs, ...v.refs]), weak: seen.weak && v.weak });
    }
    return [...byText.values()];
  }

  /** İki yönde ve yapım olayı üzerinden: varlıkla değeri bağlayan iddialar. */
  linking(labels, value, predicate) {
    const { evidence } = this;
    const about = evidence.withProductions(labels);
    const forward = evidence.between(about, value, predicate);
    return forward.length ? forward : about.flatMap((label) => evidence.between([value], label, predicate));
  }

  factsOfRow(row, labels) {
    const { evidence } = this;
    if (row.rel) {
      const predicate = row.rel.replace(/^(?:inv|production)_/, "");
      const exact = row.rel.startsWith("inv_")
        ? labels.flatMap((label) => evidence.between([row.valueLabel], label, predicate))
        : this.linking(labels, row.valueLabel, predicate);
      if (exact.length) return exact;
    }
    if (row.viaLabel) {
      const viaEvent = evidence.between([row.viaLabel], row.valueLabel);
      if (viaEvent.length) return viaEvent;
      // Kişinin eseri ("works"): eser -> yaratım olayı -> kişi.
      const viaWork = [...evidence.between([row.valueLabel], row.viaLabel),
        ...labels.flatMap((label) => evidence.between([row.viaLabel], label))];
      if (viaWork.length) return viaWork;
    }
    return this.linking(labels, row.valueLabel);
  }

  conflictNote(facts, lang) {
    const fact = facts.find((f) => f.options.length);
    if (!fact) return null;
    const shown = fact.predicate === "P4_has_time-span" ? this.date(fact.object, lang) : this.name(fact.object, lang);
    return fact.status === "conflict_resolved" ? format(TEXT[lang].resolved, { value: shown }) : TEXT[lang].unresolved;
  }

  /** Olaylara göre kümeler: {title: olay, dates: olayın tarihleri, values, note}. */
  groups(a, labels) {
    const { lang } = a;
    const isDate = a.type === "when";
    const own = new Set(labels.map(norm));
    const groups = new Map();
    for (const row of a.rows) {
      const title = row.viaLabel && !own.has(norm(row.viaLabel)) ? this.name(row.viaLabel, lang) : "";
      if (!groups.has(title)) groups.set(title, { title, dates: [], values: [], facts: [], begin: row.begin ?? Infinity });
      const group = groups.get(title);
      const facts = this.factsOfRow(row, labels);
      group.facts.push(...facts);
      group.values.push(this.value((isDate ? this.date : this.name).call(this, row.valueLabel, lang), facts, row.valueLabel));
      if (row.timeLabel) {
        const dated = this.evidence.between(row.viaLabel ? [row.viaLabel] : labels, row.timeLabel);
        group.dates.push(this.value(this.date(row.timeLabel, lang), dated, row.timeLabel));
      }
    }
    return [...groups.values()].map(({ title, dates, values, facts, begin }) => {
      const chosen = facts.find((f) => f.status === "conflict_resolved");
      const first = chosen && (isDate ? this.date(chosen.object, lang) : this.name(chosen.object, lang));
      return { title, begin, dates: this.merge(dates), note: this.conflictNote(facts, lang),
        values: this.merge(values).sort((x, y) => (y.text === first) - (x.text === first)) };
    });
  }

  /** İlişki adı | değerler; sıra rel_labels'taki önem sırası. */
  table(a, type, labels) {
    const { lang } = a;
    const order = Object.keys(this.qa.qa.templates[type]?.rel_labels ?? {});
    const rank = (rel) => (order.includes(rel) ? order.indexOf(rel) : order.length);
    let rels = uniq(a.rows.map((r) => r.rel)).sort((x, y) => rank(x) - rank(y));
    // "Yapım: X'in yapımı" yeni bir şey söylemez; yapan ve tarih zaten ayrı satırlarda.
    if (rels.length > 1) rels = rels.filter((rel) => rel !== "P108i_was_produced_by");
    const rows = rels.map((rel) => {
      const isDate = rel.endsWith("P4_has_time-span") && !rel.startsWith("inv_");
      const facts = [];
      const values = a.rows.filter((r) => r.rel === rel).map((row) => {
        const own = this.factsOfRow(row, labels);
        facts.push(...own);
        return this.value((isDate ? this.date : this.name).call(this, row.valueLabel, lang), own, row.valueLabel);
      });
      return { rel, label: this.relation(rel, lang), values: this.merge(values), note: this.conflictNote(facts, lang) };
    });
    // "Konum: Efes" ile "Kalıcı yeri: Efes" aynı bilgidir.
    const place = rows.find((r) => r.rel === "P53_has_former_or_current_location");
    const home = rows.find((r) => r.rel === "P54_has_current_permanent_location");
    if (place && home) {
      const shared = home.values.filter((v) => place.values.some((p) => p.text === v.text));
      place.values = this.merge([...place.values, ...shared]);
      home.values = home.values.filter((v) => !shared.includes(v));
    }
    return rows.filter((r) => r.values.length);
  }

  /** Tarih | olay; aynı şeyin farklı tarihleri tek satırda. */
  timeline(a, labels) {
    const { lang } = a;
    const rows = new Map();
    for (const row of a.rows) {
      const isWhen = a.type === "when";
      const [what, when] = isWhen ? [row.viaLabel ?? a.entity.label, row.valueLabel] : [row.valueLabel, row.timeLabel];
      const text = this.name(what, lang);
      if (!rows.has(text)) rows.set(text, { text, dates: [], facts: [], begin: row.begin ?? Infinity });
      const entry = rows.get(text);
      entry.begin = Math.min(entry.begin, row.begin ?? Infinity);
      const dated = when ? this.evidence.between(this.evidence.withProductions([what]), when) : [];
      const facts = dated.length ? dated : this.linking(labels, what);
      entry.facts.push([facts, when ?? what]);
      if (when) entry.dates.push(this.date(when, lang));
    }
    return [...rows.values()].map(({ text, dates, facts, begin }) => {
      // Tarihte çelişki varsa yalnız satıra düşen değil, yayınların verdiği bütün tarihler görünür.
      const disputed = facts.flatMap(([f]) => f).find((f) => f.options.length && f.predicate === "P4_has_time-span");
      if (disputed) {
        dates = disputed.options.map((o) => this.date(o.value, lang));
        facts = disputed.options.map((o) => [[disputed], o.value]);
      }
      return {
        begin, dates: dates.length ? uniq(dates) : [TEXT[lang].undated],
        values: this.merge(facts.map(([f, label]) => this.value(text, f, label))),
        note: this.conflictNote(facts.flatMap(([f]) => f), lang),
      };
    }).filter((row) => !row.dates.includes(row.values[0].text)); // "130–210: 130–210" bir şey söylemez
  }

  // ── cevap ────────────────────────────────────────────────────────────────

  view(a) {
    const text = TEXT[a.lang];
    if (!a.rows.length) return { layout: "none", lang: a.lang, message: a.type === "time_range" ? a.lead : text.notFound, hint: text.hint };

    const type = a.fallback ? "about" : a.type;
    const name = type === "time_range" ? this.years(a.years, a.lang)
      : this.qa.displayName(a.entity.id, a.entity.label, a.lang);
    const unsure = a.prob < this.qa.qa.about_threshold;
    const base = { lang: a.lang, name: this.name(name, a.lang), typeName: text.kind[a.type] ?? a.type, kind: a.fallback ? "" : text.kind[type] ?? "",
                   notice: a.fallback ? format(unsure ? text.unsure : text.fallback, { name: this.name(name, a.lang) }) : "" };

    if (type === "sources") {
      const index = new Map(this.evidence.sources.map((s, i) => [s.id, i]));
      return { ...base, layout: "sources", rows: [], rest: [], refs: a.rows.map((r) => index.get(r.source)).filter((i) => i !== undefined) };
    }
    const labels = a.entity ? uniq([...this.qa.entityLabels(this.qa.entityGroup(a.entity.id)), a.entity.label]) : [];
    if (type !== "when" && a.rows.some((r) => r.rel)) {
      const rows = this.table(a, type, labels);
      // Tek ilişki varsa tabloya gerek yok: "Koruyan kurum" başlık olur.
      return this.finish(base, ...(rows.length === 1
        ? ["groups", [{ title: rows[0].label, dates: [], ...rows[0] }]] : ["table", rows]), rows.length);
    }
    const timed = type === "time_range" || type === "events_at";
    const groups = timed ? [] : this.groups(a, labels);
    if (!timed && groups.length <= MAX_BIG_GROUPS) return this.finish(base, "groups", groups);
    if (type !== "when" && !timed) return this.finish(base, "groups", groups, VISIBLE_ROWS);
    // sparql_template_answerer.js en dar tarihlileri öne koyar: ilk sayfaya onlar girer, sayfa içinde zaman sırası geçerlidir.
    return this.finish(base, "timeline", this.timeline(a, labels));
  }

  finish(base, layout, all, visible = VISIBLE_ROWS) {
    const chronological = (rows) => (layout === "timeline" ? [...rows].sort((x, y) => (x.begin === y.begin ? 0 : x.begin - y.begin)) : rows);
    const rows = chronological(all.slice(0, visible));
    const rest = chronological(all.slice(visible));
    const refs = uniq([...rows, ...rest].flatMap((r) => [...r.values, ...(layout === "groups" ? r.dates : [])]).flatMap((v) => v.refs));
    return { ...base, layout, rows, rest, refs, visibleValues: VISIBLE_VALUES };
  }
}
