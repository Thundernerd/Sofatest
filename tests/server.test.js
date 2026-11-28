const test = require("node:test");
const { before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { createServer, newId } = require("../server.js");
const { isValidId } = require("../sync.js");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sofatest-server-"));
let server;
let base;
let dataFile;

function start(opts) {
  const s = createServer(opts);
  return new Promise((resolve) => {
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
}
const stop = (s) => new Promise((resolve) => s.close(resolve));
const urlOf = (s) => `http://127.0.0.1:${s.address().port}`;

function api(method, p, body, raw) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = raw ? body : JSON.stringify(body);
  }
  return fetch(base + p, init);
}

async function create(theme = "dark", updatedAt = Date.now() - 1000) {
  const res = await api("POST", "/api/sync", { theme, updatedAt });
  assert.equal(res.status, 201);
  return res.json();
}

// Sends a request line verbatim, so the path isn't normalised by a client.
function rawGet(p) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(server.address().port, "127.0.0.1", () => {
      sock.write(`GET ${p} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
    });
    let out = "";
    sock.on("data", (d) => (out += d));
    sock.on("end", () => resolve(out));
    sock.on("error", reject);
  });
}

before(async () => {
  dataFile = path.join(tmp, "data", "sync.json");
  server = await start({ dataFile });
  base = urlOf(server);
});

after(async () => {
  await stop(server);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("ids are 28 Crockford base32 characters and differ", () => {
  const a = newId();
  const b = newId();
  assert.ok(isValidId(a));
  assert.ok(isValidId(b));
  assert.notEqual(a, b);
});

test("POST creates a record that GET reads", async () => {
  const at = Date.now() - 5000;
  const rec = await create("dark", at);
  assert.ok(isValidId(rec.id));
  assert.equal(rec.theme, "dark");
  assert.equal(rec.updatedAt, at);
  const res = await api("GET", `/api/sync/${rec.id}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { theme: "dark", updatedAt: at });
});

test("POST with no choice stores theme null at time 0", async () => {
  const res = await api("POST", "/api/sync", { theme: null, updatedAt: 12345 });
  assert.equal(res.status, 201);
  const rec = await res.json();
  assert.equal(rec.theme, null);
  assert.equal(rec.updatedAt, 0);
});

test("PUT writes a newer choice", async () => {
  const rec = await create("dark", 1000);
  const res = await api("PUT", `/api/sync/${rec.id}`, { theme: "light", updatedAt: 2000 });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { theme: "light", updatedAt: 2000, applied: true });
  const got = await (await api("GET", `/api/sync/${rec.id}`)).json();
  assert.deepEqual(got, { theme: "light", updatedAt: 2000 });
});

test("PUT ignores older and equal writes and returns the stored value", async () => {
  const rec = await create("dark", 5000);
  for (const updatedAt of [4000, 5000]) {
    const res = await api("PUT", `/api/sync/${rec.id}`, { theme: "light", updatedAt });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { theme: "dark", updatedAt: 5000, applied: false });
  }
});

test("a record with no choice takes any choice, even at time 0", async () => {
  const res = await api("POST", "/api/sync", { theme: null, updatedAt: 0 });
  const { id } = await res.json();
  const put = await api("PUT", `/api/sync/${id}`, { theme: "dark", updatedAt: 0 });
  assert.deepEqual(await put.json(), { theme: "dark", updatedAt: 0, applied: true });
});

test("a future updatedAt is capped at the server clock", async () => {
  const before = Date.now();
  const rec = await create("dark", before + 10 * 365 * 24 * 3600 * 1000);
  assert.ok(rec.updatedAt >= before && rec.updatedAt <= Date.now());
  const res = await api("PUT", `/api/sync/${rec.id}`, { theme: "light", updatedAt: 9e15 });
  const stored = await res.json();
  assert.ok(stored.updatedAt <= Date.now());
});

test("unknown ids get 404 on GET and PUT; PUT can't create records", async () => {
  const id = newId();
  assert.equal((await api("GET", `/api/sync/${id}`)).status, 404);
  assert.equal((await api("PUT", `/api/sync/${id}`, { theme: "dark", updatedAt: 1 })).status, 404);
  assert.equal((await api("GET", `/api/sync/${id}`)).status, 404);
});

