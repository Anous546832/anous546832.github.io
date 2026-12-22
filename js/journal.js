/* global SV_VERSION, syncId, deviceId, currentVideo, currentCreator, currentCategory, player, _nativeVideo, _svSettings, _svIsTyping, _svLoading, _autoNextLaunching, _sleepDeadline, _qmOn, _stKind, _stRpc, isWatchHost, watchChannel */

// ─── Journal complet (données brutes, pas encore toutes affichées) ───────────
// But : enregistrer le maximum MAINTENANT, car ce qui n'est pas noté est perdu pour toujours.
// Ce fichier OBSERVE seulement : il ne modifie ni la lecture ni la synchro, et toute erreur y est avalée.
//  - Une ligne = un évènement { n page, i numéro, t heure (ms), y type, v vidéo, p position (s), d détails }.
//  - `via` = le dernier geste (bouton, touche, doigt…) juste avant ; 'auto' = personne n'a rien touché.
//  - File locale (sv_journal_q_v1) → Supabase, fonction events_save (table watch_events). (n, i) est unique :
//    un évènement renvoyé n'est jamais compté deux fois.
//  - Le contexte de chaque passage (son, plein écran, onglet caché…) est ajouté par jrPass dans stats.js.
// Jamais noté : le texte tapé, l'adresse IP, la position géographique, les identifiants de synchro.

const JR_KEY = 'sv_journal_q_v1';
const JR_MAX = 4000;        // évènements gardés hors ligne
const JR_SEND_MS = 120000;
const _jrPage = Math.random().toString(36).slice(2, 12).padEnd(10, '0'); // cette ouverture du site

let _jrSeq = 0, _jrQ = null, _jrSaveT = null, _jrSentAt = Date.now(), _jrBusy = false;
let _jrIn = { t: 0, s: '' };   // dernier geste
let _jrPos = 0;                // dernière position connue de la vidéo en cours
let _jrOpenAt = 0, _jrPlayed = false, _jrWaitAt = 0, _jrStall = { n: 0, s: 0 };
let _jrSeek = null, _jrSeekT = null, _jrVolT = null, _jrSizeT = null;
const _jrSeen = {}, _jrVideos = new WeakSet();

const _jrTry = f => (...a) => { try { return f(...a); } catch (e) { console.debug('[journal]', e); } };
const _jr2 = x => Math.round(x * 100) / 100;

function _jrLoad() {
  if (_jrQ) return _jrQ;
  try { _jrQ = JSON.parse(localStorage.getItem(JR_KEY)); } catch (e) {}
  return _jrQ = Array.isArray(_jrQ) ? _jrQ : [];
}
// Plusieurs onglets partagent la file : on relit avant d'écrire, sans perdre les lignes de l'autre
let _jrNew = [];
function _jrSave() {
  clearTimeout(_jrSaveT); _jrSaveT = null;
  if (!_jrNew.length) return;
  _jrQ = null;
  const q = _jrLoad().concat(_jrNew).slice(-JR_MAX);
  _jrNew = []; _jrQ = q;
  try { localStorage.setItem(JR_KEY, JSON.stringify(q)); } catch (e) {}
}
const jrLog = _jrTry((type, d, vid, pos) => {
  const v = vid || (currentVideo && currentVideo.id) || null, clean = {};
  Object.entries(d || {}).forEach(([k, x]) => { if (x !== undefined && x !== null && x !== '' && x !== false) clean[k] = x; });
  if (typeof _qmOn !== 'undefined' && _qmOn) clean.qm = 1; // pendant le marquage rapide : pas du vrai visionnage
  const ev = { n: _jrPage, i: _jrSeq++, t: Date.now(), y: type };
  if (v) { ev.v = v; if (pos !== undefined || v === _jrSeen.vid) ev.p = _jr2(pos ?? _jrPos); } // une autre vidéo que celle à l'écran : pas de position
  if (Object.keys(clean).length) ev.d = clean;
  _jrNew.push(ev);
  if (!_jrSaveT) _jrSaveT = setTimeout(_jrTry(_jrSave), 1500);
});

