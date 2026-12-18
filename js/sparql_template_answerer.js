// Soru -> cevap, LLM'siz: question_answering/sparql_template_answerer.py'nin karşılığı.
// Şablonlar, cümleler ve eşikler question_answering_settings.json'dan gelir; burada yalnız akış var.

import { predict, prepare } from "./question_type_classifier.js";
import { Graph } from "./graph_sparql_store.js";
import { EntityLinker } from "./question_entity_linker.js";
import { fold, format, uniq, words, wordSpans } from "./text_normalization.js";
import { TimeParser } from "./question_time_expressions.js";

const RDFS_LABEL = "<http://www.w3.org/2000/01/rdf-schema#label>";
const PRODUCED_BY = "<http://www.cidoc-crm.org/cidoc-crm/P108i_was_produced_by>";

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const compareLists = (a, b) => {
  for (let i = 0; i < a.length; i++) {
    const c = compare(a[i], b[i]);
    if (c) return c;
  }
  return 0;
};
const isInt = Number.isInteger;

function dedupe(rows, keys) {
  const seen = new Set();
  return rows.filter((row) => {
    const key = JSON.stringify(keys.map((k) => row[k] ?? null));
    return !seen.has(key) && seen.add(key);
  });
}

function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row[key])) groups.set(row[key], []);
    groups.get(row[key]).push(row);
  }
  return groups;
}

export class QA {
  constructor({ entities, model, qa, graph }) {
    this.model = model;
    this.qa = qa;
    this.graph = graph;
    this.linker = new EntityLinker(entities, qa.name_stopwords);
    this.time = new TimeParser(qa.periods);
    this.groups = new Map(qa.groups.flatMap((group) => group.map((id) => [id, group])));
    this.verbs = qa.verbs.map((verb) => ({
      stems: uniq([...verb.stems_tr, ...verb.stems_en].flatMap(words)),
      labelWords: verb.label_words.map((w) => w.toLowerCase()),
    }));
    this.turkishWords = new Set(qa.turkish_words);
    this.datableTypes = new Set(qa.datable_types);
    this.conceptClasses = new Set(qa.concept_classes);
    this.unrestrictedPlaces = new Set(qa.unrestricted_places);
  }

  /** load(dosya adı) -> Promise<metin>. Tarayıcı fetch, test dosya okuması verir. */
  static async open(load, wasm) {
    const json = async (name) => JSON.parse(await load(name));
    const [entities, model, qa, graph] = await Promise.all([
      json("entities.json"), json("question_type_model.json"), json("question_answering_settings.json"), Graph.open(load("knowledge_graph.ttl"), wasm),
    ]);
    return new QA({ entities, model, qa, graph });
  }

  // ── grafik ───────────────────────────────────────────────────────────────

  iri(id) {
    return `<${this.qa.base}${id}>`;
  }

  localId(iri) {
    return iri.startsWith(this.qa.base) ? iri.slice(this.qa.base.length) : iri;
  }

  entityGroup(id) {
    return [...(this.groups.get(id) ?? [id])];
  }

  entityLabels(ids) {
    const values = ids.map((id) => this.iri(id)).join(" ");
    return this.graph.select(`SELECT ?l WHERE { VALUES ?e { ${values} } ?e ${RDFS_LABEL} ?l }`).rows.map((r) => r.l);
  }

  /** Yapım olaylarının çift düğümleri: "Harbour canal" yalnız birine bağlı. */
  twinProductions(ids) {
    const values = ids.map((id) => this.iri(id)).join(" ");
    const { rows } = this.graph.select(`SELECT ?ev WHERE { VALUES ?e { ${values} } ?e ${PRODUCED_BY} ?ev }`);
    const twins = rows.map((r) => this.localId(r.ev)).flatMap((ev) => this.entityGroup(ev).filter((e) => e !== ev));
    return uniq(twins).filter((e) => !ids.includes(e));
  }

