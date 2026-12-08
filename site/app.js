import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js';
import { getDatabase, ref, onValue, update, remove, serverTimestamp, onDisconnect }
  from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-database.js';

const VERSION = '2.0';
const DATE = '08.12.2026';

// ---------------------------------------------------------------- Firebase
const fbApp = initializeApp({
  apiKey: "AIzaSyCXFh816Ho2OhgMeKOKN-YLqIq32BpE6JY",
  authDomain: "familyradar-a452d.firebaseapp.com",
  databaseURL: "https://familyradar-a452d-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "familyradar-a452d",
  storageBucket: "familyradar-a452d.firebasestorage.app",
  messagingSenderId: "544902179734",
  appId: "1:544902179734:android:584c9c110cc6eb6f268bb7"
});
const auth = getAuth(fbApp);
const db = getDatabase(fbApp);

// ---------------------------------------------------------------- Zustand
const LS = window.localStorage;
const lsGet = (k, d = '') => { try { return LS.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { LS.setItem(k, v); } catch {} };
function deviceId() {
  let id = lsGet('device');
  if (!id) { id = 'w' + Math.random().toString(36).slice(2, 12); lsSet('device', id); }
  return id;
}

const S = {
  id: deviceId(),
  name: lsGet('name'),
  code: lsGet('code').toUpperCase(),
  phone: lsGet('phone'),
  sharing: lsGet('share') === '1',       // dauerhaftes Teilen – wird gemerkt
  wake: lsGet('wake', '1') === '1',      // Bildschirm wach halten (Standard: an)
  members: {},
  offset: 0,
  authed: false,
  lastPos: null, lastWrite: 0, watchId: null, beat: null, wakeLock: null,
  map: null, markers: {}, circles: {}, didFit: false,
  ackSos: JSON.parse(lsGet('ackSos', '{}') || '{}'),
  battery: -1, charging: false
};
const $ = s => document.querySelector(s);
const now = () => Date.now() + S.offset;
const myRef = () => ref(db, `families/${S.code}/members/${S.id}`);
const esc = s => String(s ?? '').replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);

if (navigator.getBattery) navigator.getBattery().then(b => {
  const u = () => { S.battery = Math.round(b.level * 100); S.charging = b.charging; };
  u(); b.addEventListener('levelchange', u); b.addEventListener('chargingchange', u);
}).catch(() => {});

// ---------------------------------------------------------------- Anmeldung
let authWaiters = [];
onAuthStateChanged(auth, u => {
  S.authed = !!u;
  if (u) { authWaiters.forEach(f => f()); authWaiters = []; }
});
function ensureAuth() {
  if (S.authed) return Promise.resolve();
  return new Promise((res, rej) => {
    authWaiters.push(res);
    signInAnonymously(auth).catch(e => { banner('Anmeldung fehlgeschlagen: ' + e.message); rej(e); });
  });
}

// ---------------------------------------------------------------- Dialoge
function dialog(title, html, buttons) {
  return new Promise(resolve => {
    $('#mTitle').textContent = title;
    $('#mBody').innerHTML = html;
    const box = $('#mBtns'); box.innerHTML = '';
    buttons.forEach(b => {
      const el = document.createElement('button');
      el.textContent = b.label;
      el.className = b.cls || 'ghost';
      el.onclick = () => { $('#modal').classList.add('hidden'); resolve(b.value); };
      box.appendChild(el);
    });
    $('#modal').classList.remove('hidden');
  });
}
const confirmBox = (title, text, ok, danger) =>
  dialog(title, `<p>${text}</p>`, [{ label: 'Abbrechen', value: false }, { label: ok, value: true, cls: danger ? 'danger' : 'primary' }]);

function banner(msg, ms = 0) {
  const b = $('#banner');
  if (!msg) { b.classList.add('hidden'); return; }
  b.textContent = msg; b.classList.remove('hidden');
  if (ms) setTimeout(() => { if (b.textContent === msg) b.classList.add('hidden'); }, ms);
}

