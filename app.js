"use strict";

const NAMES = ["Hors Maiden", "Iron Maiden", "Marillion", "Tee shirts"];
const ROUTES = [
  ["accueil", "Accueil", "⌂"], ["toutes", "Toutes mes collections", "▦"], ["hors-maiden", "Hors Maiden", "♬"],
  ["iron-maiden", "Iron Maiden", "☠"], ["marillion", "Marillion", "♪"], ["tee-shirts", "Tee-shirts", "👕"],
  ["statistiques", "Statistiques", "▥"], ["recherche", "Recherche avancée", "⌕"],
  ["gestion", "Gestion des collections", "✎"], ["administration", "Administration", "⚙"],
];
const SLUG = { "hors-maiden": "Hors Maiden", "iron-maiden": "Iron Maiden", marillion: "Marillion", "tee-shirts": "Tee shirts" };
const ADDED = "Ajouté le";
const $ = (id) => document.getElementById(id);

const state = { static: false, version: null, cols: {}, rows: [], importedAt: null, nextId: 1, drill: null, tables: {}, saveTimer: null, admin: false, auth: null };
const PROTECTED = new Set(["gestion", "administration"]);

// ---------- données ----------
function loadData(payload) {
  state.cols = {};
  state.rows = [];
  state.nextId = 1;
  state.importedAt = payload.importedAt;
  for (const name of NAMES) {
    const sheet = payload.collections[name];
    if (!sheet) continue;
    // les imports antérieurs n'ont pas la colonne « Ajouté le »
    state.cols[name] = sheet.columns.includes(ADDED) ? sheet.columns : [...sheet.columns, ADDED];
    for (const values of sheet.rows) {
      const v = {};
      state.cols[name].forEach((c, i) => { v[c] = values[i] ?? ""; });
      v.Collection = name;
      state.rows.push({ id: state.nextId++, c: name, v });
    }
  }
  state.tables = {};
}

function allColumns(names = NAMES) {
  const out = [];
  for (const n of names) for (const c of state.cols[n] || []) if (!out.includes(c)) out.push(c);
  return out;
}

function serialize() {
  const out = {};
  for (const name of NAMES) {
    out[name] = { columns: state.cols[name], rows: state.rows.filter((r) => r.c === name).map((r) => state.cols[name].map((c) => r.v[c] ?? "")), skipped: 0 };
  }
  return out;
}

function setStatus(text, error = false) {
  const el = $("message");
  el.textContent = text;
  el.className = error ? "error" : "";
}

function scheduleSave() {
  clearTimeout(state.saveTimer);
  setStatus("Enregistrement…");
  state.saveTimer = setTimeout(async () => {
    if (state.static) {
      try {
        localStorage.setItem("edits", JSON.stringify({ version: state.version, collections: serialize() }));
        setStatus("Modifications enregistrées dans ce navigateur.");
      } catch (e) {
        setStatus("Enregistrement impossible : " + e.message, true);
      }
      return;
    }
    try {
      const res = await fetch("api/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(serialize()) });
      const body = await res.json();
      if (res.status === 401) return expireSession();
      if (!res.ok) throw new Error(body.error);
      setStatus("Modifications enregistrées.");
    } catch (e) {
      setStatus("Échec de l'enregistrement : " + e.message, true);
    }
  }, 400);
}

const getRows = (names = NAMES) => state.rows.filter((r) => names.includes(r.c));
const num = (x) => { const n = parseFloat(String(x ?? "").replace(",", ".")); return Number.isNaN(n) ? 0 : n; };
const isTee = (r) => r.c === "Tee shirts";
const music = (r) => !isTee(r);

function supportGroup(r) {
  if (isTee(r)) return "Tee-shirt";
  const s = fold(r.v.Support).replace(/[-\s]/g, "");
  if (!s) return "Non renseigné";
  if (s === "cd") return "CD";
  if (s === "lp") return "Vinyle (LP)";
  if (s === "k7") return "Cassette (K7)";
  if (s === "dvd") return "DVD";
  if (s === "bluray") return "Blu-ray";
  return r.v.Support;
}

function dimValue(r, dim) {
  if (dim === "Collection") return r.c;
  if (dim === "Support") return supportGroup(r);
  return r.v[dim] || "";
}

function count(rows, dim) {
  const map = new Map();
  for (const r of rows) {
    const key = dimValue(r, dim) || "Non renseigné";
    map.set(key, (map.get(key) || 0) + 1);
  }
  return [...map].map(([label, value]) => ({ label, value }));
}

const byValue = (items) => [...items].sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "fr"));
const byLabel = (items) => [...items].sort((a, b) => a.label.localeCompare(b.label, "fr", { numeric: true }));
const distinct = (rows, fn) => new Set(rows.map(fn).filter(Boolean)).size;
const nf = (n) => Math.round(n).toLocaleString("fr-FR");
function donutItems(items, n = 9) {
  const sorted = byValue(items);
  const rest = sorted.slice(n).reduce((t, i) => t + i.value, 0);
  return rest ? [...sorted.slice(0, n), { label: "Autres", value: rest }] : sorted;
}
const topN = (items, n) => byValue(items).slice(0, n);

