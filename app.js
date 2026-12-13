"use strict";

const names = ["Hors Maiden", "Iron Maiden", "Marillion", "Tee shirts"];
const $ = (id) => document.getElementById(id);
let collections = {};
let current = "Toutes";
let page = 1;
let sortKey = null;
let ascending = true;
let columns = [];
let rows = [];

function fold(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function button(text, action, className = "") {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = text;
  element.className = className;
  element.addEventListener("click", action);
  return element;
}

function selectCollection(name) {
  current = name;
  page = 1;
  sortKey = null;
  $("search").value = "";
  render();
}

function prepare() {
  columns = [];
  rows = [];
  const all = current === "Toutes";
  const included = all ? names : [current];
  if (all) columns.push({ key: "__collection", label: "Collection" });
  for (const name of included) {
    const data = collections[name];
    if (!data) continue;
    const occurrences = {};
    const keys = data.columns.map((label, index) => {
      const base = label || `Colonne ${index + 1} (sans titre)`;
      const identity = label || `\u0000${index}`;
      occurrences[identity] = (occurrences[identity] || 0) + 1;
      const key = JSON.stringify([identity, occurrences[identity]]);
      if (!columns.some((column) => column.key === key)) {
        columns.push({ key, label: occurrences[identity] > 1 ? `${base} (${occurrences[identity]})` : base });
      }
      return key;
    });
    for (const values of data.rows) {
      const row = { __collection: name };
      keys.forEach((key, index) => { row[key] = values[index] ?? ""; });
      rows.push(row);
    }
  }
}

function filteredRows() {
  const search = fold($("search").value.trim());
  const selected = $("column").value;
  const result = rows.filter((row) => !search || (selected
    ? fold(row[selected]).includes(search)
    : columns.some((column) => fold(row[column.key]).includes(search))));
  if (sortKey !== null) {
    result.sort((a, b) => String(a[sortKey] ?? "").localeCompare(String(b[sortKey] ?? ""), "fr", {
      numeric: true, sensitivity: "base"
    }) * (ascending ? 1 : -1));
  }
  return result;
}

function renderNavigation() {
  $("navigation").replaceChildren();
  for (const name of ["Toutes", ...names]) {
    const label = name === "Toutes" ? "Vue d’ensemble" : name === "Tee shirts" ? "Tee-shirts" : name;
    const item = button(label, () => selectCollection(name), name === current ? "nav-item active" : "nav-item");
    if (name === current) item.setAttribute("aria-current", "page");
    $("navigation").append(item);
  }
}

function renderMetrics() {
  $("metrics").replaceChildren();
  const total = names.reduce((sum, name) => sum + (collections[name]?.rows.length || 0), 0);
  for (const [name, count] of [["Toutes", total], ...names.map((n) => [n, collections[n]?.rows.length || 0])]) {
    const card = button("", () => selectCollection(name), "metric");
    const label = document.createElement("span");
    label.textContent = name === "Toutes" ? "TOUS LES ARTICLES" : name.toUpperCase();
    const number = document.createElement("strong");
    number.textContent = count.toLocaleString("fr-FR");
    const caption = document.createElement("small");
    caption.textContent = name === "Toutes" ? "articles recensés" : "articles dans la collection →";
    card.append(label, number, caption);
    $("metrics").append(card);
  }
}

function renderTable() {
  const result = filteredRows();
  const size = Number($("page-size").value);
  const pages = Math.max(1, Math.ceil(result.length / size));
  page = Math.min(page, pages);
  $("table-head").replaceChildren();
  $("table-body").replaceChildren();
  const headRow = document.createElement("tr");
  for (const column of columns) {
    const th = document.createElement("th");
    const label = column.label + (sortKey === column.key ? (ascending ? " ↑" : " ↓") : " ↕");
    th.append(button(label, () => {
      ascending = sortKey === column.key ? !ascending : true;
      sortKey = column.key;
      page = 1;
      renderTable();
    }, "sort"));
    headRow.append(th);
  }
  $("table-head").append(headRow);
  for (const row of result.slice((page - 1) * size, page * size)) {
    const tr = document.createElement("tr");
    for (const column of columns) {
      const td = document.createElement("td");
      td.textContent = row[column.key] ?? "";
      tr.append(td);
    }
    $("table-body").append(tr);
  }
  $("count").textContent = `${result.length.toLocaleString("fr-FR")} résultat(s) sur ${rows.length.toLocaleString("fr-FR")} article(s)`;
  $("page").textContent = ` ${page} / ${pages} `;
  $("previous").disabled = page === 1;
  $("next").disabled = page === pages;
  $("empty").hidden = Object.keys(collections).length > 0;
}

function render() {
  prepare();
  renderNavigation();
  renderMetrics();
  $("page-title").textContent = current === "Toutes" ? "Vue d’ensemble" : current;
  $("table-title").textContent = current === "Toutes" ? "Tous les articles" : current;
  $("column").replaceChildren(new Option("Toutes les colonnes", ""));
  for (const column of columns) $("column").add(new Option(column.label, column.key));
  renderTable();
}

function csvCell(value) {
  let text = String(value ?? "");
  // Empêche les tableurs d'exécuter une cellule comme formule à l'ouverture.
  if (/^[\s]*[=+\-@]/.test(text)) text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
}

$("import-button").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  if (Object.keys(collections).length && !confirm("Remplacer l’import actuel ? Téléchargez d’abord le classeur source si vous souhaitez le conserver.")) {
    event.target.value = "";
    return;
  }
  $("message").textContent = "Importation en cours…";
  try {
    const response = await fetch("/api/import", {
      method: "POST",
      headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
      body: file
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    await load();
    $("message").textContent = "Import terminé : " + Object.entries(result.counts).map(([name, count]) => `${name} : ${count}`).join(" · ");
  } catch (error) {
    $("message").textContent = `Import impossible : ${error.message}`;
  } finally {
    event.target.value = "";
  }
});

$("search").addEventListener("input", () => { page = 1; renderTable(); });
$("column").addEventListener("change", () => { page = 1; renderTable(); });
$("page-size").addEventListener("change", () => { page = 1; renderTable(); });
$("previous").addEventListener("click", () => { page--; renderTable(); });
$("next").addEventListener("click", () => { page++; renderTable(); });
$("theme").addEventListener("click", () => {
  document.body.classList.toggle("light");
  localStorage.setItem("theme", document.body.classList.contains("light") ? "light" : "dark");
});
$("export").addEventListener("click", () => {
  const lines = [columns.map((column) => csvCell(column.label)).join(";")];
  for (const row of filteredRows()) lines.push(columns.map((column) => csvCell(row[column.key])).join(";"));
  const url = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "collection.csv";
  link.click();
  URL.revokeObjectURL(url);
});

async function load() {
  const response = await fetch("/api/collections");
  if (!response.ok) throw new Error("Impossible de charger la collection.");
  const data = await response.json();
  collections = data.collections;
  $("import-date").replaceChildren();
  if (data.importedAt) {
    $("import-date").append(document.createTextNode(`Dernier import : ${data.importedAt} UTC · `));
    const source = document.createElement("a");
    source.href = "/api/source";
    source.download = "classeur-source.xlsx";
    source.textContent = "Télécharger le classeur source";
    $("import-date").append(source);
  }
  render();
}

if (localStorage.getItem("theme") === "light") document.body.classList.add("light");
load().catch((error) => { $("message").textContent = error.message; });