// ── Dernier geste ──
function _jrLabel(el) {
  if (!(el instanceof Element)) return '';
  const b = el.closest('button, a, input, select, [role="button"], .item, .cat-card, .cp-bar, .cp-click, .chapter-item, #nextOverlay') || el;
  const cls = [...b.classList].filter(c => !/^(on|open|active|current|show)$/.test(c)).slice(0, 2).join('.');
  const x = b.dataset || {}, extra = [x.st, x.val, x.rate, x.min, x.step, x.chapterIndex].filter(k => k !== undefined).join(':');
  return ((b.id ? '#' + b.id : cls ? '.' + cls : b.tagName.toLowerCase()) + (extra ? '=' + extra : '')).slice(0, 60);
}
function _jrVia(ms = 1500) { return Date.now() - _jrIn.t < ms ? _jrIn.s : 'auto'; }

['pointerdown', 'pointerup'].forEach(type => window.addEventListener(type, _jrTry(e => {
  if (e.isTrusted) _jrIn = { t: Date.now(), s: ({ touch: 'doigt ', pen: 'stylet ' }[e.pointerType] || 'souris ') + _jrLabel(e.target) };
}), { capture: true, passive: true }));
window.addEventListener('keydown', _jrTry(e => {
  if (!e.isTrusted || _svIsTyping(e.target) || /^(Control|Shift|Alt|Meta)/.test(e.key)) return; // jamais ce qui est tapé
  _jrIn = { t: Date.now(), s: 'touche ' + (e.key === ' ' ? 'Espace' : e.key.slice(0, 20)) };
}), true);
window.addEventListener('wheel', _jrTry(e => {
  if (e.target instanceof Element && e.target.closest('.cp-vol')) _jrIn = { t: Date.now(), s: 'molette' };
}), { capture: true, passive: true });
window.addEventListener('click', _jrTry(e => {
  if (!e.isTrusted || !(e.target instanceof Element)) return;
  const b = e.target.closest('button, a, select, [role="button"], .item, .cat-card, .chapter-item'); if (!b) return;
  const txt = (b.getAttribute('aria-label') || (b.matches('.item, .cat-card, select') ? '' : b.textContent) || '').replace(/\s+/g, ' ').trim();
  jrLog('clic', { b: _jrLabel(b), l: /sv_\w{6}/.test(txt) ? '' : txt.slice(0, 40), vid: b._sv && b._sv.v && b._sv.v.id });
}), true);

// ── Vidéo ouverte (appelé par loadVideo) ──
const jrOpen = _jrTry((v, ch, restoring) => {
  _jrSeekFlush();
  if (_jrSeen.vid) _jrLeave('autre vidéo');
  _jrSeen.vid = v.id; _jrPos = 0; _jrOpenAt = Date.now(); _jrPlayed = false; _jrWaitAt = 0; _jrStall = { n: 0, s: 0 };
  jrLog('ouvre', { via: restoring ? 'actualisation' : _autoNextLaunching ? 'suivant auto' : _jrVia(3000), ch: ch || 0, c: currentCreator + '/' + currentCategory }, v.id, 0);
  setTimeout(_jrTry(_jrWatch), 0);
});
function _jrLeave(why) {
  const q = _nativeVideo && _nativeVideo.getVideoPlaybackQuality ? _nativeVideo.getVideoPlaybackQuality() : null;
  jrLog('ferme', { why, s: Math.round((Date.now() - _jrOpenAt) / 1000), lue: _jrPlayed, coupures: _jrStall.n, attente: _jr2(_jrStall.s), img: q && q.totalVideoFrames, perdues: q && q.droppedVideoFrames }, _jrSeen.vid);
}