// ---------------------------------------------------------------- Einrichtung
function showSetup() {
  $('#app').classList.add('hidden');
  $('#setup').classList.remove('hidden');
  $('#sName').value = S.name; $('#sCode').value = S.code; $('#sPhone').value = S.phone;
}
function newCode() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const g = n => Array.from({ length: n }, () => a[Math.floor(Math.random() * a.length)]).join('');
  return g(4) + '-' + g(4);
}
$('#sNew').onclick = () => { $('#sCode').value = newCode(); };
$('#sGo').onclick = () => {
  const name = $('#sName').value.trim();
  const code = $('#sCode').value.trim().toUpperCase();
  const phone = $('#sPhone').value.trim();
  if (!name) return ($('#sMsg').textContent = 'Bitte einen Namen eingeben.');
  if (code.length < 4) return ($('#sMsg').textContent = 'Bitte den Familien-Code eingeben oder neu erzeugen.');
  Object.assign(S, { name, code, phone });
  lsSet('name', name); lsSet('code', code); lsSet('phone', phone);
  startApp();
};

// ---------------------------------------------------------------- Start
let unsubMembers = null, started = false;
function startApp() {
  $('#setup').classList.add('hidden');
  $('#app').classList.remove('hidden');
  if (!S.map) initMap();
  renderControls();
  ensureAuth().then(() => {
    onValue(ref(db, '.info/serverTimeOffset'), s => { S.offset = s.val() || 0; });
    if (unsubMembers) unsubMembers();
    unsubMembers = onValue(ref(db, `families/${S.code}/members`), s => {
      S.members = s.val() || {}; renderAll();
    }, e => banner('Keine Verbindung: ' + e.message));
    if (!started) {
      started = true;
      onValue(ref(db, '.info/connected'), s => {
        if (s.val() === true) {
          onDisconnect(myRef()).update({ online: false });
          update(myRef(), { online: true, name: S.name, phone: S.phone || '', seen: serverTimestamp() });
        }
      });
    }
    if (S.sharing) startSharing(true);
  }).catch(() => {});
  if (!S.tick) S.tick = setInterval(renderAll, 30000); // "vor X Min." aktuell halten
}

// ---------------------------------------------------------------- Karte
function initMap() {
  S.map = L.map('map', { zoomControl: false }).setView([51.1, 10.4], 5);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(S.map);
  L.control.zoom({ position: 'bottomleft' }).addTo(S.map);
}
$('#btnFit').onclick = fitAll;
$('#btnMe').onclick = () => {
  const m = S.members[S.id];
  if (m && typeof m.lat === 'number') S.map.setView([m.lat, m.lon], 16);
  else banner('Teile zuerst deinen Standort, dann erscheinst du auf der Karte.', 3500);
};

// ---------------------------------------------------------------- Teilen
$('#btnShare').onclick = async () => {
  if (!S.sharing) return startSharing(false);
  const ok = await confirmBox('Standortanzeige beenden?',
    'Deine Familie sieht dann nur noch deinen <b>letzten</b> Standort mit dem Hinweis „pausiert“.<br><br>Wirklich beenden?',
    'Ja, beenden', true);
  if (ok) stopSharing();
};

function startSharing(resume) {
  if (!('geolocation' in navigator)) { banner('Dieses Gerät kann keinen Standort liefern.'); return; }
  S.sharing = true; lsSet('share', '1');
  renderControls();
  const opts = { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 };
  navigator.geolocation.getCurrentPosition(onPos, onGeoErr, opts);
  if (S.watchId == null) S.watchId = navigator.geolocation.watchPosition(onPos, onGeoErr, opts);
  clearInterval(S.beat);
  // Lebenszeichen jede Minute – auch wenn man sich nicht bewegt
  S.beat = setInterval(() => {
    navigator.geolocation.getCurrentPosition(p => onPos(p, true), () => { if (S.lastPos) writePos(true); }, opts);
  }, 60000);
  if (S.wake) wakeOn();
  ensureAuth().then(() => update(myRef(), { sharing: true, paused: false, name: S.name })).catch(() => {});
  if (!resume) banner('📡 Dein Standort wird jetzt dauerhaft geteilt.', 3500);
}

function stopSharing() {
  S.sharing = false; lsSet('share', '0');
  if (S.watchId != null) { navigator.geolocation.clearWatch(S.watchId); S.watchId = null; }
  clearInterval(S.beat); S.beat = null;
  wakeOff();
  update(myRef(), { sharing: false, paused: true }).catch(() => {});
  renderControls();
}

