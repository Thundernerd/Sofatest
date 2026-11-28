const test = require("node:test");
const assert = require("node:assert/strict");
const theme = require("../theme.js");

function makeButton() {
  const attrs = {};
  const listeners = {};
  return {
    textContent: "",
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

function makeEnv({ stored = null, systemDark = false, storageThrows = false } = {}) {
  const button = makeButton();
  const doc = {
    documentElement: { dataset: {} },
    getElementById: (id) => (id === "theme-toggle" ? button : null),
  };
  const store = new Map(stored ? [["theme", stored]] : []);
  const mqlListeners = [];
  const win = {
    localStorage: {
      getItem(k) {
        if (storageThrows) throw new Error("blocked");
        return store.has(k) ? store.get(k) : null;
      },
      setItem(k, v) {
        if (storageThrows) throw new Error("blocked");
        store.set(k, v);
      },
    },
    matchMedia: () => ({
      matches: systemDark,
      addEventListener: (_t, fn) => mqlListeners.push(fn),
    }),
  };
  const osChange = (dark) => mqlListeners.forEach((fn) => fn({ matches: dark }));
  return { win, doc, button, store, osChange };
}

test("defaults to light when nothing is stored and the OS is light", () => {
  const { win, doc, button } = makeEnv();
  theme.init(win, doc);
  assert.equal(doc.documentElement.dataset.theme, "light");
  assert.equal(button.getAttribute("aria-pressed"), "false");
  assert.match(button.textContent, /Dark/);
});

test("follows the OS dark preference when nothing is stored", () => {
  const { win, doc, button } = makeEnv({ systemDark: true });
  theme.init(win, doc);
  assert.equal(doc.documentElement.dataset.theme, "dark");
  assert.equal(button.getAttribute("aria-pressed"), "true");
  assert.match(button.textContent, /Light/);
});

test("a stored choice wins over the OS preference", () => {
  const { win, doc } = makeEnv({ stored: "light", systemDark: true });
  theme.init(win, doc);
  assert.equal(doc.documentElement.dataset.theme, "light");
});

test("clicking the toggle flips the theme and stores it", () => {
  const { win, doc, button, store } = makeEnv();
  theme.init(win, doc);
  button.click();
  assert.equal(doc.documentElement.dataset.theme, "dark");
  assert.equal(button.getAttribute("aria-pressed"), "true");
  assert.equal(store.get("theme"), "dark");
  button.click();
  assert.equal(doc.documentElement.dataset.theme, "light");
  assert.equal(store.get("theme"), "light");
});

test("OS changes are followed until the user picks a theme", () => {
  const { win, doc, button, osChange } = makeEnv();
  theme.init(win, doc);
  osChange(true);
  assert.equal(doc.documentElement.dataset.theme, "dark");
  button.click(); // user picks light
  osChange(true);
  assert.equal(doc.documentElement.dataset.theme, "light");
});

test("works when localStorage is blocked", () => {
  const { win, doc, button } = makeEnv({ storageThrows: true });
  assert.doesNotThrow(() => theme.init(win, doc));
  assert.doesNotThrow(() => button.click());
  assert.equal(doc.documentElement.dataset.theme, "dark");
});

test("ignores invalid stored values", () => {
  const { win } = makeEnv({ stored: "purple" });
  assert.equal(theme.getStoredTheme(win), null);
});