  runTemplate(type, entityIds, years) {
    const spec = this.qa.templates[type];
    const ids = type === "time_range" ? entityIds.filter((e) => !this.unrestrictedPlaces.has(e)) : entityIds;
    let text = type === "time_range" && ids.length ? spec.sparql_place : spec.sparql;
    if (text.includes("$ENTITIES")) {
      if (!ids.length) return { query: text, rows: [] };
      text = text.replaceAll("$ENTITIES", ids.map((id) => this.iri(id)).join(" "));
    }
    if (text.includes("$YEAR_FROM")) {
      if (!years) return { query: text, rows: [] };
      text = text.replaceAll("$YEAR_FROM", years[0]).replaceAll("$YEAR_TO", years[1]);
    }
    const query = this.qa.prefixes + text;
    const { names, rows } = this.graph.select(query);
    for (const row of rows) if ("e" in row) row.e = this.localId(row.e);
    const keyed = rows.map((row) => [[row.valueLabel, ...names.map((n) => String(row[n] ?? ""))], row]);
    keyed.sort((a, b) => compareLists(a[0], b[0]));
    return { query, rows: keyed.map(([, row]) => row) };
  }

  // ── satır sıralama ───────────────────────────────────────────────────────

  matchingVerbs(question) {
    const qWords = words(question);
    return this.verbs.filter(({ stems }) => qWords.some((q) => stems.some((s) => q.startsWith(s))))
      .flatMap((v) => v.labelWords);
  }

  withinQuestionYears(rows, question) {
    const years = this.time.yearRange(question);
    if (!years) return rows;
    const hits = rows.filter((r) => {
      const span = isInt(r.begin) && isInt(r.end) ? [r.begin, r.end] : this.time.yearRange(r.viaLabel ?? "");
      return span && span[0] <= years[1] && span[1] >= years[0];
    });
    return hits.length ? hits : rows;
  }

  rankRows(type, rows, question) {
    if (type === "when") {
      rows = rows.filter((r) => r.rel !== "P2_has_type" || this.datableTypes.has(r.valueLabel));
    }
    if (type === "who" || type === "when") {
      const labelWords = this.matchingVerbs(question);
      const hits = rows.filter((r) => labelWords.some((w) => (r.viaLabel ?? "").toLowerCase().includes(w)));
      if (hits.length) rows = hits;
      return dedupe(this.withinQuestionYears(rows, question), ["valueLabel", "viaLabel", "timeLabel"]);
    }
    if (type === "time_range") {
      return dedupe(rows, ["valueLabel", "timeLabel"])
        .sort((a, b) => (a.end - a.begin) - (b.end - b.begin) || a.begin - b.begin);
    }
    if (type === "events_at") {
      const key = (r) => r.begin ?? Infinity;
      return dedupe(rows, ["valueLabel"]).sort((a, b) => compare(key(a), key(b)));
    }
    if (type === "sources") {
      return dedupe(rows, ["valueLabel"]).map((row) => {
        const id = (row.doc ?? "").split("/").at(-1).replace(/^SourceDoc_/, "");
        return { ...row, source: id, weight: this.qa.source_weights[id] ?? 0,
                 valueLabel: this.qa.source_titles[id] ?? row.valueLabel };
      }).sort((a, b) => b.weight - a.weight);
    }
    return dedupe(rows, ["rel", "valueLabel"]);
  }

  // ── dil ve adlar ─────────────────────────────────────────────────────────

  questionLanguage(question) {
    const q = question.replaceAll("İ", "i").toLowerCase();
    if (/[çğıöşü]/.test(q)) return "tr";
    return (q.match(/[\p{L}\p{N}_]+/gu) ?? []).some((w) => this.turkishWords.has(w)) ? "tr" : "en";
  }

