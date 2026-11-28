// Theme sync across devices with an anonymous sync code (DEMO-3).
// The pure helpers (code format, merge) are shared with server.js; init() wires the
// sync panel in the browser. Needs theme.js to have run first (its controller).
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.SofatestSync = api;
    if (typeof document !== "undefined" && root.SofatestTheme && root.SofatestTheme.controller) {
      api.controller = api.init(window, document, root.SofatestTheme.controller, {
        fetch: typeof fetch === "function" ? fetch.bind(root) : null,
      });
    }
  }
})(typeof self !== "undefined" ? self : this, function () {
  // Crockford base32: no I, L, O or U.
  var ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  var ID_LENGTH = 28; // 28 x 5 bits = 140 random bits
  var ID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{28}$/;
  var SYNC_KEY = "syncId";
  var API = "/api/sync";

  function isValidId(id) {
    return typeof id === "string" && ID_PATTERN.test(id);
  }

  // Accepts what a person might type: any case, spaces and hyphens, O for 0, I/L for 1.
  function normalizeCode(input) {
    if (typeof input !== "string") return null;
    var id = input
      .toUpperCase()
      .replace(/[\s-]+/g, "")
      .replace(/O/g, "0")
      .replace(/[IL]/g, "1");
    return isValidId(id) ? id : null;
  }

  function formatCode(id) {
    return id.match(/.{1,4}/g).join("-");
  }

  function linkFor(location, id) {
    return location.origin + location.pathname + "#sync=" + id;
  }

  // Last write wins. local/remote are { theme: "light" | "dark" | null, updatedAt }.
  // A side without a choice (theme null) never wins. On a timestamp tie the server's
  // value is kept, as the server does; with equal themes there is nothing to do.
  function merge(local, remote) {
    var lt = local && local.theme ? local.theme : null;
    var rt = remote && remote.theme ? remote.theme : null;
    if (!lt && !rt) return "none";
    if (!lt) return "pull";
    if (!rt) return "push";
    var la = Number(local.updatedAt) || 0;
    var ra = Number(remote.updatedAt) || 0;
    if (la > ra) return "push";
    if (la < ra) return "pull";
    return lt === rt ? "none" : "pull";
  }

  function getStoredId(win) {
    try {
      var id = win.localStorage.getItem(SYNC_KEY);
      return isValidId(id) ? id : null;
    } catch (e) {
      return null;
    }
  }

  function setStoredId(win, id) {
    try {
      if (id) win.localStorage.setItem(SYNC_KEY, id);
      else win.localStorage.removeItem(SYNC_KEY);
    } catch (e) {
      // Storage unavailable: the link lasts for this page only.
    }
  }

  function init(win, doc, controller, opts) {
    var doFetch = opts && opts.fetch;
    var section = doc.getElementById("sync");
    var protocol = win.location && win.location.protocol;
    // Opened as a file (or no fetch): no server to sync with, so stay hidden.
    if (!section || !controller || !doFetch || (protocol !== "http:" && protocol !== "https:")) {
      return null;
    }

    var el = function (id) {
      return doc.getElementById(id);
    };
    var offPanel = el("sync-off");
    var onPanel = el("sync-on");
    var codeOut = el("sync-code");
    var linkOut = el("sync-link");
    var statusOut = el("sync-status");
    var codeInput = el("sync-code-input");

    var syncId = getStoredId(win);
    var running = null;
    var again = false;

    function setStatus(text) {
      if (statusOut) statusOut.textContent = text;
    }

    function render() {
      if (offPanel) offPanel.hidden = !!syncId;
      if (onPanel) onPanel.hidden = !syncId;
      if (syncId) {
        if (codeOut) codeOut.textContent = formatCode(syncId);
        if (linkOut) linkOut.value = linkFor(win.location, syncId);
      }
    }

    function local() {
      return controller.userChose
        ? { theme: controller.theme, updatedAt: controller.updatedAt }
        : { theme: null, updatedAt: 0 };
    }

    function request(method, id, body) {
      var init = { method: method, headers: {} };
      if (body) {
        init.headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(body);
      }
      return Promise.resolve().then(function () {
        return doFetch(id ? API + "/" + id : API, init);
      });
    }

    function readRecord(res) {
      return res.json().then(function (rec) {
        if (!rec || typeof rec !== "object") throw new Error("bad response");
        return rec;
      });
    }

    function link(id) {
      syncId = id;
      setStoredId(win, id);
      render();
    }

    function unlink() {
      syncId = null;
      setStoredId(win, null);
      render();
    }

    // Brings this device and the server's record for id into line (last write wins).
    function reconcile(id, remote) {
      var action = merge(local(), remote);
      if (action === "pull") {
        controller.applyRemote(remote.theme, remote.updatedAt);
        return Promise.resolve();
      }
      if (action !== "push") return Promise.resolve();
      return request("PUT", id, local()).then(function (res) {
        if (res.status === 404) throw notFound();
        if (!res.ok) throw new Error("sync failed");
        return readRecord(res).then(function (stored) {
          // Another device's value may be newer than ours: take it. Never push again here.
          if (id === syncId && merge(local(), stored) === "pull") {
            controller.applyRemote(stored.theme, stored.updatedAt);
          }
        });
      });
    }

    function notFound() {
      var err = new Error("not found");
      err.notFound = true;
      return err;
    }

    function runOnce() {
      var id = syncId;
      return request("GET", id)
        .then(function (res) {
          if (res.status === 404) throw notFound();
          if (!res.ok) throw new Error("sync failed");
          return readRecord(res);
        })
        .then(function (remote) {
          if (id !== syncId) return; // stopped or relinked meanwhile
          return reconcile(id, remote);
        })
        .then(
          function () {
            if (id === syncId) setStatus("Synced.");
          },
          function (err) {
            if (id !== syncId) return;
            if (err && err.notFound) {
              unlink();
              setStatus("No settings were found for this device's sync code, so sync is off.");
            } else {
              setStatus("Couldn't sync, will try again.");
            }
          }
        );
    }

    // One request chain at a time; a trigger during a run causes exactly one more run.
    function sync() {
      if (!syncId) return Promise.resolve();
      if (running) {
        again = true;
        return running;
      }
      running = runOnce().then(function () {
        running = null;
        if (again) {
          again = false;
          return sync();
        }
      });
      return running;
    }

    function idle() {
      return running ? running.then(idle) : Promise.resolve();
    }

    function linkWithCode(input) {
      var id = normalizeCode(input);
      if (!id) {
        setStatus("That code isn't valid.");
        return Promise.resolve(false);
      }
      setStatus("Linking…");
      return request("GET", id)
        .then(function (res) {
          if (res.status === 404) throw notFound();
          if (!res.ok) throw new Error("server error");
          return readRecord(res);
        })
        .then(function (remote) {
          link(id);
          if (codeInput) codeInput.value = "";
          return reconcile(id, remote).then(
            function () {
              setStatus("This device is linked and synced.");
            },
            function () {
              setStatus("This device is linked, but couldn't sync. It will try again.");
            }
          );
        })
        .then(
          function () {
            return true;
          },
          function (err) {
            setStatus(
              err && err.notFound
                ? "No settings were found for this code."
                : "Couldn't reach the sync server."
            );
            return false;
          }
        );
    }

    function enable() {
      setStatus("Turning on sync…");
      return request("POST", null, local())
        .then(function (res) {
          if (!res.ok) throw new Error("server error");
          return readRecord(res);
        })
        .then(function (rec) {
          if (!isValidId(rec.id)) throw new Error("bad id");
          link(rec.id);
          setStatus("Sync is on. Use the code or the link on your other devices.");
          return true;
        })
        .catch(function () {
          setStatus("Couldn't reach the sync server.");
          return false;
        });
    }

    function stop() {
      unlink();
      setStatus("Sync is off on this device. It keeps its current theme.");
    }

    function copy(text, input) {
      var clip = win.navigator && win.navigator.clipboard;
      if (clip && clip.writeText) {
        return clip.writeText(text).then(
          function () {
            setStatus("Copied.");
          },
          function () {
            if (input && input.select) input.select();
          }
        );
      }
      if (input && input.select) input.select();
      return Promise.resolve();
    }

    function on(id, type, fn) {
      var node = el(id);
      if (node) node.addEventListener(type, fn);
    }

    on("sync-enable", "click", function () {
      enable();
    });
    on("sync-link-form", "submit", function (event) {
      if (event && event.preventDefault) event.preventDefault();
      linkWithCode(codeInput ? codeInput.value : "");
    });
    on("sync-stop", "click", stop);
    on("sync-copy-code", "click", function () {
      if (syncId) copy(formatCode(syncId), null);
    });
    on("sync-copy-link", "click", function () {
      if (syncId) copy(linkFor(win.location, syncId), linkOut);
    });

    controller.onChange(function () {
      sync();
    });
    if (doc.addEventListener) {
      doc.addEventListener("visibilitychange", function () {
        if (doc.visibilityState === "visible") sync();
      });
    }
    if (win.addEventListener) {
      win.addEventListener("focus", function () {
        sync();
      });
      win.addEventListener("online", function () {
        sync();
      });
    }

    // A sync link (#sync=CODE): read it, take it out of the address bar, then link.
    function fromHash() {
      var match = /^#sync=(.*)$/.exec((win.location && win.location.hash) || "");
      if (!match) return null;
      try {
        if (win.history && win.history.replaceState) {
          win.history.replaceState(null, "", win.location.pathname + (win.location.search || ""));
        }
      } catch (e) {
        // Leave the address as it is if it can't be changed.
      }
      var code;
      try {
        code = decodeURIComponent(match[1]);
      } catch (e) {
        code = match[1];
      }
      return linkWithCode(code);
    }

    if (win.addEventListener) {
      win.addEventListener("hashchange", function () {
        fromHash();
      });
    }

    section.hidden = false;
    render();
    var ready = fromHash() || sync();

    return {
      get syncId() {
        return syncId;
      },
      ready: ready,
      link: linkWithCode,
      enable: enable,
      stop: stop,
      sync: sync,
      idle: idle,
    };
  }

  return {
    ALPHABET: ALPHABET,
    ID_LENGTH: ID_LENGTH,
    SYNC_KEY: SYNC_KEY,
    isValidId: isValidId,
    normalizeCode: normalizeCode,
    formatCode: formatCode,
    linkFor: linkFor,
    merge: merge,
    getStoredId: getStoredId,
    setStoredId: setStoredId,
    init: init,
  };
});
