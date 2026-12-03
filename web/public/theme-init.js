// Applies the saved appearance (or the device setting) before the first paint, so there is no flash.
// A separate file (not inline) because the site's Content-Security-Policy allows only its own scripts.
(function () {
  var choice = null; try { choice = localStorage.getItem('ae-theme'); } catch (e) {}
  var dark = choice === 'dark' || (choice !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var root = document.documentElement; root.dataset.theme = dark ? 'dark' : 'light'; root.style.colorScheme = dark ? 'dark' : 'light';
  var meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', dark ? '#111a2b' : '#ffffff');
})();