  /** Dil, varlık adı çıkarılmış sorudan: "Where is Celsus Kütüphanesi?" İngilizce. */
  languageWithoutEntity(question, entity) {
    if (entity?.tokens.length) {
      const spans = wordSpans(question);
      let stripped = question;
      for (const i of entity.tokens) {
        const [, start, end] = spans[i];
        stripped = stripped.slice(0, start) + " ".repeat(end - start) + stripped.slice(end);
      }
      if (/\p{L}/u.test(stripped)) return this.questionLanguage(stripped);
    }
    return this.questionLanguage(question);
  }

  displayName(id, label, lang) {
    return lang === "tr" ? this.qa.tr_by_id[id] ?? label : label;
  }

  localized(label, lang) {
    return lang === "tr" ? this.qa.tr_by_label[fold(label)] ?? label : label;
  }

  // ── cevap metni ──────────────────────────────────────────────────────────

  formatRange([a, b], lang) {
    const year = (y) => (y >= 0 ? String(y) : lang === "tr" ? `MÖ ${-y}` : `${-y} BC`);
    return a === b ? year(a) : `${year(a)}–${year(b)}`;
  }

  /** Satırlar -> {items: gösterilecek değerler, sep: ayraç, rest: gösterilmeyen sayısı}. */
  formatValues(type, rows, lang, entityLabels = new Set()) {
    const values = (items) => uniq(items.filter(Boolean));
    const max = this.qa.max_values;
    const cap = (items, sep) => ({ items: items.slice(0, max), sep, rest: Math.max(0, items.length - max) });
    if (type === "who" || type === "when") {
      const items = [...groupBy(rows.map((r) => ({ ...r, viaLabel: r.viaLabel ?? "" })), "viaLabel")].map(([via, group]) => {
        const text = values(group.map((r) => (type === "who" ? this.localized(r.valueLabel, lang) : r.valueLabel))).join(", ");
        const extra = values([entityLabels.has(via) ? "" : via, ...group.map((r) => r.timeLabel)]);
        return extra.length ? `${text} (${extra.join("; ")})` : text;
      });
      return cap(items, "; ");
    }
    if (type === "events_at" || type === "time_range") {
      return cap(values(rows.map((r) => (r.timeLabel ? `${r.valueLabel} (${r.timeLabel})` : r.valueLabel))), "; ");
    }
    if (type === "sources") {
      const word = this.qa.texts.reliability[lang];
      return cap(rows.map((r) => (r.weight ? `${r.valueLabel} (${word} ${r.weight.toFixed(2)})` : r.valueLabel)), "; ");
    }
    const relLabels = this.qa.templates[type].rel_labels;
    if (relLabels && rows.some((r) => r.rel)) {
      const order = Object.keys(relLabels); // sıra önem sırası: sınır önce gelenleri korur
      const rank = (rel) => (order.includes(rel) ? order.indexOf(rel) : order.length);
      const groups = [...groupBy(rows, "rel")].sort((a, b) => rank(a[0]) - rank(b[0]))
        .map(([rel, group]) => [rel, values(group.map((r) => this.localized(r.valueLabel, lang)))]);
      const parts = [];
      let used = 0;
      for (const [rel, items] of groups) {
        const room = max - used;
        if (room <= 0) break;
        parts.push(`${relLabels[rel]?.[lang] ?? rel}: ${items.slice(0, room).join(", ")}`);
        used += Math.min(room, items.length);
      }
      const total = groups.reduce((n, [, items]) => n + items.length, 0);
      return { items: parts, sep: "; ", rest: total - used };
    }
    return cap(values(rows.map((r) => this.localized(r.valueLabel, lang))), ", ");
  }

  // ── akış ─────────────────────────────────────────────────────────────────

  /** Kişi "kim yaptı"nın nesnesi, yapı "ne yaptı"nın öznesi olamaz. */
  impossibleTypes(entity) {
    return new Set(!entity ? [] : Object.entries(this.qa.templates).filter(([, spec]) =>
      spec.not_classes?.includes(entity.class) || (spec.only_classes && !spec.only_classes.includes(entity.class)))
      .map(([type]) => type));
  }

