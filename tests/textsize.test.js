const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const theme = require("../theme.js");

const { textSize } = theme;

function makeButton(size) {
  const attrs = {};
  const listeners = {};
  const classes = new Set();
  return {
    textContent: "",
    dataset: size ? { size } : {},
    classList: {
      toggle(name, on) {
        if (on) classes.add(name);
        else classes.delete(name);
      },
      contains: (name) => classes.has(name),
    },
    setAttribute(name, value) {
      attrs[name] = String(value);
    },
    getAttribute(name) {
      return attrs[name] ?? null;
    },
    addEventListener(type, fn) {
      (listeners[type] ||= []).push(fn);
    },
    click() {
      (listeners.click || []).forEach((fn) => fn());
    },
  };
}

function makeEnv({ stored = {}, storageThrows = false, withGroup = true } = {}) {
  const buttons = {
    small: makeButton("small"),
    medium: makeButton("medium"),
    large: makeButton("large"),
  };
  const toggle = makeButton();
  const group = { querySelectorAll: () => Object.values(buttons) };
  const doc = {
    documentElement: { dataset: {} },
    getElementById(id) {
      if (id === "text-size") return withGroup ? group : null;
      if (id === "theme-toggle") return toggle;
      return null;
    },
  };
  const store = new Map(Object.entries(stored));
  const writes = [];
  const win = {
    localStorage: {
      getItem(k) {
        if (storageThrows) throw new Error("blocked");
        return store.has(k) ? store.get(k) : null;
      },
      setItem(k, v) {
        if (storageThrows) throw new Error("blocked");
        writes.push(k);
        store.set(k, v);
      },
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  return { win, doc, buttons, toggle, store, writes };
}

function pressed(buttons) {
  return Object.keys(buttons).filter((k) => buttons[k].getAttribute("aria-pressed") === "true");
}

test("exposes three sizes with medium as the default, under its own key", () => {
  assert.deepEqual(textSize.SIZES, ["small", "medium", "large"]);
  assert.equal(textSize.DEFAULT, "medium");
  assert.equal(textSize.STORAGE_KEY, "textSize");
  assert.notEqual(textSize.STORAGE_KEY, theme.STORAGE_KEY);
  assert.notEqual(textSize.STORAGE_KEY, theme.UPDATED_KEY);
});

test("defaults to medium with empty storage and writes nothing", () => {
  const { win, doc, buttons, writes } = makeEnv();
  const ctl = textSize.init(win, doc);
  assert.equal(ctl.size, "medium");
  assert.equal(doc.documentElement.dataset.textSize, "medium");
  assert.deepEqual(pressed(buttons), ["medium"]);
  assert.ok(buttons.medium.classList.contains("is-active"));
  assert.deepEqual(writes, []);
});

test("clicking a size applies it, saves it and moves the active marking", () => {
  const { win, doc, buttons, store } = makeEnv();
  const ctl = textSize.init(win, doc);

  buttons.small.click();
  assert.equal(doc.documentElement.dataset.textSize, "small");
  assert.equal(store.get("textSize"), "small");
  assert.equal(ctl.size, "small");
  assert.deepEqual(pressed(buttons), ["small"]);

  buttons.large.click();
  assert.equal(doc.documentElement.dataset.textSize, "large");
  assert.equal(store.get("textSize"), "large");
  assert.deepEqual(pressed(buttons), ["large"]);
  assert.ok(!buttons.small.classList.contains("is-active"));

  buttons.medium.click();
  assert.equal(doc.documentElement.dataset.textSize, "medium");
  assert.equal(store.get("textSize"), "medium");
  assert.deepEqual(pressed(buttons), ["medium"]);
});

test("a stored size is applied on init", () => {
  const { win, doc, buttons } = makeEnv({ stored: { textSize: "large" } });
  assert.equal(textSize.init(win, doc).size, "large");
  assert.equal(doc.documentElement.dataset.textSize, "large");
  assert.deepEqual(pressed(buttons), ["large"]);
});

test("an invalid stored size gives medium without throwing", () => {
  for (const bad of ["huge", "", "MEDIUM", "null"]) {
    const { win, doc, buttons } = makeEnv({ stored: { textSize: bad } });
    assert.equal(textSize.getStored(win), null);
    assert.equal(textSize.init(win, doc).size, "medium");
    assert.deepEqual(pressed(buttons), ["medium"]);
  }
});

test("blocked storage loads at medium and clicks still work for this view", () => {
  const { win, doc, buttons } = makeEnv({ storageThrows: true });
  let ctl;
  assert.doesNotThrow(() => {
    ctl = textSize.init(win, doc);
  });
  assert.equal(ctl.size, "medium");
  assert.doesNotThrow(() => buttons.large.click());
  assert.equal(doc.documentElement.dataset.textSize, "large");
  assert.deepEqual(pressed(buttons), ["large"]);
});

test("a button with an unknown size is ignored", () => {
  const { win, doc, buttons } = makeEnv();
  textSize.init(win, doc);
  buttons.small.dataset.size = "huge";
  buttons.small.click();
  assert.equal(doc.documentElement.dataset.textSize, "medium");
});

test("a page without the text size group does not throw", () => {
  const { win, doc } = makeEnv({ withGroup: false });
  assert.doesNotThrow(() => textSize.init(win, doc));
  assert.equal(doc.documentElement.dataset.textSize, "medium");
});

test("text size and theme are independent, and the synced controller has no size", () => {
  const { win, doc, buttons, toggle, store } = makeEnv({
    stored: { theme: "dark", themeUpdatedAt: "1000" },
  });
  const themeCtl = theme.init(win, doc);
  textSize.init(win, doc);

  buttons.large.click();
  assert.equal(store.get("theme"), "dark");
  assert.equal(store.get("themeUpdatedAt"), "1000");
  assert.equal(doc.documentElement.dataset.theme, "dark");
  assert.equal(themeCtl.updatedAt, 1000);

  toggle.click();
  assert.equal(doc.documentElement.dataset.theme, "light");
  assert.equal(doc.documentElement.dataset.textSize, "large");
  assert.equal(store.get("textSize"), "large");

  themeCtl.applyRemote("dark", 5000);
  assert.equal(doc.documentElement.dataset.textSize, "large");

  assert.ok(!("size" in themeCtl));
  assert.ok(!("textSize" in themeCtl));
});

test("styles.css scales the root in percent and lets the header wrap", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "styles.css"), "utf8");
  assert.match(css, /html\[data-text-size="small"\]\s*\{\s*font-size:\s*87\.5%;/);
  assert.match(css, /html\[data-text-size="large"\]\s*\{\s*font-size:\s*125%;/);
  assert.doesNotMatch(css, /data-text-size="medium"/);
  const header = css.match(/\nheader\s*\{([^}]*)\}/);
  assert.ok(header, "header rule not found");
  assert.match(header[1], /flex-wrap:\s*wrap/);
});
