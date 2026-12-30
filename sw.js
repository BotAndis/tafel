const ORT = new URL("./", self.document ? document.baseURI : self.location.href), NAME = "zugang " + ORT.pathname, STUECK = 1048576 + 28;
const text = new TextEncoder(), pause = (ms) => new Promise((g) => setTimeout(g, ms));
const merkzettel = (art, f) => new Promise((gut, schlecht) => {
  const o = indexedDB.open(NAME, 1);
  o.onupgradeneeded = () => o.result.createObjectStore("z");
  o.onerror = () => schlecht(o.error);
  o.onsuccess = () => { const v = o.result.transaction("z", art), a = f(v.objectStore("z")); v.oncomplete = () => (o.result.close(), gut(a.result)); v.onabort = v.onerror = () => (o.result.close(), schlecht(v.error)); };
});
const gemerkt = (k) => merkzettel("readonly", (z) => z.get(k)).catch(() => undefined), merke = (k, w) => merkzettel("readwrite", (z) => z.put(w, k));

let lager = null;
const imLager = () => (lager ??= self.caches ? caches.open(NAME).catch(() => null) : Promise.resolve(null));
async function ausNetz(pfad, wie) {
  for (let i = 0; ; i++) {
    const r = await fetch(new URL(pfad, ORT), { credentials: "omit", referrerPolicy: "no-referrer", ...wie }).catch(() => null);
    if (r?.ok) return r;
    if (r?.status === 404) throw Object.assign(new Error("fehlt"), { weg: true });
    if (i > 1) throw new Error("Netz");
    await pause(400 * (i + 1));
  }
}
async function tor(frisch) {
  const l = await imLager(), u = new URL("tor.json", ORT).href, alt = async () => (await l?.match(u))?.json();
  if (!frisch) { const t = await alt(); if (t) return t; }
  try {
    const r = await Promise.race([ausNetz("tor.json", { cache: "no-store" }), pause(6000).then(() => { throw new Error("Netz"); })]), b = await r.blob();
    const t = JSON.parse(await b.text());
    await l?.put(u, new Response(b)).catch(() => {});
    return t;
  } catch (f) { const t = await alt(); if (t) return t; throw f; }
}
async function lade(name) {
  const l = await imLager(), u = new URL("d/" + name, ORT).href, da = await l?.match(u).catch(() => null);
  if (da) return da.blob();
  const b = await (await ausNetz("d/" + name, { cache: l ? "no-store" : "default" })).blob();
  l?.put(u, new Response(b)).catch(() => {}); // voller Speicher: dann eben ohne
  return b;
}
async function klar(schluessel, pfad, [namen, art, gepackt, zahl], e) {
  const alles = new Blob(await Promise.all(namen.map(lade)));
  const stueck = async (i) => {
    const b = await alles.slice(i * STUECK, (i + 1) * STUECK).arrayBuffer();
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(b, 0, 12), additionalData: text.encode([namen[0], pfad, i, zahl].join("\n")) }, schluessel, new Uint8Array(b, 12)));
  };
  let koerper = await stueck(0), i = 1;
  if (zahl > 1) {
    const erstes = koerper;
    let fertig;
    e?.waitUntil(new Promise((g) => (fertig = g))); // sonst darf der Browser den Dienst mitten im Strom beenden
    koerper = new ReadableStream({
      start(c) { c.enqueue(erstes); },
      async pull(c) { try { c.enqueue(await stueck(i++)); if (i === zahl) { c.close(); fertig?.(); } } catch (f) { fertig?.(); throw f; } },
      cancel() { fertig?.(); },
    });
  }
  if (gepackt) koerper = await new Response(new Response(koerper).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  return new Response(koerper, { headers: { "Content-Type": art } });
}
async function oeffne(schluessel, t) { return { schluessel, liste: await (await klar(schluessel, "", t.liste)).json() }; }
let offen = null;
async function gemerkterTresor(frisch) {
  const z = await gemerkt("schluessel");
  if (!z) return null;
  const t = await tor(frisch);
  return t.salz === z.salz ? oeffne(z.schluessel, t) : null;
}
function tresorAuf(frisch) {
  const o = (offen = gemerkterTresor(frisch)), weg = () => { if (offen === o) offen = null; };
  o.then((x) => x || weg(), weg);
  return o;
}
async function antwort(pfad, e) {
  const fehlt = () => new Response(null, { status: 404 }), eintrag = (o) => o && Object.hasOwn(o.liste, pfad) && o.liste[pfad];
  try {
    let o = await (offen ?? tresorAuf(false)), x = eintrag(o);
    if (!x) return fehlt();
    try { return await klar(o.schluessel, pfad, x, e); } catch (f) {
      if (f.weg) { o = await tresorAuf(true); x = eintrag(o); if (!x) return fehlt(); } // inzwischen gilt eine neue Fassung
      else if (f.name === "OperationError") { const l = await imLager(); for (const n of x[0]) await l?.delete(new URL("d/" + n, ORT).href); } // beschädigt gespeichert: neu holen
      else throw f;
      return await klar(o.schluessel, pfad, x, e);
    }
  } catch { return new Response(null, { status: 503 }); }
}
async function raeumeAuf({ liste }) {
  const l = await imLager(), t = await tor(false), gilt = new Set([...t.liste[0], ...Object.values(liste).flatMap((x) => x[0])]);
  for (const q of (await l?.keys()) ?? []) { const n = /\/d\/([^/]+)$/.exec(q.url)?.[1]; if (n && !gilt.has(n)) await l.delete(q); }
}
async function abmelden(name) {
  await self.caches?.delete(name).catch(() => {});
  await new Promise((g) => { const a = indexedDB.deleteDatabase(name); a.onsuccess = a.onerror = a.onblocked = g; });
  addEventListener("pagehide", () => { for (const k of Object.keys(localStorage)) if (/^[a-z0-9]+-(bild|eigenbilder|claude)$/.test(k)) localStorage.removeItem(k); });
  location.replace("./");
}
addEventListener("install", () => skipWaiting());
addEventListener("activate", (e) => e.waitUntil(clients.claim()));
async function seite(e) {
  lager = null; // nach dem Abmelden ist das alte Lager gelöscht
  const o = await tresorAuf(true).catch(() => null), r = o && (await antwort("index.html", e));
  if (!r?.ok) return fetch(ORT, { cache: "no-cache" }); // Anmeldeseite, ohne den Rest der Adresse
  e.waitUntil(raeumeAuf(o).catch(() => {}));
  const vorn = `<meta name="referrer" content="no-referrer"><script>globalThis.tresor={abmelden:()=>(${abmelden})(${JSON.stringify(NAME)})};{const f=()=>location.hash.length>40&&history.replaceState(history.state,"",location.pathname+location.search);f();addEventListener("hashchange",f)}</script>`;
  return new Response((await r.text()).replace(/<head[^>]*>/, (k) => k + vorn), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
async function eigeneSeite(pfad, e) {
  const r = await antwort(pfad, e);
  return r.ok ? new Response(r.body, { headers: { "Content-Type": r.headers.get("Content-Type"), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } }) : Response.redirect(ORT.href);
}
addEventListener("fetch", (e) => {
  const u = new URL(e.request.url), q = e.request;
  if (q.method !== "GET" || u.origin !== ORT.origin || !u.pathname.startsWith(ORT.pathname)) return;
  let pfad; try { pfad = decodeURIComponent(u.pathname.slice(ORT.pathname.length)); } catch { return; }
  if (/^(d\/.*|tor\.json|sw\.js|robots\.txt)$/.test(pfad)) return;
  if (q.mode === "navigate") { e.respondWith(pfad === "" || pfad === "index.html" ? seite(e) : eigeneSeite(pfad, e)); return; }
  e.respondWith(antwort(pfad, e));
});