function metrics(rows) {
  const m = rows.filter(music);
  const sg = (...g) => (r) => g.includes(supportGroup(r));
  const key = (...cols) => (r) => cols.map((c) => fold(r.v[c])).join("¦");
  const cnt = (p) => rows.filter(p).length;
  return [
    ["Articles recensés", rows.length, () => true],
    ["Artistes et groupes", distinct(m, (r) => fold(r.v.Artiste)), (r) => music(r) && !!r.v.Artiste],
    ["Albums différents", distinct(m, key("Artiste", "Titre")), music],
    ["Éditions différentes", distinct(m, key("Artiste", "Titre", "Année", "Support", "Commentaire")), music],
    ["CD", cnt(sg("CD")), sg("CD")],
    ["Vinyles (LP)", cnt(sg("Vinyle (LP)")), sg("Vinyle (LP)")],
    ["DVD et Blu-ray", cnt(sg("DVD", "Blu-ray")), sg("DVD", "Blu-ray")],
    ["Cassettes (K7)", cnt(sg("Cassette (K7)")), sg("Cassette (K7)")],
    ["Tee-shirts", cnt(isTee), isTee],
    ["Pays représentés", distinct(rows, (r) => fold(r.v.Pays)), (r) => !!r.v.Pays],
    ["Exemplaires (somme de Nb)", rows.reduce((s, r) => s + num(r.v.Nb), 0), () => true],
  ];
}

// ---------- exploration / détail ----------
function openDrill(title, pred) {
  state.drill = { title, pred };
  delete state.tables.drill;
  if (location.hash === "#/liste") render();
  else location.hash = "#/liste";
}

function kpi(label, value, pred) {
  return h("button", { type: "button", class: "kpi", onclick: () => openDrill(label, pred) },
    h("span", { class: "kpi-value" }, nf(value)), h("span", { class: "kpi-label" }, label));
}

function panel(title, eyebrow, ...content) {
  return h("section", { class: "panel" }, h("div", { class: "panel-head" }, h("div", {}, h("p", { class: "eyebrow" }, eyebrow), h("h2", {}, title))), ...content);
}

function rowDialog(row) {
  const dlg = h("dialog", { class: "modal" });
  const cols = state.cols[row.c].filter((c) => c !== ADDED || row.v[c]);
  dlg.append(h("h2", {}, row.v.Titre || row.v["Tee-shirt"] || "Détail"), h("p", { class: "muted" }, row.c));
  const dl = h("dl", {});
  for (const c of cols) dl.append(h("dt", {}, c), h("dd", {}, row.v[c] || "—"));
  dlg.append(dl, h("div", { class: "actions" },
    h("button", { type: "button", class: "secondary", onclick: () => { dlg.close(); editDialog(row); } }, "Modifier"),
    h("button", { type: "button", class: "secondary danger", onclick: () => { dlg.close(); removeRows([row.id]); } }, "Supprimer"),
    h("button", { type: "button", class: "button", onclick: () => dlg.close() }, "Fermer")));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

function editDialog(row, collection) {
  const name = row ? row.c : collection;
  const cols = state.cols[name].filter((c) => c !== ADDED);
  const dlg = h("dialog", { class: "modal" });
  const form = h("form", { method: "dialog" });
  const inputs = {};
  form.append(h("h2", {}, row ? "Modifier l'article" : "Ajouter un article"), h("p", { class: "muted" }, name));
  for (const c of cols) {
    if (c === "Décennie") continue;
    const input = h("input", { type: "text", value: row ? row.v[c] : "", name: c, list: ["Support", "Pays", "Style", "Artiste"].includes(c) ? "dl-" + c : null, inputmode: isNumeric(c) ? "decimal" : null });
    inputs[c] = input;
    form.append(h("label", { class: "field" }, c, input));
  }
  for (const c of ["Support", "Pays", "Style"]) {
    if (!cols.includes(c)) continue;
    form.append(h("datalist", { id: "dl-" + c }, [...new Set(getRows([name]).map((r) => r.v[c]).filter(Boolean))].sort().map((v) => h("option", { value: v }))));
  }
  const err = h("p", { class: "error" });
  form.append(err, h("div", { class: "actions" },
    h("button", { type: "button", class: "secondary", onclick: () => dlg.close() }, "Annuler"),
    h("button", { type: "submit", class: "button" }, "Enregistrer")));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const values = Object.fromEntries(Object.keys(inputs).map((c) => [c, inputs[c].value.trim()]));
    if (!values.Titre && !values["Tee-shirt"] && !values.Artiste) { err.textContent = "Renseignez au moins un titre ou un artiste."; return; }
    for (const c of ["Année", "Nb", "Prix"]) if (values[c] && Number.isNaN(parseFloat(values[c].replace(",", ".")))) { err.textContent = `« ${c} » doit être numérique.`; return; }
    if ("Année" in values) values["Décennie"] = /^\d{4}$/.test(values["Année"]) ? `${values["Année"].slice(0, 3)}0-${values["Année"].slice(0, 3)}9` : "";
    if (row) { Object.assign(row.v, values); delete row._all; }
    else state.rows.push({ id: state.nextId++, c: name, v: { ...Object.fromEntries(state.cols[name].map((c) => [c, ""])), ...values, Collection: name, [ADDED]: new Date().toISOString().slice(0, 10) } });
    dlg.close();
    scheduleSave();
    render();
  });
  dlg.append(form);
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

