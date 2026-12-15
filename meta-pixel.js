// MADZO: Meta Pixel (ID 3066855853685677) — tells Meta Ads which visits turn into product views, carts and orders.
if (!window.__madzoPixelOn) {   // the page framework may run this file twice — start the Pixel once
window.__madzoPixelOn = true;
!function (f, b, e, v, n, t, s) {
  if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
  if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = []; t = b.createElement(e); t.async = !0;
  t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
}(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '3066855853685677');
fbq('track', 'PageView');
}

// Safe helper for the store: never lets tracking break the page (ad blockers, offline, etc.).
// eventID (e.g. the order number) lets Meta match it with a server-side event later without counting twice.
window.madzoPixel = function (event, params, eventID) {
  try { if (window.fbq) window.fbq('track', event, params || {}, eventID ? { eventID: String(eventID) } : undefined); } catch (e) { /* ignore */ }
};
