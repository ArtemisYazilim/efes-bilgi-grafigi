// Soru sayfası. Soru-cevap modülleri ve grafik arka planda iner; form hemen kullanılabilir.

import { $, citation, decimal, h, integer, load, shortName } from "./page_helpers.js";

const DETAILS = {
  tr: { how: "Bu cevap nasıl bulundu?", entity: "Aranan", type: "Soru türü", years: "Yıl aralığı", rows: "Bulunan kayıt",
    certainty: "olasılık", sources: "Kaynaklar", more: "kayıt daha", moreValues: "tane daha", moreSources: "kaynak daha", weak: "zayıf kaynak" },
  en: { how: "How was this answer found?", entity: "Looked up", type: "Question type", years: "Years", rows: "Records found",
    certainty: "probability", sources: "Sources", more: "more records", moreValues: "more", moreSources: "more sources", weak: "weak source" },
};
const VISIBLE_REFS = 2;     // bir değerin yanında
const VISIBLE_SOURCES = 5;  // kaynak listesinde

// ── yükleme ─────────────────────────────────────────────────────────────────

function setStatus(text, isError = false) {
  $("#status").textContent = text;
  $("#status").classList.toggle("error", isError);
}

const ready = (async () => {
  const [{ QA }, { Evidence }, { Presenter }, { Turkish }] = await Promise.all([
    import("./sparql_template_answerer.js"), import("./answer_provenance.js"), import("./answer_display.js"), import("./turkish_display.js")]);
  const [qa, evidence, names] = await Promise.all([QA.open(load), load("answer_provenance.json"), load("turkish.json", "translations")]);
  const turkish = new Turkish(JSON.parse(names), qa.qa.tr_by_label);
  return { qa, presenter: new Presenter({ qa, turkish, evidence: new Evidence(JSON.parse(evidence)) }) };
})();
ready.catch((error) => {
  console.error(error);
  setStatus("Kayıtlar yüklenemedi. Bağlantını denetleyip sayfayı yenile; sürerse tarayıcın çok eski olabilir.", true);
});

// ── cevap ───────────────────────────────────────────────────────────────────

/** Cevabın parçalarını çizer; kaynak bağlantıları alttaki listeye gider. */
class Renderer {
  constructor(view, sources) {
    this.view = view;
    this.sources = sources;
    this.text = DETAILS[view.lang];
  }

  refs(indexes) {
    if (!indexes.length) return null;
    const link = (i, label) => h("a", { href: `#kaynak-${this.view.refs.indexOf(i) + 1}`, title: this.sources[i].title }, label);
    const rest = indexes.slice(VISIBLE_REFS);
    return h("span", { className: "src" }, indexes.slice(0, VISIBLE_REFS).map((i, n) => [n ? ", " : "", link(i, shortName(this.sources[i], this.view.lang))]),
      rest.length ? [", ", link(rest[0], `+${rest.length}`)] : null);
  }

  value({ text, refs, weak }) {
    return [h("span", { className: "val" }, text), " ", this.refs(refs), weak ? h("span", { className: "src" }, ` (${this.text.weak})`) : null];
  }

  values(values) {
    const list = (items) => h("ul", { className: "values" }, items.map((v) => h("li", {}, this.value(v))));
    const limit = this.view.visibleValues;
    if (values.length <= limit + 1) return list(values);
    return [list(values.slice(0, limit)), this.more(values.length - limit, this.text.moreValues, list(values.slice(limit)))];
  }

  more(count, label, ...content) {
    return h("details", { className: "more" }, h("summary", {}, `${integer.format(count)} ${label}`), content);
  }

  note(text) {
    return text ? h("p", { className: "note" }, text) : null;
  }

  groups(rows) {
    return rows.map(({ title, dates, values, note }) => h("div", { className: "group" },
      this.values(values),
      title || dates.length ? h("p", { className: "context" }, title, title && dates.length ? ", " : "",
        dates.map((d, i) => [i ? " / " : "", d.text, " ", this.refs(d.refs)])) : null,
      this.note(note)));
  }

  grid(rows, labelOf) {
    return h("dl", { className: "grid" }, rows.map((row) => h("div", {},
      h("dt", {}, labelOf(row)), h("dd", {}, this.values(row.values), this.note(row.note)))));
  }

  rows(rows) {
    const { layout } = this.view;
    if (layout === "groups") return this.groups(rows);
    return this.grid(rows, layout === "table" ? (r) => r.label : (r) => r.dates.map((d) => h("div", {}, d)));
  }