function removeRows(ids) {
  if (!ids.length || !confirm(`Supprimer définitivement ${ids.length} article(s) de la collection ? Le classeur original reste intact.`)) return;
  const set = new Set(ids);
  state.rows = state.rows.filter((r) => !set.has(r.id));
  scheduleSave();
  render();
}

function table(key, names, extra, title) {
  if (!state.tables[key]) {
    const cols = names.length > 1 ? ["Collection", ...allColumns(names)] : [...state.cols[names[0]]];
    state.tables[key] = new DataTable({
      key, columns: cols, title,
      getRows: () => getRows(names),
      actions: { open: (row) => rowDialog(row), remove: (ids) => removeRows(ids) },
    });
  }
  const t = state.tables[key];
  t.extra = extra || null;
  t.refresh();
  return t.root;
}

// ---------- pages ----------
const dimPred = (dim, label) => (r) => (dimValue(r, dim) || "Non renseigné") === label;

function dashboardCharts(rows, onPick) {
  return h("div", { class: "grid2" },
    panel("Répartition par support", "SUPPORTS", donutChart(donutItems(count(rows, "Support")), (l) => onPick("Support", l))),
    panel("Groupes les plus représentés", "CLASSEMENT", barChart(topN(count(rows.filter((r) => music(r) && r.v.Artiste), "Artiste"), 12), (l) => onPick("Artiste", l))),
    panel("Répartition par décennie", "CHRONOLOGIE", columnChart(byLabel(count(rows.filter((r) => r.v["Décennie"]), "Décennie")), (l) => onPick("Décennie", l))),
    wide(panel("Répartition par année", "CHRONOLOGIE", columnChart(byLabel(count(rows.filter((r) => /^\d{4}$/.test(r.v["Année"])), "Année")), (l) => onPick("Année", l)))));
}

function wide(el) { el.classList.add("wide"); return el; }

function pageAccueil() {
  const rows = getRows();
  return h("div", {},
    h("section", { class: "intro" }, h("div", {}, h("p", { class: "eyebrow" }, "LE SON DE VOTRE COLLECTION"), h("h2", {}, "My Rock & Metal Collection"),
      h("p", {}, "Données réelles issues de votre classeur. Cliquez sur un indicateur ou un élément de graphique pour afficher les articles correspondants."))),
    h("section", { class: "metrics" }, metrics(rows).map(([l, v, p]) => kpi(l, v, p))),
    h("p", { class: "hint" }, "Labels : cette information n'existe pas dans le classeur et n'est donc pas affichée."),
    panel("Répartition des collections", "COLLECTIONS", donutChart(NAMES.map((n) => ({ label: n, value: getRows([n]).length })), (l) => openDrill(l, (r) => r.c === l))),
    dashboardCharts(rows, (dim, l) => openDrill(`${dim} : ${l}`, dimPred(dim, l))),
    selection(rows), recent(rows));
}

function albumCard(r) {
  const artist = r.v.Artiste || r.c;
  const cover = h("div", { class: "cover", "aria-hidden": "true" }, h("span", {}, (artist.match(/[\p{L}\p{N}]/gu) || ["♫"]).slice(0, 2).join("").toUpperCase()));
  cover.style.setProperty("--h", hue(artist));
  const card = h("article", { class: "card", tabindex: "0" }, cover, h("div", { class: "card-body" }, h("strong", {}, r.v.Titre), h("span", { class: "muted" }, artist), h("div", { class: "tags" }, [r.v["Année"], r.v.Support].filter(Boolean).map((t) => h("em", {}, t)))));
  card.addEventListener("click", () => rowDialog(r));
  card.addEventListener("keydown", (e) => { if (e.key === "Enter") rowDialog(r); });
  return card;
}

function selection(rows) {
  const box = h("div", { class: "gallery small" });
  const draw = () => {
    box.replaceChildren();
    const pool = rows.filter((r) => music(r) && r.v.Titre);
    for (let i = 0; i < 8 && pool.length; i++) box.append(albumCard(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]));
  };
  draw();
  const p = panel("Sélection d'albums", "DÉCOUVRIR");
  p.querySelector(".panel-head").append(h("button", { type: "button", class: "secondary", onclick: draw }, "↻ Autre sélection"));
  p.append(box);
  return p;
}

function recent(rows) {
  const added = rows.filter((r) => r.v[ADDED]).sort((a, b) => b.v[ADDED].localeCompare(a.v[ADDED]) || b.id - a.id).slice(0, 8);
  const p = panel("Derniers articles ajoutés", "ACQUISITIONS");
  if (!added.length) p.append(h("p", { class: "empty" }, "Le classeur ne contient aucune date d'acquisition. Les articles ajoutés via « Gestion des collections » apparaîtront ici avec leur date."));
  else p.append(h("ul", { class: "recent" }, added.map((r) => h("li", {}, h("button", { type: "button", class: "link", onclick: () => rowDialog(r) }, `${r.v[ADDED]} — ${r.v.Artiste || ""} ${r.v.Titre || r.v["Tee-shirt"] || ""} (${r.c})`)))));
  return p;
}