function onGeoErr(e) {
  if (e.code === 1) banner(isIOS
    ? 'Standort blockiert: iPhone-Einstellungen → Datenschutz → Ortungsdienste → Safari-Websites → „Beim Verwenden“.'
    : 'Standort blockiert: in den Browser-/Handy-Einstellungen für diese Seite erlauben.');
  else if (!S.lastPos) banner('Standort wird gesucht … (im Freien geht es schneller)', 5000);
}

function onPos(p, force) {
  const pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy || 0) };
  const moved = !S.lastPos || dist(S.lastPos, pos) > 25;
  S.lastPos = pos;
  if (force || moved || Date.now() - S.lastWrite > 20000) writePos();
  banner('');
}

function writePos() {
  if (!S.lastPos || !S.sharing) return;
  S.lastWrite = Date.now();
  ensureAuth().then(() => update(myRef(), {
    name: S.name, phone: S.phone || '', lat: S.lastPos.lat, lon: S.lastPos.lon, acc: S.lastPos.acc,
    battery: S.battery, charging: S.charging, sharing: true, paused: false, online: true,
    time: serverTimestamp()
  })).catch(e => banner('Senden fehlgeschlagen: ' + e.message, 4000));
}

// Bildschirm wach halten – solange die Seite offen ist, sendet auch das iPhone ununterbrochen
async function wakeOn() {
  try { if ('wakeLock' in navigator && !S.wakeLock) {
    S.wakeLock = await navigator.wakeLock.request('screen');
    S.wakeLock.addEventListener('release', () => { S.wakeLock = null; renderControls(); });
  } } catch {}
  renderControls();
}
function wakeOff() { try { S.wakeLock && S.wakeLock.release(); } catch {} S.wakeLock = null; }

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (S.sharing) {
    if (S.watchId == null) startSharing(true);
    else navigator.geolocation.getCurrentPosition(p => onPos(p, true), () => {}, { enableHighAccuracy: true, timeout: 20000 });
    if (S.wake) wakeOn();
  }
  if (S.authed) update(myRef(), { online: true }).catch(() => {});
  renderAll();
});

// ---------------------------------------------------------------- Status & SOS
const STATUSES = ['✅ Alles ok', '🏠 Zuhause', '🏫 Schule', '💼 Arbeit', '🚗 Unterwegs', '🏃 Sport', '⏰ Komme später', '🚕 Hol mich bitte ab'];
$('#btnStatus').onclick = async () => {
  const chips = STATUSES.map(s => `<button class="chip" data-s="${esc(s)}">${esc(s)}</button>`).join('');
  const p = dialog('Status setzen', `<p class="muted">Deine Familie sieht den Status unter deinem Namen.</p><div class="chips">${chips}</div>`,
    [{ label: 'Status löschen', value: '__clear' }, { label: 'Schließen', value: null }]);
  document.querySelectorAll('#mBody .chip').forEach(b => b.onclick = () => {
    $('#modal').classList.add('hidden'); setStatus(b.dataset.s);
  });
  const r = await p;
  if (r === '__clear') setStatus('');
};
function setStatus(s) {
  ensureAuth().then(() => update(myRef(), { status: s, statusTime: serverTimestamp(), name: S.name }))
    .then(() => banner(s ? 'Status gesetzt: ' + s : 'Status gelöscht', 2500)).catch(() => {});
}

$('#btnSos').onclick = async () => {
  const mine = S.members[S.id];
  if (mine && mine.sos) {
    const ok = await confirmBox('SOS beenden?', 'Der Alarm wird bei allen in der Familie aufgehoben.', 'SOS beenden', false);
    if (ok) update(myRef(), { sos: false }).catch(() => {});
    return;
  }
  // Sicherung 1: Schieber ganz nach rechts ziehen
  if (!(await sosSlider())) return;
  // Sicherung 2: 5-Sekunden-Countdown mit Abbrechen
  if (!(await sosCountdown(5))) { banner('SOS abgebrochen – es wurde nichts gesendet.', 3000); return; }
  if (!S.sharing) startSharing(true);
  ensureAuth().then(() => update(myRef(), { sos: true, sosTime: serverTimestamp(), name: S.name, phone: S.phone || '' }));
  navigator.geolocation.getCurrentPosition(p => onPos(p, true), () => {}, { enableHighAccuracy: true, timeout: 20000 });
  dialog('🆘 SOS gesendet', '<p>Deine Familie wurde alarmiert.</p><p><a class="call big" href="tel:112">📞 Notruf 112 anrufen</a></p>',
    [{ label: 'OK', value: true, cls: 'primary' }]);
};

