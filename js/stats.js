/* global SUPABASE_URL, _headers, _normalizeRemote, _loadDoc, syncId, deviceId, _livePosition, currentVideo, currentCreator, currentCategory, player, data, getWatched, getChapters, _epList, _escHtml, _nativeVideo, _gcActive, _qmOn, admOn, admOverview, _cl, clSet, clRender */

// ─── Statistiques de visionnage (par profil = identifiant de synchro) ────────
// 1. SUIVI : chaque seconde, on regarde si la position a avancé « normalement ». Tant que oui, on prolonge
//    le passage en cours ; un saut, une pause (> 5 s), un changement de vidéo / vitesse / jour en ouvre un autre.
//    Un passage = { id, p profil, v vidéo, c série, k appareil, s début, e fin, w secondes regardées,
//                   a position début, b position fin, r vitesse, d durée de la vidéo, x contexte (journal.js) }.
//    File d'attente locale (sv_stats_q_v1), envoyée à Supabase (fonction stats_save, table watch_segments).
//    Totalement séparé de la synchro de progression (supabase.js).
// 2. CALCULS : tout est déduit des passages (temps, part vue, nombre de fois, pauses, sauts, séances…).
// 3. PAGE : menu ☰ → 📊 Statistiques.

const ST_QUEUE_KEY   = 'sv_stats_q_v1';
const ST_PROFILE_KEY = 'sv_stats_prof_v1';
const ST_LOCAL_KEY   = 'sv_stats_local_v1'; // profils importés d'un fichier (cet appareil seulement)
const ST_NAMES_KEY   = 'sv_stats_names_v1'; // noms donnés aux profils (cet appareil seulement)
const ST_IDLE_MS     = 5000;     // position immobile plus longtemps = pause
const ST_SEND_MS     = 120000;   // envoi régulier pendant la lecture
const ST_MIN_S       = 3;        // passage plus court : ignoré
const ST_PAUSE_MAX_S = 30 * 60;  // au-delà, ce n'est plus une pause mais une nouvelle séance
const ST_BUCKET_S    = 10;       // finesse du calcul « quelles parties ont été vues »

/* ═══ 1. SUIVI ═══════════════════════════════════════════════════════════════ */

let _stCur = null;      // passage en cours
let _stLast = null;     // dernier relevé { id, pos, at, rate, kind, moved }
let _stTicking = false, _stSending = null, _stSentAt = 0, _stSavedAt = 0, _stSendTimer = null;

function _stQueue() {
  let q = null;
  try { q = JSON.parse(localStorage.getItem(ST_QUEUE_KEY) || 'null'); } catch (e) {}
  return { segs: (q && q.segs) || {}, moves: (q && q.moves) || [] };
}
function _stQueueSave(q) {
  const ids = Object.keys(q.segs);
  if (ids.length > 3000) ids.sort((x, y) => q.segs[x].s - q.segs[y].s).slice(0, ids.length - 3000).forEach(id => delete q.segs[id]);
  try { localStorage.setItem(ST_QUEUE_KEY, JSON.stringify(q)); } catch (e) {}
}
function _stPut(seg) {
  if (!seg || seg.w < ST_MIN_S) return;
  const q = _stQueue();
  q.segs[seg.id] = { ...seg, w: +seg.w.toFixed(1), a: +seg.a.toFixed(1), b: +seg.b.toFixed(1) };
  _stQueueSave(q);
}
function _stId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16));
}
function _stClose(why) { // why : raison de l'arrêt, gardée avec le passage
  if (!_stCur) return;
  if (_stCur.x && why) _stCur.x.f = why;
  _stPut(_stCur);
  _stCur = null;
  clearTimeout(_stSendTimer);
  _stSendTimer = setTimeout(() => _stSend(), 10000); // plusieurs sauts d'affilée = un seul envoi
}
function _stKind() {
  if (typeof _gcActive === 'function' && _gcActive()) return 'tv';
  const v = player && player._native ? _nativeVideo : null;
  if (v && ((v.remote && v.remote.state === 'connected') || v.webkitCurrentPlaybackTargetIsWireless)) return 'tv';
  return /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1) ? 'mobile' : 'pc';
}
const _stDay = t => { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };

// Appareil lié à un autre profil : ce qu'il a enregistré suit (comme la progression, qui est fusionnée)
function _stCheckProfile() {
  if (!syncId) return;
  const old = localStorage.getItem(ST_PROFILE_KEY);
  if (old === syncId) return;
  localStorage.setItem(ST_PROFILE_KEY, syncId);
  if (!old) return;
  const q = _stQueue();
  Object.values(q.segs).forEach(s => { if (s.p === old) s.p = syncId; });
  q.moves.push([old, syncId]);
  _stQueueSave(q);
  if (_stCur) _stCur.p = syncId;
}

async function _stTick() {
  if (_stTicking || window.svView) return; // vue d'un autre profil (view.js) : ce n'est pas lui qui regarde
  _stTicking = true;
  try {
    _stCheckProfile();
    const p = player, id = currentVideo && currentVideo.id;
    // Rien à suivre : pas de vidéo, vidéo en chargement, ou marquage des épisodes en cours (ce n'est pas du visionnage)
    if (!p || !id || (p._native && !p._ready) || (typeof _qmOn !== 'undefined' && _qmOn)) { _stClose('arrêt'); _stLast = null; return; }
    const pos = await _livePosition();
    if (player !== p || !currentVideo || currentVideo.id !== id || pos == null || !isFinite(pos)) return;
    const now = Date.now(), kind = _stKind();
    const vid = p._native ? _nativeVideo : null;
    const rate = vid && kind !== 'tv' ? (vid.playbackRate || 1) : 1;
    const last = _stLast;
    if (!last || last.id !== id) { _stClose('vidéo'); _stLast = { id, pos, at: now, rate, kind, moved: now }; return; }

    const el = (now - last.at) / 1000, d = pos - last.pos, top = Math.max(rate, last.rate);
    let moved = last.moved;
    if (d > 0.05 && d <= el * top + 1.5 && !(el > 30 && d / top < el * 0.5)) {
      // Lecture normale (y compris écran verrouillé : la page dort mais la position a bien avancé d'autant)
      const w = Math.min(el, d / last.rate);
      if (!_stCur) {
        _stCur = { id: _stId(), p: syncId, v: id, c: currentCreator + '/' + currentCategory, k: last.kind,
                   s: Math.round(now - w * 1000), e: now, w: 0, a: last.pos, b: last.pos, r: last.rate, d: null };
      }
      _stCur.w += w; _stCur.b = pos; _stCur.e = now; moved = now;
      if (typeof jrPass === 'function') jrPass(_stCur, w); // contexte : son, plein écran, onglet caché…
      if (vid && isFinite(vid.duration) && vid.duration > 0) _stCur.d = Math.round(vid.duration);
    } else if (Math.abs(d) <= 0.05) {
      if (now - moved > ST_IDLE_MS) _stClose('pause');
    } else {
      _stClose('saut');
    }
    if (_stCur && (rate !== last.rate || kind !== last.kind || _stDay(now) !== _stDay(last.at))) _stClose(rate !== last.rate ? 'vitesse' : kind !== last.kind ? 'appareil' : 'minuit');
    _stLast = { id, pos, at: now, rate, kind, moved };

    if (_stCur && now - _stSavedAt > 10000) { _stSavedAt = now; _stPut(_stCur); }
    if (_stCur && now - _stSentAt > ST_SEND_MS) _stSend();
  } catch (e) { /* un relevé raté n'a aucune conséquence */ }
  finally { _stTicking = false; }
}

