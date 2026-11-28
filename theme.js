(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.SofatestTheme = api;
    if (typeof document !== "undefined") {
      // Kept so sync.js can hear about clicks and apply themes from other devices.
      api.controller = api.init(window, document);
      // Text size is device-only: it has its own controller, which sync.js never reads.
      api.textSizeController = api.textSize.init(window, document);
    }
  }
})(typeof self !== "undefined" ? self : this, function () {
  var STORAGE_KEY = "theme";
  var UPDATED_KEY = "themeUpdatedAt";
  var DARK_QUERY = "(prefers-color-scheme: dark)";

  function getStoredTheme(win) {
    try {
      var value = win.localStorage.getItem(STORAGE_KEY);
      return value === "light" || value === "dark" ? value : null;
    } catch (e) {
      return null;
    }
  }

  function setStoredTheme(win, theme) {
    try {
      win.localStorage.setItem(STORAGE_KEY, theme);
    } catch (e) {
      // Storage unavailable (private mode, blocked): keep the theme for this session only.
    }
  }

  // When the stored choice was made (ms since epoch). Missing or invalid reads as 0,
  // so a choice made before timestamps existed loses to any synced choice.
  function getStoredUpdatedAt(win) {
    try {
      var n = Number(win.localStorage.getItem(UPDATED_KEY));
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    } catch (e) {
      return 0;
    }
  }

  function setStoredUpdatedAt(win, ms) {
    try {
      win.localStorage.setItem(UPDATED_KEY, String(ms));
    } catch (e) {
      // Storage unavailable: keep it for this session only.
    }
  }

  function systemTheme(win) {
    try {
      return win.matchMedia && win.matchMedia(DARK_QUERY).matches ? "dark" : "light";
    } catch (e) {
      return "light";
    }
  }

  function applyTheme(doc, theme) {
    doc.documentElement.dataset.theme = theme;
    var button = doc.getElementById("theme-toggle");
    if (button) {
      var dark = theme === "dark";
      button.setAttribute("aria-pressed", dark ? "true" : "false");
      // The label shows the theme a click switches to.
      button.textContent = dark ? "☀️ Light" : "🌙 Dark";
    }
  }

  function init(win, doc) {
    var current = getStoredTheme(win) || systemTheme(win);
    var userChose = getStoredTheme(win) !== null;
    var updatedAt = userChose ? getStoredUpdatedAt(win) : 0;
    var listeners = [];
    applyTheme(doc, current);

    var button = doc.getElementById("theme-toggle");
    if (button) {
      button.addEventListener("click", function () {
        current = current === "dark" ? "light" : "dark";
        userChose = true;
        updatedAt = Date.now();
        applyTheme(doc, current);
        setStoredTheme(win, current);
        setStoredUpdatedAt(win, updatedAt);
        var change = { theme: current, updatedAt: updatedAt };
        listeners.slice().forEach(function (fn) {
          try {
            fn(change);
          } catch (e) {
            // A failing listener must not break the toggle.
          }
        });
      });
    }

    // Follow the OS theme until the user picks one.
    if (win.matchMedia) {
      var mql = win.matchMedia(DARK_QUERY);
      var onOsChange = function (event) {
        if (userChose) return;
        current = event.matches ? "dark" : "light";
        applyTheme(doc, current);
      };
      if (mql.addEventListener) {
        mql.addEventListener("change", onOsChange);
      } else if (mql.addListener) {
        mql.addListener(onOsChange);
      }
    }

    return {
      get theme() {
        return current;
      },
      get updatedAt() {
        return updatedAt;
      },
      get userChose() {
        return userChose;
      },
      // Calls fn({ theme, updatedAt }) after each click on the toggle.
      onChange: function (fn) {
        listeners.push(fn);
      },
      // Applies a choice made on another device. It does not call the onChange
      // listeners, so a remote value is never echoed back to the server.
      applyRemote: function (theme, ms) {
        if (theme !== "light" && theme !== "dark") return;
        current = theme;
        userChose = true;
        updatedAt = ms;
        applyTheme(doc, current);
        setStoredTheme(win, current);
        setStoredUpdatedAt(win, ms);
      },
    };
  }

  // --- Text size (device only, never synced) ---------------------------------
  // Kept apart from the theme controller above, so sync.js cannot see it.
  var SIZE_KEY = "textSize";
  var SIZES = ["small", "medium", "large"];
  var DEFAULT_SIZE = "medium";

  function isSize(value) {
    return SIZES.indexOf(value) !== -1;
  }

  function getStoredSize(win) {
    try {
      var value = win.localStorage.getItem(SIZE_KEY);
      return isSize(value) ? value : null;
    } catch (e) {
      return null;
    }
  }

  function setStoredSize(win, size) {
    try {
      win.localStorage.setItem(SIZE_KEY, size);
    } catch (e) {
      // Storage unavailable: keep the size for this page view only.
    }
  }

  function sizeButtons(doc) {
    var group = doc.getElementById("text-size");
    if (!group || !group.querySelectorAll) return [];
    return Array.prototype.slice.call(group.querySelectorAll("[data-size]"));
  }

  function applySize(doc, size) {
    doc.documentElement.dataset.textSize = size;
    sizeButtons(doc).forEach(function (button) {
      var active = button.dataset.size === size;
      button.setAttribute("aria-pressed", active ? "true" : "false");
      if (button.classList) button.classList.toggle("is-active", active);
    });
  }

  function initSize(win, doc) {
    var current = getStoredSize(win) || DEFAULT_SIZE;
    applySize(doc, current);
    sizeButtons(doc).forEach(function (button) {
      button.addEventListener("click", function () {
        var size = button.dataset.size;
        if (!isSize(size)) return;
        current = size;
        applySize(doc, current);
        setStoredSize(win, current);
      });
    });
    return {
      get size() {
        return current;
      },
    };
  }

  return {
    textSize: {
      STORAGE_KEY: SIZE_KEY,
      SIZES: SIZES.slice(),
      DEFAULT: DEFAULT_SIZE,
      getStored: getStoredSize,
      setStored: setStoredSize,
      apply: applySize,
      init: initSize,
    },
    STORAGE_KEY: STORAGE_KEY,
    UPDATED_KEY: UPDATED_KEY,
    getStoredTheme: getStoredTheme,
    setStoredTheme: setStoredTheme,
    getStoredUpdatedAt: getStoredUpdatedAt,
    setStoredUpdatedAt: setStoredUpdatedAt,
    systemTheme: systemTheme,
    applyTheme: applyTheme,
    init: init,
  };
});