function sosSlider() {
  const p = dialog('🆘 SOS an die Familie',
    '<p>Alle in eurer Familie sehen dann sofort einen <b>roten Alarm</b> mit deinem Standort.</p>' +
    '<p class="muted">Es wird niemand automatisch angerufen.</p>' +
    '<div class="slider" id="sosTrack"><div class="slabel">Zum Senden ganz nach rechts schieben ➜</div>' +
    '<div class="sthumb" id="sosThumb">🆘</div></div>',
    [{ label: 'Abbrechen', value: false }]);
  const track = $('#sosTrack'), thumb = $('#sosThumb');
  let startX = 0, x = 0, drag = false;
  const max = () => track.clientWidth - thumb.offsetWidth - 6;
  const set = v => { x = Math.max(0, Math.min(v, max())); thumb.style.transform = `translateX(${x}px)`; };
  thumb.addEventListener('pointerdown', e => { drag = true; startX = e.clientX - x; thumb.setPointerCapture(e.pointerId); thumb.style.transition = 'none'; });
  thumb.addEventListener('pointermove', e => { if (drag) set(e.clientX - startX); });
  const end = () => {
    if (!drag) return; drag = false;
    if (x >= max() - 4) { $('#modal').classList.add('hidden'); resolveSlider(true); }
    else { thumb.style.transition = 'transform .25s'; set(0); }
  };
  thumb.addEventListener('pointerup', end); thumb.addEventListener('pointercancel', end);
  let resolveSlider;
  return new Promise(res => { resolveSlider = res; p.then(v => res(v)); });
}

function sosCountdown(sec) {
  return new Promise(res => {
    let n = sec, done = false;
    const p = dialog('🆘 SOS wird gesendet …',
      `<div class="count" id="sosCount">${n}</div><p class="muted" style="text-align:center">Noch ${sec} Sekunden zum Abbrechen.</p>`,
      [{ label: 'ABBRECHEN', value: false, cls: 'primary' }]);
    const t = setInterval(() => {
      n--; const el = $('#sosCount'); if (el) el.textContent = n;
      if (n <= 0 && !done) { done = true; clearInterval(t); $('#modal').classList.add('hidden'); res(true); }
    }, 1000);
    p.then(() => { if (!done) { done = true; clearInterval(t); res(false); } });
  });
}

// ---------------------------------------------------------------- Einladen & Einstellungen
$('#btnInvite').onclick = () => {
  const text = `Komm in unseren FamilyRadar 🛰️\n\n1. Diesen Link öffnen: ${location.origin}${location.pathname}\n` +
    `2. Namen eingeben\n3. Familien-Code: ${S.code}\n\n` +
    `Tipp: Im Browser „Zum Home-Bildschirm hinzufügen“ – dann ist es wie eine App.`;
  if (navigator.share) navigator.share({ text }).catch(() => {});
  else navigator.clipboard.writeText(text).then(() => banner('Einladung kopiert – jetzt z. B. in WhatsApp einfügen', 3500));
};

$('#btnSettings').onclick = async () => {
  const html = `
    <label>Dein Name</label><input id="eName" value="${esc(S.name)}">
    <label>Telefonnummer <span class="opt">(freiwillig)</span></label><input id="ePhone" type="tel" value="${esc(S.phone)}">
    <label class="check"><input id="eWake" type="checkbox" ${S.wake ? 'checked' : ''}> Bildschirm beim Teilen wach halten</label>
    <p class="muted">Familien-Code: <b>${esc(S.code)}</b></p>
    <button id="eLeave" class="ghost dangerText">Familie verlassen</button>`;
  const p = dialog('Einstellungen', html, [{ label: 'Abbrechen', value: false }, { label: 'Speichern', value: true, cls: 'primary' }]);
  $('#eLeave').onclick = () => { $('#modal').classList.add('hidden'); leaveFamily(); };
  const save = await p;
  if (!save) return;
  S.name = $('#eName').value.trim() || S.name;
  S.phone = $('#ePhone').value.trim();
  S.wake = $('#eWake').checked;
  lsSet('name', S.name); lsSet('phone', S.phone); lsSet('wake', S.wake ? '1' : '0');
  if (S.sharing && S.wake) wakeOn(); else wakeOff();
  update(myRef(), { name: S.name, phone: S.phone || '' }).catch(() => {});
  renderControls();
};