function _stRpc(fn, body, leaving) {
  return fetch(SUPABASE_URL + '/rest/v1/rpc/' + fn, { method: 'POST', headers: _headers, body: JSON.stringify(body), cache: 'no-store', keepalive: !!leaving });
}
// Envoie la file. Un passage renvoyé avec le même id est simplement prolongé : jamais compté deux fois.
function _stSend(leaving = false) {
  if (window.svView) return Promise.resolve(true);
  if (_stCur) _stPut(_stCur);
  if (_stSending && !leaving) return _stSending;
  _stSentAt = Date.now();
  const run = (async () => {
    let q = _stQueue();
    for (const m of q.moves) {
      const r = await _stRpc('stats_move', { p_from: m[0], p_to: m[1], p_device: deviceId }, leaving);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      q = _stQueue(); q.moves = q.moves.filter(x => x[0] !== m[0] || x[1] !== m[1]); _stQueueSave(q);
    }
    const by = {};
    Object.values(_stQueue().segs).forEach(s => { const p = s.p || syncId; if (p) (by[p] ||= []).push(s); });
    for (const p of Object.keys(by)) {
      for (let i = 0; i < by[p].length; i += 200) {
        const part = by[p].slice(i, i + 200);
        const r = await _stRpc('stats_save', { p_profile: p, p_device: deviceId, p_segments: part.map(({ p: _p, ...s }) => s) }, leaving);
        if (!r.ok && r.status !== 400) throw new Error('HTTP ' + r.status);
        if (!r.ok) console.warn('[stats] lot refusé', await r.text().catch(() => '')); // inutile de le renvoyer sans fin
        const now = _stQueue();
        part.forEach(s => { if (now.segs[s.id] && now.segs[s.id].w === s.w) delete now.segs[s.id]; }); // sinon il a grandi entre-temps
        _stQueueSave(now);
      }
    }
    return true;
  })().catch(e => { console.log('[stats] envoi reporté :', e.message); return false; })
      .finally(() => { if (_stSending === run) _stSending = null; });
  _stSending = run;
  return run;
}