function pageCollection(name) {
  const rows = getRows([name]);
  const hide = name === "Tee shirts" ? ["Albums différents", "Éditions différentes", "CD", "Vinyles (LP)", "DVD et Blu-ray", "Cassettes (K7)", "Artistes et groupes"] : [];
  const ms = metrics(rows).filter(([l, v]) => v > 0 && !hide.includes(l));
  const scope = (p) => (r) => r.c === name && p(r);
  const charts = h("div", { class: "grid2" });
  for (const d of name === "Tee shirts" ? ["Bloc", "Provenance"] : ["Support"]) {
    charts.append(panel(`Par ${d.toLowerCase()}`, "STATISTIQUES", donutChart(donutItems(count(rows, d)), (l) => openDrill(`${name} — ${d} : ${l}`, scope(dimPred(d, l))))));
  }
  charts.append(panel("Par décennie", "STATISTIQUES", columnChart(byLabel(count(rows.filter((r) => r.v["Décennie"]), "Décennie")), (l) => openDrill(`${name} — ${l}`, scope((r) => r.v["Décennie"] === l)))));
  if (name === "Hors Maiden") {
    charts.append(panel("Par style", "STATISTIQUES", barChart(topN(count(rows.filter((r) => r.v.Style), "Style"), 10), (l) => openDrill(`Style : ${l}`, scope((r) => r.v.Style === l)))));
    charts.append(panel("Par pays", "STATISTIQUES", barChart(topN(count(rows.filter((r) => r.v.Pays), "Pays"), 10), (l) => openDrill(`Pays : ${l}`, scope((r) => r.v.Pays === l)))));
    charts.append(panel("Artistes les plus représentés", "CLASSEMENT", barChart(topN(count(rows, "Artiste"), 10), (l) => openDrill(`Artiste : ${l}`, scope((r) => r.v.Artiste === l)))));
  }
  return h("div", {}, h("section", { class: "metrics" }, ms.map(([l, v, p]) => kpi(`${l} (${name})`, v, scope(p)))), charts,
    panel(`Articles — ${name}`, "TABLEAU", table("col:" + name, [name], null, name)));
}

function pageToutes() {
  return panel("Toutes mes collections", "TABLEAU TRANSVERSAL",
    h("p", { class: "hint" }, "Les colonnes de toutes les collections sont réunies ; une cellule vide signifie que la colonne n'existe pas dans la collection concernée."),
    table("all", NAMES, null, "toutes-collections"));
}

function pageListe() {
  const d = state.drill;
  if (!d) return h("div", { class: "empty" }, "Cliquez sur un indicateur ou un graphique pour afficher une liste.");
  return panel(d.title, "LISTE DÉTAILLÉE", h("button", { type: "button", class: "secondary small", onclick: () => history.back() }, "← Retour"), table("drill", NAMES, d.pred, "liste"));
}

// ----- statistiques -----
const statState = { names: [...NAMES], dim: "Support", dim2: "", chart: "bars", limit: 25 };
const SKIP_DIMS = ["Titre", "Tee-shirt", "Commentaire", "Commentaire 2", "Commentaire achat", ADDED, "Comm2", "Colonne E", "Colonne G", "Colonne H"];

function pageStats() {
  const names = statState.names;
  const rows = getRows(names);
  const dims = [...new Set(["Collection", "Support", ...allColumns(names).filter((c) => !SKIP_DIMS.includes(c))])];
  const sel = (label, key, options) => h("select", { "aria-label": label, onchange: (e) => { statState[key] = e.target.value; render(); } }, options);
  const ctl = h("div", { class: "toolbar" },
    NAMES.map((n) => h("label", { class: "chip" }, h("input", { type: "checkbox", checked: names.includes(n), onchange: (e) => { statState.names = e.target.checked ? [...names, n] : names.filter((x) => x !== n); render(); } }), " " + n)),
    sel("Dimension", "dim", dims.map((d) => h("option", { value: d, selected: d === statState.dim }, "Répartition par " + d))),
    sel("Type de graphique", "chart", [["bars", "Barres"], ["donut", "Anneau"], ["columns", "Histogramme"]].map(([v, l]) => h("option", { value: v, selected: v === statState.chart }, l))),
    h("select", { "aria-label": "Limite", onchange: (e) => { statState.limit = +e.target.value; render(); } }, [10, 25, 50, 0].map((n) => h("option", { value: n, selected: n === statState.limit }, n ? `Top ${n}` : "Tout"))),
    sel("Croiser avec", "dim2", [h("option", { value: "" }, "Sans croisement"), ...dims.filter((d) => d !== statState.dim).map((d) => h("option", { value: d, selected: d === statState.dim2 }, "Croiser avec " + d))]));
  const dim = dims.includes(statState.dim) ? statState.dim : "Support";
  let items = count(rows, dim);
  items = ["Année", "Décennie"].includes(dim) ? byLabel(items) : byValue(items);
  if (statState.limit) items = items.slice(0, statState.limit);
  const pick = (l) => openDrill(`${dim} : ${l}`, (r) => names.includes(r.c) && dimPred(dim, l)(r));
  const chart = statState.chart === "donut" ? donutChart(donutItems(items), pick) : statState.chart === "columns" ? columnChart(items, pick) : barChart(items, pick);
  return h("div", {},
    panel("Analyse", "STATISTIQUES", ctl),
    panel(`Répartition par ${dim}`, `${nf(rows.length)} ARTICLES`, chart),
    statState.dim2 && dims.includes(statState.dim2) ? crossTab(rows, dim, statState.dim2, names) : null,
    panel("Indicateurs détaillés", "DONNÉES", h("section", { class: "metrics" }, metrics(rows).map(([l, v, p]) => kpi(l, v, (r) => names.includes(r.c) && p(r))))),
    prices(rows), quality());
}