// ── Lecteur ──
function _jrSeekFlush() {
  clearTimeout(_jrSeekT);
  const s = _jrSeek; _jrSeek = null;
  if (s && Math.abs(s.to - s.from) >= 0.5) jrLog('saut', { de: _jr2(s.from), a: _jr2(s.to), nb: s.n > 1 ? s.n : null, via: s.via, debut: !_jrPlayed }, s.v, s.to);
}
function _jrWatch() {
  const V = _nativeVideo; if (!V || _jrVideos.has(V)) return;
  _jrVideos.add(V);
  const mine = () => V === _nativeVideo && currentVideo && !_svLoading, on = (t, f) => V.addEventListener(t, _jrTry(f));
  const volKey = () => V.muted ? 'muet' : String(_jr2(V.volume));
  on('loadedmetadata', () => { _jrSeen.vol ??= volKey(); jrLog('pret', { ms: Date.now() - _jrOpenAt, d: Math.round(V.duration) || 0, w: V.videoWidth, h: V.videoHeight, vit: V.playbackRate, vol: _jr2(V.volume), muet: V.muted }); });
  on('timeupdate', () => { if (mine() && !V.seeking) _jrPos = V.currentTime; });
  on('play', () => { if (mine()) jrLog('lit', { via: _jrVia() }); });
  on('playing', () => {
    if (_jrWaitAt) { const s = (Date.now() - _jrWaitAt) / 1000; _jrWaitAt = 0; if (s >= 0.3) { _jrStall.n++; _jrStall.s += s; jrLog('attente', { s: _jr2(s) }); } }
    if (!_jrPlayed && mine()) { _jrPlayed = true; jrLog('demarre', { ms: Date.now() - _jrOpenAt, muet: V.muted }); }
  });
  on('waiting', () => { if (mine() && _jrPlayed && !V.seeking && !_jrSeek) _jrWaitAt = Date.now(); }); // coupure de chargement
  on('pause', () => {
    _jrWaitAt = 0;
    if (!mine() || V.ended) return;
    const veille = _jrSeen.sleep && !_sleepDeadline && _jrVia() === 'auto';
    jrLog('pause', { via: veille ? 'veille' : _jrVia(), cache: document.hidden });
  });
  on('seeking', () => { // glisser la barre = beaucoup de petits sauts : une seule ligne
    if (!mine()) return;
    if (!_jrSeek) _jrSeek = { v: currentVideo.id, from: _jrPos, to: 0, n: 0, via: _jrVia() };
    _jrSeek.to = V.currentTime; _jrSeek.n++; _jrPos = V.currentTime;
    clearTimeout(_jrSeekT); _jrSeekT = setTimeout(_jrTry(_jrSeekFlush), 800);
  });
  on('ended', () => { if (mine()) jrLog('fin', {}, null, V.currentTime); });
  on('ratechange', () => { if (mine() && _jrSeen.rate !== V.playbackRate) jrLog('vitesse', { de: _jrSeen.rate, a: _jrSeen.rate = V.playbackRate, via: _jrVia() }); });
  on('volumechange', () => {
    clearTimeout(_jrVolT);
    _jrVolT = setTimeout(_jrTry(() => {
      const k = volKey(), was = _jrSeen.vol; _jrSeen.vol = k;
      if (was !== undefined && was !== k) jrLog('son', { vol: _jr2(V.volume), muet: V.muted, via: _jrVia(3000) });
    }), 1000);
  });
  on('resize', () => { if (mine()) jrLog('image', { w: V.videoWidth, h: V.videoHeight }); });
  on('error', () => { if (V.getAttribute('src')) jrLog('erreur', { code: V.error && V.error.code, m: V.error && String(V.error.message).slice(0, 120) }); });
}

// ── Contexte d'un passage (appelé par stats.js à chaque seconde regardée) ──
const jrPass = _jrTry((seg, w) => {
  const V = _nativeVideo, x = seg.x = seg.x || { n: _jrPage, ver: SV_VERSION, tz: -new Date().getTimezoneOffset() };
  const add = (k, on) => { if (on) x[k] = _jr2((x[k] || 0) + w); };
  add('mu', V && (V.muted || V.volume === 0));                                        // secondes sans le son
  add('fs', document.fullscreenElement || document.webkitFullscreenElement);          // en plein écran
  add('hi', document.hidden);                                                         // onglet caché / écran verrouillé
  add('nf', !document.hidden && !document.hasFocus());                                // autre fenêtre devant
  add('pi', document.pictureInPictureElement || (V && V.webkitPresentationMode === 'picture-in-picture'));
  add('en', !!watchChannel);                                                          // « regarder ensemble »
  if (V) { x.vo = _jr2(V.volume); if (V.videoHeight) x.h = V.videoHeight; } else x.emb = 1; // emb : repli Embedly
  if (_jrStall.n) { x.sn = _jrStall.n; x.ss = _jr2(_jrStall.s); }                     // coupures depuis l'ouverture de la vidéo
});

