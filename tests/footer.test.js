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
function run({ date, footer = true, stored = null } = {}) {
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
    localStorage: { getItem: (k) => (k === "theme" ? stored : null) },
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

test("the footer markup has the year slot and no hard-coded year", () => {
  const footer = html.match(/<footer>([\s\S]*?)<\/footer>/);
  assert.ok(footer, "footer not found");
  assert.match(footer[1], /id="footer-year"/);
  assert.match(footer[1], /© <span id="footer-year"><\/span> Sofatest/);
  assert.doesNotMatch(footer[1], /\b(19|20)\d{2}\b/);
});