function crossTab(rows, d1, d2, names) {
  const rowsK = topN(count(rows, d1), 15).map((i) => i.label);
  const colsK = topN(count(rows, d2), 10).map((i) => i.label);
  const grid = new Map();
  for (const r of rows) { const k = (dimValue(r, d1) || "Non renseigné") + "¦" + (dimValue(r, d2) || "Non renseigné"); grid.set(k, (grid.get(k) || 0) + 1); }
  const t = h("table", { class: "grid cross" }, h("thead", {}, h("tr", {}, h("th", {}, `${d1} \\ ${d2}`), colsK.map((c) => h("th", {}, c)))),
    h("tbody", {}, rowsK.map((rk) => h("tr", {}, h("th", {}, rk), colsK.map((ck) => {
      const v = grid.get(rk + "¦" + ck) || 0;
      return h("td", { class: "num" }, v ? h("button", { type: "button", class: "link", onclick: () => openDrill(`${d1} : ${rk} · ${d2} : ${ck}`, (r) => names.includes(r.c) && dimPred(d1, rk)(r) && dimPred(d2, ck)(r)) }, v) : "");
    })))));
  return panel(`Tableau croisé ${d1} × ${d2}`, "ANALYSE CROISÉE", h("p", { class: "hint" }, "Limité aux 15 premières lignes et 10 premières colonnes."), h("div", { class: "table-wrap" }, t));
}

function prices(rows) {
  const priced = rows.filter((r) => num(r.v.Prix) > 0);
  const total = priced.reduce((s, r) => s + num(r.v.Prix), 0);
  const p = panel("Prix", "VALEUR", h("p", {}, `${nf(priced.length)} articles ont un prix renseigné ; somme des prix saisis : ${nf(total)} € (moyenne ${priced.length ? (total / priced.length).toFixed(2).replace(".", ",") : "—"} €). Valeurs du classeur, sans estimation.`));
  const dear = [...priced].sort((a, b) => num(b.v.Prix) - num(a.v.Prix)).slice(0, 10);
  const byLabelId = new Map(dear.map((r) => [`${r.v.Titre || r.v.Artiste}`, r]));
  if (dear.length) p.append(h("p", { class: "hint" }, "Les dix prix les plus élevés :"), barChart(dear.map((r) => ({ label: r.v.Titre || r.v.Artiste || "?", value: num(r.v.Prix) })), (l) => { const r = byLabelId.get(l); if (r) rowDialog(r); }));
  return p;
}

// ----- qualité des données -----
function quality() {
  const items = [];
  for (const n of NAMES) {
    const rows = getRows([n]);
    for (const c of state.cols[n]) {
      if (c === ADDED) continue;
      const empty = rows.filter((r) => !String(r.v[c] ?? "").trim()).length;
      if (empty) items.push({ n, c, empty, pct: Math.round((empty / rows.length) * 100) });
    }
  }
  const t = h("table", { class: "grid cross" }, h("thead", {}, h("tr", {}, ["Collection", "Colonne", "Cellules vides", "%"].map((x) => h("th", {}, x)))),
    h("tbody", {}, items.sort((a, b) => b.empty - a.empty).slice(0, 25).map((i) => h("tr", {}, h("td", {}, i.n), h("td", {}, i.c),
      h("td", { class: "num" }, h("button", { type: "button", class: "link", onclick: () => openDrill(`${i.n} : ${i.c} vide`, (r) => r.c === i.n && !String(r.v[i.c] ?? "").trim()) }, i.empty)), h("td", { class: "num" }, i.pct + " %")))));
  const dups = duplicateGroups();
  return panel("Qualité des données", "ANALYSE", h("div", { class: "table-wrap" }, t),
    h("p", {}, h("strong", {}, `${dups.length} groupe(s) de doublons potentiels`), " (même collection, artiste, titre, année, support et commentaire). Ce peuvent être de vraies éditions multiples : rien n'est supprimé automatiquement."),
    h("button", { type: "button", class: "secondary", onclick: () => { const ids = new Set(dups.flat().map((r) => r.id)); openDrill("Doublons potentiels", (r) => ids.has(r.id)); } }, "Afficher les doublons potentiels"));
}

