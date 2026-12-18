// ─── Fonctionnalités bêta ────────────────────────────────────────────────────
// Interrupteurs locaux (par appareil) pour tester des nouveautés en production.
// Rien n'est synchronisé : activer une bêta sur le PC ne la touche pas sur le téléphone.
//
// Ajouter une bêta :
//   1. l'ajouter dans BETA_FEATURES ci-dessous (id unique, label, desc)
//   2. dans le code : if (betaOn('mon-id')) { ... }   ou en CSS : body.beta-mon-id .x { ... }
//   3. optionnel : onChange(on) est appelé à chaque bascule (et au démarrage si active)
//
// Anciennes bêtas devenues des fonctions du lecteur (js/custom-player.js) : lecteur intégré,
// lecteur personnalisé, épisode suivant automatique, minuteur de veille, bouton « activer le son »,
// écran noir en pause (dans ⚙️).

const BETA_FEATURES = [
  {
    id: 'real-time-grab',
    label: '⏱️ Position réelle du lecteur',
    desc: 'Le bouton ⏱️ lit la position exacte dans la vidéo, pas la dernière valeur sauvegardée.'
  },
  {
    id: 'overlay-mode',
    def: true, // activée par défaut tant que la case n'a pas été décochée à la main
    label: '🪟 Mode overlay',
    desc: 'La vidéo prend tout l\'écran : les boutons flottent par-dessus et se cachent pendant la lecture. La liste se replie sur le bord gauche (approche la souris ou touche le bord pour l\'ouvrir, 📌 pour l\'ancrer).',
    onChange(on) { _ovSetup(on); }
  },
  {
    id: 'episode-skip',
    label: '⏭ Épisode suivant dans la vidéo',
    desc: 'Avec les commandes du lecteur, un bouton « Ép. N ⏭ » saute au début de l\'épisode suivant de la même vidéo (Maj+N au clavier). Le temps affiche aussi l\'épisode en cours et depuis combien de temps il a commencé. Il faut des chapitres « Épisode N ».'
  },
  {
    id: 'episode-list',
    label: '📋 Liste par épisode',
    desc: 'Dans la liste de gauche, la vidéo en cours se déplie en épisodes : ✓ vus, ▶ en cours avec sa progression. Un toucher lance l\'épisode. Il faut des chapitres « Épisode N ».',
    onChange() { if (typeof render === 'function' && typeof data !== 'undefined' && Object.keys(data).length) render(); }
  },
  {
    id: 'media-session',
    label: '📱 Commandes sur l\'écran verrouillé',
    desc: 'Lecture/pause, ±10 s et épisode précédent/suivant depuis l\'écran verrouillé, la notification du téléphone ou les boutons des écouteurs, avec le titre de l\'épisode.',
    onChange(on) { _msSetup(on); }
  },
  {
    id: 'update-check',
    label: '🔔 Alerte de nouvelle version',
    desc: 'Le site vérifie toutes les 5 minutes si une mise à jour est en ligne et propose de recharger : plus besoin de Ctrl + F5.',
    onChange(on) { _upSetup(on); }
  }
];

const BETA_KEY = 'sv_beta_v1';
let _betaState = { master: false, flags: {}, opts: {} };

function _betaLoad() {
  try {
    const raw = localStorage.getItem(BETA_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (s && typeof s === 'object') {
        _betaState.master = !!s.master;
        _betaState.flags = (s.flags && typeof s.flags === 'object') ? s.flags : {};
        _betaState.opts = (s.opts && typeof s.opts === 'object') ? s.opts : {};
        _betaState.dv = Number(s.dv) || 0;
      }
    }
  } catch (e) {
    _betaState = { master: false, flags: {}, opts: {} };
  }
  _betaDefaults();
}
// Réglages par défaut. Quand BETA_DEFAULTS_V augmente, l'interrupteur général ET les bêtas "def: true"
// sont rallumés une fois sur chaque appareil (même s'ils avaient été coupés à la main) ; ensuite le choix
// de l'utilisateur est respecté. Sinon, une bêta "def: true" est cochée tant que sa case n'a jamais été changée.
const BETA_DEFAULTS_V = 3;
function _betaDefaults() {
  if (_betaState.dv !== BETA_DEFAULTS_V) {
    _betaState.master = true;
    BETA_FEATURES.forEach(f => { if (f.def) _betaState.flags[f.id] = true; });
    _betaState.dv = BETA_DEFAULTS_V;
    _betaSave();
  }
  BETA_FEATURES.forEach(f => { if (f.def && _betaState.flags[f.id] === undefined) _betaState.flags[f.id] = true; });
}
function _betaSave() {
  try { localStorage.setItem(BETA_KEY, JSON.stringify(_betaState)); } catch (e) {}
}

