// MADZO admin: on phones, keep the open menu button in view in the swipeable menu row.
// Whenever the open tab (or the redrawn menu) changes, centre it.
(function () {
  var lastNav = null, lastOn = null;
  setInterval(function () {
    var nav = document.querySelector('.adm-nav'); if (!nav || window.innerWidth > 760) return;
    var on = [].slice.call(nav.querySelectorAll('button')).filter(function (b) { return getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)'; })[0];
    var key = on ? on.textContent : '';
    if (nav === lastNav && key === lastOn) return;
    lastNav = nav; lastOn = key;
    if (on) nav.scrollLeft = Math.max(0, on.offsetLeft - nav.offsetLeft - nav.clientWidth / 2 + on.offsetWidth / 2);
  }, 300);
})();

// Inside MGMT (admin.html?embed=…): hide admin's own header and footer, show only the page.
if (/[?&]embed=/.test(location.search)) {
  document.documentElement.classList.add('madzo-embed');
  var st = document.createElement('style');
  st.textContent = '.madzo-embed header, .madzo-embed footer { display: none !important; } .madzo-embed body { background: #F1ECE2; }';
  document.head.appendChild(st);
}
