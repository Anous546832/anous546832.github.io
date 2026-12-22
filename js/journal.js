/* global SV_VERSION, syncId, deviceId, currentVideo, currentCreator, currentCategory, player, _nativeVideo, _svSettings, _svIsTyping, _svLoading, _svHold, _autoNextLaunching, _sleepDeadline, _qmOn, _stKind, _stRpc, isWatchHost, watchChannel, watchSessionCode, usePrecisionMode, _gc, _gcActive, _gcDeviceName, _svCurrentFile, _svUpdVer, _autoNextTick, data, view, creator, category, getChapters, findCurrentChapterIndex, getLiveTimecode, getWatched, getTimecodes, WATCHED_KEY, TIMECODE_KEY, _stShort */

// ─── Journal complet (données brutes, pas encore toutes affichées) ───────────
// But : enregistrer le maximum MAINTENANT, car ce qui n'est pas noté est perdu pour toujours.
// Ce fichier OBSERVE seulement : il ne modifie ni la lecture ni la synchro, et toute erreur y est avalée.
//  - Une ligne = un évènement { n page, i numéro, t heure (ms), y type, v vidéo, p position (s), d détails }.
//  - `via` = le dernier geste (bouton, touche, doigt…) juste avant ; 'auto' = personne n'a rien touché.
//  - File locale (sv_journal_q_v1) → Supabase, fonction events_save (table watch_events). (n, i) est unique :
//    un évènement renvoyé n'est jamais compté deux fois.
//  - Le contexte de chaque passage (son, plein écran, onglet caché…) est ajouté par jrPass dans stats.js.
// Jamais noté : le texte tapé, l'adresse IP, la position géographique, les identifiants de synchro complets,
// les noms donnés aux profils et les profils importés (ils restent sur l'appareil).

const JR_KEY = 'sv_journal_q_v1';
const JR_MAX = 4000;        // évènements gardés hors ligne
const JR_SEND_MS = 120000;
const _jrPage = Math.random().toString(36).slice(2, 12).padEnd(10, '0'); // cette ouverture du site

let _jrSeq = 0, _jrQ = null, _jrSaveT = null, _jrSentAt = Date.now(), _jrBusy = false;
let _jrIn = { t: 0, s: '' };   // dernier geste
let _jrPos = 0;                // dernière position connue de la vidéo en cours
let _jrActAt = Date.now();     // dernier signe de vie (souris, doigt, clavier)
let _jrOpenAt = 0, _jrApi = 0, _jrPlayed = false, _jrWaitAt = 0, _jrWaitSeek = false, _jrSeekAt = 0, _jrStall = { n: 0, s: 0 };
let _jrSeek = null, _jrSeekT = null, _jrVolT = null, _jrSizeT = null;
const _jrSeen = {}, _jrVideos = new WeakSet(), _jrOwn = new Map(); // _jrOwn : vidéos modifiées ici à l'instant (id → fin)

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
  if (window.svView) return; // vue d'un autre profil (view.js) : rien n'est noté
  const v = vid || (currentVideo && currentVideo.id) || null, clean = {};
  Object.entries(d || {}).forEach(([k, x]) => { if (x !== undefined && x !== null && x !== '' && x !== false) clean[k] = x; });
  if (v && /^(vu|pas vu|position|ferme)$/.test(type)) _jrOwn.set(v, Date.now() + 15000);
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
  const b = el.closest('button, a, input, select, [role="button"], .item, .cat-card, .resume-card, .saga-header, .arc-header, .cp-bar, .cp-click, .chapter-item, #chapterDisplay, #nextOverlay') || el;
  const cls = [...b.classList].filter(c => !/^(on|open|active|current|show)$/.test(c)).slice(0, 2).join('.');
  const x = b.dataset || {}, extra = [x.st, x.adm, x.val, x.rate, x.min, x.step, x.chapterIndex].filter(k => k !== undefined).join(':');
  return ((b.id ? '#' + b.id : cls ? '.' + cls : b.tagName.toLowerCase()) + (extra ? '=' + extra : '')).slice(0, 60);
}
function _jrVia(ms = 1500) {
  if (Date.now() - _jrIn.t < ms) return _jrIn.s;
  if (watchChannel && !isWatchHost) return 'ensemble';                                    // commandé par l'hôte
  return _nativeVideo && _nativeVideo.webkitDisplayingFullscreen ? 'lecteur iPhone' : 'auto'; // commandes d'iOS : invisibles pour la page
}
const jrMark = s => { _jrIn = { t: Date.now(), s }; };  // geste invisible pour la page (écran verrouillé, écouteurs, synchro)
// Élément de la liste : ce qu'il représente (série, saga, arc, carte « Reprendre », vidéo)
function _jrHost(el) {
  const h = el.closest('[data-video-id], .resume-card, .cat-card, .saga-header, .arc-header'), s = h && h._sv;
  return s ? { vid: s.v && s.v.id, x: s.cat || s.key || s.title } : {};
}
['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchmove'].forEach(t => window.addEventListener(t, e => { if (e.isTrusted) _jrActAt = Date.now(); }, { capture: true, passive: true }));