  /** Bağlanan şey konu değil, sorudaki genel bir tür/malzeme kelimesi mi ("hangi şehirde")? */
  isTypeWord(entity) {
    return this.conceptClasses.has(entity.class) && (entity.tokens.length < 2 || entity.coverage < 0.9);
  }

  /** Sonuç: answer düz metindir; lead + items + more aynı cevabın parçaları (arayüz listeler). */
  answer(question) {
    const q = question.trim();
    const { texts, templates } = this.qa;
    let lang = this.questionLanguage(q);
    const result = (answer, extra) => ({ answer, lead: answer, items: [], more: "", type: null, prob: 0, lang,
                                         entity: null, years: null, fallback: false, query: null, rows: [], ...extra });
    const withValues = (lead, { items, sep, rest }, extra) => {
      const more = rest > 0 ? format(texts.more[lang], { n: rest }) : "";
      return result([lead, items.join(sep), more].filter(Boolean).join(" "), { lead, items, more, ...extra });
    };
    // Bütün cevap kalıpları {values} ile biter.
    const leadOf = (t, fields) => format(templates[t][`answer_${lang}`], { ...fields, values: "" }).trim();
    if (!/[\p{L}\p{N}]/u.test(q)) return result(texts.not_found[lang]);

    const { masked, entity, years } = prepare(q, this.linker, this.time);
    lang = this.languageWithoutEntity(q, entity);
    let [type, prob] = predict(masked, this.model, this.impossibleTypes(entity));
    // Zamanlı "X'te ne oldu" bir zaman aralığı sorusudur; zamansızı olay listesi.
    if (years && type === "events_at") type = "time_range";
    if (type === "time_range" && !years) type = "events_at";
    if (!entity && years) type = "time_range";
    const base = { type, prob, entity, years };
    if (!entity && type !== "time_range") return result(texts.not_found[lang], base);

    if (type === "time_range") {
      const place = entity?.class === "E53_Place" ? entity : null;
      const { query, rows: raw } = this.runTemplate(type, place ? this.entityGroup(place.id) : [], years);
      const rows = this.rankRows(type, raw, q);
      const named = place && !this.unrestrictedPlaces.has(place.id);
      const fields = { range: this.formatRange(years, lang),
                       place: named ? ", " + this.displayName(place.id, place.label, lang) : "" };
      return rows.length
        ? withValues(leadOf(type, fields), this.formatValues(type, rows, lang), { ...base, query, rows })
        : result(format(templates[type][`empty_${lang}`], fields), { ...base, query, rows });
    }

    const group = this.entityGroup(entity.id);
    const name = this.displayName(entity.id, entity.label, lang);
    const labels = new Set([...this.entityLabels(group), entity.label]);
    const ranked = (t) => {
      const ids = t === "who" || t === "when" ? [...group, ...this.twinProductions(group)] : group;
      const { query, rows } = this.runTemplate(t, ids, years);
      return { query, rows: this.rankRows(t, rows, q) };
    };

    // Tipten emin değilken varlığın bütün bilgileri (about) gösterilir. Konu
    // yerine geçen tür kelimesi için about'a düşülmez: başka şeyin bilgisi olurdu.
    const mayFallBack = !this.isTypeWord(entity);
    let unsure = mayFallBack && prob < this.qa.about_threshold && type !== "about";
    let about = unsure ? ranked("about") : null;
    if (!about?.rows.length) {
      unsure = false;
      const { query, rows } = ranked(type);
      if (rows.length) {
        return withValues(leadOf(type, { name }), this.formatValues(type, rows, lang, labels), { ...base, query, rows });
      }
      about ??= mayFallBack ? ranked("about") : null;
      if (!about?.rows.length) return result(texts.not_found[lang], { ...base, query, rows });
    }
    const lead = format((unsure ? texts.unsure_lead : texts.fallback_lead)[lang], { name });
    return withValues(lead, this.formatValues("about", about.rows, lang, labels), { ...base, ...about, fallback: true });
  }
}
