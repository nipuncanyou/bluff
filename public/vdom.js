// A small keyed renderer. Nodes stay in place between updates, so taps,
// focus, typed text and scroll positions survive every server message.
const SVG = "http://www.w3.org/2000/svg";

export function h(tag, props, ...kids) {
  const flat = [];
  const add = (k) => {
    if (k === null || k === undefined || k === false || k === true) return;
    if (Array.isArray(k)) k.forEach(add);
    else flat.push(typeof k === "object" ? k : { text: String(k) });
  };
  add(kids);
  return { tag, props: props || {}, kids: flat, key: props?.key };
}

function setProp(el, name, value, old) {
  if (name === "key" || name === "init") return;
  if (name.startsWith("on")) {
    el[name] = value || null;
  } else if (name === "style") {
    for (const k in old || {}) if (!value || !(k in value)) el.style.removeProperty(k);
    for (const k in value || {}) if (!old || old[k] !== value[k]) el.style.setProperty(k, value[k]);
  } else if (name === "checked" || name === "inert") {
    el[name] = !!value;
  } else if (value === false || value === null || value === undefined) {
    el.removeAttribute(name);
  } else {
    el.setAttribute(name, value === true ? "" : value);
  }
}

function create(v) {
  let el;
  if (v.tag === undefined) {
    el = document.createTextNode(v.text);
  } else {
    el = v.tag === "svg" || v.tag === "use"
      ? document.createElementNS(SVG, v.tag)
      : document.createElement(v.tag);
    patch(el, v.kids);
    for (const p in v.props) setProp(el, p, v.props[p]);
    if (v.props.init) v.props.init(el);
  }
  el._v = v;
  return el;
}

function update(el, v) {
  const old = el._v;
  if (v.tag === undefined) {
    if (old.text !== v.text) el.data = v.text;
  } else {
    for (const p in old.props) if (!(p in v.props)) setProp(el, p, null, old.props[p]);
    for (const p in v.props) {
      if (p === "checked" ? el.checked !== !!v.props[p] : v.props[p] !== old.props[p]) {
        setProp(el, p, v.props[p], old.props[p]);
      }
    }
    patch(el, v.kids);
  }
  el._v = v;
}

export function patch(parent, kids) {
  const old = [...parent.childNodes].filter((n) => n._v);
  const keyed = new Map();
  const loose = [];
  for (const n of old) {
    if (n._v.key !== undefined) keyed.set(n._v.key, n);
    else loose.push(n);
  }
  const used = new Set();
  const next = kids.map((v) => {
    let n;
    if (v.key !== undefined) n = keyed.get(v.key);
    else n = loose.find((c) => !used.has(c) && c._v.tag === v.tag);
    if (n && (used.has(n) || n._v.tag !== v.tag)) n = null;
    if (n) update(n, v);
    else n = create(v);
    used.add(n);
    return n;
  });
  for (const n of old) if (!used.has(n)) n.remove();
  let at = parent.firstChild;
  for (const n of next) {
    if (n === at) at = at.nextSibling;
    else parent.insertBefore(n, at);
  }
}
