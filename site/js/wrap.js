// The year's wrap-up: a few story-sized pictures of what was read, drawn on
// canvases in the site's own colours so they can be shared or saved as PNGs.
// They are drawn here, from the same data as the page; nothing is sent
// anywhere unless the reader shares a picture themselves.

import { $, clear, h } from "./dom.js";
import { formatDay, monthName, number, plural, ratingText, wrapUp } from "./books.js";

// Instagram and WhatsApp stories are 9:16. Their own buttons cover about
// 200px at the top and bottom, so nothing that matters goes there.
const W = 1080;
const H = 1920;
const EDGE = 80;
const INNER = W - 2 * EDGE;
const SANS = '"Archivo", system-ui, sans-serif';
const SERIF = '"Literata", Georgia, serif';

// ------------------------------------------------------------ drawing

function font(ctx, size, { weight = 400, serif = false, narrow = false } = {}) {
  ctx.font = `${weight} ${size}px ${serif ? SERIF : SANS}`;
  if ("fontStretch" in ctx) ctx.fontStretch = narrow ? "condensed" : "normal";
}

// One line, made smaller until it fits.
function line(ctx, text, x, y, size, { max = INNER, ...style } = {}) {
  let s = size;
  font(ctx, s, style);
  while (ctx.measureText(text).width > max && s > 16) {
    s -= 2;
    font(ctx, s, style);
  }
  ctx.fillText(text, x, y);
  return s;
}

// The text cut short with an ellipsis if it is wider than `max`.
function clip(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function wrapWords(ctx, text, max, most) {
  const lines = [""];
  for (const word of text.split(/\s+/)) {
    const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (!lines.at(-1) || ctx.measureText(next).width <= max) lines[lines.length - 1] = next;
    else lines.push(word);
  }
  if (lines.length > most) lines.splice(most - 1, Infinity, lines.slice(most - 1).join(" "));
  return lines.map((l) => clip(ctx, l, max));
}

// A cover standing on the bottom of its box, at its own shape, never cropped.
// A book with no picture gets a plain clothbound front.
function drawCover(ctx, book, image, x, y, w, ht) {
  const ratio = image ? image.naturalWidth / image.naturalHeight : 2 / 3;
  const cw = Math.min(w, ht * ratio);
  const ch = cw / ratio;
  const left = x + (w - cw) / 2;
  const top = y + ht - ch;
  ctx.save();
  ctx.shadowColor = "rgb(0 0 0 / 0.3)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = book.cloth;
  ctx.fillRect(left, top, cw, ch);
  ctx.restore();
  if (image) {
    ctx.drawImage(image, left, top, cw, ch);
    return;
  }
  ctx.save();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  const size = Math.max(11, Math.round(cw / 9));
  font(ctx, size, { weight: 650, serif: true });
  const words = wrapWords(ctx, book.title, cw * 0.86, 4);
  words.forEach((word, i) => ctx.fillText(word, left + cw / 2, top + ch * 0.3 + i * size * 1.2));
  ctx.restore();
}

// As many covers as there are, as large as will fit in the box.
function coverGrid(ctx, books, images, x, y, w, ht, { gap = 18 } = {}) {
  let best = { size: 0, cols: 1 };
  for (let cols = 1; cols <= books.length; cols += 1) {
    const rows = Math.ceil(books.length / cols);
    const size = Math.min((w - gap * (cols - 1)) / cols, ((ht - gap * (rows - 1)) / rows) / 1.5);
    if (size > best.size) best = { size, cols };
  }
  const { size, cols } = best;
  const rows = Math.ceil(books.length / cols);
  const cellH = size * 1.5;
  const top = y + (ht - rows * cellH - (rows - 1) * gap) / 2;
  books.forEach((book, i) => {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, books.length - row * cols);
    const left = x + (w - inRow * size - (inRow - 1) * gap) / 2;
    drawCover(ctx, book, images.get(book), left + (i % cols) * (size + gap), top + row * (cellH + gap), size, cellH);
  });
}

