"use strict";

// Graphiques SVG sans dépendance. Chaque élément porte data-label et appelle onPick(label).
const SVGNS = "http://www.w3.org/2000/svg";
const PALETTE = ["#e63946", "#f4a261", "#2a9d8f", "#4cc9f0", "#9b5de5", "#f15bb5", "#fee440", "#06d6a0", "#8d99ae", "#ff7b00"];

function svgEl(tag, attrs = {}, parent) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (parent) parent.appendChild(el);
  return el;
}

function clickable(el, label, onPick, title) {
  el.dataset.label = label;
  el.classList.add("pick");
  el.setAttribute("tabindex", "0");
  el.setAttribute("role", "button");
  svgEl("title", {}, el).textContent = title;
  el.addEventListener("click", () => onPick(label));
  el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(label); } });
}

// items : [{label, value}]
function donutChart(items, onPick) {
  const total = items.reduce((s, i) => s + i.value, 0) || 1;
  const wrap = document.createElement("div");
  wrap.className = "donut";
  const svg = svgEl("svg", { viewBox: "0 0 200 200", role: "img", "aria-label": "Répartition" }, wrap);
  let angle = -Math.PI / 2;
  items.forEach((item, idx) => {
    const frac = item.value / total;
    const color = PALETTE[idx % PALETTE.length];
    if (frac >= 0.9999) {
      const c = svgEl("circle", { cx: 100, cy: 100, r: 70, fill: "none", stroke: color, "stroke-width": 36 }, svg);
      clickable(c, item.label, onPick, `${item.label} : ${item.value}`);
      return;
    }
    const a2 = angle + frac * 2 * Math.PI;
    const p = (r, a) => `${100 + r * Math.cos(a)} ${100 + r * Math.sin(a)}`;
    const large = frac > 0.5 ? 1 : 0;
    const d = `M ${p(88, angle)} A 88 88 0 ${large} 1 ${p(88, a2)} L ${p(52, a2)} A 52 52 0 ${large} 0 ${p(52, angle)} Z`;
    const path = svgEl("path", { d, fill: color }, svg);
    clickable(path, item.label, onPick, `${item.label} : ${item.value} (${Math.round(frac * 100)} %)`);
    angle = a2;
  });
  const t = svgEl("text", { x: 100, y: 105, "text-anchor": "middle", class: "donut-total" }, svg);
  t.textContent = total.toLocaleString("fr-FR");
  const legend = document.createElement("ul");
  legend.className = "legend";
  items.forEach((item, idx) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "link";
    const dot = document.createElement("i");
    dot.className = "dot";
    dot.dataset.c = String(idx % PALETTE.length);
    b.append(dot, `${item.label} — ${item.value.toLocaleString("fr-FR")}`);
    b.addEventListener("click", () => onPick(item.label));
    li.appendChild(b);
    legend.appendChild(li);
  });
  const box = document.createElement("div");
  box.className = "donut-box";
  box.append(wrap, legend);
  return box;
}

// Barres horizontales (classements)
function barChart(items, onPick) {
  const max = Math.max(1, ...items.map((i) => i.value));
  const rowH = 26, labelW = 170, w = 640;
  const svg = svgEl("svg", { viewBox: `0 0 ${w} ${items.length * rowH + 4}`, class: "bars", role: "img", "aria-label": "Classement" });
  items.forEach((item, idx) => {
    const y = idx * rowH + 2;
    const g = svgEl("g", {}, svg);
    const label = svgEl("text", { x: labelW - 8, y: y + 16, "text-anchor": "end", class: "bar-label" }, g);
    label.textContent = item.label.length > 24 ? item.label.slice(0, 23) + "…" : item.label;
    const bw = Math.max(2, ((w - labelW - 60) * item.value) / max);
    svgEl("rect", { x: labelW, y: y + 2, width: bw, height: rowH - 8, rx: 3, fill: PALETTE[idx % PALETTE.length] }, g);
    const v = svgEl("text", { x: labelW + bw + 6, y: y + 16, class: "bar-value" }, g);
    v.textContent = item.value.toLocaleString("fr-FR");
    const hit = svgEl("rect", { x: 0, y, width: w, height: rowH, fill: "transparent" }, g);
    clickable(hit, item.label, onPick, `${item.label} : ${item.value}`);
  });
  return svg;
}

// Histogramme vertical (années, décennies)
function columnChart(items, onPick) {
  const w = Math.max(480, items.length * 22), h = 220, pad = 28;
  const max = Math.max(1, ...items.map((i) => i.value));
  const svg = svgEl("svg", { viewBox: `0 0 ${w} ${h + 34}`, class: "columns", role: "img", "aria-label": "Histogramme" });
  const bw = (w - 10) / Math.max(1, items.length);
  items.forEach((item, idx) => {
    const bh = ((h - pad) * item.value) / max;
    const x = 5 + idx * bw;
    const g = svgEl("g", {}, svg);
    svgEl("rect", { x: x + 2, y: h - bh, width: Math.max(2, bw - 4), height: bh, rx: 2, fill: "#e63946" }, g);
    if (bw > 28 || items.length < 14) {
      const t = svgEl("text", { x: x + bw / 2, y: h - bh - 4, "text-anchor": "middle", class: "bar-value" }, g);
      t.textContent = item.value;
    }
    const rotate = bw < 64;
    const lab = svgEl("text", { x: x + bw / 2, y: h + 14, "text-anchor": rotate ? "end" : "middle", class: "bar-label" }, g);
    if (rotate) lab.setAttribute("transform", `rotate(-60 ${x + bw / 2} ${h + 14})`);
    lab.textContent = item.label;
    const hit = svgEl("rect", { x, y: 0, width: bw, height: h + 4, fill: "transparent" }, g);
    clickable(hit, item.label, onPick, `${item.label} : ${item.value}`);
  });
  const scroll = document.createElement("div");
  scroll.className = "chart-scroll";
  scroll.appendChild(svg);
  return scroll;
}