  body() {
    const { rows, rest, refs, layout } = this.view;
    const parts = [rows.length ? this.rows(rows) : null, rest.length ? this.more(rest.length, this.text.more, this.rows(rest)) : null];
    if (!refs.length) return parts;
    if (layout !== "sources") parts.push(h("h3", {}, this.text.sources));
    const list = (from, to) => h("ol", { className: "refs", start: from + 1 },
      refs.slice(from, to).map((i, n) => h("li", { id: `kaynak-${from + n + 1}` }, citation(this.sources[i], { lang: this.view.lang }))));
    if (layout === "sources" || refs.length <= VISIBLE_SOURCES + 1) return [...parts, list(0)];
    return [...parts, list(0, VISIBLE_SOURCES), this.more(refs.length - VISIBLE_SOURCES, this.text.moreSources, list(VISIBLE_SOURCES))];
  }
}

function howBlock(a, view) {
  const text = DETAILS[a.lang];
  const entry = (term, value) => (value ? h("div", {}, h("dt", {}, term), h("dd", {}, value)) : null);
  return h("details", { className: "how" }, h("summary", {}, text.how),
    h("dl", { className: "grid" },
      entry(text.entity, a.entity?.label),
      entry(text.type, `${view.typeName} (${text.certainty} ${decimal.format(a.prob)})`),
      entry(text.years, a.years?.join(" – ")),
      entry(text.rows, a.query ? integer.format(a.rows.length) : null)),
    a.query ? h("pre", { tabIndex: 0, "aria-label": "SPARQL" }, a.query) : null);
}

function renderAnswer(question, { qa, presenter }) {
  const a = qa.answer(question);
  const view = presenter.view(a);
  const found = view.layout !== "none";
  const title = h("h2", { id: "cevap", tabIndex: -1 }, found ? view.name : view.message);
  const count = found ? [...view.rows, ...view.rest].reduce((n, r) => n + r.values.length, 0) : 0;
  const result = $("#result");
  result.lang = a.lang;
  result.className = `result ${view.layout}${view.layout === "groups" && count <= 4 ? " big" : ""}`;
  result.replaceChildren(...[title,
    found ? null : h("p", { className: "notice" }, view.hint),
    view.kind || view.notice ? h("p", { className: "notice" }, view.notice || view.kind) : null,
    ...(found ? new Renderer(view, presenter.evidence.sources).body() : []),
    a.type && found ? howBlock(a, view) : null].flat().filter(Boolean));
  result.hidden = false;
  $("#examples").hidden = found;
}

let current = 0;
async function ask(question, { focus = true } = {}) {
  const mine = ++current;
  $("#q").value = question;
  document.title = question ? `${question} · Efes Bilgi Grafiği` : "Efes Bilgi Grafiği";
  document.body.classList.toggle("asked", Boolean(question));
  if (!question) {
    $("#result").hidden = true;
    $("#examples").hidden = false;
    setStatus("");
    return;
  }
  setStatus("Kayıtlar yükleniyor…");
  let site;
  try {
    site = await ready;
  } catch {
    return; // ileti ready.catch'te verildi
  }
  if (mine !== current) return; // bu arada başka soru soruldu
  renderAnswer(question, site);
  setStatus("");
  if (focus) $("#cevap").focus({ preventScroll: true });
}

const questionInUrl = () => (new URLSearchParams(location.search).get("q") ?? "").trim();

function go(question) {
  if (question !== questionInUrl() || location.hash) history.pushState(null, "", `?${new URLSearchParams({ q: question })}`);
  scrollTo(0, 0);
  ask(question);
}

$("#form").addEventListener("submit", (event) => {
  event.preventDefault();
  const question = $("#q").value.trim();
  if (question) go(question);
});
$("#examples").addEventListener("click", (event) => {
  const link = event.target.closest("a");
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  go(link.textContent);
});
// Kapalı listedeki bir kaynağa gidiliyorsa önce liste açılır.
$("#result").addEventListener("click", (event) => {
  const target = event.target.closest(".src a")?.hash.slice(1);
  const list = target && document.getElementById(target)?.closest("details");
  if (list) list.open = true;
});
addEventListener("popstate", () => {
  // Sayfa içi bağlantılar da popstate üretir; soru değişmediyse cevap yerinde kalır.
  if (questionInUrl() === $("#q").value.trim() && !$("#result").hidden) return;
  ask(questionInUrl(), { focus: false });
});
if (questionInUrl()) ask(questionInUrl(), { focus: false });