// Vrai si l'interrupteur général ET la fonctionnalité sont activés
function betaOn(id) {
  return !!(_betaState.master && _betaState.flags[id]);
}

function _betaApply(id) {
  const on = betaOn(id);
  document.body.classList.toggle('beta-' + id, on);
  const f = BETA_FEATURES.find(x => x.id === id);
  if (f && typeof f.onChange === 'function') {
    try { f.onChange(on); } catch (e) { console.error('[beta] ' + id, e); }
  }
}
function _betaApplyAll() { BETA_FEATURES.forEach(f => _betaApply(f.id)); }

function setBetaMaster(on) {
  _betaState.master = !!on;
  _betaSave();
  _betaApplyAll();
  renderBetaPanel();
}
function setBetaFlag(id, on) {
  _betaState.flags[id] = !!on;
  _betaSave();
  _betaApply(id);
  renderBetaPanel();
}
function betaOpt(id, key) {
  const f = BETA_FEATURES.find(x => x.id === id);
  const v = _betaState.opts[id + '.' + key];
  return v !== undefined ? v : (f && f.select ? f.select.def : undefined);
}
function setBetaOpt(id, key, val) {
  _betaState.opts[id + '.' + key] = Number(val);
  _betaSave();
}
function resetBeta() {
  _betaState = { master: false, flags: {}, opts: {}, dv: BETA_DEFAULTS_V };
  _betaSave();
  _betaApplyAll();
  renderBetaPanel();
}