// Every read of the year as a spine on the shelf, as on the front page.
function shelves(ctx, books, y, ht, colours) {
  const thick = (b) => 26 + Math.min(1, (b.pages || 320) / 1200) * 46;
  let scale = 1.4;
  let rows;
  const most = books.length > 70 ? 4 : 3;
  do {
    scale -= 0.02;
    rows = [[]];
    let used = 0;
    for (const b of books) {
      const wide = thick(b) * scale;
      if (used + wide > INNER && rows.at(-1).length) {
        rows.push([]);
        used = 0;
      }
      rows.at(-1).push([b, wide]);
      used += wide + 3;
    }
  } while (rows.length > most && scale > 0.2);

  const board = 14;
  const gap = 24;
  const tall = Math.min(300, (ht - rows.length * (board + gap)) / rows.length);
  rows.forEach((row, r) => {
    const floor = y + r * (tall + board + gap) + tall;
    let x = EDGE + (INNER - row.reduce((s, [, wide]) => s + wide + 3, -3)) / 2;
    for (const [book, wide] of row) {
      // Each title sets its own height, so the row looks like real books.
      const high = tall * (0.84 + ((book.title.length * 7) % 17) / 100);
      ctx.fillStyle = book.cloth;
      ctx.fillRect(x, floor - high, wide, high);
      ctx.save();
      ctx.translate(x + wide / 2, floor - high / 2);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = "rgb(255 255 255 / 0.95)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      font(ctx, Math.min(24, wide * 0.52), { weight: 650, narrow: true });
      ctx.fillText(clip(ctx, book.title, high - 20), 0, 0);
      ctx.restore();
      x += wide + 3;
    }
    ctx.fillStyle = colours.board;
    ctx.fillRect(EDGE - 20, floor, INNER + 40, board);
  });
}

// ------------------------------------------------------------ the cards
//
// Each card is { name, alt, books, draw }. `books` are the ones whose covers
// it needs; `alt` says in words what the picture shows.

