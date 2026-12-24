/* Hirnblitz: Service Worker für den Offline-Betrieb der gehosteten Fassung (A-05).
   Liefert App, Manifest und Symbole aus dem Zwischenspeicher und lädt im Hintergrund nach.
   Dateien im Ordner kataloge/ kommen zuerst aus dem Netz und nur offline aus dem Speicher.
   Hat sich die App geändert, meldet er „neueVersion“; die App bietet dann das Neuladen an.
   Gespeichert werden nur die festen Dateien und Dateien aus kataloge/, jeweils ohne Suchteil (?…), damit fremde
   Adressvarianten keine Kopien anlegen (SI-11). Beim Aktivieren fallen alle anderen Einträge weg. */
const SPEICHER = "hirnblitz";
const DATEIEN = ["./", "./index.html", "./manifest.webmanifest", "./symbol-180.png", "./symbol-192.png", "./symbol-512.png"];
let neueVersion = false;

self.addEventListener("install", ev => {
  ev.waitUntil(caches.open(SPEICHER).then(c => c.addAll(DATEIEN)).then(() => self.skipWaiting()));
});
const BASIS = new URL("./", self.location).pathname;
const ERLAUBT = new Set(DATEIEN.map(d => new URL(d, self.location).pathname));
/* Schlüssel ohne Suchteil und Anker; null, wenn die Adresse nicht gespeichert werden darf. */
function schluessel(url){
  const u = new URL(url);
  if(u.origin !== self.location.origin) return null;
  if(ERLAUBT.has(u.pathname) || (u.pathname.startsWith(BASIS + "kataloge/") && !u.pathname.slice(BASIS.length + 9).includes("/"))) return u.origin + u.pathname;
  return null;
}
self.addEventListener("activate", ev => {
  ev.waitUntil(caches.open(SPEICHER).then(async c => {
    for(const a of await c.keys()) if(schluessel(a.url) !== a.url) await c.delete(a);
  }).then(() => self.clients.claim()));
});

async function melden(){
  neueVersion = true;
  for(const c of await self.clients.matchAll({ type: "window" })) c.postMessage({ art: "neueVersion" });
}
self.addEventListener("message", ev => {
  if(ev.data && ev.data.art === "status" && neueVersion && ev.source) ev.source.postMessage({ art: "neueVersion" });
});

self.addEventListener("fetch", ev => {
  const anfrage = ev.request;
  if(anfrage.method !== "GET") return;
  const key = schluessel(anfrage.url);
  if(!key) return;
  const istSeite = anfrage.mode === "navigate";
  /* Bereitgestellte Kataloge: zuerst aus dem Netz, damit neue Fassungen sofort ankommen; offline aus dem Speicher. */
  if(new URL(key).pathname.startsWith(BASIS + "kataloge/")){
    ev.respondWith(caches.open(SPEICHER).then(speicher => fetch(key, { cache: "no-cache", credentials: "same-origin" })
      .then(neu => { if(neu.ok) speicher.put(key, neu.clone()); return neu; })
      .catch(() => speicher.match(key).then(alt => alt || new Response("", { status: 503 })))));
    return;
  }
  let fertig;
  ev.waitUntil(new Promise(r => { fertig = r; }));
  ev.respondWith((async () => {
    const speicher = await caches.open(SPEICHER);
    const alt = await speicher.match(key);
    const altKopie = alt && istSeite ? alt.clone() : null;
    if(altKopie) neueVersion = false;
    const netz = fetch(key, { cache: "no-cache", credentials: "same-origin" }).then(async neu => {
      if(neu && neu.ok){
        if(altKopie){
          const [a, n] = await Promise.all([altKopie.text(), neu.clone().text()]);
          if(a !== n) await melden();
        }
        await speicher.put(key, neu.clone());
      }
      return neu;
    }).catch(() => null).finally(() => fertig());
    if(alt) return alt;
    return (await netz) || new Response("Offline und noch nicht gespeichert.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  })());
});
