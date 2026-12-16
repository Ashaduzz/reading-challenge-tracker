// The only way this site puts anything on the page.
//
// Text always goes in with textContent and attributes with setAttribute, so
// book data is never parsed as HTML. Event-handler attributes and links that
// leave the site are refused outright. The page's Content Security Policy
// also turns on Trusted Types, which makes the browser reject any innerHTML
// style write, so a mistake here fails loudly instead of opening a hole.
// The one kind of outside link allowed is a Goodreads book or search page.

const SVG_NS = "http://www.w3.org/2000/svg";

const LOCAL_URL = /^(#|\.?\/?[a-z0-9_-][a-z0-9_./-]*$)/i;
const GOODREADS_URL = /^https:\/\/www\.goodreads\.com\/(book\/show\/\d{1,12}|book\/isbn\/[0-9X]{10,13}|search\?q=[A-Za-z0-9%._~+-]{1,300})$/;

function safeAttr(name, value) {
  const lower = name.toLowerCase();
  if (lower.startsWith("on")) throw new Error(`Refusing event attribute ${name}`);
  const text = String(value);
  const allowed = LOCAL_URL.test(text) || (lower === "href" && GOODREADS_URL.test(text));
  if ((lower === "href" || lower === "src" || lower === "xlink:href") && !allowed)
    throw new Error(`Refusing ${name}="${value}"`);
  return String(value);
}

function build(el, props, children) {
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === "class") el.setAttribute("class", Array.isArray(value) ? value.filter(Boolean).join(" ") : value);
    else if (key === "style") for (const [p, v] of Object.entries(value)) el.style.setProperty(p, String(v));
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key === "on") for (const [type, fn] of Object.entries(value)) el.addEventListener(type, fn);
    else if (key === "text") el.textContent = String(value);
    else el.setAttribute(key, value === true ? "" : safeAttr(key, value));
  }
  append(el, children);
  return el;
}

export function append(el, ...children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function h(tag, props, ...children) {
  return build(document.createElement(tag), props, children);
}

export function svg(tag, props, ...children) {
  return build(document.createElementNS(SVG_NS, tag), props, children);
}

export function clear(el) {
  el.replaceChildren();
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
