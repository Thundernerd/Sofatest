const test = require("node:test");
const { before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sync = require("../sync.js");
const theme = require("../theme.js");
const { createServer } = require("../server.js");

// ---- Pure helpers -------------------------------------------------------------------

const ID = "0123456789ABCDEFGHJKMNPQRSTV";

test("isValidId accepts only 28 Crockford base32 characters", () => {
  assert.ok(sync.isValidId(ID));
  assert.ok(!sync.isValidId(ID.slice(1)));
  assert.ok(!sync.isValidId(ID + "W"));
  assert.ok(!sync.isValidId(ID.toLowerCase()));
  assert.ok(!sync.isValidId(ID.slice(0, 27) + "U"));
  assert.ok(!sync.isValidId(null));
});

test("normalizeCode accepts what a person might type", () => {
  assert.equal(sync.normalizeCode(ID), ID);
  assert.equal(sync.normalizeCode(ID.toLowerCase()), ID);
  assert.equal(sync.normalizeCode(sync.formatCode(ID)), ID);
  assert.equal(sync.normalizeCode("  0123 4567-89ab cdef-ghjk mnpq-rstv "), ID);
  assert.equal(sync.normalizeCode("O123456789ABCDEFGHJKMNPQRSTV"), ID);
  assert.equal(sync.normalizeCode("0I23456789ABCDEFGHJKMNPQRSTV"), "01" + ID.slice(2));
  assert.equal(sync.normalizeCode("0l23456789ABCDEFGHJKMNPQRSTV"), "01" + ID.slice(2));
});

test("normalizeCode rejects malformed input", () => {
  for (const bad of ["", "   ", ID.slice(3), ID + "0", ID.slice(0, 27) + "U", ID.slice(0, 27) + "!", 42, null]) {
    assert.equal(sync.normalizeCode(bad), null, String(bad));
  }
});

test("formatCode shows 7 groups of 4", () => {
  assert.equal(sync.formatCode(ID), "0123-4567-89AB-CDEF-GHJK-MNPQ-RSTV");
});

test("linkFor puts the id in the fragment", () => {
  const loc = { origin: "http://localhost:8000", pathname: "/", search: "?x=1" };
  assert.equal(sync.linkFor(loc, ID), "http://localhost:8000/#sync=" + ID);
});

test("merge: last write wins, a missing choice never wins", () => {
  const c = (theme, updatedAt) => ({ theme, updatedAt });
  assert.equal(sync.merge(c(null, 0), c(null, 0)), "none");
  assert.equal(sync.merge(c(null, 0), c("dark", 5)), "pull");
  assert.equal(sync.merge(c("dark", 5), c(null, 0)), "push");
  assert.equal(sync.merge(c("dark", 0), c(null, 0)), "push");
  assert.equal(sync.merge(c("dark", 10), c("light", 5)), "push");
  assert.equal(sync.merge(c("dark", 5), c("light", 10)), "pull");
  assert.equal(sync.merge(c("dark", 5), c("dark", 5)), "none");
  // On a tie the server's value is kept, so devices still agree.
  assert.equal(sync.merge(c("dark", 5), c("light", 5)), "pull");
});

// ---- Browser wiring -----------------------------------------------------------------

function makeElement() {
  const attrs = {};
  const listeners = {};
  return {
    hidden: false,
    textContent: "",
    value: "",
    selected: false,
    setAttribute(name, value) {
      attrs[name] = String(value);
    },
    getAttribute(name) {
      return attrs[name] ?? null;
    },
    addEventListener(type, fn) {
      (listeners[type] ||= []).push(fn);
    },
    dispatch(type, event = {}) {
      (listeners[type] || []).forEach((fn) => fn(event));
    },
    click() {
      this.dispatch("click");
    },
    select() {
      this.selected = true;
    },
  };
}

const IDS = [
  "theme-toggle",
  "sync",
  "sync-off",
  "sync-on",
  "sync-enable",
  "sync-link-form",
  "sync-code-input",
  "sync-code",
  "sync-link",
  "sync-copy-code",
  "sync-copy-link",
  "sync-stop",
  "sync-status",
];

let server;
let base;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sofatest-sync-"));

before(async () => {
  server = createServer({ dataFile: path.join(tmp, "sync.json") });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmp, { recursive: true, force: true });
});

