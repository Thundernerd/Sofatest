const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const accent = require("../accent.js");
const theme = require("../theme.js");

function makeRadio(value) {
  return { value, checked: false };
}

function makeEnv({ stored = null, storageThrows = false, picker = true } = {}) {
  const radios = accent.ACCENTS.map(makeRadio);
  const listeners = {};
  const pickerEl = {
    querySelectorAll(selector) {
      assert.equal(selector, 'input[name="accent"]');
      return radios;
    },
    addEventListener(type, fn) {
      (listeners[type] ||= []).push(fn);
    },
  };
  const toggleListeners = {};
  const button = {
    textContent: "",
    setAttribute() {},
    addEventListener(type, fn) {
      (toggleListeners[type] ||= []).push(fn);
    },
  };
  const doc = {
    documentElement: { dataset: {} },
    getElementById(id) {
      if (id === "accent-picker") return picker ? pickerEl : null;
      if (id === "theme-toggle") return button;
      return null;
    },
  };
  const store = new Map(stored !== null ? [["accent", stored]] : []);
  const win = {
    localStorage: {
      getItem(k) {
        if (storageThrows) throw new Error("blocked");
        return store.has(k) ? store.get(k) : null;
      },
      setItem(k, v) {
        if (storageThrows) throw new Error("blocked");
        store.set(k, String(v));
      },
    },
  };
  const pick = (value) => {
    const target = radios.find((r) => r.value === value) || { value };
    (listeners.change || []).forEach((fn) => fn({ target }));
  };
  const clickToggle = () => (toggleListeners.click || []).forEach((fn) => fn());
  const checked = () => radios.filter((r) => r.checked).map((r) => r.value);
  return { doc, win, store, radios, pick, clickToggle, checked };
}

// T1: storage
test("the default accent is blue when nothing is stored", () => {
  const { win } = makeEnv();
  assert.equal(accent.getStoredAccent(win), "blue");
  assert.equal(accent.DEFAULT, "blue");
});

test("a valid stored accent is used", () => {
  for (const name of accent.ACCENTS) {
    assert.equal(accent.getStoredAccent(makeEnv({ stored: name }).win), name);
  }
});

test("invalid stored values read as blue", () => {
  for (const bad of ["purple2", "", "Green", "red"]) {
    assert.equal(accent.getStoredAccent(makeEnv({ stored: bad }).win), "blue", bad);
  }
  assert.equal(accent.getStoredAccent(makeEnv({ stored: null }).win), "blue");
});

test("blocked storage does not throw and still applies the accent", () => {
  const env = makeEnv({ storageThrows: true });
  assert.equal(accent.getStoredAccent(env.win), "blue");
  assert.doesNotThrow(() => accent.setStoredAccent(env.win, "green"));
  const ctl = accent.init(env.win, env.doc);
  env.pick("pink");
  assert.equal(env.doc.documentElement.dataset.accent, "pink");
  assert.equal(ctl.accent, "pink");
});

test("setStoredAccent stores under the accent key", () => {
  const env = makeEnv();
  accent.setStoredAccent(env.win, "orange");
  assert.equal(env.store.get("accent"), "orange");
  assert.equal(accent.STORAGE_KEY, "accent");
});

// T2: UI
test("init applies the stored accent and checks its swatch", () => {
  const env = makeEnv({ stored: "purple" });
  const ctl = accent.init(env.win, env.doc);
  assert.equal(env.doc.documentElement.dataset.accent, "purple");
  assert.deepEqual(env.checked(), ["purple"]);
  assert.equal(ctl.accent, "purple");
});

test("init with nothing stored checks blue", () => {
  const env = makeEnv();
  accent.init(env.win, env.doc);
  assert.equal(env.doc.documentElement.dataset.accent, "blue");
  assert.deepEqual(env.checked(), ["blue"]);
});

test("picking a swatch applies and stores it", () => {
  const env = makeEnv();
  const ctl = accent.init(env.win, env.doc);
  env.pick("green");
  assert.equal(env.doc.documentElement.dataset.accent, "green");
  assert.equal(env.store.get("accent"), "green");
  assert.deepEqual(env.checked(), ["green"]);
  assert.equal(ctl.accent, "green");
  env.pick("blue");
  assert.equal(env.store.get("accent"), "blue");
  assert.equal(env.doc.documentElement.dataset.accent, "blue");
});

