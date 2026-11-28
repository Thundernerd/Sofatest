(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.SofatestTheme = api;
    if (typeof document !== "undefined") {
      api.init(window, document);
    }
  }
})(typeof self !== "undefined" ? self : this, function () {
  var STORAGE_KEY = "theme";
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
    applyTheme(doc, current);

    var button = doc.getElementById("theme-toggle");
    if (button) {
      button.addEventListener("click", function () {
        current = current === "dark" ? "light" : "dark";
        userChose = true;
        applyTheme(doc, current);
        setStoredTheme(win, current);
      });
    }

    // Follow the OS theme until the user picks one.
    if (win.matchMedia) {
      var mql = win.matchMedia(DARK_QUERY);
      var onChange = function (event) {
        if (userChose) return;
        current = event.matches ? "dark" : "light";
        applyTheme(doc, current);
      };
      if (mql.addEventListener) {
        mql.addEventListener("change", onChange);
      } else if (mql.addListener) {
        mql.addListener(onChange);
      }
    }

    return {
      get theme() {
        return current;
      },
    };
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    getStoredTheme: getStoredTheme,
    setStoredTheme: setStoredTheme,
    systemTheme: systemTheme,
    applyTheme: applyTheme,
    init: init,
  };
});
