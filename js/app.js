// Arayüz. Soru-cevap modülleri ve grafik arka planda iner; form hemen kullanılabilir.

const $ = (selector) => document.querySelector(selector);

/** DOM kurucu; metinler her zaman düz metin olarak eklenir. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== ""));
  return el;
}

const TYPE_TR = {
  who: "kim", when: "ne zaman", where: "nerede", kept_where: "nerede saklanıyor", material: "malzeme",
  dimension: "ölçü", depicts: "tasvir", inscription: "yazıt", member_of: "üyelik", events_at: "olaylar",
  time_range: "bir dönemde ne vardı", sources: "kaynaklar", about: "genel bilgi",
};
const EXTRA_REL_TR = { P94i_was_created_by: "oluşturulması", P70_documents: "belgelediği", P1_is_identified_by: "adı" };
const VISIBLE_RECORDS = 10;
const decimal = new Intl.NumberFormat("tr", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const integer = new Intl.NumberFormat("tr");

// ── yükleme ─────────────────────────────────────────────────────────────────

const load = async (name) => {
  const response = await fetch(new URL(`../data/${name}`, import.meta.url));
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  return response.text();
};

function setStatus(text, isError = false) {
  $("#status").textContent = text;
  $("#status").classList.toggle("error", isError);
}

const evidenceReady = (async () => {
  const { Evidence } = await import("./evidence.js");
  return new Evidence(JSON.parse(await load("evidence.json")));
})();
const ready = (async () => {
  const { QA } = await import("./qa.js");
  return { qa: await QA.open(load), evidence: await evidenceReady };
})();
ready.catch((error) => {
  console.error(error);
  setStatus("Grafik yüklenemedi. Bağlantını denetleyip sayfayı yenile; sürerse tarayıcın çok eski olabilir.", true);
});

// ── kaynak ve iddia parçaları ───────────────────────────────────────────────

function citation(source) {
  const authors = source.authors ?? [];
  const who = authors.length > 2 ? `${authors[0]} vd.` : authors.join(" ve ");
  const head = [who, source.year].filter(Boolean).join(" ");
  const title = source.url ? h("a", { href: source.url, rel: "noopener" }, source.title) : source.title;
  const meta = [source.journal, source.tier, `güvenilirlik ${decimal.format(source.weight)}`].filter(Boolean).join(" · ");
  return [head ? `${head}, ` : "", title, h("span", { className: "meta" }, meta)];
}

/** Aynı özne ve ilişkinin değerleri tek satırda: [[iddia, iddia], [çelişkili iddia], ...]. */
function groupFacts(facts) {
  const groups = new Map();
  for (const fact of facts) {
    const key = `${fact.subject}|${fact.predicate}|${fact.options.length > 0}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(fact);
  }
  return [...groups.values()];
}

/** Cevap içinde kaynakları 1'den başlayarak numaralar. */
class References {
  constructor(sources) {
    this.sources = sources;
    this.numbers = new Map();
  }
  number(index) {
    if (!this.numbers.has(index)) this.numbers.set(index, this.numbers.size + 1);
    return this.numbers.get(index);
  }
  links(indexes) {
    return [...new Set(indexes)].map((index) => {
      const n = this.number(index);
      return h("a", { className: "ref", href: `#kaynak-${n}`, "aria-label": `kaynak ${n}` }, `[${n}]`);
    });
  }
  list() {
    return h("ol", { className: "refs" },
      [...this.numbers].map(([index, n]) => h("li", { id: `kaynak-${n}` }, citation(this.sources[index]))));
  }
}

function conflictBox(fact, relation, refsFor) {
  const resolved = fact.status === "conflict_resolved";
  return h("div", { className: "conflict" },
    h("p", {}, `${fact.subject} `, h("span", { className: "rel" }, `${relation}:`)),
    h("ul", {}, fact.options.map((o) => h("li", { className: resolved && o.value === fact.object ? "chosen" : "" },
      `${o.value} `, refsFor(o.refs), h("span", { className: "note" }, ` güvenilirlik ${decimal.format(o.weight)}`)))),
    h("p", { className: "verdict" }, resolved
      ? `Kaynaklar çelişiyor; güvenilirliği en yüksek olan seçildi: ${fact.object}.`
      : "Kaynaklar çelişiyor ve güvenilirlikleri eşit; seçim yapılmadı."));
}

// ── cevap ───────────────────────────────────────────────────────────────────