async function leaveFamily() {
  const ok = await confirmBox('Familie verlassen?', 'Dein Eintrag wird bei allen entfernt und das Teilen beendet.', 'Verlassen', true);
  if (!ok) return;
  if (S.sharing) stopSharing();
  await remove(myRef()).catch(() => {});
  lsSet('code', ''); S.code = ''; S.members = {};
  Object.values(S.markers).forEach(m => S.map.removeLayer(m)); S.markers = {};
  Object.values(S.circles).forEach(c => S.map.removeLayer(c)); S.circles = {};
  showSetup();
}

// ---------------------------------------------------------------- Anzeige
const PALETTE = ['#38bdf8', '#fb7185', '#4ade80', '#fbbf24', '#a78bfa', '#2dd4bf', '#f472b6', '#fb923c'];
const colorFor = id => { let h = 0; for (const c of id) h = h * 31 + c.charCodeAt(0); return PALETTE[Math.abs(h) % PALETTE.length]; };
const initials = n => { const p = (n || '').trim().split(/\s+/).filter(Boolean); return !p.length ? '?' : (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p[1][0]).toUpperCase(); };
function ago(t) {
  if (!t) return 'noch nie';
  const s = (now() - t) / 1000;
  if (s < 50) return 'gerade eben';
  if (s < 3600) return 'vor ' + Math.max(1, Math.round(s / 60)) + ' Min.';
  if (s < 86400) return 'vor ' + Math.floor(s / 3600) + ' Std.';
  return 'vor ' + Math.floor(s / 86400) + ' Tg.';
}
function dist(a, b) {
  const R = 6371000, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lon - a.lon) * r;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const fmtDist = d => d < 950 ? Math.round(d) + ' m' : (d / 1000).toFixed(d < 10000 ? 1 : 0).replace('.', ',') + ' km';
const hasPos = m => typeof m.lat === 'number' && typeof m.lon === 'number';
const isLive = m => m.sharing && !m.paused && m.time && now() - m.time < 4 * 60 * 1000;
const sosActive = m => m.sos && m.sosTime && now() - m.sosTime < 12 * 3600 * 1000;

function list() {
  return Object.entries(S.members).map(([id, m]) => ({ id, ...m }))
    .filter(m => m.name)
    .sort((a, b) => (sosActive(b) - sosActive(a)) || ((b.id === S.id) - (a.id === S.id)) || ((b.time || 0) - (a.time || 0)));
}

function stateText(m) {
  if (sosActive(m)) return '<span class="red">🆘 SOS ' + ago(m.sosTime) + '</span>';
  if (isLive(m)) return '<span class="green">● live</span>';
  if (m.paused || m.sharing === false) return '<span class="amber">⏸ teilt nicht · zuletzt ' + ago(m.time) + '</span>';
  if (m.online) return '<span class="muted">App offen · Standort ' + ago(m.time) + '</span>';
  return '<span class="muted">zuletzt ' + ago(m.time) + '</span>';
}

function subText(m) {
  const parts = [];
  const me = S.members[S.id];
  if (m.id !== S.id && me && hasPos(me) && hasPos(m)) parts.push('📏 ' + fmtDist(dist(me, m)));
  if (typeof m.battery === 'number' && m.battery >= 0) parts.push((m.charging ? '🔌' : (m.battery <= 15 ? '🪫' : '🔋')) + m.battery + '%');
  if (hasPos(m) && m.acc) parts.push('±' + fmtDist(m.acc));
  return parts.join(' · ');
}

function routeLink(m) {
  return isIOS ? `https://maps.apple.com/?daddr=${m.lat},${m.lon}` : `https://www.google.com/maps/dir/?api=1&destination=${m.lat},${m.lon}`;
}

function renderAll() { renderMap(); renderList(); renderSos(); renderControls(); }