// One "device": a fake window/document with its own storage, running the real
// theme.js and sync.js against the real server through a fetch that can go offline.
function makeDevice({ protocol = "http:", hash = "", systemDark = false, stored = {}, fetchImpl } = {}) {
  const els = Object.fromEntries(IDS.map((id) => [id, makeElement()]));
  els.sync.hidden = true;
  els["sync-on"].hidden = true;
  const docListeners = {};
  const doc = {
    documentElement: { dataset: {} },
    visibilityState: "visible",
    getElementById: (id) => els[id] || null,
    addEventListener(type, fn) {
      (docListeners[type] ||= []).push(fn);
    },
  };
  const store = new Map(Object.entries(stored));
  const winListeners = {};
  const mqlListeners = [];
  const calls = [];
  const clipboard = [];
  const state = { offline: false, inFlight: 0, maxInFlight: 0 };
  const win = {
    location: { protocol, origin: "http://localhost:8000", pathname: "/", search: "", hash },
    history: {
      replaceState(_s, _t, url) {
        win.location.hash = "";
        state.replacedWith = url;
      },
    },
    navigator: { clipboard: { writeText: async (t) => clipboard.push(t) } },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    matchMedia: () => ({
      matches: systemDark,
      addEventListener: (_t, fn) => mqlListeners.push(fn),
    }),
    addEventListener(type, fn) {
      (winListeners[type] ||= []).push(fn);
    },
  };
  const realFetch = async (url, init) => {
    calls.push(`${init.method} ${url}`);
    state.inFlight++;
    state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
    try {
      await new Promise((r) => setTimeout(r, 2));
      if (state.offline) throw new TypeError("Failed to fetch");
      return await fetch(base + url, init);
    } finally {
      state.inFlight--;
    }
  };
  const ctl = theme.init(win, doc);
  const s = sync.init(win, doc, ctl, { fetch: fetchImpl || realFetch });
  return {
    els,
    win,
    doc,
    store,
    ctl,
    s,
    calls,
    clipboard,
    state,
    get theme() {
      return doc.documentElement.dataset.theme;
    },
    status: () => els["sync-status"].textContent,
    click: () => els["theme-toggle"].click(),
    focus: () => (winListeners.focus || []).forEach((fn) => fn()),
    online: () => (winListeners.online || []).forEach((fn) => fn()),
    visible: () => (docListeners.visibilitychange || []).forEach((fn) => fn()),
    osChange: (dark) => mqlListeners.forEach((fn) => fn({ matches: dark })),
    async settle() {
      await s.ready;
      await s.idle();
      await new Promise((r) => setTimeout(r, 5));
      await s.idle();
    },
  };
}

async function linkedPair(firstClicks = 1) {
  const a = makeDevice();
  for (let i = 0; i < firstClicks; i++) a.click();
  await a.s.enable();
  await a.settle();
  const b = makeDevice();
  await b.s.link(sync.formatCode(a.s.syncId));
  await b.settle();
  return { a, b };
}

test("hidden and inert when opened as a file", () => {
  const d = makeDevice({ protocol: "file:" });
  assert.equal(d.s, null);
  assert.equal(d.els.sync.hidden, true);
  assert.deepEqual(d.calls, []);
  d.click();
  assert.equal(d.theme, "dark");
});

test("hidden when there is no fetch", () => {
  const els = makeElement();
  els.hidden = true;
  const doc = { getElementById: () => els };
  assert.equal(sync.init({ location: { protocol: "http:" } }, doc, {}, { fetch: null }), null);
  assert.equal(els.hidden, true);
});

test("with sync off the panel shows, and nothing is requested", async () => {
  const d = makeDevice();
  await d.settle();
  assert.equal(d.els.sync.hidden, false);
  assert.equal(d.els["sync-off"].hidden, false);
  assert.equal(d.els["sync-on"].hidden, true);
  d.click();
  d.focus();
  await d.settle();
  assert.deepEqual(d.calls, []);
});

test("turning on sync after a choice stores it under a new code and link", async () => {
  const d = makeDevice();
  d.click(); // dark
  assert.equal(await d.s.enable(), true);
  const id = d.s.syncId;
  assert.ok(sync.isValidId(id));
  assert.equal(d.store.get("syncId"), id);
  assert.equal(d.els["sync-on"].hidden, false);
  assert.equal(d.els["sync-off"].hidden, true);
  assert.equal(d.els["sync-code"].textContent, sync.formatCode(id));
  assert.equal(d.els["sync-link"].value, "http://localhost:8000/#sync=" + id);
  assert.equal(server.store.get(id).theme, "dark");
  assert.equal(server.store.get(id).updatedAt, d.ctl.updatedAt);
});