function renderAnswer(question, a, { qa, evidence }) {
  const relation = (p) => qa.qa.templates.about.rel_labels[p]?.tr ?? EXTRA_REL_TR[p] ?? p;
  const refs = new References(evidence.sources);
  const parts = [h("h2", { className: "question", id: "soru", tabIndex: -1 }, question)];

  // "Hangi kaynaklardan" sorusunda cevabın kendisi numaralı kaynak listesidir.
  const listsSources = a.type === "sources" && !a.fallback && a.rows.length > 0;
  const items = listsSources ? [] : a.items;
  const single = items.length <= 1;
  parts.push(h("div", { className: "answer", lang: a.lang },
    h("p", {}, single ? [a.lead, items[0]].filter(Boolean).join(" ") : a.lead),
    single ? null : h("ul", {}, items.map((item) => h("li", {}, item))),
    a.more && !listsSources ? h("p", { className: "more" }, a.more) : null));

  if (listsSources) {
    const indexes = a.rows.map((row) => evidence.sources.findIndex((s) => s.id === row.source)).filter((i) => i >= 0);
    indexes.forEach((i) => refs.number(i));
  } else if (a.rows.length) {
    const labels = a.entity ? qa.entityLabels(qa.entityGroup(a.entity.id)) : [];
    const facts = evidence.supporting(a.fallback ? { ...a, type: "about" } : a, labels);
    const value = (fact, i) => [i ? ", " : " ", fact.object, " ", refs.links(fact.refs),
      fact.status === "low_reliability_single_source" ? h("span", { className: "note" }, " (düşük güvenilirlik)") : null];
    const row = (group) => h("li", {}, group[0].options.length
      ? conflictBox(group[0], relation(group[0].predicate), (r) => refs.links(r))
      : [`${group[0].subject} `, h("span", { className: "rel" }, `${relation(group[0].predicate)}:`), group.map(value)]);
    const groups = groupFacts(facts);
    if (groups.length) {
      parts.push(h("h3", {}, "Bu cevabın dayandığı kayıtlar"),
        h("ul", { className: "records" }, groups.slice(0, VISIBLE_RECORDS).map(row)));
      const rest = groups.slice(VISIBLE_RECORDS);
      if (rest.length) {
        parts.push(h("details", {}, h("summary", {}, `${integer.format(rest.flat().length)} kayıt daha`),
          h("ul", { className: "records" }, rest.map(row))));
      }
    }
  }
  if (refs.numbers.size) parts.push(listsSources ? null : h("h3", {}, "Kaynaklar"), refs.list());
  if (a.type) parts.push(howBlock(a));
  $("#result").replaceChildren(...parts.filter(Boolean));
  $("#result").hidden = false;
}

function howBlock(a) {
  const entry = (term, text) => (text ? [h("dt", {}, term), h("dd", {}, text)] : []);
  return h("details", {}, h("summary", {}, "Bu cevap nasıl bulundu?"),
    h("dl", { className: "how" },
      entry("Aranan varlık", a.entity ? `${a.entity.label} (${a.entity.class})` : "bulunamadı"),
      entry("Soru türü", `${TYPE_TR[a.type]} (olasılık ${decimal.format(a.prob)})`),
      entry("Yıl aralığı", a.years ? a.years.join(" – ") : null),
      entry("Dönen satır", a.query ? integer.format(a.rows.length) : null)),
    a.query ? h("pre", { tabIndex: 0, "aria-label": "SPARQL sorgusu" }, a.query) : null);
}

let current = 0;
async function ask(question, { focus = true } = {}) {
  const mine = ++current;
  $("#q").value = question;
  document.title = question ? `${question} · Efes Bilgi Grafiği` : "Efes Bilgi Grafiği";
  if (!question) {
    $("#result").hidden = true;
    setStatus("");
    return;
  }
  setStatus("Grafik yükleniyor…");
  let site;
  try {
    site = await ready;
  } catch {
    return; // ileti ready.catch'te verildi
  }
  if (mine !== current) return; // bu arada başka soru soruldu
  renderAnswer(question, site.qa.answer(question), site);
  setStatus("");
  if (focus) $("#soru").focus();
}

const questionInUrl = () => (new URLSearchParams(location.search).get("q") ?? "").trim();

function go(question) {
  if (question !== questionInUrl() || location.hash) history.pushState(null, "", `?${new URLSearchParams({ q: question })}`);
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
addEventListener("popstate", () => {
  // Sayfa içi bağlantılar da popstate üretir; soru değişmediyse cevap yerinde kalır.
  if (questionInUrl() === $("#q").value.trim() && !$("#result").hidden) return;
  ask(questionInUrl(), { focus: false });
});
if (questionInUrl()) ask(questionInUrl(), { focus: false });

// ── sabit bölümler ──────────────────────────────────────────────────────────

evidenceReady.then((evidence) => {
  const order = evidence.sources.map((_, i) => i)
    .sort((a, b) => evidence.sources[b].weight - evidence.sources[a].weight
      || evidence.sources[a].title.localeCompare(evidence.sources[b].title, "tr"));
  $("#sources").replaceChildren(...order.map((i) => h("li", {}, citation(evidence.sources[i]))));
  $("#counts").textContent = `${integer.format(evidence.sources.length)} kaynak, ${integer.format(evidence.facts.length)} kayıt.`;
  const relations = { "P4_has_time-span": "tarih", P54_has_current_permanent_location: "kalıcı yeri" };
  const names = (indexes) => indexes.map((i) => {
    const s = evidence.sources[i];
    return `(${[s.authors?.[0] ?? s.journal ?? s.title, s.year].filter(Boolean).join(" ")})`;
  });
  $("#conflicts").replaceChildren(...evidence.conflicts.map((fact) =>
    conflictBox(fact, relations[fact.predicate] ?? fact.predicate, names)));
}).catch(() => {});