test("an unknown value is ignored", () => {
  const env = makeEnv({ stored: "orange" });
  accent.init(env.win, env.doc);
  env.pick("chartreuse");
  assert.equal(env.doc.documentElement.dataset.accent, "orange");
  assert.equal(env.store.get("accent"), "orange");
});

test("a missing picker does not throw and still applies the stored accent", () => {
  const env = makeEnv({ stored: "pink", picker: false });
  assert.doesNotThrow(() => accent.init(env.win, env.doc));
  assert.equal(env.doc.documentElement.dataset.accent, "pink");
});

test("applyAccent falls back to blue for unknown values", () => {
  const env = makeEnv();
  assert.equal(accent.applyAccent(env.doc, "nope"), "blue");
  assert.equal(env.doc.documentElement.dataset.accent, "blue");
});

test("the accent and the theme do not change each other", () => {
  const env = makeEnv();
  env.win.matchMedia = () => ({ matches: false, addEventListener() {} });
  theme.init(env.win, env.doc);
  accent.init(env.win, env.doc);
  assert.equal(env.doc.documentElement.dataset.theme, "light");
  env.pick("green");
  assert.equal(env.doc.documentElement.dataset.theme, "light");
  env.clickToggle();
  assert.equal(env.doc.documentElement.dataset.theme, "dark");
  assert.equal(env.doc.documentElement.dataset.accent, "green");
  assert.equal(env.store.get("accent"), "green");
});

test("index.html has a swatch for every accent, and nothing else", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const values = [...html.matchAll(/<input[^>]*name="accent"[^>]*value="([^"]+)"/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(values, accent.ACCENTS);
  assert.match(html, /<script src="accent.js" defer><\/script>/);
});

// T4: contrast
const css = fs.readFileSync(path.join(__dirname, "..", "styles.css"), "utf8");

function block(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = css.match(new RegExp("(?:^|\\n)" + escaped + "\\s*\\{([^}]*)\\}"));
  return m ? m[1] : null;
}

function prop(body, name) {
  const m = body && body.match(new RegExp(name + ":\\s*(#[0-9a-fA-F]{6})"));
  return m ? m[1] : null;
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const themes = {
  light: block(':root,\n[data-theme="light"]'),
  dark: block('[data-theme="dark"]'),
};

function accentFor(name, mode) {
  if (name === accent.DEFAULT) return prop(themes[mode], "--accent");
  const selector =
    mode === "light"
      ? `[data-accent="${name}"]`
      : `[data-theme="dark"][data-accent="${name}"]`;
  return prop(block(selector), "--accent");
}

test("styles.css defines both shades of every accent", () => {
  assert.ok(themes.light && themes.dark, "theme blocks not found");
  for (const name of accent.ACCENTS) {
    for (const mode of ["light", "dark"]) {
      assert.ok(accentFor(name, mode), `${name} has no ${mode} shade`);
    }
  }
});

test("every accent reaches 4.5:1 on its theme's backgrounds", () => {
  for (const mode of ["light", "dark"]) {
    const bg = prop(themes[mode], "--bg");
    const headerBg = prop(themes[mode], "--header-bg");
    for (const name of accent.ACCENTS) {
      const color = accentFor(name, mode);
      for (const back of [bg, headerBg]) {
        const ratio = contrast(color, back);
        assert.ok(ratio >= 4.5, `${name} ${mode} ${color} on ${back}: ${ratio.toFixed(2)}`);
      }
    }
  }
});

test("each swatch shows the shade the visitor gets in each theme", () => {
  for (const name of accent.ACCENTS) {
    const light = prop(block(`.accent-swatch[value="${name}"]`), "--swatch");
    const dark = prop(block(`[data-theme="dark"] .accent-swatch[value="${name}"]`), "--swatch");
    assert.equal(light, accentFor(name, "light"), `${name} light swatch`);
    assert.equal(dark, accentFor(name, "dark"), `${name} dark swatch`);
  }
});