function duplicateGroups() {
  const map = new Map();
  for (const r of state.rows) {
    const title = r.v.Titre || r.v["Tee-shirt"];
    if (!title) continue;
    const k = [r.c, r.v.Artiste, title, r.v["Année"], r.v.Support, r.v.Commentaire].map(fold).join("¦");
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return [...map.values()].filter((g) => g.length > 1);
}

// ----- recherche avancée -----
const OPS = [["contient", "contient"], ["egal", "est égal à"], ["debute", "commence par"], ["sup", ">"], ["inf", "<"], ["vide", "est vide"], ["nonvide", "n'est pas vide"], ["pas", "ne contient pas"]];
const search = { names: [...NAMES], mode: "ET", crit: [{ col: "Artiste", op: "contient", val: "" }], run: false };

function critPred(c) {
  const v = fold(c.val);
  return (r) => {
    const raw = dimValue(r, c.col) || r.v[c.col] || "";
    const f = fold(raw);
    switch (c.op) {
      case "contient": return f.includes(v);
      case "pas": return !f.includes(v);
      case "egal": return f === v;
      case "debute": return f.startsWith(v);
      case "sup": return raw !== "" && num(raw) > num(c.val);
      case "inf": return raw !== "" && num(raw) < num(c.val);
      case "vide": return f === "";
      default: return f !== "";
    }
  };
}

function pageSearch() {
  const cols = ["Collection", ...allColumns(search.names)];
  const saved = JSON.parse(localStorage.getItem("savedSearches") || "[]");
  const go = () => { search.run = true; render(); };
  const form = h("div", {}, h("div", { class: "toolbar" },
    NAMES.map((n) => h("label", { class: "chip" }, h("input", { type: "checkbox", checked: search.names.includes(n), onchange: (e) => { search.names = e.target.checked ? [...search.names, n] : search.names.filter((x) => x !== n); render(); } }), " " + n)),
    h("select", { "aria-label": "Combinaison des critères", onchange: (e) => { search.mode = e.target.value; } }, ["ET", "OU"].map((m) => h("option", { selected: m === search.mode }, m)))));
  search.crit.forEach((c, i) => {
    const val = h("input", { type: "text", value: c.val, placeholder: "valeur", "aria-label": "Valeur", list: "dl-search-" + i, oninput: (e) => { c.val = e.target.value; } });
    val.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    const options = [...new Set(getRows(search.names).map((r) => dimValue(r, c.col)).filter(Boolean))].sort().slice(0, 300);
    form.append(h("div", { class: "toolbar" },
      h("select", { "aria-label": "Colonne", onchange: (e) => { c.col = e.target.value; render(); } }, cols.map((x) => h("option", { selected: x === c.col }, x))),
      h("select", { "aria-label": "Opérateur", onchange: (e) => { c.op = e.target.value; } }, OPS.map(([v, l]) => h("option", { value: v, selected: v === c.op }, l))),
      val, h("datalist", { id: "dl-search-" + i }, options.map((o) => h("option", { value: o }))),
      h("button", { type: "button", class: "secondary small", disabled: search.crit.length < 2, onclick: () => { search.crit.splice(i, 1); render(); } }, "Retirer")));
  });
  form.append(h("div", { class: "toolbar" },
    h("button", { type: "button", class: "secondary", onclick: () => { search.crit.push({ col: cols[1], op: "contient", val: "" }); render(); } }, "+ Critère"),
    h("button", { type: "button", class: "button", onclick: go }, "Rechercher"),
    h("button", { type: "button", class: "secondary", onclick: () => { const n = prompt("Nom de la recherche :"); if (n) { saved.push({ n, s: JSON.parse(JSON.stringify(search)) }); localStorage.setItem("savedSearches", JSON.stringify(saved)); render(); } } }, "Enregistrer la recherche"),
    saved.length ? h("select", { "aria-label": "Recherches enregistrées", onchange: (e) => { if (e.target.value !== "") { Object.assign(search, JSON.parse(JSON.stringify(saved[+e.target.value].s)), { run: true }); render(); } } }, h("option", { value: "" }, "Recherches enregistrées…"), saved.map((s, i) => h("option", { value: i }, s.n))) : null,
    saved.length ? h("button", { type: "button", class: "secondary small", onclick: () => { if (confirm("Effacer les recherches enregistrées ?")) { localStorage.removeItem("savedSearches"); render(); } } }, "Effacer les recherches") : null));
  const page = h("div", {}, panel("Recherche avancée", "CRITÈRES MULTIPLES, TRANSVERSALE", form));
  if (search.run) {
    const preds = search.crit.map(critPred);
    const pred = (r) => search.names.includes(r.c) && (search.mode === "ET" ? preds.every((p) => p(r)) : preds.some((p) => p(r)));
    page.append(panel("Résultats", "RÉSULTATS", table("search", NAMES, pred, "recherche")));
  }
  return page;
}

// ----- gestion -----
let gestionCol = "Hors Maiden";
function pageGestion() {
  const dups = duplicateGroups().filter((g) => g[0].c === gestionCol);
  return h("div", {},
    panel("Gestion des collections", "AJOUT, MODIFICATION, SUPPRESSION",
      h("p", { class: "hint" }, "Les modifications sont enregistrées dans la base locale ; le classeur original reste intact et téléchargeable. Double-clic sur une ligne pour la consulter, la modifier ou la supprimer."),
      h("div", { class: "toolbar" },
        h("select", { "aria-label": "Collection", onchange: (e) => { gestionCol = e.target.value; render(); } }, NAMES.map((n) => h("option", { selected: n === gestionCol }, n))),
        h("button", { type: "button", class: "button", onclick: () => editDialog(null, gestionCol) }, "+ Ajouter un article")),
      table("gestion:" + gestionCol, [gestionCol], null, gestionCol)),
    panel("Doublons potentiels", "CONTRÔLE", h("p", {}, `${dups.length} groupe(s) dans ${gestionCol}. Pour supprimer un doublon, sélectionnez-le puis « Supprimer la sélection ».`),
      h("button", { type: "button", class: "secondary", onclick: () => { const ids = new Set(dups.flat().map((r) => r.id)); openDrill("Doublons potentiels — " + gestionCol, (r) => ids.has(r.id)); } }, "Afficher ces doublons")));
}

// ----- authentification -----
const hexToBytes = (hex) => new Uint8Array(hex.match(/../g).map((b) => parseInt(b, 16)));

async function checkStaticPassword(password) {
  const { salt, hash, iterations } = state.auth;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations }, key, 256));
  const expected = hexToBytes(hash);
  let diff = bits.length ^ expected.length;
  bits.forEach((b, i) => { diff |= b ^ expected[i]; });
  return diff === 0;
}