function cards(w, site) {
  const { year } = w;
  const list = [];
  const heading = (ctx, small, big) => {
    line(ctx, small, EDGE, 330, 46, { weight: 500 });
    return line(ctx, big, EDGE, 450, 112, { weight: 750, narrow: true });
  };

  const notes = [];
  if (w.versus) notes.push(`That’s ${w.versus.replace(/^Same/, "the same")}.`);
  if (w.goal && w.reachedOn) notes.push(`My goal of ${w.goal} was done on ${formatDay(w.reachedOn, { year: false, long: true })}.`);
  else if (w.goal) notes.push(`My goal was ${w.goal}.`);
  const again = w.rereads ? `, ${number(w.rereads)} of them ${w.rereads === 1 ? "a reread" : "rereads"}` : "";
  const opening = w.over ? `In ${year} I finished` : `So far in ${year} I’ve finished`;

  list.push({
    name: "books",
    alt: `${opening} ${plural(w.count, "book")}${again}, ${number(w.pages)} pages. ${notes.join(" ")}`,
    books: [],
    draw(ctx, images, colours) {
      line(ctx, opening, EDGE, 330, 66, { weight: 750, narrow: true });
      line(ctx, number(w.count), EDGE - 10, 650, 340, { weight: 800, narrow: true });
      line(ctx, `${w.count === 1 ? "book" : "books"}${again}`, EDGE, 740, 66, { weight: 750, narrow: true });
      if (w.pages) line(ctx, `${number(w.pages)} pages`, EDGE, 815, 56, { weight: 500 });
      notes.forEach((note, i) => line(ctx, note, EDGE, 890 + i * 56, 40, { serif: true }));
      shelves(ctx, w.reads, 1020, 690, colours);
    },
  });

  if (w.topAuthor) {
    const a = w.topAuthor;
    const shown = a.books.slice(-30);
    list.push({
      name: "author",
      alt: `My most read author in ${year} was ${a.name}, ${plural(a.count, "book")} of ${w.count}.`,
      books: shown,
      draw(ctx, images) {
        heading(ctx, "My most read author", a.name);
        line(ctx, `${number(a.count)} of my ${plural(w.count, "book")}`, EDGE, 525, 46, { serif: true });
        coverGrid(ctx, shown, images, EDGE, 600, INNER, 1090);
      },
    });
  }

  if (w.fiveStars.length) {
    const shown = w.fiveStars.slice(-20);
    const more = w.fiveStars.length - shown.length;
    list.push({
      name: "five-stars",
      alt: `${plural(w.fiveStars.length, "book")} I gave five stars in ${year}: ${w.fiveStars.map((b) => b.title).join(", ")}.`,
      books: shown,
      draw(ctx, images) {
        heading(ctx, `${plural(w.fiveStars.length, "book")} I gave`, "Five stars ★★★★★");
        coverGrid(ctx, shown, images, EDGE, 540, INNER, more ? 1090 : 1150);
        if (more) line(ctx, `and ${number(more)} more`, EDGE, 1700, 44, { serif: true });
      },
    });
  }

  const records = [];
  if (w.longest) records.push(["Longest book", w.longest.title, `${number(w.longest.pages)} pages`]);
  if (w.quickest) records.push(["Quickest read", w.quickest.book.title, plural(w.quickest.days, "day")]);
  if (w.averageRating != null) records.push(["Average rating", `${ratingText(w.averageRating)} out of 5`, ""]);
  if (w.averageDays != null) records.push(["Days per book", w.averageDays.toFixed(1), ""]);

  list.push({
    name: "months",
    alt: `Books by month in ${year}. The busiest was ${monthName(w.busiest.month, true)}, with ${plural(w.busiest.count, "book")}. ${records.map((r) => r.filter(Boolean).join(", ")).join(". ")}.`,
    books: [],
    draw(ctx, images, colours) {
      heading(ctx, "My busiest month", monthName(w.busiest.month, true));
      line(ctx, plural(w.busiest.count, "book"), EDGE, 525, 46, { serif: true });
      const floor = 1060;
      const step = INNER / 12;
      w.months.forEach((books, m) => {
        const x = EDGE + m * step + 6;
        const high = (books.length / w.busiest.count) * 400;
        ctx.fillStyle = m === w.busiest.month ? colours.ink : colours.board;
        ctx.fillRect(x, floor - high, step - 12, high);
        ctx.fillStyle = colours.ink;
        ctx.textAlign = "center";
        if (books.length) line(ctx, String(books.length), x + step / 2 - 6, floor - high - 14, 32, { weight: 700 });
        line(ctx, monthName(m), x + step / 2 - 6, floor + 48, 28, { weight: 500, max: step });
        ctx.textAlign = "left";
      });
      records.forEach(([label, value, note], i) => {
        const y = 1160 + i * 148;
        ctx.globalAlpha = 0.3;
        ctx.fillRect(EDGE, y, INNER, 2);
        ctx.globalAlpha = 1;
        line(ctx, label, EDGE, y + 44, 32, { weight: 500 });
        if (note) {
          ctx.textAlign = "right";
          line(ctx, note, W - EDGE, y + 44, 32, { weight: 500 });
          ctx.textAlign = "left";
        }
        line(ctx, value, EDGE, y + 108, 56, { weight: 700, narrow: true });
      });
    },
  });

  list.push({
    name: "every-book",
    alt: `Every book I read in ${year}: ${w.books.map((b) => b.title).join(", ")}.`,
    books: [],
    draw(ctx) {
      heading(ctx, `All of ${year}`, "Every book");
      const cols = w.books.length > 66 ? 3 : w.books.length > 22 ? 2 : 1;
      const perCol = Math.ceil(w.books.length / cols);
      const row = Math.min(64, 1200 / perCol);
      const size = Math.min(34, row * 0.68);
      const wide = (INNER - 30 * (cols - 1)) / cols;
      w.books.forEach((book, i) => {
        const x = EDGE + Math.floor(i / perCol) * (wide + 30);
        const y = 520 + (i % perCol) * row;
        ctx.fillStyle = book.cloth;
        ctx.fillRect(x, y + row / 2 - size / 2, 9, size);
        ctx.fillStyle = ctx.strokeStyle;
        font(ctx, size, { weight: 550 });
        ctx.textBaseline = "middle";
        const times = w.reads.filter((b) => b.title === book.title && b.author === book.author).length;
        const mark = times > 1 ? ` ×${times}` : "";
        const room = wide - 22 - ctx.measureText(mark).width;
        const shrink = Math.max(0.74, Math.min(1, room / ctx.measureText(book.title).width));
        font(ctx, size * shrink, { weight: 550 });
        ctx.fillText(clip(ctx, book.title, room) + mark, x + 22, y + row / 2);
        ctx.textBaseline = "alphabetic";
      });
    },
  });

  const mosaic = w.books.slice(-60);
  const facts = [
    ["Books", number(w.count)],
    ["Pages", number(w.pages)],
    w.topAuthor ? ["Top author", w.topAuthor.name] : null,
    ["Busiest month", monthName(w.busiest.month, true)],
  ].filter(Boolean);
  list.push({
    name: "summary",
    alt: `${site.title}, ${year} in short. ${facts.map((f) => f.join(": ")).join(". ")}.`,
    books: mosaic,
    draw(ctx, images) {
      line(ctx, `My ${year} in books`, EDGE, 360, 108, { weight: 750, narrow: true });
      coverGrid(ctx, mosaic, images, EDGE, 420, INNER, 970, { gap: 12 });
      facts.forEach(([label, value], i) => {
        const x = EDGE + (i % 2) * (INNER / 2);
        const y = 1450 + Math.floor(i / 2) * 150;
        line(ctx, label, x, y, 32, { weight: 500, max: INNER / 2 - 20 });
        line(ctx, value, x, y + 70, 68, { weight: 750, narrow: true, max: INNER / 2 - 20 });
      });
    },
  });

  return list;
}

