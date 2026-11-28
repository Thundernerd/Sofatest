(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.SofatestAccent = api;
    if (typeof document !== "undefined") {
      api.controller = api.init(window, document);
    }
  }
})(typeof self !== "undefined" ? self : this, function () {
  var STORAGE_KEY = "accent";
  // Keep in step with the inline script in index.html (tests/footer.test.js checks it).
  var ACCENTS = ["blue", "green", "purple", "orange", "pink"];
  var DEFAULT = "blue";

  function isAccent(value) {
    return ACCENTS.indexOf(value) !== -1;
  }

  function getStoredAccent(win) {
    try {
      var value = win.localStorage.getItem(STORAGE_KEY);
      return isAccent(value) ? value : DEFAULT;
    } catch (e) {
      return DEFAULT;
    }
  }

  function setStoredAccent(win, accent) {
    try {
      win.localStorage.setItem(STORAGE_KEY, accent);
    } catch (e) {
      // Storage unavailable (private mode, blocked): keep the accent for this session only.
    }
  }

  function radios(doc) {
    var picker = doc.getElementById("accent-picker");
    if (!picker || !picker.querySelectorAll) return [];
    return Array.prototype.slice.call(picker.querySelectorAll('input[name="accent"]'));
  }

  function applyAccent(doc, accent) {
    if (!isAccent(accent)) accent = DEFAULT;
    doc.documentElement.dataset.accent = accent;
    radios(doc).forEach(function (radio) {
      radio.checked = radio.value === accent;
    });
    return accent;
  }

  function init(win, doc) {
    var current = applyAccent(doc, getStoredAccent(win));

    var picker = doc.getElementById("accent-picker");
    if (picker && picker.addEventListener) {
      picker.addEventListener("change", function (event) {
        var value = event && event.target ? event.target.value : null;
        if (!isAccent(value)) return;
        current = applyAccent(doc, value);
        setStoredAccent(win, current);
      });
    }

    return {
      get accent() {
        return current;
      },
    };
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    ACCENTS: ACCENTS,
    DEFAULT: DEFAULT,
    isAccent: isAccent,
    getStoredAccent: getStoredAccent,
    setStoredAccent: setStoredAccent,
    applyAccent: applyAccent,
    init: init,
  };
});
