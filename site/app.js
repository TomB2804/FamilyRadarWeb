import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js';
import { getDatabase, ref, onValue, set, update, remove, serverTimestamp }
  from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-database.js';

// ---- Firebase-Projekt (dieselben Daten wie die Android-App) ----
const firebaseConfig = {
  apiKey: "AIzaSyCXFh816Ho2OhgMeKOKN-YLqIq32BpE6JY",
  authDomain: "familyradar-a452d.firebaseapp.com",
  databaseURL: "https://familyradar-a452d-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "familyradar-a452d",
  storageBucket: "familyradar-a452d.firebasestorage.app",
  messagingSenderId: "544902179734",
  appId: "1:544902179734:android:584c9c110cc6eb6f268bb7"
};

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = getDatabase(fbApp);

// ---- lokaler Zustand ----
const LS = localStorage;
function deviceId() {
  let id = LS.getItem('device');
  if (!id) { id = 'w' + Math.random().toString(36).slice(2, 12); LS.setItem('device', id); }
  return id;
}
const state = {
  id: deviceId(),
  name: LS.getItem('name') || '',
  code: (LS.getItem('code') || '').toUpperCase(),
  sharing: false,
  members: {},
  battery: -1, charging: false,
  watchId: null, lastWrite: 0, authed: false, map: null, markers: {}, didFit: false
};

const $ = s => document.querySelector(s);

// ---- Akkustand (nur wo verfügbar, z. B. Android-Chrome; iPhone kann das nicht) ----
if (navigator.getBattery) {
  navigator.getBattery().then(b => {
    const upd = () => { state.battery = Math.round(b.level * 100); state.charging = b.charging; };
    upd(); b.addEventListener('levelchange', upd); b.addEventListener('chargingchange', upd);
  }).catch(() => {});
}

// ================================================================= Einrichtung
function showSetup() {
  $('#app').classList.add('hidden');
  $('#setup').classList.remove('hidden');
  $('#name').value = state.name;
  $('#code').value = state.code;
}
$('#go').addEventListener('click', () => {
  const name = $('#name').value.trim();
  const code = $('#code').value.trim().toUpperCase();
  if (!name) { $('#setupMsg').textContent = 'Bitte einen Namen eingeben.'; return; }
  if (code.length < 4) { $('#setupMsg').textContent = 'Bitte den Familien-Code eingeben.'; return; }
  state.name = name; state.code = code;
  LS.setItem('name', name); LS.setItem('code', code);
  startApp();
});

// ================================================================= App
function startApp() {
  $('#setup').classList.add('hidden');
  $('#app').classList.remove('hidden');
  if (!state.map) initMap();
  signInAnonymously(auth).catch(e => banner('Anmeldung fehlgeschlagen: ' + e.message));
  listenMembers();
  updateShareBtn();
}

function banner(msg) {
  const b = $('#banner');
  if (!msg) { b.classList.add('hidden'); return; }
  b.textContent = msg; b.classList.remove('hidden');
}

function initMap() {
  state.map = L.map('map', { zoomControl: true, attributionControl: true }).setView([51.1, 10.4], 5);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap'
  }).addTo(state.map);
}

// ---- Mitglieder live lesen ----
let unsub = null;
function listenMembers() {
  if (unsub) unsub();
  const r = ref(db, `families/${state.code}/members`);
  unsub = onValue(r, snap => {
    state.members = snap.val() || {};
    renderMembers();
  }, err => banner('Keine Verbindung: ' + err.message));
}

// ================================================================= Standort teilen
function hasGeo() { return 'geolocation' in navigator; }

$('#share').addEventListener('click', () => {
  if (state.sharing) stopSharing(true);
  else startSharing();
});

function startSharing() {
  if (!hasGeo()) { banner('Dieses Gerät kann keinen Standort liefern.'); return; }
  state.sharing = true;
  updateShareBtn();
  banner('');
  // sofort einmal holen
  navigator.geolocation.getCurrentPosition(onPos, onGeoErr, { enableHighAccuracy: true, timeout: 15000 });
  state.watchId = navigator.geolocation.watchPosition(onPos, onGeoErr,
    { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
}

function stopSharing(markPaused) {
  state.sharing = false;
  if (state.watchId != null) { navigator.geolocation.clearWatch(state.watchId); state.watchId = null; }
  updateShareBtn();
  if (markPaused && state.authed) {
    update(ref(db, `families/${state.code}/members/${state.id}`), { paused: true }).catch(() => {});
  }
}

function onGeoErr(e) {
  if (e.code === 1) banner('Standort-Freigabe wurde abgelehnt. In den iPhone-Einstellungen für Safari erlauben.');
  else banner('Standort nicht verfügbar – versuche es im Freien erneut.');
}

function onPos(pos) {
  const now = Date.now();
  if (now - state.lastWrite < 12000) return;
  state.lastWrite = now;
  writeMe(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
}

function writeMe(lat, lon, acc) {
  const doIt = () => set(ref(db, `families/${state.code}/members/${state.id}`), {
    name: state.name, lat, lon, acc: acc || 0,
    battery: state.battery, charging: state.charging, paused: false, time: serverTimestamp()
  }).catch(e => banner('Senden fehlgeschlagen: ' + e.message));
  if (state.authed) doIt();
  else signInAnonymously(auth).then(doIt).catch(e => banner('Anmeldung fehlgeschlagen: ' + e.message));
}

onAuthStateChanged(auth, u => { state.authed = !!u; });

// iOS pausiert watchPosition, wenn die Seite in den Hintergrund geht – beim Zurückkehren neu starten
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.sharing && state.watchId == null) startSharing();
});