// The colours of the year's own paint, and of the site's colour theme.
function coloursFor(dialog) {
  const root = getComputedStyle(document.documentElement);
  const paint = getComputedStyle(dialog).getPropertyValue("--paint").trim() || "#f7c548";
  const dark = document.documentElement.dataset.theme && document.documentElement.dataset.theme !== "paper";
  return dark
    ? { wall: root.getPropertyValue("--wall").trim(), ink: root.getPropertyValue("--ink").trim(), board: paint }
    : { wall: paint, ink: "#17184b", board: "#ffffff" };
}

function paintCard(canvas, card, images, colours, site) {
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = colours.wall;
  ctx.fillRect(0, 0, W, H);
  // Cards that change the fill go back to the ink through strokeStyle.
  ctx.strokeStyle = colours.ink;
  ctx.fillStyle = colours.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  line(ctx, site.title, EDGE, 230, 40, { weight: 700 });
  card.draw(ctx, images, colours);
  ctx.fillStyle = colours.ink;
  ctx.textAlign = "center";
  line(ctx, "ashadsbooks.site", W / 2, 1790, 34, { weight: 600 });
}

function loadImage(src) {
  const img = new Image();
  img.src = src;
  return img.decode().then(() => img, () => null);
}

const toBlob = (canvas) => new Promise((done) => canvas.toBlob(done, "image/png"));

// ------------------------------------------------------------ the pop-up