async function login(password) {
  if (state.static) {
    if (!(await checkStaticPassword(password))) throw new Error("Mot de passe incorrect.");
    sessionStorage.setItem("adminUnlocked", state.version);
  } else {
    const res = await fetch("api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
  }
  state.admin = true;
}

async function logout() {
  if (state.static) sessionStorage.removeItem("adminUnlocked");
  else await fetch("api/logout", { method: "POST" });
  state.admin = false;
  location.hash = "#/accueil";
  render();
}

function expireSession() {
  state.admin = false;
  setStatus("Session expirée : reconnectez-vous.", true);
  render();
}

function loginView() {
  if (state.static && !state.auth) {
    return panel("Accès restreint", "AUTHENTIFICATION", h("p", {}, "Cette section est désactivée sur le site public : aucun mot de passe administrateur n'a été configuré lors de la publication."));
  }
  const input = h("input", { type: "password", autocomplete: "current-password", required: true, "aria-label": "Mot de passe" });
  const error = h("p", { class: "hint", role: "alert" });
  const form = h("form", { class: "toolbar", onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = "";
    try {
      await login(input.value);
      render();
    } catch (err) {
      error.textContent = err.message;
      input.select();
    }
  } }, input, h("button", { type: "submit", class: "button" }, "Se connecter"));
  return panel("Accès restreint", "AUTHENTIFICATION",
    h("p", {}, "Cette section est réservée à l'administrateur. Saisissez le mot de passe pour continuer."), form, error);
}

// ----- administration -----
async function importFile(file) {
  if (!file) return;
  if (!confirm("Remplacer toutes les données actuelles (y compris vos modifications) par ce classeur ?")) return;
  setStatus("Import en cours…");
  try {
    const res = await fetch("api/import", { method: "POST", headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }, body: file });
    const body = await res.json();
    if (res.status === 401) return expireSession();
    if (!res.ok) throw new Error(body.error);
    await boot();
    setStatus("Import terminé.");
  } catch (e) {
    setStatus("Import impossible : " + e.message, true);
  }
}

function pageAdmin() {
  const file = h("input", { type: "file", accept: ".xlsx", hidden: true, onchange: (e) => importFile(e.target.files[0]) });
  return h("div", {},
    panel("Données", "ADMINISTRATION",
      h("p", {}, `Source : ${state.importedAt || "aucune"}. ${nf(state.rows.length)} articles en base.`),
      h("div", { class: "toolbar" },
        h("button", { type: "button", class: "secondary", onclick: logout }, "⎋ Se déconnecter"),
        h("button", { type: "button", class: "button", onclick: refreshFromWorkbook }, "↻ Mettre à jour depuis cds2014-3.xlsx"),
        state.static ? null : h("button", { type: "button", class: "secondary", onclick: () => file.click() }, "Importer un autre fichier XLSX"), file,
        h("a", { class: "secondary button-link", href: state.static ? "cds2014-3.xlsx" : "api/source", download: state.static ? "cds2014-3.xlsx" : "classeur-original.xlsx" }, "↓ Classeur original"),
        h("button", { type: "button", class: "secondary", onclick: () => download("collection-sauvegarde.json", JSON.stringify(serialize(), null, 1), "application/json") }, "↓ Sauvegarde JSON"),
        localStorage.getItem("editsBackup") ? h("button", { type: "button", class: "secondary", onclick: () => download("anciennes-modifications.json", localStorage.getItem("editsBackup"), "application/json") }, "↓ Anciennes modifications locales") : null,
        h("button", { type: "button", class: "secondary", onclick: () => exportCsv("toutes-collections.csv", ["Collection", ...allColumns()], getRows()) }, "↓ Export CSV complet")),
      h("p", { class: "hint" }, state.static
        ? "Site en ligne : pour publier de nouvelles données, remplacez cds2014-3.xlsx dans le dépôt GitHub ; le site se régénère automatiquement. Ici, vos modifications sont stockées uniquement dans ce navigateur."
        : "« Mettre à jour » relit cds2014-3.xlsx situé à côté de l'application (remplacez le fichier puis cliquez). Vous pouvez aussi importer un autre fichier."),
      h("p", { class: "hint" }, "Procédure Google Sheets : Fichier → Télécharger → Microsoft Excel (.xlsx), puis importez le fichier ici. Aucun identifiant Google n'est demandé ni transmis.")),
    panel("Préférences", "AFFICHAGE", h("div", { class: "toolbar" },
      h("button", { type: "button", class: "secondary", onclick: () => { for (const k of Object.keys(localStorage)) if (k.startsWith("prefs:")) localStorage.removeItem(k); state.tables = {}; setStatus("Préférences d'affichage réinitialisées."); } }, "Réinitialiser les préférences des tableaux"))),
    quality(),
    panel("Structure du classeur", "ANALYSE", NAMES.map((n) => h("details", {}, h("summary", {}, `${n} — ${getRows([n]).length} articles`), h("p", {}, state.cols[n].join(" · "))))));
}