setInterval(_stTick, 1000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') _stSend(true); });
window.addEventListener('pagehide', () => _stSend(true));
window.addEventListener('online', () => _stSend());
setTimeout(() => { const q = _stQueue(); if (q.moves.length || Object.keys(q.segs).length) _stSend(); }, 8000); // reste de la dernière fois


/* ═══ 2. CALCULS ═════════════════════════════════════════════════════════════ */

function _stCatalog() { // id de vidéo → sa place dans le catalogue
  const m = new Map();
  for (const [cK, c] of Object.entries(data || {})) for (const [k, cat] of Object.entries(c.categories || {}))
    (cat.videos || []).forEach((v, i) => m.set(v.id, { v, i, key: cK + '/' + k, title: cat.title || k, cat }));
  return m;
}
const _stEpCount = v => (v && v.startEp != null && v.endEp != null) ? Math.max(1, v.endEp - v.startEp + 1) : 1;

// Épisodes d'une vidéo avec leur début et leur fin DANS la vidéo (chapitres « Épisode N »).
function _stUnits(v, dur) {
  if (!v) return [];
  const eps = _epList(v);
  if (!eps.length) return _stEpCount(v) === 1 && dur ? [{ label: v.startEp != null ? 'Épisode ' + v.startEp : v.title, a: 0, b: dur }] : [];
  const lastA = eps[eps.length - 1].start;
  const fin = getChapters(v).find(c => c.start > lastA && /^\s*fin\b/i.test(c.title || ''));
  return eps.map((e, i) => {
    const next = eps[i + 1], n = Number(e.n);
    const hi = next ? Number(next.n) - 1 : Number(v.endEp); // épisode non chapitré entre deux : « Épisodes 9-12 »
    return { label: hi > n ? `Épisodes ${e.n}-${hi}` : 'Épisode ' + e.n, a: e.start, b: next ? next.start : Math.max(e.start + 1, fin ? fin.start : dur || e.start + 1) };
  });
}

// Secondes lues par tranche de 10 s → part vue, et nombre de fois (au moins la moitié vue N fois)
function _stPasses(segs, dur) {
  const t = new Float32Array(Math.max(1, Math.ceil(dur / ST_BUCKET_S)));
  segs.forEach(s => {
    for (let i = Math.floor(s.a / ST_BUCKET_S); i < t.length && i * ST_BUCKET_S < s.b; i++)
      t[i] += Math.min(s.b, (i + 1) * ST_BUCKET_S) - Math.max(s.a, i * ST_BUCKET_S);
  });
  return Array.from(t, x => Math.floor(x / ST_BUCKET_S + 0.5));
}
function _stSeen(passes, a, b) {
  const i0 = Math.floor(a / ST_BUCKET_S), part = passes.slice(i0, Math.max(i0 + 1, Math.ceil(b / ST_BUCKET_S)));
  if (!part.length) return { cov: 0, times: 0 };
  let times = 0;
  while (part.filter(x => x >= times + 1).length >= part.length / 2) times++;
  return { cov: part.filter(x => x >= 1).length / part.length, times };
}
const _stOver = (s, a, b) => { // secondes regardées d'un passage qui tombent entre a et b (positions)
  const o = Math.min(s.b, b) - Math.max(s.a, a);
  return o > 0 ? s.w * o / Math.max(0.001, s.b - s.a) : 0;
};

// Vidéos cochées « vu » à la main : cocher laisse une position avec un compteur presque nul, alors qu'une lecture
// l'augmente d'environ 1 toutes les 3 s. Sans compteur (anciennes versions du site) : on ne sait pas, on n'accuse pas.
const ST_TICK_GAP = 25; // au-delà de 25 vidéos d'écart, on est allé ailleurs dans la série : rien n'est signalé
function _stUnread(doc) {
  const out = new Set();
  Object.entries((doc && doc.timecodes) || {}).forEach(([id, x]) => {
    const n = Object.values((x && x.vv) || {}).reduce((a, b) => a + b, 0);
    if (n >= 1 && n < 60) out.add(id);
  });
  return out;
}
const _stEver = doc => new Set(Object.keys((doc && doc.watched) || {})); // cochées un jour, même décochées depuis (la synchro garde la trace)
// ── Visionnages séparés : 1re fois, 2e fois… ──
// Découpe les passages d'une vidéo là où ça « coûte » le moins : revoir du déjà-vu dans un même visionnage coûte le temps revu,
// commencer un nouveau visionnage coûte 25 % de la vidéo (10 % après plus de 14 jours). Donc un petit retour en arrière, une scène
// revue ou une vidéo finie un mois plus tard restent dans le même visionnage ; la reprendre depuis le début en ouvre un autre.
const ST_DAY = 864e5;
const ST_BACK = 14 * ST_DAY;  // revenir en arrière avant ce délai = même visionnage
const ST_REAL_S = 600;        // vraie lecture d'une vidéo : 10 min (ou 20 % si elle est courte)
function _stViews(segs, dur) {
  const n = segs.length, cost = new Float64Array(n + 1).fill(Infinity), from = new Int32Array(n + 1), B = ST_BUCKET_S;
  const size = Math.ceil(segs.reduce((m, s) => Math.max(m, s.b), dur) / B) + 1;
  const add = (cov, s) => { // ajoute un passage ; renvoie les secondes déjà vues dans ce visionnage
    let re = 0;
    for (let i = Math.floor(s.a / B); i * B < s.b; i++) {
      const c = cov[i] + Math.min(s.b, (i + 1) * B) - Math.max(s.a, i * B);
      if (c > B) { re += c - B; cov[i] = B; } else cov[i] = c;
    }
    return re;
  };
  cost[0] = 0;
  for (let i = 0; i < n; i++) {
    const far = i && segs[i].s - segs[i - 1].e > 14 * ST_DAY, cov = new Float32Array(size);
    let c = cost[i] + (i ? Math.max(60, dur * (far ? 0.1 : 0.25)) : 0);
    for (let j = i; j < n; j++) {
      c += add(cov, segs[j]);
      if (c < cost[j + 1]) { cost[j + 1] = c; from[j + 1] = i; }
      else if (c > cost[j + 1] + Math.max(60, dur * 0.25)) break; // repartir d'ici coûte déjà moins cher : inutile d'aller plus loin
    }
  }
  const out = [];
  for (let j = n; j > 0; j = from[j]) {
    const l = segs.slice(from[j], j), cov = new Float32Array(size), x = { s: l[0].s, e: l[0].e, w: 0, len: 0, cov: 0 };
    l.forEach(s => {
      const len = s.b - s.a, fresh = len - add(cov, s);
      x.w += s.w; x.len += len;
      if (fresh >= Math.min(30, len / 2)) x.e = Math.max(x.e, s.e); // une scène revue bien plus tard ne change pas la date de fin
    });
    x.cov = Math.min(1, cov.reduce((a, b) => a + b, 0) / Math.max(1, dur));
    out.unshift(x);
  }
  return out;
}
// Par série : la 1re fois, les vidéos revues dans la foulée (moins de 14 jours après), puis chaque revisionnage. Un nouveau revisionnage commence quand on retombe sur une vidéo qu'il contient
// déjà (vue il y a plus de 14 jours), ou après 30 jours d'arrêt si on ne reprend pas là où on en était.
function _stRuns(M) {
  const by = {};
  M.videos.forEach(V => V.views.forEach((x, k) => {
    const key = V.info ? V.info.key : V.c, n = k + 1 + (V.before ? 1 : 0);
    if (x.w >= (n > 1 ? 300 : 60)) (by[key] = by[key] || []).push({ ...x, V, i: V.info ? V.info.i : -1, n, // rouvrir une vidéo 2 minutes n'est pas la revoir
      soon: k > 0 && x.s - V.views[k - 1].e < 14 * ST_DAY });
  }));
  const pack = () => ({ s: Infinity, e: 0, w: 0, len: 0, lo: null, hi: null, last: -1, vids: new Map() });
  const put = (R, x) => {
    R.s = Math.min(R.s, x.s); R.e = Math.max(R.e, x.e); R.w += x.w; R.len += x.len; R.last = x.i;
    if (!R.lo || x.i < R.lo.i) R.lo = x;
    if (!R.hi || x.i > R.hi.i) R.hi = x;
    const v = R.vids.get(x.V.id) || { cov: 0, e: 0, eps: _stEpCount(x.V.info && x.V.info.v) };
    v.cov = Math.max(v.cov, x.cov); v.e = Math.max(v.e, x.e); R.vids.set(x.V.id, v);
  };
  return Object.entries(by).map(([key, l]) => {
    l.sort((x, y) => x.s - y.s);
    const first = pack(), soon = pack(), runs = [];
    l.forEach(x => {
      if (x.n === 1) return put(first, x);
      let R = runs[runs.length - 1];
      const seen = R && R.vids.get(x.V.id), next = R && x.i > R.last && x.i <= R.last + 3;
      if (x.soon && !seen) return put(soon, x);
      if (!R || (seen && x.s - seen.e > 14 * ST_DAY) || (x.s - R.e > 30 * ST_DAY && !next)) runs.push(R = pack());
      put(R, x);
    });
    const before = new Set(l.filter(x => x.V.before).map(x => x.V.id)).size;
    return { key, first, soon, runs, before, title: l[0].V.info ? l[0].V.info.title : key.split('/')[1] || key, w: l.reduce((n, x) => n + x.w, 0) };
  }).filter(x => x.runs.length || x.soon.vids.size).sort((x, y) => y.w - x.w);
}

// before : vidéos déjà cochées « vues » avant leur première lecture mesurée (fonction stats_known)
// hidden : sauts à ne plus montrer [vidéo, « Épisode N » ou '', jusqu'à quand] (fonction stats_hidden, voir clean.js)
// ever : vidéos cochées un jour, même décochées depuis (décocher avant de revoir une série ne doit rien changer aux statistiques)
function _stModel(rows, watched = new Set(getWatched()), unread = _stUnread(_loadDoc()), before = new Set(), hidden = [], ever = _stEver(_loadDoc())) {
  const cat = _stCatalog(), upto = {};
  hidden.forEach(([v, u, t]) => { const k = v + '|' + u; upto[k] = Math.max(upto[k] || 0, t * 1000); });
  const isHid = (v, u, t) => t <= (upto[v + '|' + u] || 0);
  const segs = rows.map(r => ({ v: r[0], s: r[1] * 1000, e: r[2] * 1000, w: r[3], a: r[4], b: r[5], r: r[6], k: r[7], d: r[8], c: r[9] || (cat.get(r[0]) || {}).key || '?' }))
                   .sort((x, y) => x.s - y.s);
  const videos = new Map(), pauses = [], jumps = [], sessions = [], prevOf = {};
  for (const s of segs) {
    let V = videos.get(s.v);
    if (!V) videos.set(s.v, V = { id: s.v, info: cat.get(s.v), c: s.c, segs: [], dur: 0, max: 0, w: 0, first: s.s, last: 0 });
    V.segs.push(s); V.w += s.w; V.last = Math.max(V.last, s.e);
    V.dur = Math.max(V.dur, s.d || 0); V.max = Math.max(V.max, s.b);

    const p = prevOf[s.v]; prevOf[s.v] = s;
    if (p) {
      const gap = (s.s - p.e) / 1000, step = s.a - p.b;
      if (Math.abs(step) >= 5) jumps.push({ v: s.v, t: s.s, from: p.b, to: s.a, len: step });
      else if (gap > ST_IDLE_MS / 1000 && gap <= ST_PAUSE_MAX_S) pauses.push({ v: s.v, t: p.e, pos: p.b, len: gap });
    }
    const S = sessions[sessions.length - 1];
    if (S && s.s - S.e <= ST_PAUSE_MAX_S * 1000) { S.e = Math.max(S.e, s.e); S.w += s.w; } else sessions.push({ s: s.s, e: s.e, w: s.w });
  }
  for (const V of videos.values()) {
    V.dur = V.dur || V.max;
    V.passes = _stPasses(V.segs, V.dur);
    V.pause = pauses.filter(p => p.v === V.id);
    V.seen = _stSeen(V.passes, 0, V.dur);
    V.views = _stViews(V.segs, V.dur); V.before = before.has(V.id);
    V.units = _stUnits(V.info && V.info.v, V.dur).map(u => {
      const len = u.b - u.a, seen = _stSeen(V.passes, u.a, u.b);
      // Sauté = presque rien vu ET on a vraiment sauté par-dessus (sinon : vu avant le début du suivi, on ne sait pas), sans être revenu avant
      // ensuite (on regardait juste plus loin). Dans une vidéo déjà vue, passer un épisode n'est pas le sauter.
      let j = seen.cov < 0.1 && !V.before && jumps.filter(x => x.v === V.id && x.from <= u.a + len * 0.1 && x.to >= u.b - len * 0.1).pop();
      if (j && (isHid(V.id, u.label, j.t) || V.segs.some(s => s.s > j.t && s.s - j.t < ST_BACK && s.a < u.b - len * 0.1))) j = null;
      return { ...u, ...seen, w: V.segs.reduce((n, s) => n + _stOver(s, u.a, u.b), 0),
               pause: V.pause.reduce((n, p) => n + (p.pos >= u.a && p.pos < u.b ? p.len : 0), 0), skipped: j ? j.t : 0 };
    });
  }
  // Vidéos sautées : jamais lues, alors qu'une vidéo plus loin dans la série l'a été. On suit les lectures dans l'ordre :
  //  - seules les vraies lectures comptent (ST_REAL_S, ou 20 % d'une vidéo courte) : ouvrir une vidéo au hasard ne saute rien ;
  //  - aller sur une vidéo déjà vue, c'est un revisionnage : ne saute rien. Une vidéo déjà vue n'est jamais « sautée », même décochée depuis ;
  //  - revenir avant (moins de 14 jours après) = on regardait juste plus loin : en attente, jusqu'à ce qu'on repasse par-dessus.
  const skippedVideos = [], series = {}, visits = [];
  for (const s of segs) {
    const V = videos.get(s.v); if (!V.info) continue;
    const S = series[V.info.key] = series[V.info.key] || { open: [], gaps: new Map(), last: null }, p = S.last;
    if (p && p.V === V && s.s - p.e < ST_BACK) { p.w += s.w; p.e = Math.max(p.e, s.e); } else visits.push(S.last = { V, S, t: s.s, e: s.e, w: s.w });
  }
  visits.forEach(({ V, S, t, w }) => {
    const { i, cat: C } = V.info, need = Math.max(60, Math.min(ST_REAL_S, V.dur * 0.2)), had = V.cum || 0;
    V.cum = had + w;
    if (w < need && (had >= need || V.cum < need)) return;
    const from = Math.max(-1, ...S.open.filter(k => k < i)); // la vidéo lue la plus proche avant celle-ci
    if (from >= 0 && had < need && !V.before) for (let k = from + 1; k < i; k++) {
      const id = C.videos[k].id, known = watched.has(id) || ever.has(id);
      if (S.gaps.has(k) || (known && (!unread.has(id) || i - from > ST_TICK_GAP))) continue;
      S.gaps.set(k, { from, t, on: true });
    }
    S.gaps.forEach((g, k) => {
      if (!g.on && k < i) { g.on = true; g.t = t; }
      else if (g.on && k >= i && i >= g.from && t - g.t < ST_BACK) g.on = false;
    });
    S.open.push(i);
  });
  Object.entries(series).forEach(([key, S]) => S.gaps.forEach((g, k) => {
    const o = cat.get(S.last.V.id).cat.videos[k];
    if (g.on && !(videos.get(o.id)?.w >= 60) && !before.has(o.id) && !isHid(o.id, '', g.t)) skippedVideos.push({ v: o, key, t: g.t, ticked: watched.has(o.id) });
  }));
  return { segs, videos, pauses, jumps, sessions, skippedVideos, cat, watched };
}

// ── Périodes ──
const ST_PERIODS = [['day', 'Jour'], ['week', 'Semaine'], ['month', 'Mois'], ['year', 'Année'], ['all', 'Tout']];
function _stRange(per, off, first) {
  const n = new Date(), y = n.getFullYear(), m = n.getMonth(), d = n.getDate();
  if (per === 'day')   return [new Date(y, m, d + off), new Date(y, m, d + off + 1)];
  if (per === 'week')  { const w = d - (n.getDay() + 6) % 7 + off * 7; return [new Date(y, m, w), new Date(y, m, w + 7)]; }
  if (per === 'month') return [new Date(y, m + off, 1), new Date(y, m + off + 1, 1)];
  if (per === 'year')  return [new Date(y + off, 0, 1), new Date(y + off + 1, 0, 1)];
  const f = new Date(first || n);
  return [new Date(f.getFullYear(), f.getMonth(), 1), new Date(y, m + 1, 1)];
}
const _stFmtD = (d, o) => new Date(d).toLocaleDateString('fr-FR', o);
function _stRangeLabel(per, off, [a, b]) {
  if (per === 'day')   return off === 0 ? "Aujourd'hui" : off === -1 ? 'Hier' : _stFmtD(a, { weekday: 'long', day: 'numeric', month: 'long' });
  if (per === 'week')  return off === 0 ? 'Cette semaine' : off === -1 ? 'Semaine dernière' : 'Du ' + _stFmtD(a, { day: 'numeric', month: 'short' }) + ' au ' + _stFmtD(b - 1, { day: 'numeric', month: 'short' });
  if (per === 'month') return off === 0 ? 'Ce mois-ci' : _stFmtD(a, { month: 'long', year: 'numeric' });
  if (per === 'year')  return off === 0 ? 'Cette année' : String(a.getFullYear());
  return 'Depuis le début';
}
function _stByHour(segs) { // un passage à cheval sur plusieurs heures est réparti
  const h = new Array(24).fill(0);
  segs.forEach(s => {
    const len = Math.max(1, s.e - s.s);
    for (let t = s.s; t < s.e || t === s.s;) {
      const d = new Date(t), end = Math.min(s.e, new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime());
      h[d.getHours()] += s.w * Math.max(1, end - t) / len;
      if (end <= t) break;
      t = end;
    }
  });
  return h;
}
function _stBins(per, [a, b], segs) {
  if (per === 'day') return _stByHour(segs).map((w, h) => ({ w, tick: h % 6 ? '' : h + ' h', label: `De ${h} h à ${h + 1} h` }));
  let months = per === 'year' || per === 'all';
  if (per === 'all' && segs.length && b - segs[0].s < 63 * 864e5) { // suivi récent : par jour plutôt que par mois
    const f = new Date(segs[0].s), n = new Date();
    months = false; a = new Date(f.getFullYear(), f.getMonth(), f.getDate()); b = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1);
  }
  const bins = [];
  for (let d = new Date(a); d < b;) {
    const next = months ? new Date(d.getFullYear(), d.getMonth() + 1, 1) : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    bins.push({ a: +d, b: +next, w: 0,
      tick: months ? _stFmtD(d, { month: 'short' }).replace('.', '') : per === 'week' ? _stFmtD(d, { weekday: 'short' }).replace('.', '') : (d.getDate() === 1 || d.getDate() % 5 === 0 ? String(d.getDate()) : ''),
      label: months ? _stFmtD(d, { month: 'long', year: 'numeric' }) : _stFmtD(d, { weekday: 'long', day: 'numeric', month: 'long' }) });
    d = next;
  }
  let i = 0;
  segs.forEach(s => { while (i < bins.length - 1 && s.s >= bins[i].b) i++; bins[i].w += s.w; });
  if (bins.length > 14 && months) bins.forEach((x, k) => { if ((bins.length - 1 - k) % Math.ceil(bins.length / 12)) x.tick = ''; });
  return bins;
}
function _stPeriod(M, per, range) {
  const [a, b] = [+range[0], +range[1]], inP = t => t >= a && t < b;
  const segs = M.segs.filter(s => inP(s.s)), sum = (l, f) => l.reduce((n, x) => n + f(x), 0);
  const fwd = M.jumps.filter(j => inP(j.t) && j.len > 0), back = M.jumps.filter(j => inP(j.t) && j.len < 0);
  const vids = new Map();
  segs.forEach(s => { let x = vids.get(s.v); if (!x) vids.set(s.v, x = { V: M.videos.get(s.v), segs: [], w: 0, last: 0 }); x.segs.push(s); x.w += s.w; x.last = Math.max(x.last, s.e); });
  let eps = 0, approx = false;
  const series = {};
  vids.forEach(x => {
    const ps = _stPasses(x.segs, x.V.dur), v = x.V.info && x.V.info.v;
    if (x.V.units.length) eps += x.V.units.filter(u => _stSeen(ps, u.a, u.b).cov >= 0.5).length;
    else { eps += _stSeen(ps, 0, x.V.dur).cov * _stEpCount(v); approx = true; } // vidéo non chapitrée : estimation
    series[x.V.c] = (series[x.V.c] || 0) + x.w;
  });
  const skipped = [];
  M.videos.forEach(V => V.units.forEach(u => { if (u.skipped && inP(u.skipped)) skipped.push({ v: V.id, u: u.label, t: u.skipped, txt: u.label, sub: V.info ? V.info.v.title : '' }); }));
  M.skippedVideos.forEach(x => { if (inP(x.t)) skipped.push({ v: x.v.id, u: '', t: x.t, txt: x.v.title, sub: x.ticked ? 'cochée vue, jamais lue' : 'vidéo jamais ouverte', ticked: x.ticked }); });
  return {
    segs, watch: sum(segs, s => s.w), content: sum(segs, s => s.b - s.a), pause: sum(M.pauses.filter(p => inP(p.t)), p => p.len), pauses: M.pauses.filter(p => inP(p.t)).length,
    fwd: fwd.length, fwdS: sum(fwd, j => j.len), back: back.length, backS: -sum(back, j => j.len),
    vids: [...vids.values()].filter(x => x.w >= 10).sort((x, y) => y.last - x.last), eps: approx ? Math.round(eps) : eps, approx,
    series: Object.entries(series).sort((x, y) => y[1] - x[1]), skipped: skipped.sort((x, y) => y.t - x.t),
    sessions: M.sessions.filter(s => inP(s.s)), days: new Set(segs.map(s => _stDay(s.s))).size
  };
}
function _stRecords(M) {
  const days = new Map(), dev = { pc: 0, mobile: 0, tv: 0 }, wd = new Array(7).fill(0);
  let watch = 0, content = 0;
  M.segs.forEach(s => {
    const d = new Date(s.s), k = +new Date(d.getFullYear(), d.getMonth(), d.getDate());
    days.set(k, (days.get(k) || 0) + s.w); dev[s.k] = (dev[s.k] || 0) + s.w; wd[(d.getDay() + 6) % 7] += s.w; watch += s.w; content += s.b - s.a;
  });
  const active = [...days].filter(([, w]) => w >= 60).sort((x, y) => x[0] - y[0]);
  const nextDay = k => { const d = new Date(k); return +new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); };
  let best = 0, run = 0, prev = null;
  active.forEach(([k]) => { run = prev !== null && nextDay(prev) === k ? run + 1 : 1; best = Math.max(best, run); prev = k; });
  const n = new Date(), today = +new Date(n.getFullYear(), n.getMonth(), n.getDate());
  const current = prev !== null && (prev === today || nextDay(prev) === today) ? run : 0;
  const top = active.reduce((x, y) => (!x || y[1] > x[1] ? y : x), null);
  const long = M.sessions.reduce((x, y) => (!x || y.w > x.w ? y : x), null);
  const again = [...M.videos.values()].flatMap(V => V.units.length ? V.units.map(u => ({ t: (V.info ? V.info.v.title + ' · ' : '') + u.label, n: u.times })) : [{ t: V.info ? V.info.v.title : 'Vidéo retirée', n: V.seen.times }])
    .reduce((x, y) => (y.n > 1 && (!x || y.n > x.n) ? y : x), null);
  return { best, current, top, long, dev, wd, watch, content, active: active.length, again };
}


