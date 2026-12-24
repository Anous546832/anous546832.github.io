/* global _loadDoc, _project, _remoteStamp, _lastSyncOk, _busy, syncNow, syncId, SUPABASE_URL, _headers, showToast, data, creator:writable, category:writable, view:writable, skipAutoScroll:writable, currentVideo, player, _nativeVideo, _gcActive, loadVideo, render, formatSeconds, _stShort, _stAgo */

// ─── Vue d'un profil (lecture seule) ─────────────────────────────────────────
// Le site s'affiche comme sur l'appareil d'un autre profil, et suit sa lecture en direct. Chargé AVANT tous les autres scripts.
// Rien ne peut être écrit, ni chez lui, ni ici :
//  1. stockage : `localStorage` est remplacé par une copie en mémoire (le vrai n'est ni lu par le site, ni modifié) ;
//  2. réseau : toute écriture vers Supabase est bloquée ici, quel que soit le code qui la demande (VIEW_READ = seules fonctions permises) ;
//  3. synchro : le document est un miroir exact du sien (`window.svView` dans supabase.js) ; statistiques et journal arrêtés.
// La vue dure le temps de l'onglet (sessionStorage) : « Quitter » recharge le site normal.
// Direct : son appareil enregistre sa position toutes les 3 s environ pendant la lecture. Elle avance = il regarde ;
// elle ne bouge plus = pause (ou site fermé, on ne peut pas savoir).

const VIEW_KEY = 'sv_view_v1';
const VIEW_READ = /\/rpc\/(stats_get|stats_known|stats_hidden)$/;
const VIEW_POLL_MS = 3000;   // relit seulement l'heure de la dernière modification (quelques octets)
const VIEW_FRESH_MS = 8000;  // modification plus récente à l'ouverture = lecture sans doute en cours
const VIEW_STOP_MS = 10000;  // sa position ne bouge plus depuis ce temps = plus en lecture
const VIEW_SEND_S = 1.7;     // délai entre sa position et l'envoi par son appareil

function svViewEnter(id) {
  try { sessionStorage.setItem(VIEW_KEY, id); } catch (e) { return false; }
  location.reload();
  return true;
}
function svViewLeave() {
  try { sessionStorage.removeItem(VIEW_KEY); } catch (e) {}
  location.reload();
}