test("the enable button and copy buttons work", async () => {
  const d = makeDevice();
  d.els["sync-enable"].click();
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(d.s.syncId);
  d.els["sync-copy-code"].click();
  d.els["sync-copy-link"].click();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(d.clipboard, [sync.formatCode(d.s.syncId), d.els["sync-link"].value]);
  d.win.navigator.clipboard = undefined;
  d.els["sync-copy-link"].click();
  assert.equal(d.els["sync-link"].selected, true);
});

test("turning on sync before a choice pushes no theme; devices keep following their OS", async () => {
  const a = makeDevice({ systemDark: true });
  await a.s.enable();
  const id = a.s.syncId;
  assert.deepEqual(server.store.get(id), { theme: null, updatedAt: 0 });
  const b = makeDevice({ systemDark: false });
  assert.equal(await b.s.link(id), true);
  await b.settle();
  assert.equal(a.theme, "dark");
  assert.equal(b.theme, "light");
  assert.equal(b.ctl.userChose, false);
  b.osChange(true);
  assert.equal(b.theme, "dark");
  a.focus();
  await a.settle();
  a.osChange(false);
  assert.equal(a.theme, "light");
  assert.equal(server.store.get(id).theme, null);

  // The first choice anywhere then reaches the other device.
  b.click(); // b: dark -> light
  await b.settle();
  a.focus();
  await a.settle();
  assert.equal(a.theme, "light");
  assert.equal(a.ctl.userChose, true);
});

test("linking pulls the other device's newer theme", async () => {
  const { a, b } = await linkedPair();
  assert.equal(a.theme, "dark");
  assert.equal(b.theme, "dark");
  assert.equal(b.store.get("theme"), "dark");
  assert.equal(b.s.syncId, a.s.syncId);
  assert.match(b.status(), /linked/);
});

test("linking pushes this device's choice when it is newer", async () => {
  const a = makeDevice();
  a.click(); // dark, older
  await a.s.enable();
  await new Promise((r) => setTimeout(r, 5));
  const b = makeDevice({ systemDark: true });
  b.click(); // light, newer
  await b.s.link(a.s.syncId);
  await b.settle();
  assert.equal(b.theme, "light");
  assert.equal(server.store.get(a.s.syncId).theme, "light");
  a.focus();
  await a.settle();
  assert.equal(a.theme, "light");
});

test("a toggle on one device shows on the other after focus or visibility", async () => {
  const { a, b } = await linkedPair();
  a.click(); // light
  await a.settle();
  assert.equal(b.theme, "dark");
  b.visible();
  await b.settle();
  assert.equal(b.theme, "light");
  b.click(); // dark
  await b.settle();
  a.focus();
  await a.settle();
  assert.equal(a.theme, "dark");
  assert.equal(a.status(), "Synced.");
});

test("a remote theme is not echoed back to the server", async () => {
  const { a, b } = await linkedPair();
  a.click();
  await a.settle();
  b.calls.length = 0;
  b.focus();
  await b.settle();
  assert.deepEqual(b.calls, [`GET /api/sync/${a.s.syncId}`]);
});

test("a sync link links the device and leaves the address bar", async () => {
  const a = makeDevice();
  a.click();
  await a.s.enable();
  const b = makeDevice({ hash: "#sync=" + sync.formatCode(a.s.syncId).toLowerCase() });
  await b.settle();
  assert.equal(b.s.syncId, a.s.syncId);
  assert.equal(b.theme, "dark");
  assert.equal(b.win.location.hash, "");
  assert.equal(b.state.replacedWith, "/");
});

