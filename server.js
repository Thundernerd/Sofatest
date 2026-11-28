// Serves the page and a tiny key-value API for theme sync (DEMO-3).
// Uses only Node's built-in modules: run with `node server.js`.
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { URL } = require("node:url");
const { ALPHABET, ID_LENGTH, isValidId } = require("./sync.js");

const ROOT = __dirname;
const MAX_BODY = 1024;
const THEMES = new Set(["light", "dark"]);

// The only files ever served. Paths are never built from the URL.
const STATIC = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/theme.js", ["theme.js", "text/javascript; charset=utf-8"]],
  ["/sync.js", ["sync.js", "text/javascript; charset=utf-8"]],
  ["/accent.js", ["accent.js", "text/javascript; charset=utf-8"]],
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// 28 characters from the 32-letter alphabet: 140 bits. 256 is a multiple of 32,
// so `byte & 31` is uniform.
function newId() {
  const bytes = crypto.randomBytes(ID_LENGTH);
  let id = "";
  for (const b of bytes) id += ALPHABET[b & 31];
  return id;
}

function loadStore(dataFile) {
  let text;
  try {
    text = fs.readFileSync(dataFile, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return new Map();
    throw e;
  }
  // A corrupt file stops startup rather than being overwritten.
  const data = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`${dataFile} does not hold a sync store`);
  }
  const store = new Map();
  for (const [id, rec] of Object.entries(data)) {
    if (!isValidId(id) || !rec) continue;
    const theme = THEMES.has(rec.theme) ? rec.theme : null;
    const updatedAt = Number.isSafeInteger(rec.updatedAt) && rec.updatedAt >= 0 ? rec.updatedAt : 0;
    store.set(id, { theme, updatedAt });
  }
  return store;
}

// Serialised, atomic writes: write a temp file, then rename it over the real one.
function makeSaver(dataFile, store) {
  let chain = Promise.resolve();
  return function save() {
    chain = chain.then(async () => {
      const data = {};
      for (const [id, rec] of store) data[id] = { theme: rec.theme, updatedAt: rec.updatedAt };
      await fs.promises.mkdir(path.dirname(dataFile), { recursive: true });
      const tmp = `${dataFile}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(data));
      await fs.promises.rename(tmp, dataFile);
    });
    return chain;
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"]);
    if (declared > MAX_BODY) {
      reject(new HttpError(413, "body too large"));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    let done = false;
    req.on("data", (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        done = true;
        reject(new HttpError(413, "body too large"));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!done) {
        done = true;
        resolve(Buffer.concat(chunks).toString("utf8"));
      }
    });
    req.on("error", (err) => {
      if (!done) {
        done = true;
        reject(err);
      }
    });
  });
}

async function readChoice(req, { allowNull }) {
  const text = await readBody(req);
  let body;
  try {
    body = JSON.parse(text);
  } catch (e) {
    throw new HttpError(400, "invalid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "body must be an object");
  }
  const { theme, updatedAt } = body;
  if (!(THEMES.has(theme) || (allowNull && theme === null))) {
    throw new HttpError(400, "theme must be light or dark");
  }
  if (!Number.isSafeInteger(updatedAt) || updatedAt < 0) {
    throw new HttpError(400, "updatedAt must be a non-negative integer");
  }
  return { theme, updatedAt };
}

function createServer({
  dataFile = path.join(ROOT, "data", "sync.json"),
  maxRecords = 100000,
  now = Date.now,
} = {}) {
  const store = loadStore(dataFile);
  const save = makeSaver(dataFile, store);

  function send(res, status, body, type = "application/json; charset=utf-8") {
    res.writeHead(status, {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...(type.startsWith("application/json") ? { "Cache-Control": "no-store" } : {}),
    });
    res.end(type.startsWith("application/json") ? JSON.stringify(body) : body);
  }

  // Timestamps come from the client; cap them at the server clock so a fast clock
  // can't win forever. A slow clock's genuinely later choice may lose, which is accepted.
  const capped = (ms) => Math.min(ms, now());

  async function api(req, res, rest) {
    if (rest === "") {
      if (req.method !== "POST") throw new HttpError(405, "method not allowed");
      const choice = await readChoice(req, { allowNull: true });
      if (store.size >= maxRecords) throw new HttpError(503, "store full");
      let id;
      do id = newId();
      while (store.has(id));
      const rec = choice.theme === null
        ? { theme: null, updatedAt: 0 }
        : { theme: choice.theme, updatedAt: capped(choice.updatedAt) };
      store.set(id, rec);
      await save();
      return send(res, 201, { id, ...rec });
    }

    const id = rest.slice(1);
    if (!rest.startsWith("/") || !isValidId(id)) throw new HttpError(400, "malformed sync id");
    if (req.method !== "GET" && req.method !== "PUT") throw new HttpError(405, "method not allowed");
    const rec = store.get(id);
    if (req.method === "GET") {
      if (!rec) throw new HttpError(404, "no settings for this code");
      return send(res, 200, { theme: rec.theme, updatedAt: rec.updatedAt });
    }

    const choice = await readChoice(req, { allowNull: false });
    if (!rec) throw new HttpError(404, "no settings for this code");
    const updatedAt = capped(choice.updatedAt);
    // Last write wins: only a strictly newer choice replaces the stored one.
    // A record with no choice yet takes any choice.
    let applied = false;
    if (rec.theme === null || updatedAt > rec.updatedAt) {
      rec.theme = choice.theme;
      rec.updatedAt = updatedAt;
      applied = true;
      await save();
    }
    return send(res, 200, { theme: rec.theme, updatedAt: rec.updatedAt, applied });
  }

  function serveStatic(req, res, pathname) {
    const entry = STATIC.get(pathname);
    if (!entry) return send(res, 404, "Not found\n", "text/plain; charset=utf-8");
    if (req.method !== "GET" && req.method !== "HEAD") {
      return send(res, 405, "Method not allowed\n", "text/plain; charset=utf-8");
    }
    const [file, type] = entry;
    fs.readFile(path.join(ROOT, file), (err, data) => {
      if (err) return send(res, 500, "Server error\n", "text/plain; charset=utf-8");
      res.writeHead(200, {
        "Content-Type": type,
        "Content-Length": data.length,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      });
      res.end(req.method === "HEAD" ? undefined : data);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      let pathname;
      try {
        // Prefixing (not resolving) keeps "//x" a path instead of a host.
        pathname = new URL("http://localhost" + req.url).pathname;
      } catch (e) {
        throw new HttpError(400, "bad url");
      }
      if (pathname === "/api/sync" || pathname.startsWith("/api/sync/")) {
        await api(req, res, pathname.slice("/api/sync".length));
      } else if (pathname.startsWith("/api/")) {
        throw new HttpError(404, "not found");
      } else {
        serveStatic(req, res, pathname);
      }
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (!res.headersSent) {
        if (status === 413) res.setHeader("Connection", "close");
        send(res, status, { error: err instanceof HttpError ? err.message : "server error" });
      } else {
        res.destroy();
      }
    }
  });
  server.store = store;
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8000;
  const host = process.env.HOST || "127.0.0.1";
  const dataFile = process.env.SYNC_DATA_FILE
    ? path.resolve(process.env.SYNC_DATA_FILE)
    : path.join(ROOT, "data", "sync.json");
  let server;
  try {
    server = createServer({ dataFile });
  } catch (err) {
    console.error(`Could not read the sync store at ${dataFile}: ${err.message}`);
    process.exit(1);
  }
  server.listen(port, host, () => {
    console.log(`Sofatest is running at http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
  });
}

module.exports = { createServer, newId, loadStore, MAX_BODY };