(function () {
  let id = '', real = null;
  try { id = sessionStorage.getItem(VIEW_KEY) || ''; real = window.localStorage; } catch (e) {}
  if (!id) return;
  const drop = () => { try { sessionStorage.removeItem(VIEW_KEY); } catch (e) {} };
  if (!real || !real.getItem('sv_admin_v1')) return drop();

  // ── 1. Stockage en mémoire ──
  const json = k => { try { return JSON.parse(real.getItem(k)) || {}; } catch (e) { return {}; } };
  const name = String(json('sv_stats_names_v1')[id] || ''), { volume, quality } = json('sv_player_v1'), beta = real.getItem('sv_beta_v1');
  const m = new Map(), mem = {
    getItem: k => m.has(String(k)) ? m.get(String(k)) : null,
    setItem: (k, v) => { m.set(String(k), String(v)); },
    removeItem: k => { m.delete(String(k)); },
    clear: () => m.clear(), key: i => [...m.keys()][i] ?? null, get length() { return m.size; }
  };
  try { Object.defineProperty(window, 'localStorage', { configurable: true, get: () => mem }); } catch (e) {}
  if (window.localStorage !== mem) return drop(); // navigateur qui refuse : pas de vue plutôt qu'une vue mal isolée
  mem.setItem('sv_sync_id', id);
  mem.setItem('sv_device_id', 'd_vue');
  if (beta) mem.setItem('sv_beta_v1', beta);                                            // même affichage que d'habitude
  mem.setItem('sv_player_v1', JSON.stringify({ volume, quality, autonext: false }));    // l'épisode suivant, c'est lui qui le lance

  // ── 2. Réseau en lecture seule ──
  const send = window.fetch.bind(window);
  window.fetch = (u, o) => {
    const url = String((u && u.url) || u), how = String((o && o.method) || (u && u.method) || 'GET').toUpperCase();
    if (how === 'GET' || how === 'HEAD' || !url.startsWith(SUPABASE_URL) || VIEW_READ.test(url.split('?')[0])) return send(u, o);
    console.warn('[vue] écriture bloquée :', how, url.slice(SUPABASE_URL.length).split('?')[0]);
    return Promise.resolve(new Response('{"message":"vue en lecture seule"}', { status: 403 }));
  };

  // ── 3. Suivi de sa lecture ──
  const L = { id: undefined, res: null, val: null, t: 0, at: 0, wait: VIEW_STOP_MS, skew: 0, playing: false, rate: 1, hist: [], // chez lui
              follow: true, loaded: null, want: null, last: null, quiet: 0, off: 0 };                                          // ici
  const ready = () => typeof loadVideo === 'function' && typeof render === 'function' && Object.keys(data || {}).length > 0;
  const hush = ms => { L.quiet = Date.now() + ms; }; // ce qui bouge juste après vient de nous, pas de la personne devant l'écran

  // Le document a changé (appelé par syncNow)
  function changed() {
    const d = _loadDoc(), now = Date.now(), t = Date.parse(_remoteStamp) || now, lag = now - t, first = L.id === undefined;
    let r = null;
    for (const e of Object.values(d.resume)) if (e.v && e.v.video && e.v.video.id && (!r || e.v.time > r.time)) r = e.v; // dernière vidéo ouverte
    const vid = r ? r.video.id : null, raw = vid && d.timecodes[vid] ? d.timecodes[vid].v : null, val = raw == null ? null : Number(raw) || 0;
    if (!first) L.skew = lag > -2000 && lag < VIEW_FRESH_MS ? 0 : lag - 2500; // horloge de son appareil décalée
    const other = vid !== L.id;
    L.res = r;
    if (other) {
      Object.assign(L, { id: vid, val, t, at: now, wait: VIEW_STOP_MS, hist: [], rate: 1, want: null, last: null, playing: first && val != null && lag > -2000 && lag < VIEW_FRESH_MS });
    } else if (val !== L.val) {
      const dv = val - (L.val || 0), dt = (t - L.t) / 1000;
      const steady = dt > 10 && Math.abs(dv - dt * L.rate) < Math.max(3, dt * 0.1); // écran verrouillé : enregistre moins souvent
      if (val != null && dv > 0 && (steady || dv <= Math.min(dt, 10) * 3.2 + 3)) {
        L.playing = true; L.at = now; L.wait = steady ? Math.min(100000, Math.max(VIEW_STOP_MS, dt * 1500)) : VIEW_STOP_MS;
        speed(val, t);
      } else { // saut, retour en arrière, position effacée
        L.hist = []; L.at = now;
        if (val == null) L.playing = false;
      }
      L.val = val; L.t = t;
    }
    if (ready()) {
      const sig = localStorage.getItem('sv_wat_v1') + Object.keys(d.resume).map(k => k + (d.resume[k].v && d.resume[k].v.time)).join();
      if (sig !== L.sig) { skipAutoScroll = !other; render(); }
      else { const i = document.querySelector(`.item[data-video-id="${CSS.escape(String(vid))}"] .time-input`); if (i && i !== document.activeElement && !i.disabled) i.value = formatSeconds(val); }
      L.sig = sig;
    }
    tick();
  }
  // Vitesse de lecture, déduite de l'avance de sa position (arrondie à la seconde : il faut un peu de recul)
  function speed(v, t) {
    L.hist = L.hist.filter(h => t - h.t < 90000).concat({ v, t });
    const a = L.hist[0], s = (t - a.t) / 1000;
    if (s < 5) return;
    const e = (v - a.v) / s, near = Math.abs(e - 1) < (s < 45 ? 0.13 : 0.03) ? 1 : s < 45 ? Math.round(e * 4) / 4 : Math.round(e * 20) / 20;
    if (Math.abs(e - L.rate) > 0.04) L.rate = Math.min(3, Math.max(0.25, near));
  }
  const goal = now => L.val == null ? null : L.playing ? L.val + Math.max(0, (now - L.skew - L.t) / 1000 + VIEW_SEND_S) * L.rate : L.val;

  function open() {
    const r = L.res, v = data[r.creator]?.categories[r.category]?.videos.find(x => x.id === L.id);
    if (!v) return; // vidéo retirée du catalogue
    creator = r.creator; category = r.category; view = 'videos';
    L.loaded = L.id; L.want = null; L.last = null;
    hush(3000);
    loadVideo(v, 0, true);
  }
  function place(pos) {
    if (pos == null) return;
    const d = _nativeVideo.duration;
    player.setCurrentTime(d > 1 ? Math.min(pos, d - 1) : pos);
  }
  function play() { // comme le lancement automatique du lecteur : avec le son, sinon en muet
    const p = player;
    p.play().catch(e => { if (player === p && e && e.name === 'NotAllowedError') { hush(3000); p.mute(); p.play(); } });
  }
  function steer(now) {
    if (!currentVideo || currentVideo.id !== L.id) {
      if (currentVideo && L.loaded === L.id) return free(); // une autre vidéo a été choisie ici
      return open();
    }
    L.loaded = L.id;
    if (!player || !player._native || !player._ready || _svHold || _gcActive()) { L.want = null; L.last = null; return; }
    const v = _nativeVideo, pos = v.currentTime, el = L.last ? (now - L.last.at) / 1000 : 0;
    if (L.want && now > L.quiet && !v.ended) { // pause, lecture ou saut faits ici : on arrête de suivre
      const jump = L.last && el < 5 && Math.abs(pos - L.last.pos - (v.paused ? 0 : el * v.playbackRate)) > 4;
      if (jump || v.paused !== (L.want === 'pause')) return free();
    }
    L.last = { pos, at: now };
    const want = L.playing ? 'play' : 'pause', to = goal(now);
    if (want !== L.want) {
      L.want = want; L.off = 0; hush(3000);
      if (want === 'play') { v.playbackRate = L.rate; place(to); play(); } else { player.pause(); place(to); }
      L.last = null;
      return;
    }
    if (to == null || v.ended) return;
    if (want === 'play' && Math.abs(v.playbackRate - L.rate) > 0.01) v.playbackRate = L.rate;
    L.off = Math.abs(to - pos) > (want === 'play' ? 4 : 1.5) ? L.off + 1 : 0;
    if (L.off >= 2 && now > L.quiet) { L.off = 0; hush(6000); L.last = null; place(to); }
  }
  function free() { L.follow = false; if (_nativeVideo) _nativeVideo.playbackRate = 1; }

  function tick() {
    const now = Date.now();
    if (L.id === undefined && ready() && _lastSyncOk) return changed(); // profil sans aucune progression : rien n'a « changé »
    if (!document.hidden && L.id !== undefined) {
      if (L.playing && now - L.at > L.wait) { L.playing = false; L.hist = []; }
      if (L.follow && L.id && ready()) try { steer(now); } catch (e) { console.warn('[vue]', e); }
    }
    bar();
  }
  async function poll() {
    if (document.hidden || _busy || !_remoteStamp) return;
    try {
      const r = await send(`${SUPABASE_URL}/rest/v1/progress?id=eq.${encodeURIComponent(syncId)}&select=updated_at`, { headers: _headers, cache: 'no-store' });
      const row = r.ok && (await r.json())[0];
      if (row && row.updated_at !== _remoteStamp) syncNow({ silent: true });
    } catch (e) { /* prochain passage dans 3 s */ }
  }

  // ── Bandeau en bas de l'écran ──
  let box = null;
  function bar() {
    if (!box) {
      box = document.createElement('div');
      box.className = 'view-bar';
      box.innerHTML = '<span class="view-who">👁️ <i>Vue de </i><b></b></span><span class="view-live" role="status"></span><button type="button" class="view-follow" hidden>Suivre<i> sa lecture</i></button><button type="button" class="view-quit">Quitter<i> la vue</i></button>';
      box.querySelector('b').textContent = name || (id.length > 16 ? '…' + id.slice(-6) : id);
      box.querySelector('.view-quit').onclick = svViewLeave;
      box.querySelector('.view-follow').onclick = () => { Object.assign(L, { follow: true, loaded: null, want: null, last: null }); tick(); };
      document.body.appendChild(box);
      document.body.classList.add('sv-view');
    }
    let ago = '';
    if (!L.playing && L.id && typeof _stAgo === 'function') {
      const t = Date.parse(_remoteStamp);
      ago = _stAgo(t / 1000) === "aujourd'hui" ? 'à ' + new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : _stAgo(t / 1000);
    }
    const txt = L.id === undefined ? 'Chargement…' : !L.id ? 'Aucune lecture enregistrée' : L.playing ? 'En direct' : 'Pas en lecture' + (ago ? ' · vu ' + ago : '');
    const el = box.querySelector('.view-live');
    if (el.textContent !== txt) el.textContent = txt;
    box.classList.toggle('on', L.playing);
    box.querySelector('.view-follow').hidden = L.follow || !L.id;
  }

  window.svView = {
    changed,
    // Sa progression a pu être écrite par n'importe qui, et le site affiche les titres tels quels : on retire de quoi former du HTML
    clean: d => JSON.parse(JSON.stringify(d), (k, x) => typeof x === 'string' ? x.replace(/[<>"'`]/g, c => ({ '<': '‹', '>': '›', '"': '”' })[c] || '’') : x),
    // Quelque chose a été coché ou effacé ici : on remet ce que le profil a vraiment
    refuse() {
      const was = localStorage.getItem('sv_wat_v1'), n = Object.keys(JSON.parse(localStorage.getItem('sv_res_v1')) || {}).length;
      _project();
      if (JSON.parse(was || '[]').slice().sort().join() !== JSON.parse(localStorage.getItem('sv_wat_v1')).join() || n < Object.keys(JSON.parse(localStorage.getItem('sv_res_v1'))).length)
        showToast("Vue en lecture seule : rien n'est modifié", 'info');
    },
    state: L
  };
  bar();
  setInterval(tick, 1000);
  setInterval(poll, VIEW_POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { L.at = Date.now(); L.last = null; L.want = L.follow ? null : L.want; hush(3000); poll(); } });
})();