function renderMap() {
  if (!S.map) return;
  const seen = {};
  list().filter(hasPos).forEach(m => {
    seen[m.id] = true;
    const stale = !isLive(m) && !sosActive(m);
    const cls = 'pin' + (stale ? ' stale' : '') + (sosActive(m) ? ' sospin' : '') + (m.id === S.id ? ' me' : '');
    const icon = L.divIcon({
      html: `<div class="${cls}" style="--c:${sosActive(m) ? '#ef4444' : colorFor(m.id)}"><span>${esc(initials(m.name))}</span></div>`,
      className: 'pinwrap', iconSize: [42, 52], iconAnchor: [21, 50], popupAnchor: [0, -46]
    });
    const pos = [m.lat, m.lon];
    if (S.markers[m.id]) S.markers[m.id].setLatLng(pos).setIcon(icon);
    else S.markers[m.id] = L.marker(pos, { icon }).addTo(S.map);
    const acts = [`<a href="${routeLink(m)}" target="_blank" rel="noopener">🧭 Route</a>`];
    if (m.phone && m.id !== S.id) acts.push(`<a href="tel:${esc(m.phone)}">📞 Anrufen</a>`);
    S.markers[m.id].bindPopup(`<div class="pop"><b>${esc(m.name)}${m.id === S.id ? ' (du)' : ''}</b>` +
      (m.status ? `<div>${esc(m.status)}</div>` : '') +
      `<div>${stateText(m)}</div><div class="psub">${subText(m)}</div><div class="pacts">${acts.join('')}</div></div>`);
    if (m.acc && m.acc < 3000) {
      if (S.circles[m.id]) S.circles[m.id].setLatLng(pos).setRadius(m.acc);
      else S.circles[m.id] = L.circle(pos, { radius: m.acc, color: colorFor(m.id), weight: 1, fillOpacity: 0.08, interactive: false }).addTo(S.map);
    } else if (S.circles[m.id]) { S.map.removeLayer(S.circles[m.id]); delete S.circles[m.id]; }
  });
  for (const id of Object.keys(S.markers)) if (!seen[id]) { S.map.removeLayer(S.markers[id]); delete S.markers[id]; }
  for (const id of Object.keys(S.circles)) if (!seen[id]) { S.map.removeLayer(S.circles[id]); delete S.circles[id]; }
  if (!S.didFit && Object.keys(seen).length) { fitAll(); S.didFit = true; }
}

function fitAll() {
  const pts = list().filter(hasPos).map(m => [m.lat, m.lon]);
  if (!pts.length) return banner('Noch keine Standorte vorhanden.', 2500);
  if (pts.length === 1) S.map.setView(pts[0], 15);
  else S.map.fitBounds(L.latLngBounds(pts), { padding: [46, 46], maxZoom: 16 });
}

function renderList() {
  const el = $('#list');
  const ms = list();
  if (!ms.length) {
    el.innerHTML = '<div class="empty">Noch niemand da. Tippe unten auf „📡 Standort dauerhaft teilen“ und lade die Familie mit „➕ Einladen“ ein.</div>';
    return;
  }
  el.innerHTML = '';
  ms.forEach(m => {
    const row = document.createElement('div');
    row.className = 'member' + (sosActive(m) ? ' sosrow' : '');
    row.innerHTML = `<span class="dot" style="background:${sosActive(m) ? '#ef4444' : colorFor(m.id)}">${esc(initials(m.name))}</span>
      <div class="mtext">
        <div class="mname">${esc(m.name)}${m.id === S.id ? ' <span class="muted">(du)</span>' : ''}</div>
        ${m.status ? `<div class="mstatus">${esc(m.status)} <span class="muted">· ${ago(m.statusTime)}</span></div>` : ''}
        <div class="msub">${stateText(m)}</div>
        ${subText(m) ? `<div class="msub">${subText(m)}</div>` : ''}
      </div>
      <div class="ractions">
        ${m.phone && m.id !== S.id ? `<a class="mini" href="tel:${esc(m.phone)}" title="Anrufen">📞</a>` : ''}
        <button class="mini del" title="Entfernen">🗑</button>
      </div>`;
    row.onclick = e => {
      if (e.target.closest('a,button')) return;
      if (hasPos(m)) { S.map.setView([m.lat, m.lon], 16); S.markers[m.id] && S.markers[m.id].openPopup(); }
      else banner(m.name + ' hat noch keinen Standort geteilt.', 3000);
    };
    row.querySelector('.del').onclick = async () => {
      const self = m.id === S.id;
      const ok = await confirmBox('Eintrag entfernen?', (self ? 'Dein eigener Eintrag' : `„${esc(m.name)}“`) + ' wird für alle von der Karte entfernt.', 'Entfernen', true);
      if (!ok) return;
      if (self && S.sharing) stopSharing();
      remove(ref(db, `families/${S.code}/members/${m.id}`)).catch(err => banner('Entfernen fehlgeschlagen: ' + err.message, 4000));
    };
    el.appendChild(row);
  });
}

