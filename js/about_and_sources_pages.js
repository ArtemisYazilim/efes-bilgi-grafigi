// "Hakkında" ve "Kaynaklar" sayfaları: yalnız köken kaydını (answer_provenance.json) okur.

import { Evidence } from "./answer_provenance.js";
import { Turkish } from "./turkish_display.js";
import { $, citation, decimal, h, integer, load, shortName } from "./page_helpers.js";

const RELATIONS = { "P4_has_time-span": "tarih", P54_has_current_permanent_location: "yer" };

function conflict(fact, sources, turkish) {
  const show = (value) => (fact.predicate === "P4_has_time-span" ? turkish.date(value) : turkish.name(value));
  const resolved = fact.status === "conflict_resolved";
  const option = (o) => {
    const chosen = resolved && o.value === fact.object;
    return h("li", { className: chosen ? "chosen" : "" }, h("span", { className: "val" }, show(o.value)), " ",
      h("span", { className: "src" }, o.refs.map((i) => shortName(sources[i])).join(", "), chosen ? " · en güvenilir yayın" : ""));
  };
  return h("section", { className: "group" },
    h("h3", {}, `${turkish.name(fact.subject)}: ${RELATIONS[fact.predicate] ?? fact.predicate}`),
    h("ul", { className: "values" }, fact.options.map(option)),
    resolved ? null : h("p", { className: "note" }, "Yayınlar aynı derecede güvenilir; seçim yapılmadı."));
}

/** Yayınlar türlerine göre; güvenilirlik türe bağlı olduğundan başlıkta bir kez yazılır. */
function sourceGroups(sources) {
  const groups = Map.groupBy ? Map.groupBy(sources, (s) => `${s.tier}|${s.weight}`)
    : sources.reduce((m, s) => m.set(`${s.tier}|${s.weight}`, [...(m.get(`${s.tier}|${s.weight}`) ?? []), s]), new Map());
  return [...groups.values()].sort((a, b) => b[0].weight - a[0].weight).map((group) => h("section", {},
    h("h2", {}, group[0].tier[0].toLocaleUpperCase("tr") + group[0].tier.slice(1),
      h("span", { className: "kind" }, ` ${integer.format(group.length)} yayın, güvenilirlik ${decimal.format(group[0].weight)}`)),
    h("ul", { className: "refs" }, group.sort((a, b) => shortName(a).localeCompare(shortName(b), "tr"))
      .map((s) => h("li", {}, citation(s, { tier: false }))))));
}

try {
  const [evidence, qa, names] = (await Promise.all([load("answer_provenance.json"), load("question_answering_settings.json"), load("turkish.json", "translations")])).map((t) => JSON.parse(t));
  const { sources, facts, conflicts } = new Evidence(evidence);
  $("#counts")?.replaceChildren(`${integer.format(sources.length)} yayın, ${integer.format(facts.length)} kayıt.`);
  $("#sources")?.replaceChildren(...sourceGroups([...sources]));
  const turkish = new Turkish(names, qa.tr_by_label);
  $("#conflicts")?.replaceChildren(...conflicts.map((fact) => conflict(fact, sources, turkish)));
} catch (error) {
  console.error(error);
  for (const el of document.querySelectorAll("#sources, #conflicts")) el.textContent = "Kayıtlar yüklenemedi. Sayfayı yenile.";
}
