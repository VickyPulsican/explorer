// Apply the saved theme before first paint (separate file so the CSP needs no inline scripts).
try { var t = localStorage.getItem('vp-theme'); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