function renderSos() {
  const bar = $('#sosBar');
  const alarms = list().filter(m => sosActive(m));
  if (!alarms.length) { bar.classList.add('hidden'); return; }
  bar.innerHTML = alarms.map(m => {
    const mine = m.id === S.id;
    return `<div class="sosline"><b>🆘 ${mine ? 'Dein SOS ist aktiv' : esc(m.name) + ' braucht Hilfe!'}</b> <span>${ago(m.sosTime)}</span>
      <span class="sosacts">${hasPos(m) ? `<button data-show="${m.id}">Zeigen</button>` : ''}
      ${!mine && m.phone ? `<a href="tel:${esc(m.phone)}">📞 Anrufen</a>` : ''}
      ${mine ? '<a href="tel:112">📞 112</a>' : ''}</span></div>`;
  }).join('');
  bar.classList.remove('hidden');
  bar.querySelectorAll('[data-show]').forEach(b => b.onclick = () => {
    const m = S.members[b.dataset.show]; if (m) { S.map.setView([m.lat, m.lon], 17); S.markers[b.dataset.show]?.openPopup(); }
  });
  // neuer fremder Alarm → einmalig groß anzeigen + vibrieren
  alarms.filter(m => m.id !== S.id && S.ackSos[m.id] !== m.sosTime).forEach(m => {
    S.ackSos[m.id] = m.sosTime; lsSet('ackSos', JSON.stringify(S.ackSos));
    try { navigator.vibrate && navigator.vibrate([500, 200, 500, 200, 500]); } catch {}
    dialog('🆘 ' + m.name + ' braucht Hilfe!',
      `<p>${esc(m.name)} hat ${ago(m.sosTime)} einen SOS-Alarm ausgelöst.</p>` +
      (hasPos(m) ? `<p><a class="call" href="${routeLink(m)}" target="_blank" rel="noopener">🧭 Route zu ${esc(m.name)}</a></p>` : '') +
      (m.phone ? `<p><a class="call" href="tel:${esc(m.phone)}">📞 ${esc(m.name)} anrufen</a></p>` : ''),
      [{ label: 'Auf Karte zeigen', value: true, cls: 'danger' }]).then(() => {
        if (hasPos(m)) { S.map.setView([m.lat, m.lon], 17); S.markers[m.id]?.openPopup(); }
      });
  });
}

function renderControls() {
  const b = $('#btnShare');
  if (S.sharing) {
    b.innerHTML = '● Live-Standort aktiv <small>– tippen zum Beenden</small>';
    b.className = 'primary live';
  } else {
    b.textContent = '📡 Standort dauerhaft teilen';
    b.className = 'primary';
  }
  const mine = S.members[S.id];
  $('#btnSos').textContent = mine && mine.sos ? '✖ SOS beenden' : '🆘 SOS';
  $('#btnSos').classList.toggle('active', !!(mine && mine.sos));
  const parts = [];
  if (S.sharing) {
    parts.push(mine && mine.time ? '📡 gesendet ' + ago(mine.time) : '📡 suche Standort …');
    if (S.wake) parts.push(S.wakeLock ? '🔆 Bildschirm bleibt an' : '🔆 Bildschirm-wach nicht verfügbar');
    if (isIOS) parts.push('Seite offen lassen');
  } else parts.push('○ Du teilst gerade nicht');
  $('#mine').innerHTML = parts.join(' · ');
  $('#mine').className = 'mine' + (S.sharing ? ' on' : '');
}

