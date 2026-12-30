// Lets the app open quickly and without a connection. It always asks the internet first and
// uses its saved copy only when that fails, so a new version of the site shows up by itself.
// The prayers, songs and sign-ups come from Supabase and are never saved here.
// This file replaces the old site's 'ortho-tselot-v12' worker; keep the name sw.js.
const CACHE = 'tselot-bet-v1';
const SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js'; // same address as in index.html
const SHELL = ['./', 'style.css', 'config.js', 'api.js', 'day.js', 'app.js', 'manifest.json',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png'].map((p) => new URL(p, self.location).href);

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll([...SHELL, SDK].map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => k !== CACHE);
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();
    // Phones that still show the old site's saved pages move to the new one straight away.
    if (old.some((k) => k.startsWith('ortho-tselot'))) {
      for (const client of await self.clients.matchAll({ type: 'window' })) client.navigate(client.url).catch(() => {});
    }
  })());
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = event.request.url.split(/[?#]/)[0];
  if (!SHELL.includes(url) && url !== SDK) return; // everything else goes to the internet as usual
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await (url === SDK ? fetch(event.request) : fetch(url, { cache: 'no-cache' }));
      if (res.ok) event.waitUntil(cache.put(url, res.clone()));
      return res;
    } catch (err) {
      const saved = await cache.match(url);
      if (saved) return saved;
      throw err;
    }
  })());
});
