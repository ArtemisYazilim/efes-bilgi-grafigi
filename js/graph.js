// Grafik: oxigraph (WebAssembly) üzerinde SPARQL. Sunucu yok, sorgu tarayıcıda çalışır.

import init, { Store } from "../vendor/oxigraph/web.js";

const INTEGER = "http://www.w3.org/2001/XMLSchema#integer";

export class Graph {
  constructor(turtle) {
    this.store = new Store();
    this.store.load(turtle, { format: "text/turtle" });
  }

  /** wasm: Node testinde dosya baytları; tarayıcıda boş (web.js yanından iner). */
  static async open(turtle, wasm) {
    await init(wasm && { module_or_path: wasm });
    return new Graph(await turtle);
  }

  /** {names: değişkenler, rows: [{ad: metin | tamsayı}]}; bağlanmamış değişken satırda yok. */
  select(query) {
    const names = [...query.match(/SELECT\s+(?:DISTINCT\s+)?((?:\?\w+\s+)+)/i)[1].matchAll(/\?(\w+)/g)].map((m) => m[1]);
    const rows = this.store.query(query).map((solution) => {
      const row = {};
      for (const name of names) {
        const term = solution.get(name);
        if (term) row[name] = term.datatype?.value === INTEGER ? Number(term.value) : term.value;
      }
      return row;
    });
    return { names, rows };
  }
}