['pointerdown', 'pointerup'].forEach(type => window.addEventListener(type, _jrTry(e => {
  if (!e.isTrusted) return;
  const now = Date.now(), up = type === 'pointerup' && _jrSeen.down, far = up && Math.hypot(e.clientX - up.x, e.clientY - up.y) > 12;
  _jrIn = { t: now, s: ({ touch: 'doigt ', pen: 'stylet ' }[e.pointerType] || 'souris ') + (far ? 'glissé ' : up && now - up.t > 400 ? 'long ' : '') + (up ? up.b : _jrLabel(e.target)) };
  _jrSeen.down = type === 'pointerdown' ? { x: e.clientX, y: e.clientY, t: now, b: _jrLabel(e.target) } : null;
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
  const b = e.target.closest('button, a, select, [role="button"], .item, .cat-card, .resume-card, .saga-header, .arc-header, .chapter-item, #chapterDisplay'); if (!b) return;
  const txt = (b.getAttribute('aria-label') || (b.matches('.item, .cat-card, .resume-card, .saga-header, .arc-header, select') || b.closest('.st-who, #adminOverlay') ? '' : b.textContent) || '').replace(/\s+/g, ' ').trim();
  jrLog('clic', { b: _jrLabel(b), l: /sv_\w{6}/.test(txt) ? '' : txt.slice(0, 40), ..._jrHost(b) });
}), true);
window.addEventListener('contextmenu', _jrTry(e => {
  if (e.isTrusted && e.target instanceof Element) jrLog('menu', { b: _jrLabel(e.target), ..._jrHost(e.target) });
}), true);
// Cases, listes déroulantes, curseurs : la valeur choisie (jamais un champ de texte, ni les noms des profils)
window.addEventListener('change', _jrTry(e => {
  const t = e.target; if (!e.isTrusted || !(t instanceof Element) || t.closest('.st-who, #adminOverlay')) return;
  if (t.matches('select')) jrLog('choix', { b: _jrLabel(t), val: String(t.value).slice(0, 40) });
  else if (t.matches('input[type="checkbox"], input[type="radio"]')) jrLog('choix', { b: _jrLabel(t), val: t.checked ? 1 : 0 });
}), true);
// Aperçu : souris promenée sur la barre pour chercher un moment (ou regarder sans lire)
function _jrTipEnd() {
  const t = _jrSeen.tip; _jrSeen.tip = null;
  if (t && t.last - t.t0 >= 1000) jrLog('apercu', { s: _jr2((t.last - t.t0) / 1000), de: Math.round(t.min), a: Math.round(t.max) });
}
window.addEventListener('pointermove', _jrTry(e => {
  const b = e.pointerType === 'mouse' && e.target instanceof Element && e.target.closest('.cp-bar'), d = b && _nativeVideo && _nativeVideo.duration;
  if (!d) { if (_jrSeen.tip) _jrTipEnd(); return; }
  const r = b.getBoundingClientRect(), p = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * d, now = Date.now(), t = _jrSeen.tip = _jrSeen.tip || { t0: now, min: p, max: p };
  t.last = now; t.min = Math.min(t.min, p); t.max = Math.max(t.max, p);
}), { capture: true, passive: true });

// ── Vidéo ouverte (appelé par loadVideo) ──
const jrOpen = _jrTry((v, ch, restoring) => {
  _jrSeekFlush(); _jrTipEnd();
  if (_jrSeen.vid) _jrLeave('autre vidéo');
  _jrSeen.vid = v.id; _jrPos = 0; _jrOpenAt = Date.now(); _jrApi = 0; _jrPlayed = false; _jrWaitAt = 0; _jrSeen.chap = _jrSeen.gc = null; _jrStall = { n: 0, s: 0 };
  jrLog('ouvre', { via: restoring ? 'actualisation' : _autoNextLaunching ? 'suivant auto' : _jrVia(3000), ch: ch || 0, c: currentCreator + '/' + currentCategory, ti: String(v.title).slice(0, 80), reprise: Math.round(getLiveTimecode(v.id)) || 0, deja: getWatched().includes(v.id) }, v.id, 0);
  setTimeout(_jrTry(_jrWatch), 0);
});
function _jrLeave(why) {
  const q = _nativeVideo && _nativeVideo.getVideoPlaybackQuality ? _nativeVideo.getVideoPlaybackQuality() : null;
  let tampon = 0; // secondes de vidéo encore en mémoire
  if (_nativeVideo) for (let i = 0; i < _nativeVideo.buffered.length; i++) tampon += _nativeVideo.buffered.end(i) - _nativeVideo.buffered.start(i);
  jrLog('ferme', { why, bloque: _jrWaitAt ? _jr2((Date.now() - _jrWaitAt) / 1000) : null, tampon: Math.round(tampon), s: Math.round((Date.now() - _jrOpenAt) / 1000), lue: _jrPlayed, coupures: _jrStall.n, attente: _jr2(_jrStall.s), img: q && q.totalVideoFrames, perdues: q && q.droppedVideoFrames }, _jrSeen.vid);
}

// ── Lecteur ──
function _jrSeekFlush() {
  clearTimeout(_jrSeekT);
  const s = _jrSeek; _jrSeek = null;
  if (s) _jrSeekAt = Date.now();
  if (s && Math.abs(s.to - s.from) >= 0.5) jrLog('saut', { de: _jr2(s.from), a: _jr2(s.to), nb: s.n > 1 ? s.n : null, via: s.via, debut: !_jrPlayed }, s.v, s.to);
}
function _jrWatch() {
  const V = _nativeVideo; if (!V || _jrVideos.has(V)) return;
  _jrVideos.add(V);
  const here = () => V === _nativeVideo && currentVideo && !_svLoading;
  const mine = () => here() && !_gcActive(); // Chromecast : la vidéo du PC n'est qu'une copie, voir _jrTv
  const on = (t, f) => V.addEventListener(t, _jrTry(f));
  const volKey = () => V.muted ? 'muet' : String(_jr2(V.volume));
  on('loadstart', () => { if (V.getAttribute('src') && !_svHold) _jrApi = Date.now() - _jrOpenAt; }); // réponse de Streamable
  on('loadedmetadata', () => { if (_svHold) return; _jrSeen.vol ??= volKey(); const f = _svCurrentFile; jrLog('pret', { ms: Date.now() - _jrOpenAt, api: _jrApi, o: f && f.size, petit: f && /mp4-mobile/.test(f.url), d: Math.round(V.duration) || 0, w: V.videoWidth, h: V.videoHeight, vit: V.playbackRate, vol: _jr2(V.volume), muet: V.muted }); });
  on('timeupdate', () => { if (mine() && !V.seeking) _jrPos = V.currentTime; });
  on('play', () => { if (mine()) jrLog('lit', { via: _jrVia() }); });
  on('playing', () => {
    if (_jrWaitAt) {
      const s = (Date.now() - _jrWaitAt) / 1000; _jrWaitAt = 0;
      if (_jrWaitSeek) { if (s >= 1) jrLog('attente', { s: _jr2(s), saut: 1 }); } // chargement après un saut : pas une coupure
      else if (s >= 0.3) { _jrStall.n++; _jrStall.s += s; jrLog('attente', { s: _jr2(s) }); }
    }
    if (!_jrPlayed && mine()) { _jrPlayed = true; jrLog('demarre', { ms: Date.now() - _jrOpenAt, muet: V.muted }); }
  });
  on('waiting', () => { if (mine() && _jrPlayed && !V.paused) { _jrWaitSeek = V.seeking || !!_jrSeek; _jrWaitAt = Date.now(); } }); // chargement en cours
  on('pause', () => {
    const bloque = _jrWaitAt ? _jr2((Date.now() - _jrWaitAt) / 1000) : null; _jrWaitAt = 0;
    if (!mine() || V.ended) return;
    jrLog('pause', { via: _jrPauseVia(), cache: document.hidden, bloque });
  });
  on('seeking', () => { // glisser la barre = beaucoup de petits sauts : une seule ligne
    if (!mine()) return;
    if (!_jrSeek) _jrSeek = { v: currentVideo.id, from: _jrPos, to: 0, n: 0, via: _jrVia() };
    _jrSeek.to = V.currentTime; _jrSeek.n++; _jrPos = V.currentTime;
    clearTimeout(_jrSeekT); _jrSeekT = setTimeout(_jrTry(_jrSeekFlush), 800);
  });
  on('ended', () => { if (here()) jrLog('fin', { tv: _gcActive() }, null, V.currentTime); });
  // iPhone : plein écran d'Apple, invisible pour document.fullscreenElement
  on('webkitbeginfullscreen', () => jrLog('plein ecran', { on: 1, ios: 1, via: _jrVia(3000) }));
  on('webkitendfullscreen', () => jrLog('plein ecran', { ios: 1 }));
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

function _jrPauseVia(ms) { return _jrSeen.sleep && !_sleepDeadline && _jrVia(ms) === 'auto' ? 'veille' : _jrVia(ms); }

// Repli Embedly (iframe) : pas de <video>, seulement les évènements de l'API playerjs. Appelé par svPlayerReady.
const jrPlayer = _jrTry(p => {
  if (p._native) return;
  let last = null;
  const on = (t, f) => p.on(t, _jrTry(x => { if (player === p && currentVideo) f(x); }));
  on('play', () => { jrLog('lit', { emb: 1, via: _jrVia() }); if (!_jrPlayed) { _jrPlayed = true; jrLog('demarre', { emb: 1, ms: Date.now() - _jrOpenAt }); } });
  on('pause', () => jrLog('pause', { emb: 1, via: _jrPauseVia(), cache: document.hidden }));
  on('ended', () => jrLog('fin', { emb: 1 }));
  on('timeupdate', r => {
    const t = Number(r && r.seconds), now = Date.now(); if (!(t >= 0)) return;
    if (last && (t < last.t - 3 || t > last.t + (now - last.at) / 1000 * 3 + 4)) { _jrSeekAt = now; jrLog('saut', { emb: 1, de: _jr2(last.t), a: _jr2(t), via: _jrVia(3000) }, null, t); }
    last = { t, at: now }; _jrPos = t;
  });
});

// Chromecast : la TV lit la vidéo elle-même, on relève son état chaque seconde.
// via 'auto' = télécommande de la TV, téléphone, ou rien.
function _jrTv() {
  const r = _gcActive() && _gc.rp, was = _jrSeen.gc, now = Date.now();
  if (!r || !r.isMediaLoaded || now - _jrOpenAt < 6000) { _jrSeen.gc = null; return; } // juste après un changement : encore l'ancienne vidéo
  const s = _jrSeen.gc = { at: now, pos: Number(r.currentTime) || 0, pause: !!r.isPaused, vol: r.isMuted ? 'muet' : String(_jr2(r.volumeLevel)) };
  _jrPos = s.pos;
  if (!s.pause && !_jrPlayed) { _jrPlayed = true; jrLog('demarre', { tv: 1, ms: now - _jrOpenAt }); }
  if (!was) return;
  const d = s.pos - was.pos;
  if (d < -3 || d > (now - was.at) / 1000 + 4) { _jrSeekAt = now; jrLog('saut', { tv: 1, de: _jr2(was.pos), a: _jr2(s.pos), via: _jrVia(3000) }); }
  if (s.pause !== was.pause) jrLog(s.pause ? 'pause' : 'lit', { tv: 1, via: s.pause ? _jrPauseVia(3000) : _jrVia(3000) });
  if (s.vol !== was.vol) jrLog('son', { tv: 1, vol: s.vol, via: _jrVia(3000) });
}

// Chapitre / épisode atteint, en lisant ou par un saut
function _jrChapter() {
  if (!currentVideo || currentVideo.id !== _jrSeen.vid || !_jrPlayed || _jrSeek) return;
  const l = getChapters(currentVideo); if (l.length < 2) return;
  const i = findCurrentChapterIndex(_jrPos, l), k = l[i].start + '|' + l[i].title;
  if (k === _jrSeen.chap) return;
  _jrSeen.chap = k;
  jrLog('chapitre', { i, ti: String(l[i].title).slice(0, 80), debut: l[i].start, via: Date.now() - _jrSeekAt < 3000 ? 'saut' : 'lecture' });
}

// ── Contexte d'un passage (appelé par stats.js à chaque seconde regardée) ──
const jrPass = _jrTry((seg, w) => {
  const V = _nativeVideo, x = seg.x = seg.x || { n: _jrPage, ver: SV_VERSION, tz: -new Date().getTimezoneOffset() };
  const add = (k, on) => { if (on) x[k] = _jr2((x[k] || 0) + w); };
  const tv = _gcActive() && _gc.rp, idle = (Date.now() - _jrActAt) / 1000;
  add('mu', tv ? tv.isMuted || tv.volumeLevel === 0 : V && (V.muted || V.volume === 0)); // secondes sans le son
  add('fs', document.fullscreenElement || document.webkitFullscreenElement || (V && V.webkitDisplayingFullscreen)); // en plein écran
  add('hi', document.hidden);                                                         // onglet caché / écran verrouillé
  add('nf', !document.hidden && !document.hasFocus());                                // autre fenêtre devant
  add('pi', document.pictureInPictureElement || (V && V.webkitPresentationMode === 'picture-in-picture'));
  add('en', !!watchChannel);                                                          // « regarder ensemble »
  add('ac', idle < 2);                                                                // souris, doigt ou clavier en action
  x.ia = Math.max(x.ia || 0, Math.round(idle));                                       // plus longue durée sans aucun geste (endormi ?)
  if (V) { x.vo = _jr2(tv ? tv.volumeLevel : V.volume); if (V.videoHeight) x.h = V.videoHeight; } else x.emb = 1; // emb : repli Embedly
  if (_jrStall.n) { x.sn = _jrStall.n; x.ss = _jr2(_jrStall.s); }                     // coupures depuis l'ouverture de la vidéo
});

// ── Ce qui change sans évènement : comparé chaque seconde ──
function _jrDiff(key, val, type, d) {
  const was = _jrSeen[key]; _jrSeen[key] = val;
  if (was !== undefined && was !== val) jrLog(type, d);
}
setInterval(_jrTry(() => {
  _jrWatch();
  if (syncId && (Object.keys(data).length || performance.now() > 10000)) _jrStart();
  _jrTv(); _jrChapter();
  const V = _nativeVideo, k = _stKind(), B = document.body.classList, now = Date.now(), pip = !!(document.pictureInPictureElement || (V && V.webkitPresentationMode === 'picture-in-picture'));
  _jrSeen.sleep = _sleepDeadline;
  if (V && !_svLoading && _jrSeen.rate === undefined) _jrSeen.rate = V.playbackRate;
  _jrDiff('pip', pip, 'pip', { on: pip, via: _jrVia(3000) });
  _jrDiff('tv', k === 'tv', 'tv', { on: k === 'tv', app: _gcActive() ? _gcDeviceName().slice(0, 40) : '', via: _jrVia(5000) });
  _jrDiff('ens', !!watchChannel, 'ensemble', { on: !!watchChannel, hote: isWatchHost, code: watchSessionCode, precis: usePrecisionMode }); // code : relie les deux profils
  _jrDiff('nav', [view, creator, category].join('/'), 'navigue', { vue: view, c: [creator, category].filter(Boolean).join('/'), via: _jrVia(3000) });
  const list = B.contains('ov-pinned') ? 'ancree' : B.contains('ov-side-open') || !!document.querySelector('.container.fs-side-open') ? 'ouverte' : '';
  _jrDiff('liste', list, 'liste', { etat: list || 'fermee', via: _jrVia(3000) });
  const enc = document.getElementById('nextOverlay').style.display === 'block' ? (_autoNextTick ? 'decompte' : 'affiche') : '';
  if (enc || _jrSeen.vid === _jrSeen.encVid) _jrDiff('enc', enc, 'suite', { etat: enc || 'ferme', via: _jrVia(3000) }); else _jrSeen.enc = enc;
  _jrSeen.encVid = _jrSeen.vid;
  _jrDiff('sync', window.svSyncState === 'error' ? 1 : window.svSyncState === 'ok' ? 0 : _jrSeen.sync, 'synchro', { panne: window.svSyncState === 'error' ? 1 : 0 });
  _jrDiff('maj', _svUpdVer || '', 'maj', { ver: _svUpdVer });
  if (syncId && _jrSeen.prof !== syncId) { if (_jrSeen.prof) jrLog('profil', { de: _stShort(_jrSeen.prof), vers: _stShort(syncId) }); _jrSeen.prof = syncId; }
  const s = { ..._svSettings() }; delete s.volume; // le volume a sa propre ligne
  _jrDiff('set', JSON.stringify(s), 'reglages', { set: s }); // rangé à part : un réglage à « non » doit rester visible
  _jrDiff('beta', localStorage.getItem('sv_beta_v1') || '', 'beta', { v: (localStorage.getItem('sv_beta_v1') || '').slice(0, 500) });
  if (now - (_jrSeen.at5 || 0) >= 5000) { _jrSeen.at5 = now; _jrElsewhere(); _jrChapters(); }
  if (now - _jrSentAt > JR_SEND_MS) _jrSend();
}), 1000);

// ── Changements venus d'ailleurs : autre appareil, autre onglet, import ──
// Compare « vus » et positions enregistrés ; ce qui a été fait ici (_jrOwn) et la vidéo en cours sont ignorés.
// Position : seulement un recul de plus de 30 s (perte ?) ou une avance de plus de 10 min.
let _jrWas = null;
function _jrElsewhere() {
  const a = localStorage.getItem(WATCHED_KEY) || '', b = localStorage.getItem(TIMECODE_KEY) || '';
  if (_jrWas && a === _jrWas.a && b === _jrWas.b) return;
  const w = new Set(getWatched()), tc = getTimecodes(), was = _jrWas;
  _jrWas = { a, b, w, tc: was ? was.tc : { ...tc } };
  if (!was) return;
  const now = Date.now(), own = id => id === _jrSeen.vid || (_jrOwn.get(id) || 0) > now, ref = _jrWas.tc;
  const vu = [...w].filter(id => !was.w.has(id) && !own(id)), pasvu = [...was.w].filter(id => !w.has(id) && !own(id)), pos = [];
  new Set([...Object.keys(tc), ...Object.keys(ref)]).forEach(id => {
    const x = Number(ref[id]) || 0, y = Number(tc[id]) || 0;
    if (own(id) || (!y && w.has(id))) { ref[id] = y; return; } // cochée vue : position effacée, normal
    if (y < x - 30 || y > x + 600) { pos.push(id + ':' + Math.round(x) + '>' + Math.round(y)); ref[id] = y; }
  });
  while (vu.length || pasvu.length || pos.length) {
    const d = { vu: vu.splice(0, 80), pasvu: pasvu.splice(0, 80), pos: pos.splice(0, 60) };
    jrLog('ailleurs', { vu: d.vu.join(' '), pasvu: d.pasvu.join(' '), pos: d.pos.join(' ') });
  }
}

// ── Chapitres ajoutés sur cet appareil (mode dev, marquage rapide) : ils ne sont synchronisés nulle part ──
const JR_CH_KEY = 'sv_journal_ch_v1'; // vidéo → empreinte de sa dernière liste envoyée
function _jrChapters() {
  const raw = localStorage.getItem('sv_dev_chapters') || '{}';
  if (raw === _jrSeen.ch) return;
  _jrSeen.ch = raw;
  const now = JSON.parse(raw) || {}, sent = JSON.parse(localStorage.getItem(JR_CH_KEY) || '{}') || {};
  new Set([...Object.keys(now), ...Object.keys(sent)]).forEach(id => {
    const l = now[id] || [], txt = l.map(c => c.start + ' ' + String(c.title).slice(0, 60)).join('\n');
    let h = 0; for (let i = 0; i < txt.length; i++) h = (h * 31 + txt.charCodeAt(i)) | 0;
    if (sent[id] === h || (!l.length && sent[id] === undefined)) return;
    if (l.length) sent[id] = h; else delete sent[id];
    jrLog('chapitres', { nb: l.length, liste: txt.slice(0, 3000) }, id);
  });
  localStorage.setItem(JR_CH_KEY, JSON.stringify(sent));
}

// ── Page et appareil ──
function _jrStart() {
  if (_jrSeen.start) return;
  _jrSeen.start = true;
  const c = navigator.connection || {}, m = q => matchMedia(q).matches;
  jrLog('site', {
    ver: SV_VERSION, ua: navigator.userAgent.slice(0, 220), langue: navigator.language, fuseau: Intl.DateTimeFormat().resolvedOptions().timeZone, tz: -new Date().getTimezoneOffset(),
    fen: innerWidth + 'x' + innerHeight, ecran: screen.width + 'x' + screen.height, dpr: devicePixelRatio, tactile: navigator.maxTouchPoints, appli: m('(display-mode: standalone)') || !!navigator.standalone,
    reseau: c.effectiveType, debit: c.downlink, eco: c.saveData, type: c.type, charge: Math.round(performance.now()), actu: (performance.getEntriesByType('navigation')[0] || {}).type,
    videos: Object.values(data).reduce((n, c) => n + Object.values(c.categories || {}).reduce((m, k) => m + k.videos.length, 0), 0), vues: getWatched().length,
    set: _svSettings(), beta: (localStorage.getItem('sv_beta_v1') || '').slice(0, 500),
  });
}
document.addEventListener('visibilitychange', _jrTry(() => {
  jrLog(document.hidden ? 'cache' : 'visible');
  if (document.hidden) _jrSend(true);
}));
window.addEventListener('pagehide', _jrTry(() => {
  _jrSeekFlush(); _jrTipEnd(); _jrTry(_jrElsewhere)(); _jrTry(_jrChapters)();
  if (_jrSeen.vid) _jrLeave('site quitté');
  jrLog('quitte', { s: Math.round(performance.now() / 1000) });
  _jrSend(true);
}));
window.addEventListener('pageshow', _jrTry(e => { if (e.persisted) jrLog('retour'); })); // bouton « précédent » : la page n'est pas rechargée
['freeze', 'resume'].forEach(t => document.addEventListener(t, _jrTry(() => { jrLog(t === 'freeze' ? 'gel' : 'degel'); if (t === 'freeze') _jrSave(); }))); // onglet endormi par le navigateur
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

window.addEventListener('unhandledrejection', _jrTry(e => { const m = e.reason && (e.reason.message || e.reason); if (m && (_jrSeen.err = (_jrSeen.err || 0) + 1) <= 10) jrLog('bug', { m: 'promesse : ' + String(m).slice(0, 150) }); }));

// ── Envoi ──
async function _jrSend(leaving = false) {
  if (window.svView) return;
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
_jrTry(_jrElsewhere)(); // point de départ, avant la première synchro