export function setupWrap({ data, today, onClose }) {
  const dialog = $("#wrap-dialog");
  const stage = $("#wrap-stage");
  const prev = $("#wrap-prev");
  const next = $("#wrap-next");
  const share = $("#wrap-share");
  const save = $("#wrap-save");
  const status = $("#wrap-status");
  const site = { title: data.site?.title || "Ashad’s Books" };
  let slides = []; // { canvas, file }
  let at = 0;
  let year = null;

  const canShare = (() => {
    try {
      return Boolean(navigator.canShare?.({ files: [new File(["x"], "x.png", { type: "image/png" })] }));
    } catch {
      return false;
    }
  })();
  share.hidden = !canShare;
  $("#wrap-hint").textContent = canShare
    ? "Share sends this picture to Instagram, WhatsApp and other apps."
    : "Save the picture, then post it to Instagram or WhatsApp.";

  function go(i) {
    if (!slides[i]) return;
    at = i;
    clear(stage).append(slides[at].canvas);
    $("#wrap-count").textContent = `${at + 1} of ${slides.length}`;
    prev.disabled = at === 0;
    next.disabled = at === slides.length - 1;
    share.disabled = save.disabled = !slides[at].file;
    status.textContent = "";
  }

  async function build(story) {
    slides = [];
    clear(stage).append(h("p", { class: "wrap-wait", text: "Putting your year together…" }));
    share.disabled = save.disabled = prev.disabled = next.disabled = true;
    $("#wrap-count").textContent = "";
    await Promise.all(
      [`700 40px ${SANS}`, `500 40px ${SANS}`, `400 40px ${SERIF}`, `650 40px ${SERIF}`].map((f) => document.fonts?.load(f))
    ).catch(() => {});
    const list = cards(story, site);
    const wanted = [...new Set(list.flatMap((c) => c.books))];
    const images = new Map(await Promise.all(wanted.map(async (b) => [b, b.cover ? await loadImage(b.cover) : null])));
    if (year !== story.year) return;
    const colours = coloursFor(dialog);
    slides = list.map((card) => {
      const canvas = h("canvas", { class: "wrap-card", width: W, height: H, role: "img", "aria-label": card.alt });
      paintCard(canvas, card, images, colours, site);
      return { canvas, file: null, name: card.name };
    });
    go(0);
    // The files are made ahead of time: a browser only allows sharing right
    // after a press, with no waiting in between.
    for (const slide of slides) {
      const blob = await toBlob(slide.canvas);
      if (blob) slide.file = new File([blob], `${story.year}-${slide.name}.png`, { type: "image/png" });
      if (slide === slides[at]) share.disabled = save.disabled = !slide.file;
    }
  }

  function download(file) {
    const url = URL.createObjectURL(file);
    const a = h("a", { download: file.name });
    a.href = url; // set here: h() only takes links within the site
    dialog.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  prev.addEventListener("click", () => go(at - 1));
  next.addEventListener("click", () => go(at + 1));
  save.addEventListener("click", () => {
    if (!slides[at]?.file) return;
    download(slides[at].file);
    status.textContent = "Saved to your downloads.";
  });
  share.addEventListener("click", async () => {
    const file = slides[at]?.file;
    if (!file) return;
    try {
      await navigator.share({ files: [file] });
    } catch (e) {
      if (e.name !== "AbortError") status.textContent = "Sharing didn’t work here. Use Save image instead.";
    }
  });
  $("#wrap-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close(); // a click on the backdrop
  });
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") go(at + 1);
    if (e.key === "ArrowLeft") go(at - 1);
  });
  let from = null;
  stage.addEventListener("pointerdown", (e) => (from = e.clientX));
  stage.addEventListener("pointerup", (e) => {
    if (from == null) return;
    const moved = e.clientX - from;
    from = null;
    if (Math.abs(moved) > 40) go(at + (moved < 0 ? 1 : -1));
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    year = null;
    slides = [];
    clear(stage);
    onClose();
  });

  return {
    get open() {
      return dialog.open;
    },
    close: () => dialog.close(),
    // False when there is nothing to wrap up for that year.
    show(wanted) {
      if (dialog.open && year === wanted) return true;
      const story = wrapUp(data, wanted, today);
      if (!story) return false;
      year = wanted;
      dialog.dataset.paint = String(Number(wanted) % 6);
      $("#wrap-title").textContent = `My ${wanted} wrap-up`;
      if (!dialog.open) dialog.showModal();
      build(story);
      return true;
    },
  };
}