/* ═══ 3. PAGE ════════════════════════════════════════════════════════════════ */

const _stUI = { per: 'week', off: 0, open: new Set(), more: false, M: null, req: 0, who: null, list: [], edit: false, msg: '' }; // who : profil affiché (null = le mien, « local:… » = importé)

function _stDur(s) {
  s = Math.round(s || 0);
  if (s < 60) return s + ' s';
  const m = Math.round(s / 60);
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + String(m % 60).padStart(2, '0') : '');
}
const _stPct = x => (x > 0 && x < 0.01 ? '< 1' : Math.min(100, Math.round(x * 100))) + ' %';
const _stN = (n, one, many) => n + ' ' + (n > 1 ? many || one + 's' : one);

function openStats(who = null, clean = false) { // who : autre profil, clean : ouvrir sur le nettoyage (menu admin)
  let o = document.getElementById('statsOverlay');
  if (!o) {
    o = document.createElement('div');
    o.id = 'statsOverlay'; o.className = 'watch-overlay';
    o.innerHTML = `<div class="watch-modal st-modal" role="dialog" aria-label="Statistiques">
      <div class="st-top"><h3>📊 Statistiques</h3><button type="button" class="st-x" data-st="close" aria-label="Fermer">✕</button></div>
      <div class="st-who adm-only"></div><input type="file" id="stFile" accept=".json,application/json" multiple hidden><div class="st-body"></div><div class="st-tip" role="status"></div></div>`;
    document.body.appendChild(o);
    o.addEventListener('click', _stClick);
    o.addEventListener('change', e => {
      if (e.target.id === 'stWho') _stShow(e.target.value);
      if (e.target.id === 'stFile') { _stImport([...e.target.files]); e.target.value = ''; }
    });
    o.addEventListener('submit', e => { e.preventDefault(); _stRename(document.getElementById('stName').value); });
    o.addEventListener('keydown', e => {
      if (e.target.type === 'checkbox' && e.key === ' ') e.stopPropagation(); // cocher au clavier, sans lancer la lecture
      if (e.target.id !== 'stName') return;
      if (e.key === 'Enter') e.stopPropagation(); // sinon le lecteur reprend le clavier avant que le nom soit validé
      if (e.key === 'Escape') { e.stopPropagation(); _stEdit(false); }
    });
    o.addEventListener('pointerover', e => _stTip(e.target.closest('[data-tip]')));
    o.addEventListener('focusin', e => _stTip(e.target.closest('[data-tip]')));
    o.addEventListener('pointerleave', () => _stTip(null));
    o.querySelector('.st-modal').addEventListener('scroll', () => _stTip(null), { passive: true });
  }
  o.classList.add('active');
  _stUI.off = 0; _stUI.edit = false; _stUI.msg = '';
  if (who === syncId || !admOn()) who = null;
  if (_stUI.who !== who) { _stUI.who = who; _stUI.M = null; _stUI.more = false; _stUI.open.clear(); } // sans précision : toujours son propre profil
  clSet(clean);
  if (clean) _stUI.per = 'all';
  _stWhoRender();
  _stLoad();
  _stWhoLoad();
}

