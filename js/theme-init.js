(function () {
  "use strict";
  var theme = null;
  try {
    var saved = window.localStorage.getItem("prcsousa-theme");
    if (saved === "dark" || saved === "light") {
      theme = saved;
    }
  } catch (e) {
    // Storage access disabled; fall back to browser/OS preference.
  }

  if (!theme) {
    var prefersDark =
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    theme = prefersDark ? "dark" : "light";
  }

  document.documentElement.setAttribute("data-theme", theme);
})();