function updateShareBtn() {
  const b = $('#share');
  b.textContent = state.sharing ? '⏸ Mein Teilen pausieren' : '📍 Meinen Standort teilen';
  b.classList.toggle('amber', state.sharing);
  $('#status').textContent = state.sharing ? '● Du teilst deinen Standort mit der Familie'
    : '○ Du teilst gerade nicht';
  $('#status').className = 'status ' + (state.sharing ? 'on' : '');
}

// ================================================================= Anzeige
const PALETTE = ['#38bdf8','#fb7185','#4ade80','#fbbf24','#a78bfa','#2dd4bf','#f472b6','#fb923c'];
function colorFor(id) { let h = 0; for (const c of id) h = h * 31 + c.charCodeAt(0); return PALETTE[Math.abs(h) % PALETTE.length]; }
function initials(n) {
  const p = (n || '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  return (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p[1][0]).toUpperCase();
}
function ago(t) {
  if (!t) return 'noch keine Daten';
  const s = (Date.now() - t) / 1000;
  if (s < 45) return 'gerade eben';
  if (s < 90) return 'vor 1 Min.';
  if (s < 3600) return 'vor ' + Math.floor(s / 60) + ' Min.';
  if (s < 7200) return 'vor 1 Std.';
  if (s < 86400) return 'vor ' + Math.floor(s / 3600) + ' Std.';
  return 'vor ' + Math.floor(s / 86400) + ' Tg.';
}
function distance(a, b) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLon = (b.lon - a.lon) * toR;
  const la1 = a.lat * toR, la2 = b.lat * toR;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function entries() {
  return Object.entries(state.members).map(([id, m]) => ({ id, ...m }))
    .filter(m => typeof m.lat === 'number' && typeof m.lon === 'number');
}

function pinIcon(m, stale) {
  const col = colorFor(m.id);
  const html = `<div class="pin ${stale ? 'stale' : ''}" style="--c:${col}"><span>${initials(m.name)}</span></div>`;
  return L.divIcon({ html, className: 'pinwrap', iconSize: [40, 50], iconAnchor: [20, 48], popupAnchor: [0, -46] });
}

function renderMembers() {
  const list = entries();
  const now = Date.now();
  // Marker
  const seen = {};
  list.forEach(m => {
    const stale = m.paused || (now - (m.time || 0) > 15 * 60 * 1000);
    seen[m.id] = true;
    const pos = [m.lat, m.lon];
    if (state.markers[m.id]) {
      state.markers[m.id].setLatLng(pos).setIcon(pinIcon(m, stale));
    } else {
      state.markers[m.id] = L.marker(pos, { icon: pinIcon(m, stale) }).addTo(state.map);
    }
    state.markers[m.id].bindPopup(`<b>${esc(m.name)}${m.id === state.id ? ' (du)' : ''}</b><br>${subtitle(m)}`);
  });
  Object.keys(state.markers).forEach(id => {
    if (!seen[id]) { state.map.removeLayer(state.markers[id]); delete state.markers[id]; }
  });
  if (!state.didFit && list.length) { fitAll(); state.didFit = true; }
  renderList(list);
}

function me() { return entries().find(m => m.id === state.id); }

function subtitle(m) {
  const parts = [m.paused ? 'pausiert' : ago(m.time)];
  const my = me();
  if (m.id !== state.id && my) {
    const d = distance(my, m);
    parts.push(d < 950 ? Math.round(d) + ' m' : (d / 1000).toFixed(1) + ' km');
  }
  if (typeof m.battery === 'number' && m.battery >= 0) parts.push((m.charging ? '🔌' : '🔋') + m.battery + '%');
  return parts.join(' · ');
}

function renderList(list) {
  const el = $('#list');
  if (!list.length) {
    el.innerHTML = `<div class="empty">Noch niemand online. Tippe auf „Meinen Standort teilen“ und gib den Code an die Familie weiter.</div>`;
    return;
  }
  list.sort((a, b) => (b.id === state.id ? 1 : 0) - (a.id === state.id ? 1 : 0) || (b.time || 0) - (a.time || 0));
  el.innerHTML = '';
  list.forEach(m => {
    const stale = m.paused || (Date.now() - (m.time || 0) > 15 * 60 * 1000);
    const row = document.createElement('div');
    row.className = 'member';
    row.innerHTML = `<span class="dot" style="background:${colorFor(m.id)}"></span>
      <div class="mtext"><div class="mname ${stale ? 'muted' : ''}">${esc(m.name)}${m.id === state.id ? '  (du)' : ''}</div>
      <div class="msub ${m.paused ? 'amber' : ''}">${subtitle(m)}</div></div><button class="del" title="Entfernen">🗑</button>`;
    row.addEventListener('click', () => {
      if (typeof m.lat === 'number') { state.map.setView([m.lat, m.lon], 16); state.markers[m.id] && state.markers[m.id].openPopup(); }
    });
    row.querySelector('.del').addEventListener('click', ev => { ev.stopPropagation(); removeMember(m); });
    el.appendChild(row);
  });
}

function removeMember(m) {
  const self = m.id === state.id;
  if (!confirm((self ? 'Deinen eigenen Pin' : '„' + m.name + '“') + ' für alle aus der Karte entfernen?')) return;
  if (self) stopSharing(false);
  remove(ref(db, `families/${state.code}/members/${m.id}`)).catch(e => banner('Entfernen fehlgeschlagen: ' + e.message));
}

function fitAll() {
  const list = entries();
  if (!list.length) return;
  if (list.length === 1) { state.map.setView([list[0].lat, list[0].lon], 15); return; }
  const b = L.latLngBounds(list.map(m => [m.lat, m.lon]));
  state.map.fitBounds(b, { padding: [40, 40], maxZoom: 16 });
}
$('#fit').addEventListener('click', fitAll);

$('#invite').addEventListener('click', () => {
  const text = `Komm in unseren FamilyRadar 🛰️\n\nFamilien-Code: ${state.code}\n\n` +
    `iPhone: diese Seite öffnen und den Code eintippen:\n${location.origin}${location.pathname}\n` +
    `Android: die FamilyRadar-App installieren und den Code eintippen.`;
  if (navigator.share) navigator.share({ text }).catch(() => {});
  else { navigator.clipboard.writeText(text).then(() => banner('Einladung kopiert')); }
});

$('#settings').addEventListener('click', () => {
  if (confirm('Familie verlassen und Namen/Code ändern? Dein Standort wird dabei entfernt.')) {
    stopSharing(false);
    if (state.authed) remove(ref(db, `families/${state.code}/members/${state.id}`)).catch(() => {});
    showSetup();
  }
});

// ---- Info ----
$('#info').addEventListener('click', () => { $('#infobody').innerHTML = INFO; $('#infoScreen').classList.remove('hidden'); });
$('#infoBack').addEventListener('click', () => $('#infoScreen').classList.add('hidden'));

function esc(s) { return (s || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])); }

