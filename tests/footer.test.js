const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const inline = html.match(/<script>([\s\S]*?)<\/script>/);

function fixedDate(iso) {
  const RealDate = Date;
  return class extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(iso);
      else super(...args);
    }
  };
}

// Runs the inline head script against a fake document, then fires DOMContentLoaded.
// `stored` is shorthand for the stored theme and `storedAccent` for the stored accent; `storage` maps any keys to values.
// `storageThrows` makes every localStorage read throw, as in a blocked private mode.
function run({ date, footer = true, stored = null, storedAccent = null, storage = {}, storageThrows = false } = {}) {
  const values = { ...(stored !== null ? { theme: stored } : {}), ...(storedAccent !== null ? { accent: storedAccent } : {}), ...storage };
  const span = { textContent: "" };
  const listeners = {};
  const doc = {
    documentElement: { dataset: {} },
    getElementById: (id) => (id === "footer-year" && footer ? span : null),
    addEventListener(type, fn) {
      (listeners[type] ||= []).push(fn);
    },
  };
  const sandbox = {
    document: doc,
    localStorage: {
      getItem(k) {
        if (storageThrows) throw new Error("blocked");
        return Object.prototype.hasOwnProperty.call(values, k) ? values[k] : null;
      },
    },
    matchMedia: () => ({ matches: false }),
  };
  if (date) sandbox.Date = fixedDate(date);
  vm.runInNewContext(inline[1], sandbox);
  (listeners.DOMContentLoaded || []).forEach((fn) => fn());
  return { span, doc };
}

test("index.html has the inline head script that does both jobs", () => {
  assert.ok(inline, "inline script not found");
  assert.match(inline[1], /localStorage/);
  assert.match(inline[1], /footer-year/);
});

test("the footer year comes from the visitor's clock", () => {
  assert.equal(run({ date: "2031-06-01T12:00:00" }).span.textContent, "2031");
  assert.equal(run({ date: "1999-12-31T12:00:00" }).span.textContent, "1999");
});

test("with the real clock, the footer shows the current year", () => {
  assert.equal(run().span.textContent, String(new Date().getFullYear()));
});

test("a missing footer element does not throw", () => {
  assert.doesNotThrow(() => run({ footer: false }));
});

test("the theme half of the script still works", () => {
  assert.equal(run({ stored: "dark" }).doc.documentElement.dataset.theme, "dark");
  assert.equal(run().doc.documentElement.dataset.theme, "light");
});

test("the script sets the text size to medium when nothing is stored", () => {
  assert.equal(run().doc.documentElement.dataset.textSize, "medium");
});

test("the script applies a stored text size before first paint", () => {
  for (const size of ["small", "medium", "large"]) {
    assert.equal(run({ storage: { textSize: size } }).doc.documentElement.dataset.textSize, size);
  }
});

test("an invalid stored text size falls back to medium", () => {
  for (const bad of ["huge", "", "MEDIUM", "null"]) {
    assert.equal(run({ storage: { textSize: bad } }).doc.documentElement.dataset.textSize, "medium");
  }
});

test("the text size does not change the theme, and the theme does not change the size", () => {
  const { dataset } = run({ storage: { theme: "dark", textSize: "large" } }).doc.documentElement;
  assert.equal(dataset.theme, "dark");
  assert.equal(dataset.textSize, "large");
});

test("blocked storage gives the light theme and medium text without throwing", () => {
  const { dataset } = run({ storageThrows: true }).doc.documentElement;
  assert.equal(dataset.theme, "light");
  assert.equal(dataset.textSize, "medium");
});

test("the header has a labelled text size group of three options before the theme toggle", () => {
  const header = html.match(/<header>([\s\S]*?)<\/header>/);
  assert.ok(header, "header not found");
  const group = header[1].match(/<div id="text-size"([^>]*)>([\s\S]*?)<\/div>/);
  assert.ok(group, "text size group not found");
  assert.match(group[1], /role="group"/);
  assert.match(group[1], /aria-label="Text size"/);
  const sizes = [...group[2].matchAll(/data-size="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(sizes, ["small", "medium", "large"]);
  const pressed = [...group[2].matchAll(/aria-pressed="true"/g)];
  assert.equal(pressed.length, 1);
  assert.ok(header[1].indexOf('id="text-size"') < header[1].indexOf('id="theme-toggle"'));
});

test("the inline script restores the stored accent before first paint", () => {
  assert.equal(run({ storedAccent: "green" }).doc.documentElement.dataset.accent, "green");
  assert.equal(run().doc.documentElement.dataset.accent, "blue");
  assert.equal(run({ storedAccent: "junk" }).doc.documentElement.dataset.accent, "blue");
  const both = run({ stored: "dark", storedAccent: "pink" }).doc.documentElement.dataset;
  assert.equal(both.theme, "dark");
  assert.equal(both.accent, "pink");
});

test("the inline script's accent list matches accent.js", () => {
  const { ACCENTS } = require("../accent.js");
  const list = inline[1].match(/\[((?:\s*"[a-z]+",?)+)\s*\]\.indexOf\(a\)/);
  assert.ok(list, "accent list not found in inline script");
  assert.deepEqual(JSON.parse("[" + list[1] + "]"), ACCENTS);
  for (const name of ACCENTS) {
    assert.equal(run({ storedAccent: name }).doc.documentElement.dataset.accent, name);
  }
});

test("the footer markup has the year slot and no hard-coded year", () => {
  const footer = html.match(/<footer>([\s\S]*?)<\/footer>/);
  assert.ok(footer, "footer not found");
  assert.match(footer[1], /id="footer-year"/);
  assert.match(footer[1], /© <span id="footer-year"><\/span> Sofatest/);
  assert.doesNotMatch(footer[1], /\b(19|20)\d{2}\b/);
});