// ---------------------------------------------------------------- Info
$('#btnInfo').onclick = () => { $('#infobody').innerHTML = INFO(); $('#infoScreen').classList.remove('hidden'); };
$('#infoBack').onclick = () => $('#infoScreen').classList.add('hidden');
const INFO = () => `
<h2>Über FamilyRadar</h2>
<table class="about">
<tr><td>Version</td><td>${VERSION}</td></tr><tr><td>Stand</td><td>${DATE}</td></tr>
<tr><td>Ersteller</td><td>Tom (TomB2804)</td></tr><tr><td>Programmiert</td><td>mit Claude (Anthropic)</td></tr>
<tr><td>Familien-Code</td><td>${esc(S.code)}</td></tr></table>
<p>Eure Familie auf einer Karte – iPhone und Android gemeinsam. Kostenlos, ohne Konto, ohne Werbung. Jeder entscheidet selbst, ob und wann er teilt.</p>

<h2>📡 Standort dauerhaft teilen</h2>
<p>Ein Tipp schaltet das Teilen ein. Die Seite merkt sich das und teilt beim nächsten Öffnen automatisch weiter. <b>Beenden geht nur über das Bestätigungsfenster</b>, damit es nicht aus Versehen passiert.</p>
<p>Während du teilst, wird jede Minute ein Lebenszeichen geschickt – auch wenn du dich nicht bewegst.</p>

<h2>📱 Wichtig fürs iPhone</h2>
<p>Apple erlaubt Webseiten <b>keinen Standort im Hintergrund</b>. Das iPhone sendet also nur, solange FamilyRadar <b>offen</b> ist. Darum:</p>
<p>• Über Safari <b>Teilen → „Zum Home-Bildschirm“</b> als App ablegen.<br>
• „🔆 Bildschirm wach halten“ ist eingeschaltet – solange die Seite vorne ist, geht das Display nicht aus und der Standort wird laufend gesendet.<br>
• Wird die Seite geschlossen, sehen die anderen „zuletzt vor X Min.“ – beim nächsten Öffnen geht es automatisch weiter.</p>

<h2>🆘 SOS</h2>
<p><b>Dreifach gesichert:</b> Knopf antippen → Schieber ganz nach rechts ziehen → 5 Sekunden Countdown (jederzeit abbrechbar). Es wird <b>niemand automatisch angerufen</b>.</p><p>Löst bei allen in der Familie einen roten Alarm mit Standort aus (bei offener Seite mit Vibration). Mit „SOS beenden“ wieder aufheben. <b>Bei echter Gefahr immer zusätzlich 112 anrufen.</b> FamilyRadar ersetzt keinen Notruf.</p>

<h2>💬 Status</h2>
<p>Schnell mitteilen, was los ist: „Alles ok“, „Zuhause“, „Schule“, „Hol mich bitte ab“ …</p>

<h2>Zeichen in der Liste</h2>
<p><span class="green">● live</span> – teilt gerade aktiv<br>
<span class="amber">⏸ teilt nicht</span> – hat das Teilen beendet<br>
App offen – Seite ist offen, aber teilt nicht<br>
📏 Entfernung zu dir · 🔋 Akku (nicht bei iPhones) · ± Genauigkeit<br>
📞 Anrufen – nur wenn die Person freiwillig ihre Nummer eingetragen hat<br>
🗑 Eintrag entfernen (z. B. alte Test-Einträge)</p>

<h2>Standort erlauben</h2>
<p><b>iPhone:</b> Einstellungen → Datenschutz &amp; Sicherheit → Ortungsdienste → Safari-Websites → „Beim Verwenden“ und „Genauer Standort“ an.<br>
<b>Android:</b> beim ersten Teilen auf „Zulassen“ tippen.</p>

<h2>Datenschutz</h2>
<p>Gespeichert wird nur die <b>jeweils letzte</b> Position – kein Verlauf. Die Daten liegen in eurer eigenen Firebase-Datenbank und sind nur mit eurem Familien-Code erreichbar. Gib den Code nur an Familienmitglieder weiter.</p>

<h2>Technik</h2>
<p class="muted">Karte: © OpenStreetMap · Daten: Google Firebase · Läuft im Browser auf iPhone und Android.</p>`;

// ---------------------------------------------------------------- Los
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (S.name && S.code) startApp(); else showSetup();
