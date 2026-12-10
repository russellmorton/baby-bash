// Vercel Web Analytics. Only on the deployed site: the script isn't there when opened locally or from the launcher.
if (location.protocol === 'https:') {
  const s = document.createElement('script');
  s.src = '/_vercel/insights/script.js';
  document.head.appendChild(s);
}