// ---------- routeur ----------
function render() {
  const route = (location.hash.replace(/^#\//, "") || "accueil").split("?")[0];
  const entry = ROUTES.find((r) => r[0] === route);
  $("page-title").textContent = route === "liste" ? "Liste détaillée" : entry ? entry[1] : "Accueil";
  for (const a of document.querySelectorAll("#navigation a")) a.classList.toggle("active", a.getAttribute("href") === "#/" + route);
  const view = $("view");
  if (PROTECTED.has(route) && !state.admin) {
    view.replaceChildren(loginView());
    return;
  }
  if (!state.rows.length && route !== "administration") {
    view.replaceChildren(h("div", { class: "empty" }, "Aucune donnée. Importez votre fichier Excel depuis ", h("a", { href: "#/administration" }, "l'Administration"), "."));
    return;
  }
  const pages = { accueil: pageAccueil, toutes: pageToutes, liste: pageListe, statistiques: pageStats, recherche: pageSearch, gestion: pageGestion, administration: pageAdmin };
  view.replaceChildren(SLUG[route] ? pageCollection(SLUG[route]) : (pages[route] || pageAccueil)());
}

async function boot() {
  let payload = null;
  try {
    const res = await fetch("api/collections");
    if (res.ok && (res.headers.get("content-type") || "").includes("json")) payload = await res.json();
  } catch { /* pas de serveur local : site statique */ }
  state.static = !payload;
  state.admin = false;
  state.auth = null;
  if (!state.static) {
    try { state.admin = (await (await fetch("api/session")).json()).admin; } catch { /* non authentifié */ }
  }
  if (state.static) {
    const res = await fetch("data.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("data.json introuvable");
    payload = await res.json();
    state.version = payload.version;
    state.auth = payload.auth || null;
    state.admin = !!state.auth && sessionStorage.getItem("adminUnlocked") === payload.version;
    const edits = JSON.parse(localStorage.getItem("edits") || "null");
    if (edits && edits.version === payload.version) payload = { ...payload, collections: edits.collections };
    else if (edits) {
      localStorage.setItem("editsBackup", JSON.stringify(edits));
      localStorage.removeItem("edits");
      setStatus("Le classeur a été mis à jour : vos modifications locales précédentes ont été conservées dans une sauvegarde du navigateur (Administration → sauvegarde).");
    }
  }
  loadData(payload);
  render();
}

async function refreshFromWorkbook() {
  if (!confirm("Mettre à jour toutes les données depuis cds2014-3.xlsx ? Vos modifications faites dans l'application seront remplacées.")) return;
  setStatus("Mise à jour en cours…");
  try {
    if (state.static) {
      localStorage.removeItem("edits");
      await boot();
      setStatus("Données rechargées depuis la dernière version publiée du classeur.");
      return;
    }
    const res = await fetch("api/refresh", { method: "POST" });
    const body = await res.json();
    if (res.status === 401) return expireSession();
    if (!res.ok) throw new Error(body.error);
    await boot();
    setStatus("Données mises à jour : " + Object.entries(body.counts).map(([n, c]) => `${n} ${c}`).join(", ") + ".");
  } catch (e) {
    setStatus("Mise à jour impossible : " + e.message, true);
  }
}

function init() {
  const nav = $("navigation");
  for (const [slug, label, icon] of ROUTES) nav.append(h("a", { href: "#/" + slug, class: "nav-item", title: label }, h("span", { class: "icon", "aria-hidden": "true" }, icon), h("span", { class: "label" }, label)));
  document.body.classList.toggle("light", localStorage.getItem("theme") === "light");
  document.body.classList.toggle("collapsed", localStorage.getItem("collapsed") === "1");
  $("theme").addEventListener("click", () => { document.body.classList.toggle("light"); localStorage.setItem("theme", document.body.classList.contains("light") ? "light" : "dark"); });
  $("toggle-menu").addEventListener("click", () => { document.body.classList.toggle("collapsed"); localStorage.setItem("collapsed", document.body.classList.contains("collapsed") ? "1" : "0"); });
  window.addEventListener("hashchange", () => { window.scrollTo(0, 0); render(); });
  boot().catch((e) => setStatus("Chargement impossible : " + e.message, true));
}

document.addEventListener("DOMContentLoaded", init);
