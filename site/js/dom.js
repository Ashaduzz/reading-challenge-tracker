// The only way this site puts anything on the page.
//
// Text always goes in with textContent and attributes with setAttribute, so
// book data is never parsed as HTML. Event-handler attributes and links that
// leave the site are refused outright. The page's Content Security Policy
// also turns on Trusted Types, which makes the browser reject any innerHTML
// style write, so a mistake here fails loudly instead of opening a hole.

const SVG_NS = "http://www.w3.org/2000/svg";

function safeAttr(name, value) {
  const lower = name.toLowerCase();
  if (lower.startsWith("on")) throw new Error(`Refusing event attribute ${name}`);
  if ((lower === "href" || lower === "src" || lower === "xlink:href") && !/^(#|\.?\/?[a-z0-9_-][a-z0-9_./-]*$)/i.test(String(value)))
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