// ── Choix du profil ──
// L'identifiant est abrégé à l'écran : en entier, il suffirait de le coller dans « Lier un appareil »
// pour fusionner par erreur la progression de deux personnes.
const _stShort = id => id.length > 16 ? id.slice(0, 8) + '…' + id.slice(-6) : id;
function _stAgo(t) {
  if (!t) return '';
  const d0 = x => { const d = new Date(x); return +new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  const n = Math.round((d0(Date.now()) - d0(t * 1000)) / 864e5);
  return n <= 0 ? "aujourd'hui" : n === 1 ? 'hier' : n < 60 ? `il y a ${n} jours` : 'il y a ' + Math.round(n / 30) + ' mois';
}
async function _stWhoLoad() { // liste réservée au propriétaire (jeton du menu admin)
  if (!admOn()) return;
  try {
    _stUI.list = (await admOverview()).profiles;
    _stWhoRender();
  } catch (e) { console.warn('[stats] liste des profils', e); }
}
function _stWhoRender() {
  const box = document.querySelector('#statsOverlay .st-who'); if (!box || _stUI.edit) return; // un nom est en train d'être tapé
  const cur = _stUI.who || syncId, others = _stUI.list.filter(p => p.id !== syncId), names = _stStore(ST_NAMES_KEY);
  const opt = (id, txt) => `<option value="${_escHtml(id)}"${id === cur ? ' selected' : ''}>${_escHtml(txt)}</option>`;
  const line = p => opt(p.id, [names[p.id], _stShort(p.id), p.w >= 1 ? _stDur(p.w) : '', _stAgo(p.t)].filter(Boolean).join(' · '));
  const has = others.filter(p => p.w >= 1), none = others.filter(p => p.w < 1).sort((x, y) => (y.t || 0) - (x.t || 0));
  const local = Object.entries(_stStore(ST_LOCAL_KEY));
  box.innerHTML = `<label for="stWho">Profil</label><select id="stWho">${opt(syncId, ['Moi', names[syncId], _stShort(syncId)].filter(Boolean).join(' · '))}${
    local.length ? `<optgroup label="Importés (sur cet appareil)">${local.map(([id, p]) => opt(id, _stName(id) + ' · ' + _stDur(p.segs.reduce((n, r) => n + r[3], 0)))).join('')}</optgroup>` : ''}${
    has.length ? `<optgroup label="Avec des statistiques">${has.map(line).join('')}</optgroup>` : ''}${
    none.length ? `<optgroup label="Aucun visionnage mesuré">${none.map(line).join('')}</optgroup>` : ''}</select>
    <button type="button" class="st-ico" data-st="edit" title="Renommer ce profil" aria-label="Renommer ce profil">✏️</button>
    <button type="button" class="st-ico" data-st="import" title="Importer un profil (fichier)" aria-label="Importer un profil">📥</button>${_stIsLocal(cur) ? '' : '<button type="button" class="st-ico" data-cl="open" title="Nettoyer ce profil" aria-label="Nettoyer ce profil">🧹</button>'}${_stLink(cur)}`;
}
function _stShow(id) {
  _stUI.who = id && id !== syncId ? id : null;
  _stUI.M = null; _stUI.off = 0; _stUI.more = false; _stUI.open.clear(); _stUI.msg = '';
  clSet(_cl.on);
  _stTip(null);
  _stWhoRender(); // le clavier revient au lecteur
  _stLoad();
}

// ── Profils importés et noms : tout reste sur cet appareil, rien n'est envoyé ──
function _stStore(key) { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { return {}; } }
const _stIsLocal = id => String(id).startsWith('local:');
function _stName(id) {
  const p = _stIsLocal(id) && _stStore(ST_LOCAL_KEY)[id];
  return _stStore(ST_NAMES_KEY)[id] || (p ? p.name : '');
}
// Ligne sous la liste : à quel vrai profil le profil affiché correspond
function _stLink(id) {
  const p = _stIsLocal(id) && _stStore(ST_LOCAL_KEY)[id], msg = _stUI.msg ? `<span class="st-msg" role="status">${_escHtml(_stUI.msg)}</span>` : '';
  if (!p) return msg || _stName(id) ? `<div class="st-link">${msg || 'Identifiant : ' + _escHtml(_stShort(id))}</div>` : '';
  const real = [syncId, ..._stUI.list.map(x => x.id)];
  const src = p.source.map(s => { // identifiants abrégés dans le fichier : on retrouve le profil, son nom, et si c'est le mien
    const r = real.find(x => _stShort(x) === s), n = r === syncId ? 'Moi' : r ? _stName(r) : '';
    return n ? `${n} (${s})` : s;
  });
  return `<div class="st-link">${msg}<span>${p.sim ? 'Simulation' : 'Copie'}${src.length ? ' de ' + _escHtml(src.join(' + ')) : ''} · visible sur cet appareil seulement</span><button type="button" data-st="forget">Retirer</button></div>`;
}
function _stEdit(on) {
  _stUI.edit = false; _stUI.msg = '';
  if (!on) return _stWhoRender();
  const box = document.querySelector('#statsOverlay .st-who'), id = _stUI.who || syncId;
  _stUI.edit = true;
  box.innerHTML = `<form class="st-form"><input id="stName" type="text" maxlength="40" autocomplete="off" aria-label="Nom du profil" placeholder="Nom du profil" value="${_escHtml(_stName(id))}">
    <button type="submit" class="btn btn-ghost">OK</button><button type="button" class="btn btn-ghost" data-st="noedit">Annuler</button></form>
    <div class="st-link">${_stIsLocal(id) ? '' : _escHtml(_stShort(id)) + ' · '}Ce nom reste sur cet appareil. Vide = nom d'origine.</div>`;
  document.getElementById('stName').select();
}
function _stRename(name) {
  const id = _stUI.who || syncId, names = _stStore(ST_NAMES_KEY);
  name = name.trim().slice(0, 40);
  if (name) names[id] = name; else delete names[id];
  _stUI.edit = false;
  try { localStorage.setItem(ST_NAMES_KEY, JSON.stringify(names)); _stUI.msg = ''; } catch (e) { _stUI.msg = 'Nom non enregistré : mémoire du navigateur pleine.'; }
  _stWhoRender();
}
// Fichier « streamvault-stats » → { id, nom, vrais profils, passages, vidéos vues }. Tout est vérifié avant d'être gardé.
function _stParse(txt) {
  const o = JSON.parse(txt), num = x => typeof x === 'number' && isFinite(x);
  if (!o || o.type !== 'streamvault-stats' || !/^[\w-]{4,80}$/.test(o.id) || !Array.isArray(o.segments)) throw new Error('format');
  const segs = o.segments.filter(r => Array.isArray(r) && /^[\w-]{1,40}$/.test(r[0]) && r.slice(1, 7).length === 6 && r.slice(1, 7).every(num) && r[2] >= r[1] && r[3] > 0 && r[4] >= 0 && r[5] >= r[4] && r[6] > 0)
    .map(r => [...r.slice(0, 7), ['pc', 'mobile', 'tv'].includes(r[7]) ? r[7] : 'pc', num(r[8]) ? r[8] : null, /^[\w-]+\/[\w-]+$/.test(r[9]) ? r[9] : null]);
  if (!segs.length) throw new Error('vide');
  const doc = _normalizeRemote(o.progress), d = doc.watched;
  return ['local:' + o.id, { name: String(o.name || _stShort(o.id)).slice(0, 40), sim: !!o.simulation, source: (Array.isArray(o.source) ? o.source : []).slice(0, 6).map(s => String(s).slice(0, 80)),
    segs, watched: Object.keys(d).filter(v => d[v].v), unread: [..._stUnread(doc)], ever: [..._stEver(doc)] }];
}
async function _stImport(files) {
  let last = null; const bad = [];
  for (const f of files) {
    try {
      const [id, p] = _stParse(await f.text()), all = _stStore(ST_LOCAL_KEY);
      all[id] = p; // même profil importé deux fois : remplacé
      localStorage.setItem(ST_LOCAL_KEY, JSON.stringify(all));
      last = id;
    } catch (e) { console.warn('[stats] import', f.name, e); bad.push(f.name + (e.name === 'QuotaExceededError' ? ' (mémoire du navigateur pleine)' : ' (pas un profil StreamVault)')); }
  }
  if (last) _stShow(last);
  _stUI.msg = bad.length ? 'Non importé : ' + bad.join(', ') : '';
  _stWhoRender();
}
function _stForget() {
  const id = _stUI.who, all = _stStore(ST_LOCAL_KEY), names = _stStore(ST_NAMES_KEY);
  if (!all[id] || !confirm(`Retirer « ${_stName(id)} » de cet appareil ?\n\nTon fichier n'est pas touché : tu pourras le réimporter.`)) return;
  delete all[id]; delete names[id];
  localStorage.setItem(ST_LOCAL_KEY, JSON.stringify(all)); localStorage.setItem(ST_NAMES_KEY, JSON.stringify(names));
  _stShow(null);
}

// Progression synchronisée d'un autre profil : vidéos marquées vues, et celles cochées sans lecture
async function _stProgressOf(id) {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/progress?id=eq.${encodeURIComponent(id)}&select=data`, { headers: _headers, cache: 'no-store' });
    const doc = _normalizeRemote(((await r.json())[0] || {}).data), d = doc.watched;
    return [new Set(Object.keys(d).filter(v => d[v].v)), _stUnread(doc), _stEver(doc)];
  } catch (e) { return [new Set(), new Set(), new Set()]; }
}
async function _stKnown(id) { // en cas d'échec : liste vide, tout le reste s'affiche normalement
  try { const r = await _stRpc('stats_known', { p_profile: id }); return new Set(r.ok ? await r.json() : []); } catch (e) { return new Set(); }
}
async function _stHidden(id) { // sauts masqués : même règle en cas d'échec
  try { const r = await _stRpc('stats_hidden', { p_profile: id }); return r.ok ? await r.json() : []; } catch (e) { return []; }
}
function closeStats() { document.getElementById('statsOverlay')?.classList.remove('active'); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeStats(); });

async function _stLoad() {
  const body = document.querySelector('#statsOverlay .st-body'), req = ++_stUI.req, who = _stUI.who;
  if (_stUI.M) _stRender(); else body.innerHTML = '<div class="st-empty">Chargement…</div>';
  if (_stIsLocal(who)) { // profil importé : déjà sur l'appareil, aucun réseau
    const p = _stStore(ST_LOCAL_KEY)[who]; if (!p) return _stShow(null);
    _stUI.M = _stModel(p.segs, new Set(p.watched), new Set(p.unread), undefined, undefined, new Set(p.ever || p.watched));
    return _stRender();
  }
  try {
    if (!who) await _stSend(); // le visionnage en cours est compris
    const [r, prog, before, hidden] = await Promise.all([_stRpc('stats_get', { p_profile: who || syncId }), who ? _stProgressOf(who) : [], _stKnown(who || syncId), _stHidden(who || syncId)]);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const rows = await r.json();
    if (req !== _stUI.req) return;
    _stUI.M = _stModel(rows, prog[0], prog[1], before, hidden, prog[2]);
    _stRender();
  } catch (e) {
    console.warn('[stats]', e);
    if (req === _stUI.req && !_stUI.M) body.innerHTML = `<div class="st-empty">Impossible de charger les statistiques.<br><small>${who ? 'Vérifie ta connexion.' : 'Ton visionnage reste enregistré sur cet appareil et sera envoyé plus tard.'}</small><br><button type="button" class="btn btn-ghost" data-st="reload">Réessayer</button></div>`;
  }
}

function _stClick(e) {
  if (e.target.id === 'statsOverlay') return closeStats();
  const b = e.target.closest('[data-st]'); if (!b) return;
  const [act, val] = [b.dataset.st, b.dataset.val];
  if (act === 'close') return closeStats();
  if (act === 'reload') return _stLoad();
  if (act === 'edit') return _stEdit(true);
  if (act === 'noedit') return _stEdit(false);
  if (act === 'import') return document.getElementById('stFile').click();
  if (act === 'forget') return _stForget();
  if (act === 'per') { _stUI.per = val; _stUI.off = 0; _stUI.more = false; }
  if (act === 'nav') { _stUI.off = Math.min(0, _stUI.off + Number(val)); _stUI.more = false; }
  if (act === 'more') _stUI.more = true;
  if (act === 'vid') { if (_stUI.open.has(val)) _stUI.open.delete(val); else _stUI.open.add(val); }
  _stTip(null);
  _stRender();
}
function _stTip(el) {
  const tip = document.querySelector('#statsOverlay .st-tip'); if (!tip) return;
  if (!el) { tip.classList.remove('on'); return; }
  tip.textContent = el.dataset.tip;
  const r = el.getBoundingClientRect(), w = tip.offsetWidth;
  tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  tip.style.top = Math.max(8, r.top - tip.offsetHeight - 6) + 'px';
  tip.classList.add('on');
}

function _stChart(bins, cls = '') {
  const max = Math.max(...bins.map(b => b.w), 1);
  const step = [300, 600, 900, 1800, 3600, 7200, 14400, 21600, 36000, 72000, 144000, 288000, 720000].find(x => max / x <= 3) || Math.ceil(max / 3 / 3600) * 3600;
  const top = Math.ceil(max / step) * step, lines = [];
  for (let v = step; v <= top; v += step) lines.push(`<i style="bottom:${v / top * 100}%"><span>${_stDur(v)}</span></i>`);
  return `<div class="st-chart ${cls}"><div class="st-grid">${lines.join('')}</div><div class="st-bars">${bins.map(b => {
    const t = `${b.label} : ${b.w >= 1 ? _stDur(b.w) : 'rien'}`;
    return `<div class="st-col" tabindex="0" role="img" aria-label="${_escHtml(t)}" data-tip="${_escHtml(t)}"><b style="height:${b.w >= 1 ? Math.max(1, b.w / top * 100) : 0}%"></b><em>${b.tick}</em></div>`;
  }).join('')}</div></div>`;
}
const _stTile = (label, value, sub = '') => `<div class="st-tile"><span>${label}</span><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
const _stSec = (title, html, note = '') => html ? `<section class="st-sec"><h4>${title}</h4>${note ? `<p class="st-note">${note}</p>` : ''}${html}</section>` : '';

function _stStrip(V) { // bande de la vidéo : ce qui a été vu, revu, jamais vu
  const n = V.passes.length, runs = [];
  V.passes.forEach((x, i) => { const l = Math.min(2, x), r = runs[runs.length - 1]; if (r && r.l === l) r.n++; else runs.push({ l, n: 1, i }); });
  return `<svg class="st-strip" viewBox="0 0 ${n} 10" preserveAspectRatio="none" role="img" aria-label="${_stPct(V.seen.cov)} de la vidéo vue">${
    runs.filter(r => r.l).map(r => `<rect class="l${r.l}" x="${r.i}" y="0" width="${r.n}" height="10"/>`).join('')}${
    V.units.map(u => `<line x1="${u.a / ST_BUCKET_S}" x2="${u.a / ST_BUCKET_S}" y1="0" y2="10"/>`).join('')}</svg>`;
}
function _stBadge(u, wasSeen) {
  if (u.times > 1) return `<span class="st-badge ok">Vu ${u.times} fois</span>`;
  if (u.cov >= 0.85) return '<span class="st-badge ok">Vu</span>';
  if (u.skipped) return '<span class="st-badge skip">⏭ Sauté</span>';
  if (u.cov >= 0.01) return `<span class="st-badge">${_stPct(u.cov)} vu</span>`;
  return `<span class="st-badge">${wasSeen ? '✓ avant le suivi' : 'Pas vu'}</span>`;
}
function _stStay(w, pause, dur) { // temps resté dessus / vraie durée
  return `<b>${_stDur(w + pause)}</b> passé${w + pause >= 7200 ? 's' : ''} dessus${pause >= 60 ? ` <i>(dont ${_stDur(pause)} de pause)</i>` : ''} · dure ${_stDur(dur)}`;
}
const _stNth = n => n === 1 ? '1re fois' : n + 'e fois';
function _stDates(a, b) { // « le 3 janvier 2027 » ou « du 3 janvier au 12 avril 2027 »
  const o = { day: 'numeric', month: 'long', year: 'numeric' }, y = new Date(a).getFullYear() === new Date(b).getFullYear();
  const f = (d, x) => _stFmtD(d, x).replace(/^1 /, '1er ');
  return _stDay(a) === _stDay(b) ? 'le ' + f(a, o) : 'du ' + f(a, y ? { day: 'numeric', month: 'long' } : o) + ' au ' + f(b, o);
}
const _stSpeed = x => Math.abs(x.len / Math.max(1, x.w) - 1) >= 0.03 ? ' · vitesse ' + String(+(x.len / x.w).toFixed(2)).replace('.', ',') + '×' : '';
const _stViewRow = (label, w, sub) => `<div class="st-ep"><span>${label}</span><b>${w}</b><small>${sub}</small></div>`;
function _stViewRows(V) { // détail d'une vidéo : chaque visionnage avec son temps
  if (V.views.length < 2 && !V.before) return '';
  return (V.before ? _stViewRow('1re fois', '?', 'déjà cochée vue avant, temps inconnu') : '') + V.views.map((x, k) =>
    _stViewRow(_stNth(k + 1 + (V.before ? 1 : 0)), _stDur(x.w), `${_stDates(x.s, x.e)} · ${x.cov >= 0.95 ? 'en entier' : _stPct(x.cov) + ' de la vidéo'}${_stSpeed(x)}`)).join('');
}
function _stRunRow(label, R) {
  const vids = [...R.vids.values()], part = vids.some(v => v.cov < 0.85), eps = vids.reduce((n, v) => n + v.eps * (v.cov >= 0.85 ? 1 : v.cov), 0);
  const name = x => _escHtml(x.V.info ? x.V.info.v.title : 'vidéo retirée');
  return _stViewRow(label, _stDur(R.w), `${part ? '≈ ' : ''}${_stN(Math.max(1, Math.round(eps)), 'épisode')} · ${name(R.lo)}${R.lo.V.id !== R.hi.V.id ? ' → ' + name(R.hi) : ''}<br>${_stDates(R.s, R.e)}${_stSpeed(R)}`);
}
function _stRunsHtml(M) {
  return _stRuns(M).map(x => `<div class="st-rw"><h5>${_escHtml(x.title)}</h5>${
    x.first.vids.size ? _stRunRow('1re fois', x.first) : ''}${
    x.before ? _stViewRow(x.first.vids.size ? '1re fois, avant le suivi' : '1re fois', '?', `${_stN(x.before, 'vidéo cochée vue', 'vidéos cochées vues')} avant le début du suivi, temps inconnu`) : ''}${
    x.soon.vids.size ? _stRunRow('Revu dans la foulée', x.soon) : ''}${
    x.runs.map((R, i) => _stRunRow('Revisionnage' + (x.runs.length > 1 ? ' ' + (i + 1) : ''), R)).join('')}</div>`).join('');
}
function _stVideoRow(x, M) {
  const V = x.V, v = V.info && V.info.v, open = _stUI.open.has(V.id), was = V.before || M.watched.has(V.id);
  const pause = V.pause.reduce((n, p) => n + p.len, 0), times = V.seen.times + (V.before ? 1 : 0);
  let more = '';
  if (open) {
    more = `<div class="st-detail"><p>${_stStay(V.w, pause, V.dur)}</p>${_stStrip(V)}
      <p class="st-key"><span><i class="l1"></i>vu</span><span><i class="l2"></i>revu</span><span><i></i>pas vu</span></p>${_stViewRows(V)}
      ${V.units.map(u => `<div class="st-ep"><span>${_escHtml(u.label)}</span>${_stBadge(u, was)}<small>${_stStay(u.w, u.pause, u.b - u.a)}</small></div>`).join('')}
      ${!V.units.length && _stEpCount(v) > 1 ? '<p class="st-note">Les épisodes de cette vidéo ne sont pas chapitrés : pas de détail épisode par épisode.</p>' : ''}</div>`;
  }
  return `<div class="st-vid${open ? ' open' : ''}"><button type="button" data-st="vid" data-val="${_escHtml(V.id)}" aria-expanded="${open}">
      <span class="st-vid-t">${_escHtml(v ? v.title : 'Vidéo retirée du site')}<small>${_escHtml(V.info ? V.info.title : V.c.split('/')[1] || '')}</small></span>
      <span class="st-vid-w">${_stDur(x.w)}<small>${times > 1 ? 'vue ' + times + ' fois' : _stPct(V.seen.cov) + ' vu'}</small></span><span class="st-arrow">▾</span></button>${more}</div>`;
}

function _stRender() {
  const body = document.querySelector('#statsOverlay .st-body'), M = _stUI.M; if (!body || !M) return;
  if (_cl.on) return clRender(body, M);
  const { per, off } = _stUI, first = M.segs.length ? M.segs[0].s : Date.now();
  const range = _stRange(per, off, first), P = _stPeriod(M, per, range);
  const tabs = `<div class="st-tabs" role="tablist">${ST_PERIODS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === per}" class="${k === per ? 'on' : ''}" data-st="per" data-val="${k}">${l}</button>`).join('')}</div>`;
  if (!M.segs.length) {
    if (_stUI.who) {
      body.innerHTML = `<div class="st-empty">Aucun visionnage mesuré pour ce profil.<br><small>Le suivi a commencé le 22 décembre 2026.${M.watched.size ? ` Il a déjà ${_stN(M.watched.size, 'vidéo marquée vue', 'vidéos marquées vues')}.` : ''}</small></div>`;
      return;
    }
    body.innerHTML = `<div class="st-empty">Rien d'enregistré pour le moment.<br><small>Le suivi est actif : lance une vidéo, puis reviens ici. Ce que tu as regardé avant n'a pas été mesuré.</small></div>`;
    return;
  }
  const canPrev = per !== 'all' && +range[0] > first;
  const nav = `<div class="st-nav"><button type="button" data-st="nav" data-val="-1" ${canPrev ? '' : 'disabled'} aria-label="Période précédente">‹</button><span>${_stRangeLabel(per, off, range)}</span><button type="button" data-st="nav" data-val="1" ${per !== 'all' && off < 0 ? '' : 'disabled'} aria-label="Période suivante">›</button></div>`;
  let versus = '';
  if (canPrev) {
    const before = _stPeriod(M, per, _stRange(per, off - 1, first)).watch;
    versus = `${{ day: 'La veille', week: 'La semaine d\'avant', month: 'Le mois d\'avant', year: 'L\'année d\'avant' }[per]} : ${before >= 1 ? _stDur(before) : 'rien'}`;
  }
  const hero = `<div class="st-hero"><b>${_stDur(P.watch)}</b><span>de visionnage</span>${versus ? `<small>${versus}</small>` : ''}</div>`;
  const R = _stRecords(M);
  let html = tabs + nav + hero;

  if (!P.segs.length) html += '<div class="st-empty">Aucun visionnage sur cette période.</div>';
  else {
    const saved = P.content - P.watch;
    html += _stChart(_stBins(per, range, P.segs));
    html += `<div class="st-tiles">${[
      _stTile('Épisodes vus', (P.approx ? '≈ ' : '') + P.eps, 'au moins à moitié'),
      _stTile('Vidéos ouvertes', P.vids.length, _stN(P.sessions.length, 'séance')),
      per !== 'day' ? _stTile('Moyenne par jour', _stDur(P.watch / Math.max(1, P.days)), _stN(P.days, 'jour actif', 'jours actifs')) : '',
      _stTile('En pause', _stDur(P.pause), _stN(P.pauses, 'pause')),
      _stTile('Passé en avançant', _stDur(P.fwdS), _stN(P.fwd, 'saut')),
      _stTile('Retours en arrière', _stDur(P.backS), _stN(P.back, 'retour')),
      Math.abs(saved) >= 60 ? _stTile(saved > 0 ? 'Gagné avec la vitesse' : 'Perdu avec la vitesse', _stDur(Math.abs(saved)), 'vitesse moyenne ' + (P.content / P.watch).toFixed(2).replace('.', ',') + '×') : ''
    ].join('')}</div>`;

    const maxS = P.series.length ? P.series[0][1] : 1;
    html += _stSec('Par série', P.series.map(([key, w]) => {
      const [cK, k] = key.split('/'), C = data[cK] && data[cK].categories[k];
      let sub = '';
      if (C) {
        const tot = C.videos.reduce((n, v) => n + _stEpCount(v), 0), done = C.videos.reduce((n, v) => n + (M.watched.has(v.id) ? _stEpCount(v) : 0), 0);
        sub = `${done} épisode${done > 1 ? 's' : ''} marqué${done > 1 ? 's' : ''} vu${done > 1 ? 's' : ''} sur ${tot} (${_stPct(done / tot)})`;
      }
      return `<div class="st-serie"><span>${_escHtml(C ? C.title : k || key)}</span><b>${_stDur(w)}</b><div class="st-hbar"><i style="width:${Math.max(1, w / maxS * 100)}%"></i></div><small>${sub}</small></div>`;
    }).join(''));

    const list = _stUI.more ? P.vids : P.vids.slice(0, 8);
    html += _stSec('Vidéos et épisodes', list.map(x => _stVideoRow(x, M)).join('') + (P.vids.length > list.length ? `<button type="button" class="btn btn-ghost st-more" data-st="more">Voir les ${P.vids.length - list.length} autres</button>` : ''),
      'Le temps à droite est celui de la période. Touche une vidéo pour voir le détail depuis le début du suivi.');
    html += _stSec('Sautés', P.skipped.slice(0, 40).map(s => `<div class="st-ep"><span>${_escHtml(s.txt)}</span><span class="st-badge skip">⏭ Sauté</span><small>${_escHtml(s.sub)} · le ${_stFmtD(s.t, { day: 'numeric', month: 'long' })}</small></div>`).join(''),
      P.skipped.some(s => s.ticked) ? '« Cochée vue, jamais lue » : aucune lecture enregistrée sur ce profil. Elle a pu être regardée ailleurs, ou sur un appareil qui n\'est pas lié.' : '');
    if (per !== 'day') {
      html += _stSec('À quelle heure', _stChart(_stBins('day', range, P.segs), 'small'));
      if (per !== 'week') {
        const wd = new Array(7).fill(0); P.segs.forEach(s => { wd[(new Date(s.s).getDay() + 6) % 7] += s.w; });
        html += _stSec('Quel jour de la semaine', _stChart(['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'].map((l, i) => ({ w: wd[i], label: l, tick: l.slice(0, 3).toLowerCase() })), 'small'));
      }
    }
  }
  html += _stSec('Revisionnages', _stRunsHtml(M), 'Depuis le début du suivi, quelle que soit la période choisie en haut. « Dans la foulée » : revu moins de 14 jours après. Touche une vidéo dans la liste au-dessus pour le détail de chaque fois.');
  const devTot = R.dev.pc + R.dev.mobile + R.dev.tv || 1;
  html += _stSec('Records', `<div class="st-tiles">${[
    _stTile('Temps total', _stDur(R.watch), 'depuis le ' + _stFmtD(first, { day: 'numeric', month: 'long', year: 'numeric' })),
    R.long ? _stTile('Plus longue séance', _stDur(R.long.w), 'le ' + _stFmtD(R.long.s, { day: 'numeric', month: 'long' })) : '',
    R.top ? _stTile('Plus grosse journée', _stDur(R.top[1]), 'le ' + _stFmtD(R.top[0], { day: 'numeric', month: 'long' })) : '',
    _stTile("Jours d'affilée", R.current, 'record : ' + R.best),
    R.again ? _stTile('Le plus revu', R.again.n + ' fois', _escHtml(R.again.t)) : '',
    _stTile('Appareils', [['PC', R.dev.pc], ['Tél.', R.dev.mobile], ['TV', R.dev.tv]].filter(x => x[1] >= 1).map(x => `${x[0]} ${_stPct(x[1] / devTot)}`).join(' · ') || '—')
  ].join('')}</div>`);
  html += '<p class="st-note st-foot">Une pause de plus de 30 minutes compte comme une nouvelle séance. Les statistiques sont communes à tous les appareils liés à ce profil.</p>';
  body.innerHTML = html;
}