// ── Ce qui change sans évènement : comparé chaque seconde ──
function _jrDiff(key, val, type, d) {
  const was = _jrSeen[key]; _jrSeen[key] = val;
  if (was !== undefined && was !== val) jrLog(type, d);
}
setInterval(_jrTry(() => {
  _jrWatch();
  if (syncId) _jrStart();
  const V = _nativeVideo, k = _stKind(), pip = !!(document.pictureInPictureElement || (V && V.webkitPresentationMode === 'picture-in-picture'));
  _jrSeen.sleep = _sleepDeadline;
  if (V && !_svLoading && _jrSeen.rate === undefined) _jrSeen.rate = V.playbackRate;
  _jrDiff('pip', pip, 'pip', { on: pip, via: _jrVia(3000) });
  _jrDiff('tv', k === 'tv', 'tv', { on: k === 'tv', via: _jrVia(5000) });
  _jrDiff('ens', !!watchChannel, 'ensemble', { on: !!watchChannel, hote: isWatchHost });
  const s = { ..._svSettings() }; delete s.volume; // le volume a sa propre ligne
  _jrDiff('set', JSON.stringify(s), 'reglages', s);
  _jrDiff('beta', localStorage.getItem('sv_beta_v1') || '', 'beta', { v: (localStorage.getItem('sv_beta_v1') || '').slice(0, 500) });
  if (Date.now() - _jrSentAt > JR_SEND_MS) _jrSend();
}), 1000);

// ── Page et appareil ──
function _jrStart() {
  if (_jrSeen.start) return;
  _jrSeen.start = true;
  const c = navigator.connection || {}, m = q => matchMedia(q).matches;
  jrLog('site', {
    ver: SV_VERSION, ua: navigator.userAgent.slice(0, 220), langue: navigator.language, fuseau: Intl.DateTimeFormat().resolvedOptions().timeZone, tz: -new Date().getTimezoneOffset(),
    fen: innerWidth + 'x' + innerHeight, ecran: screen.width + 'x' + screen.height, dpr: devicePixelRatio, tactile: navigator.maxTouchPoints, appli: m('(display-mode: standalone)') || !!navigator.standalone,
    reseau: c.effectiveType, debit: c.downlink, eco: c.saveData, type: c.type, charge: Math.round(performance.now()), actu: (performance.getEntriesByType('navigation')[0] || {}).type,
    set: _svSettings(), beta: (localStorage.getItem('sv_beta_v1') || '').slice(0, 500),
  });
}
document.addEventListener('visibilitychange', _jrTry(() => {
  jrLog(document.hidden ? 'cache' : 'visible');
  if (document.hidden) _jrSend(true);
}));
window.addEventListener('pagehide', _jrTry(() => {
  _jrSeekFlush();
  if (_jrSeen.vid) _jrLeave('site quitté');
  jrLog('quitte', { s: Math.round(performance.now() / 1000) });
  _jrSend(true);
}));
['fullscreenchange', 'webkitfullscreenchange'].forEach(t => document.addEventListener(t, _jrTry(() => {
  const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
  if (_jrSeen.fs !== on) { _jrSeen.fs = on; jrLog('plein ecran', { on, via: _jrVia(3000) }); }
})));
window.addEventListener('resize', _jrTry(() => {
  clearTimeout(_jrSizeT);
  _jrSizeT = setTimeout(_jrTry(() => jrLog('fenetre', { fen: innerWidth + 'x' + innerHeight })), 2000);
}));
window.addEventListener('online', _jrTry(() => { jrLog('reseau', { on: 1 }); _jrSend(); }));
window.addEventListener('offline', _jrTry(() => jrLog('reseau')));
window.addEventListener('error', _jrTry(e => { if (e.message && (_jrSeen.err = (_jrSeen.err || 0) + 1) <= 10) jrLog('bug', { m: String(e.message).slice(0, 160), f: String(e.filename || '').split('/').pop().slice(0, 40), l: e.lineno }); }));

// ── Envoi ──
async function _jrSend(leaving = false) {
  _jrSave();
  if (!syncId || !deviceId || (_jrBusy && !leaving)) return;
  _jrBusy = true; _jrSentAt = Date.now();
  try {
    for (let k = 0; k < 20; k++) {
      _jrQ = null;
      const part = _jrLoad().slice(0, leaving ? 120 : 200); // en quittant, le navigateur limite la taille
      if (!part.length) break;
      const r = await _stRpc('events_save', { p_profile: syncId, p_device: deviceId, p_events: part }, leaving);
      if (!r.ok && r.status !== 400) throw new Error('HTTP ' + r.status); // 400 = lot refusé : inutile de le renvoyer sans fin
      const sent = new Set(part.map(e => e.n + e.i));
      _jrQ = null;
      const rest = _jrLoad().filter(e => !sent.has(e.n + e.i));
      _jrQ = rest; localStorage.setItem(JR_KEY, JSON.stringify(rest));
      if (leaving) break;
    }
  } catch (e) { console.debug('[journal] envoi reporté :', e.message); }
  finally { _jrBusy = false; }
}
setTimeout(_jrTry(() => _jrSend()), 9000); // reste de la dernière fois, et photo du jour de la progression