const INFO = `
<h2>Über die App</h2>
<p>FamilyRadar für iPhone & Android: Ihr seht euch gegenseitig auf einer Karte – nur innerhalb eurer Familie und nur, solange jeder teilt. Kostenlos, kein Konto, keine Werbung.</p>
<h2>So funktioniert's</h2>
<p><b>👪 Familie</b> – alle geben denselben Code ein (aus der FamilyRadar-App unter „➕ Einladen“).<br>
<b>📍 Teilen</b> – „Meinen Standort teilen“ zeigt deinen Pin bei den anderen; „pausieren“ stoppt sofort.<br>
<b>🗺️ Karte</b> – jeder ist ein farbiger Pin. In der Liste auf einen Namen tippen, um ihn zu zentrieren.</p>
<h2>iPhone-Hinweis</h2>
<p>Apple erlaubt Webseiten <b>keinen Standort im Hintergrund</b>. Dein iPhone teilt den Standort also nur, <b>solange diese Seite geöffnet ist</b>. Leg die Seite über Safari „Teilen → Zum Home-Bildschirm“ als App ab und lass sie beim Checken offen. Ansehen, wo die anderen sind, kannst du jederzeit.</p>
<h2>Standort erlauben</h2>
<p>Beim ersten Teilen fragt Safari nach dem Standort – auf „Erlauben“ tippen. Falls es nicht klappt: iPhone-Einstellungen → Datenschutz → Ortungsdienste → Safari-Websites → „Beim Verwenden“.</p>
<h2>Datenschutz</h2>
<p>Die Standorte liegen in einer privaten Firebase-Datenbank der Familie, geschützt durch euren Code. Gespeichert wird nur die jeweils letzte Position (kein Verlauf). „Pausieren“ hält sofort an.</p>
<h2>Technik</h2>
<p>Karte: OpenStreetMap · Daten: Firebase Realtime Database · Erstellt von Tom (TomB2804), programmiert mit Claude.</p>
<p class="muted">Dieselbe Datenbank wie die Android-App – iPhone und Android sehen sich gegenseitig.</p>
`;

// ---- Start ----
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (state.name && state.code) startApp(); else showSetup();