function _betaSelectHtml(f, enabled) {
  if (!f.select) return '';
  const cur = betaOpt(f.id, f.select.key);
  const opts = f.select.values.map(([v, t]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${_esc(t)}</option>`).join('');
  return `<select class="beta-select" ${enabled ? '' : 'disabled'} onclick="event.stopPropagation()"
            onchange="setBetaOpt('${f.id}','${f.select.key}', this.value)">${opts}</select>`;
}

function renderBetaPanel() {
  const box = document.getElementById('betaList');
  if (!box) return;
  const m = _betaState.master;
  const rows = BETA_FEATURES.map(f => `
    <label class="beta-row${m ? '' : ' beta-off'}">
      <input type="checkbox" ${_betaState.flags[f.id] ? 'checked' : ''} ${m ? '' : 'disabled'}
             onchange="setBetaFlag('${f.id}', this.checked)" />
      <span><b>${_esc(f.label)}</b><small>${_esc(f.desc)}</small>${_betaSelectHtml(f, m)}</span>
    </label>`).join('');
  box.innerHTML = `
    <label class="beta-row beta-master">
      <input type="checkbox" ${m ? 'checked' : ''} onchange="setBetaMaster(this.checked)" />
      <span><b>Activer les fonctionnalités bêta</b><small>Interrupteur général, pour cet appareil uniquement</small></span>
    </label>
    ${rows || '<div class="beta-empty">Aucune bêta disponible</div>'}`;
}

// Appelés par player.js (loadVideo) : branchements pour les bêtas qui réagissent au lecteur
function betaVideoLoaded() {
  _msMeta();
  _ovPlaying = false;
  if (_ovOn && !_ovPinned()) _ovSetSide(false); // vidéo choisie : la liste se replie
  _ovWake();
}
function betaPlayerReady(p) {
  p.on('play', () => { _ovPlaying = true; _ovWake(); });
  p.on('pause', () => { _ovPlaying = false; _ovWake(); });
  p.on('ended', () => { _ovPlaying = false; _ovWake(); });
  p.on('play', () => _msState('playing'));
  p.on('pause', () => _msState('paused'));
  let lastTick = 0;
  p.on('timeupdate', res => {
    const now = Date.now();
    if (now - lastTick < 1000 || !res || !(res.seconds >= 0)) return;
    lastTick = now;
    _epRefreshList(res.seconds);
    _msTick(res.seconds);
  });
  const ps = _epPendingSeek; _epPendingSeek = null;
  if (ps && currentVideo && ps.id === currentVideo.id) setTimeout(() => { if (player === p) p.setCurrentTime(ps.t); }, 60); // après la reprise de player.js
}

_betaLoad();
document.addEventListener('DOMContentLoaded', () => { _betaApplyAll(); renderBetaPanel(); });

// ─── Bêta « mode overlay » ───────────────────────────────────────────────────
// La vidéo occupe tout l'écran. Le header (sans logo) flotte par-dessus et se cache
// avec les commandes du lecteur. La liste de gauche se replie sur le bord : elle
// s'ouvre au survol du bord (ou au toucher sur téléphone) et se referme en sortant,
// sauf si elle est ancrée avec 📌 (réglage gardé sur l'appareil).
let _ovOn = false, _ovPlaying = false, _ovIdleTimer = null, _ovCloseTimer = null, _ovAc = null;

function _ovPinned() { return !!betaOpt('overlay-mode', 'pinned'); }
function _ovSetSide(open) {
  clearTimeout(_ovCloseTimer);
  document.body.classList.toggle('ov-side-open', !!open);
}
function _ovTogglePin(e) {
  if (e) e.stopPropagation();
  const pin = !_ovPinned();
  setBetaOpt('overlay-mode', 'pinned', pin ? 1 : 0);
  document.body.classList.toggle('ov-pinned', pin);
  _ovSetSide(false); // ancrée : affichée par ov-pinned, l'état « ouverte au survol » ne sert plus
  _ovRenderPin();
}
function _ovRenderPin() {
  const b = document.getElementById('ovPin');
  if (!b) return;
  const pin = _ovPinned();
  b.classList.toggle('on', pin);
  b.title = pin ? 'Désancrer la liste (elle se repliera sur le bord)' : 'Ancrer la liste (elle reste ouverte)';
  b.setAttribute('aria-pressed', String(pin));
}
// Boutons flottants : visibles au moindre mouvement, cachés après 2,5 s de lecture sans bouger
function _ovWake() {
  if (!_ovOn) return;
  document.body.classList.remove('ov-idle');
  clearTimeout(_ovIdleTimer);
  _ovIdleTimer = setTimeout(_ovMaybeIdle, 2500);
}
function _ovMaybeIdle() {
  const playing = (typeof _cp !== 'undefined' && _cp && _cp.root.isConnected) ? !_cp.video.paused : _ovPlaying;
  const busy = document.querySelector('header:hover, #chapterDropdown.active, #appMenu.active')
    || (document.body.classList.contains('ov-side-open') && !_ovPinned()) // liste ancrée : n'empêche pas de cacher
    || (typeof _cp !== 'undefined' && _cp && (_cp.menuOpen || _svInPip(_cp.video)));
  if (playing && !busy) document.body.classList.add('ov-idle');
  else _ovWake();
}

function _ovSetup(on) {
  _ovOn = on;
  if (_ovAc) { _ovAc.abort(); _ovAc = null; }
  clearTimeout(_ovIdleTimer); clearTimeout(_ovCloseTimer);
  document.getElementById('ovEdge')?.remove();
  document.getElementById('ovPin')?.remove();
  document.getElementById('ovScrim')?.remove();
  document.body.classList.remove('ov-idle', 'ov-side-open', 'ov-pinned');
  if (!on) return;

  const list = document.getElementById('list');
  if (!list) return;
  _ovAc = new AbortController();
  const sig = { signal: _ovAc.signal };
  document.body.classList.toggle('ov-pinned', _ovPinned());

  // Bord gauche : zone de survol + poignée visible
  const edge = document.createElement('div');
  edge.id = 'ovEdge';
  edge.className = 'ov-edge';
  edge.innerHTML = '<span>›</span>';
  edge.title = 'Ouvrir la liste';
  document.body.appendChild(edge);
  edge.addEventListener('mouseenter', () => _ovSetSide(true), sig);
  edge.addEventListener('click', () => _ovSetSide(true), sig);

  // Bouton 📌 en haut de la liste
  const pin = document.createElement('button');
  pin.type = 'button';
  pin.id = 'ovPin';
  pin.className = 'ov-pin';
  pin.textContent = '📌';
  pin.addEventListener('click', _ovTogglePin, sig);
  list.insertBefore(pin, list.firstChild);
  _ovRenderPin();

  // La liste se referme quand la souris en sort (petit délai pour ne pas clignoter)
  list.addEventListener('mouseenter', () => clearTimeout(_ovCloseTimer), sig);
  list.addEventListener('mouseleave', () => {
    if (_ovPinned()) return;
    clearTimeout(_ovCloseTimer);
    _ovCloseTimer = setTimeout(() => _ovSetSide(false), 300);
  }, sig);
  // Zone invisible à droite de la liste ouverte : un toucher dessus referme la liste et rien d'autre
  // (sinon le toucher tombait sur pause, plein écran…). On ferme une fois le toucher fini (touchend bloqué :
  // pas de clic de compatibilité qui retomberait sur ce qu'il y a dessous) ; à la souris, au « click ».
  const scrim = document.createElement('div');
  scrim.id = 'ovScrim';
  scrim.className = 'ov-scrim';
  document.body.appendChild(scrim);
  const swallow = e => { e.preventDefault(); e.stopPropagation(); };
  ['pointerdown', 'pointerup', 'touchstart', 'mousedown', 'mouseup', 'dblclick'].forEach(ev => scrim.addEventListener(ev, swallow, { signal: _ovAc.signal, passive: false }));
  scrim.addEventListener('touchend', e => { swallow(e); _ovSetSide(false); }, { signal: _ovAc.signal, passive: false });
  scrim.addEventListener('click', e => { swallow(e); _ovSetSide(false); }, sig);
  // Clic ailleurs (au-dessus de la zone, ex. une fenêtre) : referme aussi
  document.addEventListener('pointerdown', (e) => {
    if (_ovPinned() || !document.body.classList.contains('ov-side-open')) return;
    if (!list.contains(e.target) && !edge.contains(e.target) && e.target !== scrim) _ovSetSide(false);
  }, sig);
  ['pointermove', 'pointerdown', 'keydown', 'wheel'].forEach(ev => document.addEventListener(ev, _ovWake, { passive: true, signal: _ovAc.signal }));
  _ovWake();
}


// ─── Épisodes d'une vidéo (bêtas « épisode suivant dans la vidéo » et « liste par épisode ») ─
// Un épisode = les chapitres dont le titre commence par « Épisode N » / « Episode N » (avec ou sans suite,
// ex. « Episode 12 - OPENING »). Son début = le plus tôt de ces chapitres.
function _epList(v) {
  if (!v || typeof getChapters !== 'function') return [];
  const byN = new Map(), others = [];
  getChapters(v).forEach((ch, idx) => {
    const m = /^\s*[ÉEée]pisode\s+(\d+(?:x\d+)?)/i.exec(ch.title || '');
    if (!m) { others.push(Number(ch.start) || 0); return; }
    const cur = byN.get(m[1]);
    if (!cur || ch.start < cur.start) byN.set(m[1], { n: m[1], start: Number(ch.start) || 0, idx });
  });
  const eps = [...byN.values()].sort((a, b) => a.start - b.start);
  // fin du dernier épisode : le chapitre suivant qui n'est pas un épisode (ex. « FIN »), sinon la fin de la vidéo
  const last = eps[eps.length - 1];
  if (last) last.end = others.filter(t => t > last.start).sort((a, b) => a - b)[0] || 0;
  return eps;
}
function _epAt(eps, t) { // index de l'épisode en cours au temps t (-1 avant le premier)
  let i = -1;
  eps.forEach((e, k) => { if (e.start <= t + 0.5) i = k; });
  return i;
}
function _epFmt(s) {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = String(s % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + x : m + ':' + x;
}
function _epJump(dir) { // dir = +1 épisode suivant, -1 début de l'épisode / épisode précédent
  if (!player || !currentVideo) return false;
  const eps = _epList(currentVideo); if (!eps.length) return false;
  const t = getLiveTimecode(currentVideo.id), i = _epAt(eps, t);
  let target = null;
  if (dir > 0) target = eps[i + 1];
  else if (i >= 0) target = (t - eps[i].start > 5 || i === 0) ? eps[i] : eps[i - 1];
  if (!target) return false;
  player.setCurrentTime(target.start);
  if (typeof saveTimecode === 'function') saveTimecode(currentVideo.id, target.start);
  if (typeof showToast === 'function') showToast('⏭ Épisode ' + target.n);
  return true;
}

// Appelé par le lecteur StreamVault à chaque mise à jour de l'affichage (custom-player.js, render)
function betaCpRender(root, t) {
  const bottom = root.querySelector('.cp-bottom');
  let btn = root.querySelector('.cp-epskip');
  const eps = betaOn('episode-skip') && currentVideo ? _epList(currentVideo) : [];
  const i = eps.length ? _epAt(eps, t) : -1, next = eps[i + 1];
  if (i >= 0) {
    const time = root.querySelector('.cp-time');
    if (time) time.insertAdjacentHTML('beforeend', `<span class="cp-ep"><span class="cp-ep-dot"> · </span>Ép. ${eps[i].n} <b>${_epFmt(t - eps[i].start)}</b></span>`);
  }
  if (!next) { if (btn) btn.hidden = true; return; }
  if (!btn && bottom) {
    btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'cp-epskip';
    btn.addEventListener('click', e => { e.stopPropagation(); _epJump(1); });
    bottom.appendChild(btn);
  }
  if (!btn) return;
  btn.hidden = false;
  const label = 'Ép. ' + next.n + ' ⏭';
  if (btn.textContent !== label) { btn.textContent = label; btn.title = 'Aller au début de l\'épisode ' + next.n + ' (Maj+N)'; }
}
document.addEventListener('keydown', e => {
  if (!betaOn('episode-skip') || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || (e.key || '').toLowerCase() !== 'n') return;
  const tg = e.target, tag = tg && tg.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (tg && tg.isContentEditable)) return;
  if (document.getElementById('qmBar')) return; // marquage rapide ouvert : N lui appartient
  if (_epJump(1)) e.preventDefault();
});

// ─── Bêta « liste par épisode » ──────────────────────────────────────────────
let _epPendingSeek = null; // { id, t } : position à prendre quand la vidéo choisie est prête

// Appelé par database.js (createVideoElement) pour chaque vidéo de la liste de gauche
function betaVideoItem(el, v, isCurrent, isW) {
  if (!betaOn('episode-list')) return;
  const eps = _epList(v);
  if (!eps.length) return;
  const sub = el.querySelector('.search-result-sub');
  if (sub) sub.textContent = eps.length + ' épisode' + (eps.length > 1 ? 's' : '');
  if (!isCurrent) return;
  el.classList.add('has-eps');
  const list = document.createElement('div');
  list.className = 'ep-list';
  list.dataset.videoId = v.id;
  list.dataset.watched = isW ? '1' : '';
  list.innerHTML = eps.map((e, k) => `<button type="button" class="ep-item" data-k="${k}"><span class="ep-ico"></span><span class="ep-name">Épisode ${e.n}</span><span class="ep-bar"><i></i></span></button>`).join('');
  list.addEventListener('click', e => {
    e.stopPropagation();
    const b = e.target.closest('.ep-item'); if (!b) return;
    const ep = _epList(v)[Number(b.dataset.k)]; if (!ep) return;
    if (currentVideo && currentVideo.id === v.id && player) {
      player.setCurrentTime(ep.start);
      saveTimecode(v.id, ep.start);
      _epRefreshList(ep.start);
      if (typeof _ovOn !== 'undefined' && _ovOn && !_ovPinned()) _ovSetSide(false);
    } else {
      _epPendingSeek = { id: v.id, t: ep.start };
      loadVideo(v, 0);
    }
  });
  el.appendChild(list);
  _epPaint(list, eps, getLiveTimecode(v.id));
}
function _epPaint(list, eps, t) {
  const all = list.dataset.watched === '1';
  const dur = (_nativeVideo && isFinite(_nativeVideo.duration)) ? _nativeVideo.duration : 0;
  const cur = _epAt(eps, t);
  list.querySelectorAll('.ep-item').forEach(b => {
    const k = Number(b.dataset.k), e = eps[k]; if (!e) return;
    const end = eps[k + 1] ? eps[k + 1].start : (e.end || dur);
    const now = k === cur && (end <= 0 || t < end);
    const seen = all || (end > 0 && t >= end - 1);
    b.classList.toggle('seen', seen && !now);
    b.classList.toggle('now', now);
    b.querySelector('.ep-ico').textContent = now ? '▶' : seen ? '✓' : '·';
    const pct = seen && !now ? 100 : now && end > e.start ? Math.min(100, (t - e.start) / (end - e.start) * 100) : 0;
    b.querySelector('.ep-bar i').style.width = pct.toFixed(1) + '%';
  });
}
function _epRefreshList(t) {
  if (!betaOn('episode-list') || !currentVideo) return;
  const list = document.querySelector('.ep-list[data-video-id="' + currentVideo.id + '"]');
  if (list) _epPaint(list, _epList(currentVideo), t);
}

// ─── Bêta « commandes sur l'écran verrouillé » (Media Session) ───────────────
let _msOn = false, _msArt = null, _msLastEp = null;
function _msArtwork() {
  if (_msArt) return _msArt;
  try { // petite image StreamVault dessinée une fois (le site n'a pas d'image d'icône)
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#141414'; g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#e50914'; g.beginPath(); g.moveTo(92, 64); g.lineTo(196, 128); g.lineTo(92, 192); g.closePath(); g.fill();
    _msArt = [{ src: c.toDataURL('image/png'), sizes: '256x256', type: 'image/png' }];
  } catch (e) { _msArt = []; }
  return _msArt;
}
function _msSeekBy(d) {
  if (!player) return;
  player.getCurrentTime(t => player.setCurrentTime(Math.max(0, (Number(t) || 0) + d)));
}
function _msSetup(on) {
  _msOn = !!on && 'mediaSession' in navigator;
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  const h = {
    play: () => player && player.play(),
    pause: () => player && player.pause(),
    seekbackward: d => _msSeekBy(-((d && d.seekOffset) || 10)),
    seekforward: d => _msSeekBy((d && d.seekOffset) || 10),
    seekto: d => { if (player && d && d.seekTime >= 0) player.setCurrentTime(d.seekTime); },
    previoustrack: () => { _epJump(-1); },
    nexttrack: () => {
      if (_epJump(1)) return;
      if (typeof getNextChapterOrVideo === 'function' && getNextChapterOrVideo()) loadNextVideoOrChapter();
    }
  };
  Object.keys(h).forEach(a => { try { ms.setActionHandler(a, _msOn ? h[a] : null); } catch (e) {} });
  if (_msOn) _msMeta(); else { try { ms.metadata = null; } catch (e) {} }
}
function _msMeta(t) {
  if (!_msOn || !currentVideo || typeof MediaMetadata === 'undefined') return;
  const cat = data[currentCreator] && data[currentCreator].categories[currentCategory];
  const eps = _epList(currentVideo);
  const i = eps.length ? _epAt(eps, t !== undefined ? t : getLiveTimecode(currentVideo.id)) : -1;
  _msLastEp = currentVideo.id + ':' + i;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: i >= 0 ? 'Épisode ' + eps[i].n + ' · ' + currentVideo.title : currentVideo.title,
      artist: (cat && cat.title) || 'StreamVault',
      album: (data[currentCreator] && data[currentCreator].name) || 'StreamVault',
      artwork: _msArtwork()
    });
  } catch (e) {}
}
function _msState(s) { if (_msOn) { try { navigator.mediaSession.playbackState = s; } catch (e) {} } }
function _msTick(t) {
  if (!_msOn || !currentVideo) return;
  const eps = _epList(currentVideo);
  if (eps.length && _msLastEp !== currentVideo.id + ':' + _epAt(eps, t)) _msMeta(t); // l'épisode a changé
  const v = _nativeVideo, d = v && isFinite(v.duration) ? v.duration : 0;
  if (d > 0 && navigator.mediaSession.setPositionState) {
    try { navigator.mediaSession.setPositionState({ duration: d, playbackRate: v.playbackRate || 1, position: Math.min(d, Math.max(0, t)) }); } catch (e) {}
  }
}

// ─── Bêta « alerte de nouvelle version » ─────────────────────────────────────
// Relit SV_VERSION dans js/custom-player.js en ligne (sans cache) et la compare à celle qui tourne.
let _upTimer = null, _upLast = 0, _upFound = null, _upDismissed = null;
function _upSetup(on) {
  clearInterval(_upTimer); _upTimer = null;
  document.removeEventListener('visibilitychange', _upVisible);
  if (!on) { document.getElementById('svUpdate')?.remove(); return; }
  _upTimer = setInterval(_upCheck, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', _upVisible);
  setTimeout(_upCheck, 15000);
}
function _upVisible() { if (!document.hidden && Date.now() - _upLast > 60000) _upCheck(); }
async function _upCheck() {
  if (!betaOn('update-check') || document.hidden || typeof SV_VERSION === 'undefined') return;
  _upLast = Date.now();
  try {
    const r = await fetch('js/custom-player.js?v=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const m = /SV_VERSION\s*=\s*'([^']+)'/.exec(await r.text());
    if (m && m[1] !== SV_VERSION && m[1] !== _upDismissed) _upShow(m[1]);
  } catch (e) {}
}
function _upShow(ver) {
  _upFound = ver;
  let box = document.getElementById('svUpdate');
  if (!box) {
    box = document.createElement('div');
    box.id = 'svUpdate'; box.setAttribute('role', 'status');
    document.body.appendChild(box);
  }
  box.innerHTML = `<span>🔔 Nouvelle version <b>v${_esc(ver)}</b> disponible</span><button type="button" class="sv-up-go">Recharger</button><button type="button" class="sv-up-x" aria-label="Plus tard">✕</button>`;
  box.querySelector('.sv-up-go').onclick = _upReload;
  box.querySelector('.sv-up-x').onclick = () => { _upDismissed = ver; box.remove(); };
}
async function _upReload() {
  const b = document.querySelector('#svUpdate .sv-up-go');
  if (b) { b.disabled = true; b.textContent = 'Mise à jour…'; }
  // On force le navigateur à re-télécharger chaque fichier du site, sinon il garderait l'ancien (cache ~10 min)
  const same = u => { try { return new URL(u, location.href).origin === location.origin; } catch (e) { return false; } };
  const urls = new Set([location.href.split('#')[0], 'index.html', 'data/data.json']);
  document.querySelectorAll('script[src]').forEach(s => { if (same(s.src)) urls.add(s.src); });
  document.querySelectorAll('link[rel="stylesheet"]').forEach(l => { if (same(l.href)) urls.add(l.href); });
  await Promise.all([...urls].map(u => fetch(u, { cache: 'reload' }).catch(() => {})));
  location.reload();
}
