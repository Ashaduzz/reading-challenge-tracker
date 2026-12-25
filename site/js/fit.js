// Making words fit the space they are given.
//
// Archivo, the site's lettering, comes in every width from condensed to
// normal. So instead of cutting a long title short, the spines measure each
// title and set it as large and as wide as its book allows, on two lines when
// that reads better. The timeline measures titles too, to pack them in
// without any touching.

import { h } from "./dom.js";

const FACE = "Archivo";
const NARROW = 62; // the font's narrowest width, in percent
const WIDE = 92; // as wide as spine lettering gets

// Waits for the lettering, but never holds the page up for long.
export function fontsReady() {
  if (!document.fonts?.load) return Promise.resolve();
  const wait = new Promise((done) => setTimeout(done, 1500));
  return Promise.race([document.fonts.load(`650 16px ${FACE}`), wait]).catch(() => {});
}

// How wide each text is in the style of `cls`, measured in one go.
function measure(texts, cls) {
  const unique = [...new Set(texts)];
  const spans = unique.map((text) => h("span", { class: cls, text }));
  const probe = h("div", { class: "probe", "aria-hidden": "true" }, spans);
  document.body.append(probe);
  const widths = new Map(unique.map((text, i) => [text, spans[i].getBoundingClientRect().width]));
  probe.remove();
  return widths;
}

// Every way to set a title: on one line, or broken in two at a space.
export function lineBreaks(title) {
  const words = title.split(/\s+/).filter(Boolean);
  const ways = [[words.join(" ")]];
  for (let i = 1; i < words.length; i += 1) ways.push([words.slice(0, i).join(" "), words.slice(i).join(" ")]);
  return ways;
}

// The best setting for a title on a spine `length` long and `thick` across.
// narrow and wide give a line's length at 100px in the two widths.
export function chooseSetting(title, { length, thick, largest = 17, smallest = 8 }, narrow, wide) {
  let best = null;
  const consider = (lines) => {
    const longest = Math.max(...lines.map(narrow));
    const size = Math.min(largest, thick / (lines.length * 1.08), (length / longest) * 98);
    // A second line has to earn its place.
    if (!best || size > best.size * (lines.length > best.lines.length ? 1.12 : 1)) best = { lines, size };
  };
  for (const lines of lineBreaks(title)) consider(lines);
  // A very long title on a small book goes without its subtitle.
  if (best.size < smallest && title.includes(": ")) {
    best = null;
    for (const lines of lineBreaks(title.split(": ")[0])) consider(lines);
  }
  const size = Math.max(smallest, best.size);
  const room = (length / size) * 98;
  const share = Math.min(
    ...best.lines.map((line) => (wide(line) <= narrow(line) ? 1 : (room - narrow(line)) / (wide(line) - narrow(line))))
  );
  const width = NARROW + (WIDE - NARROW) * Math.min(1, Math.max(0, share * 0.95));
  return { lines: best.lines, size: Math.floor(size * 10) / 10, width: Math.floor(width) };
}

export function fitSpines(shelf) {
  const spines = [...shelf.querySelectorAll(".spine")].map((el) => {
    const title = el.querySelector(".spine-title");
    title.dataset.title ??= title.textContent;
    return { title, text: title.dataset.title, length: title.clientHeight, thick: el.clientWidth - 7 };
  });
  if (!spines.length) return;
  const lines = spines.flatMap((s) => [...lineBreaks(s.text), ...lineBreaks(s.text.split(": ")[0])].flat());
  const narrow = measure(lines, "probe-narrow");
  const wide = measure(lines, "probe-wide");
  for (const s of spines) {
    const set = chooseSetting(s.text, s, (t) => narrow.get(t), (t) => wide.get(t));
    s.title.replaceChildren(...set.lines.map((text) => h("span", { class: "spine-line", text })));
    s.title.style.setProperty("font-size", `${set.size}px`);
    s.title.style.setProperty("font-stretch", `${set.width}%`);
  }
}

// Which line of the timeline each bar goes on, and which side its title is.
// rows have from/to as shares of the year; labels are title widths in px.
export function packLanes(rows, labels, width, { gap = 6, between = 12, thinnest = 4 } = {}) {
  const lanes = [];
  return rows.map((row, i) => {
    const bar = Math.max(thinnest, (row.to - row.from) * width);
    const left = Math.min(row.from * width, width - bar);
    let label = labels[i];
    let side = "right";
    if (left + bar + gap + label > width) {
      const before = left - gap;
      const after = width - left - bar - gap;
      if (before >= label || before > after) side = "left";
      label = Math.min(label, Math.max(before, after, 0));
    }
    const start = side === "left" ? left - gap - label : left;
    const end = side === "left" ? left + bar : left + bar + gap + label;
    let lane = lanes.findIndex((taken) => taken.every(([a, b]) => end + between <= a || start >= b + between));
    if (lane < 0) lane = lanes.push([]) - 1;
    lanes[lane].push([start, end]);
    return { lane, side, start, bar, label };
  });
}

export function packTimeline(list, rows) {
  const width = list.clientWidth;
  if (!width) return;
  const items = [...list.children];
  const texts = items.map((li) => li.querySelector(".tl-title").textContent);
  const widths = measure(texts, "tl-title");
  const places = packLanes(rows, texts.map((t) => Math.ceil(widths.get(t)) + 1), width);
  places.forEach((p, i) => {
    const style = items[i].style;
    style.setProperty("--lane", p.lane);
    style.setProperty("--x", `${p.start}px`);
    style.setProperty("--bar", `${p.bar}px`);
    style.setProperty("--label", `${p.label}px`);
    items[i].classList.toggle("is-left", p.side === "left");
  });
  list.style.setProperty("--lanes", Math.max(...places.map((p) => p.lane)) + 1);
}
