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

test("a click stores when the choice was made", () => {
  const { win, doc, button, store } = makeEnv();
  const before = Date.now();
  const ctl = theme.init(win, doc);
  assert.equal(ctl.updatedAt, 0);
  button.click();
  const at = Number(store.get("themeUpdatedAt"));
  assert.ok(at >= before && at <= Date.now());
  assert.equal(ctl.updatedAt, at);
  assert.equal(theme.getStoredUpdatedAt(win), at);
});

test("a stored choice without a timestamp reads as updatedAt 0", () => {
  const { win, doc } = makeEnv({ stored: "dark" });
  const ctl = theme.init(win, doc);
  assert.equal(ctl.userChose, true);
  assert.equal(ctl.updatedAt, 0);
});

test("onChange fires on a click but not on applyRemote", () => {
  const { win, doc, button } = makeEnv();
  const ctl = theme.init(win, doc);
  const seen = [];
  ctl.onChange((c) => seen.push(c));
  button.click();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].theme, "dark");
  ctl.applyRemote("light", 1234);
  assert.equal(seen.length, 1);
  assert.equal(doc.documentElement.dataset.theme, "light");
  assert.equal(ctl.updatedAt, 1234);
});

test("applyRemote stores the choice and stops following the OS", () => {
  const { win, doc, store, osChange } = makeEnv();
  const ctl = theme.init(win, doc);
  ctl.applyRemote("dark", 5000);
  assert.equal(store.get("theme"), "dark");
  assert.equal(store.get("themeUpdatedAt"), "5000");
  assert.equal(ctl.userChose, true);
  osChange(false);
  assert.equal(doc.documentElement.dataset.theme, "dark");
});

test("applyRemote ignores invalid themes", () => {
  const { win, doc } = makeEnv();
  const ctl = theme.init(win, doc);
  ctl.applyRemote("purple", 5000);
  assert.equal(doc.documentElement.dataset.theme, "light");
  assert.equal(ctl.userChose, false);
});

test("timestamps do not throw when localStorage is blocked", () => {
  const { win, doc, button } = makeEnv({ storageThrows: true });
  const ctl = theme.init(win, doc);
  assert.doesNotThrow(() => button.click());
  assert.ok(ctl.updatedAt > 0);
  assert.equal(theme.getStoredUpdatedAt(win), 0);
  assert.doesNotThrow(() => theme.setStoredUpdatedAt(win, 1));
  assert.doesNotThrow(() => ctl.applyRemote("light", 2));
});