test("an invalid sync link is still removed from the address bar", async () => {
  const b = makeDevice({ hash: "#sync=nope" });
  await b.settle();
  assert.equal(b.s.syncId, null);
  assert.equal(b.win.location.hash, "");
  assert.match(b.status(), /isn't valid/);
});

test("a malformed code shows an error with no request; the device stays unlinked", async () => {
  const d = makeDevice();
  d.click();
  d.els["sync-code-input"].value = "ABC";
  let prevented = false;
  d.els["sync-link-form"].dispatch("submit", { preventDefault: () => (prevented = true) });
  await d.settle();
  assert.ok(prevented);
  assert.match(d.status(), /isn't valid/);
  assert.deepEqual(d.calls, []);
  assert.equal(d.s.syncId, null);
  assert.equal(d.theme, "dark");
});

test("an unknown code shows 'no settings found'; the device stays unlinked", async () => {
  const d = makeDevice();
  d.click();
  assert.equal(await d.s.link(ID), false);
  assert.match(d.status(), /No settings were found/);
  assert.equal(d.s.syncId, null);
  assert.equal(d.store.has("syncId"), false);
  assert.equal(d.theme, "dark");
  assert.equal(d.els["sync-off"].hidden, false);
});

test("linking while the server is down fails cleanly", async () => {
  const a = makeDevice();
  await a.s.enable();
  const b = makeDevice();
  b.state.offline = true;
  assert.equal(await b.s.link(a.s.syncId), false);
  assert.match(b.status(), /Couldn't reach/);
  assert.equal(b.s.syncId, null);
  const c = makeDevice({ fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }) });
  assert.equal(await c.s.enable(), false);
  assert.match(c.status(), /Couldn't reach/);
  assert.equal(c.s.syncId, null);
});

test("offline: the device keeps working locally and sends its change when back", async () => {
  const { a, b } = await linkedPair();
  b.state.offline = true;
  b.click(); // light, offline
  await b.settle();
  assert.equal(b.theme, "light");
  assert.equal(b.store.get("theme"), "light");
  assert.match(b.status(), /Couldn't sync/);
  assert.equal(server.store.get(a.s.syncId).theme, "dark");

  // A reload while offline still starts from the local choice and stays linked.
  const b2 = makeDevice({ stored: Object.fromEntries(b.store) });
  b2.state.offline = true;
  await b2.settle();
  assert.equal(b2.theme, "light");
  assert.equal(b2.s.syncId, a.s.syncId);

  b.state.offline = false;
  b.online();
  await b.settle();
  assert.equal(server.store.get(a.s.syncId).theme, "light");
  assert.equal(b.status(), "Synced.");
  a.focus();
  await a.settle();
  assert.equal(a.theme, "light");
});

test("offline changes on both devices: the later one wins on both", async () => {
  const { a, b } = await linkedPair();
  a.state.offline = true;
  b.state.offline = true;
  a.click(); // light, earlier
  await new Promise((r) => setTimeout(r, 5));
  b.click(); // light
  b.click(); // dark, later
  await a.settle();
  await b.settle();
  // The later device reconnects first, the earlier one second: the later still wins.
  b.state.offline = false;
  b.online();
  await b.settle();
  a.state.offline = false;
  a.online();
  await a.settle();
  b.focus();
  await b.settle();
  assert.equal(server.store.get(a.s.syncId).theme, "dark");
  assert.equal(a.theme, "dark");
  assert.equal(b.theme, "dark");
});

test("stopping sync keeps the theme and sends nothing more; others still sync", async () => {
  const { a, b } = await linkedPair();
  const c = makeDevice();
  await c.s.link(a.s.syncId);
  await c.settle();
  b.els["sync-stop"].click();
  assert.equal(b.s.syncId, null);
  assert.equal(b.store.has("syncId"), false);
  assert.equal(b.theme, "dark");
  assert.equal(b.store.get("theme"), "dark");
  assert.equal(b.els["sync-off"].hidden, false);
  b.calls.length = 0;
  b.click(); // light, local only
  b.focus();
  await b.settle();
  assert.deepEqual(b.calls, []);
  assert.equal(server.store.get(a.s.syncId).theme, "dark");

  a.click(); // light
  await a.settle();
  c.focus();
  await c.settle();
  assert.equal(c.theme, "light");
});

test("a linked id whose record is gone unlinks the device", async () => {
  const { a } = await linkedPair();
  server.store.delete(a.s.syncId);
  a.focus();
  await a.settle();
  assert.equal(a.s.syncId, null);
  assert.match(a.status(), /sync is off/);
  assert.equal(a.theme, "dark");
});

test("requests never overlap, and a trigger during a run causes one more run", async () => {
  const { a } = await linkedPair();
  a.calls.length = 0;
  a.state.maxInFlight = 0;
  a.focus();
  a.focus();
  a.visible();
  a.click();
  a.online();
  await a.settle();
  assert.equal(a.state.maxInFlight, 1);
  // First run: GET only (nothing newer). Second run: GET + PUT for the click.
  const gets = a.calls.filter((c) => c.startsWith("GET")).length;
  assert.equal(gets, 2);
  assert.equal(a.calls.filter((c) => c.startsWith("PUT")).length, 1);
});

test("a stored legacy choice (no timestamp) loses to a synced one", async () => {
  const a = makeDevice();
  a.click(); // dark
  await a.s.enable();
  const b = makeDevice({ stored: { theme: "light" } });
  await b.s.link(a.s.syncId);
  await b.settle();
  assert.equal(b.theme, "dark");
});