test("invalid input gets 400 and the server stays up", async () => {
  const { id } = await create();
  const cases = [
    ["GET", "/api/sync/short", undefined],
    ["GET", `/api/sync/${id.slice(0, 27)}U`, undefined],
    ["GET", `/api/sync/${id.toLowerCase()}`, undefined],
    ["GET", `/api/sync/${id}/extra`, undefined],
    ["POST", "/api/sync", { theme: "purple", updatedAt: 1 }],
    ["POST", "/api/sync", { theme: "dark", updatedAt: "1" }],
    ["POST", "/api/sync", { theme: "dark", updatedAt: -1 }],
    ["POST", "/api/sync", { theme: "dark", updatedAt: 1.5 }],
    ["POST", "/api/sync", { theme: "dark" }],
    ["POST", "/api/sync", [1, 2]],
    ["POST", "/api/sync", "null", true],
    ["POST", "/api/sync", "{not json", true],
    ["PUT", `/api/sync/${id}`, { theme: null, updatedAt: Date.now() }],
    ["PUT", `/api/sync/${id}`, { theme: "dark", updatedAt: Infinity }],
  ];
  for (const [method, p, body, raw] of cases) {
    const res = await api(method, p, body, raw);
    assert.equal(res.status, 400, `${method} ${p} ${JSON.stringify(body)}`);
    assert.ok((await res.json()).error);
  }
  assert.equal((await api("GET", `/api/sync/${id}`)).status, 200);
});

test("an oversized body gets 413 and the server stays up", async () => {
  const big = JSON.stringify({ theme: "dark", updatedAt: 1, pad: "x".repeat(5000) });
  const res = await api("POST", "/api/sync", big, true);
  assert.equal(res.status, 413);
  assert.equal((await api("GET", "/")).status, 200);
});

test("wrong methods get 405", async () => {
  const { id } = await create();
  assert.equal((await api("GET", "/api/sync")).status, 405);
  assert.equal((await api("DELETE", `/api/sync/${id}`)).status, 405);
  assert.equal((await api("POST", `/api/sync/${id}`, {})).status, 405);
  assert.equal((await api("POST", "/index.html", {})).status, 405);
  assert.equal((await api("GET", `/api/sync/${id}`)).status, 200);
});

test("serves only the allow-listed static files", async () => {
  for (const [p, type] of [
    ["/", "text/html"],
    ["/index.html", "text/html"],
    ["/styles.css", "text/css"],
    ["/theme.js", "text/javascript"],
    ["/sync.js", "text/javascript"],
    ["/accent.js", "text/javascript"],
  ]) {
    const res = await api("GET", p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get("content-type"), new RegExp(type));
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  }
  const index = await (await api("GET", "/")).text();
  assert.match(index, /id="theme-toggle"/);
  assert.match(index, /id="footer-year"/);
  for (const p of [
    "/server.js",
    "/README.md",
    "/data/sync.json",
    "/tests/server.test.js",
    "/.git/config",
    "/api/other",
  ]) {
    assert.equal((await api("GET", p)).status, 404, p);
  }
});

test("path traversal is not served", async () => {
  for (const p of [
    "/../server.js",
    "/%2e%2e/server.js",
    "/..%2fserver.js",
    "/%2e%2e%2fserver.js",
    "/data%2fsync.json",
    "//server.js",
    "/theme.js/../server.js",
  ]) {
    const out = await rawGet(p);
    const status = out.split(" ")[1];
    assert.notEqual(status, "200", `${p} was served`);
    assert.doesNotMatch(out, /createServer|theme-toggle/, p);
  }
});

test("records persist across a restart, and the file holds only ids, themes and times", async () => {
  const file = path.join(tmp, "persist", "sync.json");
  let s = await start({ dataFile: file });
  base = urlOf(s);
  const a = await create("light", 1111);
  await api("POST", "/api/sync", { theme: null, updatedAt: 0 });
  await stop(s);

  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(Object.keys(data).length, 2);
  for (const [id, rec] of Object.entries(data)) {
    assert.ok(isValidId(id));
    assert.deepEqual(Object.keys(rec).sort(), ["theme", "updatedAt"]);
    assert.ok(rec.theme === null || rec.theme === "light" || rec.theme === "dark");
    assert.equal(typeof rec.updatedAt, "number");
  }

  s = await start({ dataFile: file });
  base = urlOf(s);
  const got = await (await api("GET", `/api/sync/${a.id}`)).json();
  assert.deepEqual(got, { theme: "light", updatedAt: 1111 });
  await stop(s);
  base = urlOf(server);
});

test("a corrupt data file stops startup instead of being overwritten", () => {
  const file = path.join(tmp, "corrupt.json");
  fs.writeFileSync(file, "{oops");
  assert.throws(() => createServer({ dataFile: file }));
  assert.equal(fs.readFileSync(file, "utf8"), "{oops");
});

test("POST beyond maxRecords gets 503", async () => {
  const s = await start({ dataFile: path.join(tmp, "cap.json"), maxRecords: 2 });
  base = urlOf(s);
  await create();
  await create();
  const res = await api("POST", "/api/sync", { theme: "dark", updatedAt: 1 });
  assert.equal(res.status, 503);
  await stop(s);
  base = urlOf(server);
});
