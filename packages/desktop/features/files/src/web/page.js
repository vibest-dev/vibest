// Our script in a live page, in a world the page cannot see. It draws nothing and reads no field: it says what element is
// at a point, and where the elements with a comment are now. The app calls `vibest.…`; answers go to its message handler.
//
// `textOf` with its two lists is from Prototypie, apps/native/crates/proto-web/src/mac/annotate.js at fae719262 (MIT);
// changed: it leaves out fields.
(() => {
  "use strict";
  if (globalThis.vibest) return;
  const tell = (t, data) => webkit.messageHandlers.vibest.postMessage(JSON.stringify({ t, ...data }));
  const D = document;

  const NO_TEXT = new Set(["script", "style", "noscript", "template", "textarea", "select", "input"]);
  const BLOCKISH = new Set([
    "address", "article", "aside", "blockquote", "br", "button", "dd", "details", "div", "dl", "dt", "fieldset",
    "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "label", "li",
    "main", "nav", "ol", "option", "p", "pre", "section", "summary", "table", "tbody", "td", "tfoot", "th", "thead",
    "tr", "ul",
  ]);
  // Text content without script and style, with a space where block-level boundaries are; stops early.
  const textOf = (el, max) => {
    let out = "";
    const walk = (node) => {
      for (let c = node.firstChild; c && out.length < max; c = c.nextSibling) {
        if (c.nodeType === 3) out += c.data;
        else if (c.nodeType === 1) {
          if (NO_TEXT.has(c.localName)) continue;
          const gap = BLOCKISH.has(c.localName);
          if (gap) out += " ";
          walk(c);
          if (gap) out += " ";
        }
      }
    };
    walk(el);
    return out.replace(/\s+/g, " ").trim();
  };

  // A selector that finds the element again: from the nearest id down, by place among those of the same name.
  const pathOf = (el) => {
    const parts = [];
    for (let n = el; n && n !== D.documentElement; n = n.parentElement) {
      if (n.id && D.querySelectorAll("#" + CSS.escape(n.id)).length === 1) {
        parts.unshift("#" + CSS.escape(n.id));
        break;
      }
      if (n === D.body) {
        parts.unshift("body");
        break;
      }
      const same = [...(n.parentElement?.children ?? [])].filter((other) => other.localName === n.localName);
      const name = CSS.escape(n.localName);
      parts.unshift(same.length > 1 ? `${name}:nth-of-type(${same.indexOf(n) + 1})` : name);
    }
    return parts.join(" > ") || "html";
  };

  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height];
  };
  const about = (el) => {
    const same = [...D.getElementsByTagName(el.localName)];
    return {
      path: pathOf(el),
      tag: el.localName,
      nth: same.indexOf(el),
      count: same.length,
      text: textOf(el, 400),
    };
  };
  const at = (x, y) => D.elementFromPoint(x, y) ?? D.documentElement;

  // The largest element in a box, else the smallest one around it.
  const inBox = ([x, y, w, h]) => {
    const slack = 4;
    const holds = (o, i) =>
      i[0] >= o[0] - slack && i[1] >= o[1] - slack && i[0] + i[2] <= o[0] + o[2] + slack && i[1] + i[3] <= o[1] + o[3] + slack;
    let best = null;
    let size = 0;
    for (const el of D.body?.querySelectorAll("*") ?? []) {
      const r = rectOf(el);
      if (r[2] * r[3] > size && holds([x, y, w, h], r)) [best, size] = [el, r[2] * r[3]];
    }
    if (best) return best;
    let el = at(x + w / 2, y + h / 2);
    while (el.parentElement && !holds(rectOf(el), [x, y, w, h])) el = el.parentElement;
    return el;
  };

  // The elements with a comment, by its number.
  const kept = new Map();
  let last = "";
  let waits = false;
  const places = () => {
    waits = false;
    const marks = [...kept].map(([number, { el }]) => ({ number, rect: el?.isConnected ? rectOf(el) : null }));
    const root = D.scrollingElement ?? D.documentElement;
    const said = { at: [scrollX, scrollY], view: [root.clientWidth, root.clientHeight], marks };
    const words = JSON.stringify(said);
    if (words === last) return;
    last = words;
    tell("places", said);
  };
  const soon = () => {
    if (waits) return;
    waits = true;
    requestAnimationFrame(places);
  };
  addEventListener("scroll", soon, { capture: true, passive: true });
  addEventListener("resize", soon, { passive: true });
  addEventListener("load", soon, { capture: true });
  for (const name of ["transitionend", "animationend", "toggle"]) addEventListener(name, soon, { capture: true });
  new MutationObserver(soon).observe(D, { subtree: true, childList: true, attributes: true, characterData: true });
  new ResizeObserver(soon).observe(D.documentElement);

  const scrolls = (el, dx, dy) => {
    const style = getComputedStyle(el);
    const can = (how, room) => /auto|scroll/.test(how) && room > 0;
    return (
      (dy !== 0 && can(style.overflowY, dy > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop - 1 : el.scrollTop)) ||
      (dx !== 0 && can(style.overflowX, dx > 0 ? el.scrollWidth - el.clientWidth - el.scrollLeft - 1 : el.scrollLeft))
    );
  };

  globalThis.vibest = {
    // What is under the pointer.
    over: (x, y) => tell("over", { rect: rectOf(at(x, y)) }),
    // Keeps the element of a comment: the one at a point, or the one of a box.
    keep(number, place) {
      const el = place.length === 2 ? at(...place) : inBox(place);
      kept.set(number, { el });
      tell("kept", { number, about: about(el), rect: rectOf(el), view: [innerWidth, innerHeight] });
      soon();
    },
    forget(number) {
      kept.delete(number);
      soon();
    },
    // Finds the elements again after the page was loaded again.
    find(marks) {
      for (const { number, path } of marks) kept.set(number, { el: D.querySelector(path) });
      last = "";
      soon();
    },
    // The wheel over our layer, which has the pointer while comments are written.
    wheel(x, y, dx, dy) {
      let el = at(x, y);
      while (el && el !== D.body && el !== D.documentElement && !scrolls(el, dx, dy)) el = el.parentElement;
      if (!el || el === D.body) el = D.scrollingElement ?? D.documentElement;
      el.scrollBy({ left: dx, top: dy, behavior: "instant" });
    },
    // Goes back to where the page was, as soon as it is long enough, unless the person moves it first.
    restore(x, y) {
      let left = 60;
      const stop = () => (left = 0);
      for (const name of ["wheel", "keydown", "mousedown"]) addEventListener(name, stop, { once: true, capture: true });
      const step = () => {
        if (left-- <= 0) return;
        scrollTo({ left: x, top: y, behavior: "instant" });
        if (Math.abs(scrollY - y) > 1 || Math.abs(scrollX - x) > 1) requestAnimationFrame(step);
      };
      step();
    },
  };
  soon();
})();
