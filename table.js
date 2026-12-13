"use strict";

function fold(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

const NUMERIC = new Set(["Année", "Nb", "Prix", "Tag prix"]);
const isNumeric = (col) => NUMERIC.has(col);

function compareValues(a, b, col) {
  if (isNumeric(col)) {
    const x = parseFloat(String(a).replace(",", ".")), y = parseFloat(String(b).replace(",", "."));
    const nx = Number.isNaN(x), ny = Number.isNaN(y);
    if (nx || ny) return nx === ny ? 0 : nx ? 1 : -1;
    return x - y;
  }
  return fold(a).localeCompare(fold(b), "fr", { numeric: true });
}

// Filtre de colonne : "texte", ">1990", "<=2000", "1980..1989", "=CD", "vide"
function matchesColumn(value, filter, col) {
  const f = filter.trim();
  if (!f) return true;
  if (fold(f) === "vide") return String(value).trim() === "";
  if (fold(f) === "!vide") return String(value).trim() !== "";
  const range = f.match(/^(-?\d+(?:[.,]\d+)?)\.\.(-?\d+(?:[.,]\d+)?)$/);
  const op = f.match(/^(>=|<=|>|<|=)\s*(.+)$/);
  const num = parseFloat(String(value).replace(",", "."));
  if (range && !Number.isNaN(num)) return num >= parseFloat(range[1].replace(",", ".")) && num <= parseFloat(range[2].replace(",", "."));
  if (op) {
    const target = op[2].trim();
    if (op[1] === "=") return fold(value) === fold(target);
    const t = parseFloat(target.replace(",", "."));
    if (Number.isNaN(num) || Number.isNaN(t)) return false;
    return { ">": num > t, "<": num < t, ">=": num >= t, "<=": num <= t }[op[1]];
  }
  return fold(value).includes(fold(f));
}

function csvCell(value) {
  let s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = h("a", { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportCsv(name, columns, rows) {
  const lines = [columns.map(csvCell).join(";")];
  for (const r of rows) lines.push(columns.map((c) => csvCell(r.v[c])).join(";"));
  download(name, "\ufeff" + lines.join("\r\n"), "text/csv;charset=utf-8");
}

function hue(text) {
  let n = 0;
  for (const ch of text) n = (n * 31 + ch.codePointAt(0)) % 360;
  return n;
}

class DataTable {
  /**
   * opts : { key, columns[], getRows(), actions: {open(row), edit(row), remove(rows)}, title }
   */
  constructor(opts) {
    this.opts = opts;
    const saved = JSON.parse(localStorage.getItem("prefs:" + opts.key) || "{}");
    const valid = (c) => opts.columns.includes(c);
    this.order = (saved.order || []).filter(valid);
    for (const c of opts.columns) if (!this.order.includes(c)) this.order.push(c);
    this.hidden = new Set((saved.hidden || []).filter(valid));
    this.widths = saved.widths || {};
    this.frozen = saved.frozen ?? 0;
    this.pageSize = saved.pageSize || 50;
    this.mode = saved.mode || "table";
    this.groupBy = (saved.groupBy || []).filter(valid);
    this.sort = (saved.sort || []).filter((s) => valid(s.col));
    this.filters = {};
    this.search = "";
    this.searchCol = "";
    this.page = 1;
    this.selected = new Set();
    this.extra = null; // prédicat additionnel (recherche avancée / exploration)
    this.root = h("div", { class: "dt" });
  }

  savePrefs() {
    const { order, hidden, widths, frozen, pageSize, mode, groupBy, sort } = this;
    localStorage.setItem("prefs:" + this.opts.key, JSON.stringify({ order, hidden: [...hidden], widths, frozen, pageSize, mode, groupBy, sort }));
  }

  folded(row) {
    if (!row._all) row._all = fold(Object.values(row.v).join(" | "));
    return row._all;
  }

  rows() {
    let rows = this.opts.getRows();
    if (this.extra) rows = rows.filter(this.extra);
    const q = fold(this.search).trim();
    if (q) {
      rows = rows.filter((r) => (this.searchCol ? fold(r.v[this.searchCol]).includes(q) : this.folded(r).includes(q)));
    }
    for (const [col, f] of Object.entries(this.filters)) if (f.trim()) rows = rows.filter((r) => matchesColumn(r.v[col] ?? "", f, col));
    const keys = [...this.groupBy.map((c) => ({ col: c, dir: 1 })), ...this.sort.filter((s) => !this.groupBy.includes(s.col)).map((s) => ({ col: s.col, dir: s.dir }))];
    if (keys.length) {
      rows = [...rows].sort((a, b) => {
        for (const { col, dir } of keys) {
          const r = compareValues(a.v[col] ?? "", b.v[col] ?? "", col);
          if (r) return r * dir;
        }
        return 0;
      });
    }
    return rows;
  }

  visibleColumns() {
    return this.order.filter((c) => !this.hidden.has(c));
  }

  width(col) { return this.widths[col] || (col === "Titre" || col === "Commentaire" || col === "Tee-shirt" ? 260 : 140); }

  refresh() {
    const rows = this.rows();
    this.filtered = rows;
    const pages = Math.max(1, Math.ceil(rows.length / this.pageSize));
    this.page = Math.min(this.page, pages);
    this.root.replaceChildren(this.toolbar(rows), this.mode === "gallery" ? this.gallery(rows) : this.table(rows), this.pagination(rows, pages));
  }

  toolbar(rows) {
    const cols = this.opts.columns;
    const search = h("input", { type: "search", placeholder: "Rechercher…", value: this.search, "aria-label": "Recherche textuelle" });
    let timer;
    search.addEventListener("input", () => { this.search = search.value; clearTimeout(timer); timer = setTimeout(() => { this.page = 1; this.refreshKeepFocus("search"); }, 200); });
    search.dataset.focus = "search";
    const scope = h("select", { "aria-label": "Colonne de recherche", onchange: (e) => { this.searchCol = e.target.value; this.page = 1; this.refresh(); } },
      h("option", { value: "" }, "Toutes les colonnes"), cols.map((c) => h("option", { value: c, selected: c === this.searchCol }, c)));
    const modes = h("div", { class: "seg", role: "group", "aria-label": "Mode d'affichage" },
      [["table", "Tableau"], ["gallery", "Galerie"]].map(([m, l]) => h("button", { type: "button", class: m === this.mode ? "on" : "", onclick: () => { this.mode = m; this.page = 1; this.savePrefs(); this.refresh(); } }, l)));
    const colMenu = h("details", { class: "menu" }, h("summary", {}, "Colonnes"),
      h("div", { class: "menu-body" },
        this.order.map((c) => h("label", {}, h("input", { type: "checkbox", checked: !this.hidden.has(c), onchange: (e) => { e.target.checked ? this.hidden.delete(c) : this.hidden.add(c); this.savePrefs(); this.refresh(); } }), " " + c)),
        h("button", { type: "button", class: "secondary small", onclick: () => { this.order = [...cols]; this.hidden.clear(); this.widths = {}; this.savePrefs(); this.refresh(); } }, "Réinitialiser")));
    const freeze = h("select", { "aria-label": "Figer des colonnes", onchange: (e) => { this.frozen = +e.target.value; this.savePrefs(); this.refresh(); } },
      [0, 1, 2, 3].map((n) => h("option", { value: n, selected: n === this.frozen }, n ? `Figer ${n} colonne${n > 1 ? "s" : ""}` : "Aucune colonne figée")));
    const group = h("select", { "aria-label": "Regrouper par", onchange: (e) => { this.groupBy = e.target.value ? [e.target.value] : []; this.page = 1; this.savePrefs(); this.refresh(); } },
      h("option", { value: "" }, "Sans regroupement"), cols.map((c) => h("option", { value: c, selected: this.groupBy[0] === c }, "Regrouper : " + c)));
    const group2 = this.groupBy.length ? h("select", { "aria-label": "Second regroupement", onchange: (e) => { this.groupBy = [this.groupBy[0], ...(e.target.value ? [e.target.value] : [])]; this.savePrefs(); this.refresh(); } },
      h("option", { value: "" }, "Puis par…"), cols.filter((c) => c !== this.groupBy[0]).map((c) => h("option", { value: c, selected: this.groupBy[1] === c }, c))) : null;
    const size = h("select", { "aria-label": "Articles par page", onchange: (e) => { this.pageSize = +e.target.value; this.page = 1; this.savePrefs(); this.refresh(); } },
      [25, 50, 100, 250].map((n) => h("option", { value: n, selected: n === this.pageSize }, `${n} par page`)));
    const clear = h("button", { type: "button", class: "secondary small", onclick: () => { this.filters = {}; this.search = ""; this.searchCol = ""; this.sort = []; this.extra = null; this.page = 1; this.savePrefs(); this.refresh(); } }, "Effacer filtres");
    const exp = h("button", { type: "button", class: "secondary small", onclick: () => exportCsv((this.opts.title || "collection") + ".csv", this.visibleColumns(), this.filtered) }, "↓ CSV");
    const bar = h("div", { class: "toolbar" }, search, scope, modes, colMenu, freeze, group, group2, size, clear, exp);
    if (this.opts.actions?.remove) {
      bar.append(h("button", { type: "button", class: "secondary small danger", disabled: !this.selected.size, onclick: () => this.opts.actions.remove([...this.selected]) }, `Supprimer la sélection (${this.selected.size})`));
    }
    return bar;
  }

  refreshKeepFocus(name) {
    const pos = this.root.querySelector(`[data-focus="${name}"]`)?.selectionStart;
    this.refresh();
    const el = this.root.querySelector(`[data-focus="${name}"]`);
    if (el) { el.focus(); if (pos != null) try { el.setSelectionRange(pos, pos); } catch { /* type=search */ } }
  }

  stickyLeft(index) {
    let left = this.opts.actions?.remove ? 36 : 0;
    const cols = this.visibleColumns();
    for (let i = 0; i < index; i++) left += this.width(cols[i]);
    return left;
  }

  table(rows) {
    const cols = this.visibleColumns();
    const selectable = !!this.opts.actions?.remove;
    const start = (this.page - 1) * this.pageSize;
    const pageRows = rows.slice(start, start + this.pageSize);
    const total = cols.reduce((s, c) => s + this.width(c), selectable ? 36 : 0);
    const table = h("table", { class: "grid" });
    table.style.width = total + "px";

    const all = h("input", { type: "checkbox", "aria-label": "Sélectionner la page", checked: pageRows.length && pageRows.every((r) => this.selected.has(r.id)), onchange: (e) => { for (const r of pageRows) e.target.checked ? this.selected.add(r.id) : this.selected.delete(r.id); this.refresh(); } });
    const head = h("tr", {}, selectable ? h("th", { class: "sel" }, all) : null);
    const filt = h("tr", { class: "filters" }, selectable ? h("th", { class: "sel" }) : null);
    cols.forEach((col, i) => {
      const sortIdx = this.sort.findIndex((s) => s.col === col);
      const arrow = sortIdx < 0 ? "" : (this.sort[sortIdx].dir > 0 ? " ▲" : " ▼") + (this.sort.length > 1 ? sortIdx + 1 : "");
      const th = h("th", { draggable: "true", "aria-sort": sortIdx < 0 ? "none" : this.sort[sortIdx].dir > 0 ? "ascending" : "descending", title: "Clic : trier · Maj+clic : tri multiple · Glisser : déplacer" },
        h("span", { class: "th-label" }, col + arrow));
      th.style.width = th.style.minWidth = this.width(col) + "px";
      if (i < this.frozen) { th.classList.add("frozen"); th.style.left = this.stickyLeft(i) + "px"; }
      th.addEventListener("click", (e) => {
        if (e.target.classList.contains("resizer")) return;
        const cur = this.sort.find((s) => s.col === col);
        if (e.shiftKey) { if (cur) cur.dir *= -1; else this.sort.push({ col, dir: 1 }); }
        else this.sort = cur && this.sort.length === 1 ? (cur.dir > 0 ? [{ col, dir: -1 }] : []) : [{ col, dir: 1 }];
        this.savePrefs();
        this.refresh();
      });
      th.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", col); });
      th.addEventListener("dragover", (e) => e.preventDefault());
      th.addEventListener("drop", (e) => {
        e.preventDefault();
        const from = e.dataTransfer.getData("text/plain");
        if (!from || from === col) return;
        this.order.splice(this.order.indexOf(from), 1);
        this.order.splice(this.order.indexOf(col), 0, from);
        this.savePrefs();
        this.refresh();
      });
      const grip = h("span", { class: "resizer", role: "separator", "aria-label": "Redimensionner" });
      grip.addEventListener("pointerdown", (e) => {
        e.preventDefault(); e.stopPropagation();
        const x0 = e.clientX, w0 = this.width(col);
        grip.setPointerCapture(e.pointerId);
        const move = (ev) => { this.widths[col] = Math.max(60, w0 + ev.clientX - x0); th.style.width = th.style.minWidth = this.widths[col] + "px"; };
        const up = () => { grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); this.savePrefs(); this.refresh(); };
        grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up);
      });
      grip.addEventListener("click", (e) => e.stopPropagation());
      th.appendChild(grip);
      head.appendChild(th);

      const fth = h("th", { class: i < this.frozen ? "frozen" : "" });
      if (i < this.frozen) fth.style.left = this.stickyLeft(i) + "px";
      const input = h("input", { type: "text", class: "colfilter", placeholder: "filtre", "aria-label": "Filtre " + col, value: this.filters[col] || "", "data-focus": "f:" + col });
      let timer;
      input.addEventListener("input", () => { this.filters[col] = input.value; clearTimeout(timer); timer = setTimeout(() => { this.page = 1; this.refreshKeepFocus("f:" + col); }, 250); });
      fth.appendChild(input);
      filt.appendChild(fth);
    });

    const body = h("tbody");
    const groupTotals = this.groupBy.length ? this.groupTotals(rows) : null;
    let lastKey = null;
    pageRows.forEach((row) => {
      if (groupTotals) {
        const key = this.groupBy.map((c) => row.v[c] || "(vide)").join(" › ");
        if (key !== lastKey) {
          lastKey = key;
          const t = groupTotals.get(key);
          const gh = h("tr", { class: "group" }, h("td", { colspan: cols.length + (selectable ? 1 : 0) }, `${key} — ${t.count} article${t.count > 1 ? "s" : ""} · ${t.nb} exemplaires${t.prix ? " · " + t.prix.toLocaleString("fr-FR") + " € (somme des prix)" : ""}`));
          body.appendChild(gh);
        }
      }
      const tr = h("tr", { class: this.selected.has(row.id) ? "selected" : "" });
      if (selectable) tr.appendChild(h("td", { class: "sel" }, h("input", { type: "checkbox", "aria-label": "Sélectionner", checked: this.selected.has(row.id), onchange: (e) => { e.target.checked ? this.selected.add(row.id) : this.selected.delete(row.id); tr.classList.toggle("selected", e.target.checked); this.updateSelCount(); } })));
      cols.forEach((col, i) => {
        const td = h("td", { class: (isNumeric(col) ? "num " : "") + (i < this.frozen ? "frozen" : "") , title: row.v[col] ?? "" }, row.v[col] ?? "");
        if (i < this.frozen) td.style.left = this.stickyLeft(i) + "px";
        tr.appendChild(td);
      });
      tr.addEventListener("dblclick", () => this.opts.actions?.open?.(row));
      body.appendChild(tr);
    });
    if (!pageRows.length) body.appendChild(h("tr", {}, h("td", { colspan: cols.length + 1, class: "empty-row" }, "Aucun article ne correspond.")));
    table.append(h("thead", {}, head, filt), body);
    return h("div", { class: "table-wrap" }, table);
  }

  updateSelCount() {
    const b = this.root.querySelector(".danger");
    if (b) { b.disabled = !this.selected.size; b.textContent = `Supprimer la sélection (${this.selected.size})`; }
  }

  groupTotals(rows) {
    const map = new Map();
    for (const r of rows) {
      const key = this.groupBy.map((c) => r.v[c] || "(vide)").join(" › ");
      const t = map.get(key) || { count: 0, nb: 0, prix: 0 };
      t.count++;
      t.nb += parseFloat(r.v.Nb) || (r.v.Nb === undefined ? 0 : 0);
      t.prix += parseFloat(String(r.v.Prix || "").replace(",", ".")) || 0;
      map.set(key, t);
    }
    return map;
  }

  gallery(rows) {
    const start = (this.page - 1) * this.pageSize;
    const grid = h("div", { class: "gallery" });
    for (const row of rows.slice(start, start + this.pageSize)) {
      const v = row.v;
      const artist = v.Artiste || v.Bloc || row.c;
      const title = v.Titre || v["Tee-shirt"] || "";
      const cover = h("div", { class: "cover", "aria-hidden": "true" }, h("span", {}, (artist.match(/[\p{L}\p{N}]/gu) || ["♫"]).slice(0, 2).join("").toUpperCase()));
      cover.style.setProperty("--h", hue(artist));
      const card = h("article", { class: "card", tabindex: "0" }, cover,
        h("div", { class: "card-body" },
          h("strong", {}, title || "(sans titre)"), h("span", { class: "muted" }, artist),
          h("div", { class: "tags" }, [v["Année"], v.Support, v.Pays, row.c].filter(Boolean).map((t) => h("em", {}, t)))));
      const open = () => this.opts.actions?.open?.(row);
      card.addEventListener("click", open);
      card.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
      grid.appendChild(card);
    }
    if (!rows.length) grid.appendChild(h("p", { class: "empty" }, "Aucun article ne correspond."));
    return grid;
  }

  pagination(rows, pages) {
    const go = (p) => { this.page = Math.min(pages, Math.max(1, p)); this.refresh(); this.root.scrollIntoView({ block: "start" }); };
    return h("div", { class: "pagination" },
      h("span", {}, `${rows.length.toLocaleString("fr-FR")} résultat${rows.length > 1 ? "s" : ""} sur ${this.opts.getRows().length.toLocaleString("fr-FR")} articles`),
      h("div", {},
        h("button", { type: "button", class: "secondary", disabled: this.page <= 1, onclick: () => go(1) }, "«"),
        h("button", { type: "button", class: "secondary", disabled: this.page <= 1, onclick: () => go(this.page - 1) }, "← Précédent"),
        h("span", { class: "pageinfo" }, `Page ${this.page} / ${pages}`),
        h("button", { type: "button", class: "secondary", disabled: this.page >= pages, onclick: () => go(this.page + 1) }, "Suivant →"),
        h("button", { type: "button", class: "secondary", disabled: this.page >= pages, onclick: () => go(pages) }, "»")));
  }
}
