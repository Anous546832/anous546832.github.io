// ─── Fonctionnalités bêta ────────────────────────────────────────────────────
// Interrupteurs locaux (par appareil) pour tester des nouveautés en production.
// Rien n'est synchronisé : activer une bêta sur le PC ne la touche pas sur le téléphone.
//
// Ajouter une bêta :
//   1. l'ajouter dans BETA_FEATURES ci-dessous (id unique, label, desc)
//   2. dans le code : if (betaOn('mon-id')) { ... }   ou en CSS : body.beta-mon-id .x { ... }
//   3. optionnel : onChange(on) est appelé à chaque bascule (et au démarrage si active)

const BETA_FEATURES = [
  {
    id: 'real-time-grab',
    label: '⏱️ Position réelle du lecteur',
    desc: 'Le bouton ⏱️ lit la position exacte dans la vidéo, pas la dernière valeur sauvegardée.'
  },
  {
    id: 'sleep-timer',
    label: '😴 Minuteur de mise en veille',
    desc: 'Met la vidéo en pause après le délai choisi, pour laisser l\'appareil se mettre en veille. Démarre à la lecture, s\'annule si tu mets en pause.',
    select: {
      key: 'minutes', def: 30,
      values: [[1, '1 min (test)'], [15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 h'], [90, '1 h 30'], [120, '2 h']]
    },
    onChange(on) { if (!on) _sleepDisarm(); }
  },
  {
    id: 'blackout-pause',
    label: '⬛ Écran noir en pause',
    desc: 'Cache la vidéo par un écran noir quand elle est en pause (anti-spoil). Touche l\'écran pour reprendre.',
    onChange(on) { if (!on) _blackoutHide(); }
  },
  {
    id: 'auto-next',
    label: '⏭️ Épisode suivant automatique',
    desc: 'À la fin d\'un épisode, lance le suivant après un compte à rebours (bouton Annuler). Ne se déclenche pas si des moments d\'inactivité ont été détectés (tu t\'es peut-être endormi).',
    select: {
      key: 'seconds', def: 10,
      values: [[3, '3 s'], [5, '5 s'], [10, '10 s'], [15, '15 s'], [30, '30 s']]
    },
    onChange(on) { if (!on) _autoNextCancel(); }
  },
  {
    id: 'auto-next-muted',
    label: '🔇 Épisode suivant auto : démarrer en muet',
    desc: 'Avec « Épisode suivant automatique » : l\'épisode démarre tout seul mais sans le son (le navigateur bloque la lecture auto avec le son). Touche le volume du lecteur pour l\'activer. Décoche pour revenir à l\'ancien comportement.'
  },
  {
    id: 'native-player',
    label: '🎬 Lecteur intégré (son en lecture auto)',
    desc: 'Lit le fichier vidéo de Streamable dans un lecteur du site, au lieu de l\'iframe Embedly. Le même lecteur sert pour tous les épisodes, comme sur YouTube : l\'épisode suivant peut démarrer avec le son (si le navigateur refuse, il démarre en muet). Si Streamable ne répond pas, retour automatique à l\'ancien lecteur. Prend effet à la prochaine vidéo ouverte.'
  },
  {
    id: 'custom-controls',
    label: '🎛️ Lecteur personnalisé',
    desc: 'Avec « Lecteur intégré » : commandes aux couleurs de StreamVault (barre avec les chapitres, ±10 s, vitesse, plein écran). Téléphone : touche pour afficher les commandes, double-touche à gauche/droite pour reculer/avancer de 10 s. Clavier : Espace, ← →, F, M.',
    onChange(on) {
      if (typeof betaCustomControls !== 'function') return;
      const wasBlack = _isPaused && betaOn('blackout-pause');
      if (on && _nativeVideo && _nativeVideo.isConnected) betaCustomControls(_nativeVideo, document.getElementById('videoArea'));
      if (!on) _cpDestroy();
      if (wasBlack) { _blackoutHide(); _blackoutShow(); } // garde l'écran noir, sous la bonne forme
    }
  },
  {
    id: 'unmute-button',
    label: '🔊 Bouton « activer le son »',
    desc: 'Quand un épisode démarre tout seul en muet, affiche un gros bouton sur la vidéo pour remettre le son d\'un geste. Expérimental avec l\'ancien lecteur : le navigateur peut refuser.'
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
      }
    }
  } catch (e) {
    _betaState = { master: false, flags: {}, opts: {} };
  }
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
  if (id === 'sleep-timer') _sleepDisarm(); // nouveau délai : repart à la prochaine lecture
  if (id === 'auto-next') _autoNextCancel();
}
function resetBeta() {
  _betaState = { master: false, flags: {}, opts: {} };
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

// ─── Runtime : minuteur de veille + écran noir ───────────────────────────────
let _sleepDeadline = 0, _sleepTick = null, _isPaused = false, _pauseTimer = null, _blackTimer = null;

function _sleepPill() {
  let el = document.getElementById('betaSleepPill');
  if (!el) {
    el = document.createElement('div');
    el.id = 'betaSleepPill'; el.className = 'beta-pill';
    document.body.appendChild(el);
  }
  return el;
}
function _sleepArm() {
  if (_sleepDeadline || !betaOn('sleep-timer')) return;
  _sleepDeadline = Date.now() + betaOpt('sleep-timer', 'minutes') * 60000;
  _sleepTick = setInterval(_sleepUpdate, 1000);
  _sleepUpdate();
}
function _sleepDisarm() {
  _sleepDeadline = 0;
  if (_sleepTick) { clearInterval(_sleepTick); _sleepTick = null; }
  const el = document.getElementById('betaSleepPill');
  if (el) el.style.display = 'none';
}
function _sleepUpdate() {
  const left = _sleepDeadline - Date.now();
  if (left <= 0) {
    _sleepDisarm();
    try { if (player) player.pause(); } catch (e) {}
    return;
  }
  const el = _sleepPill();
  const m = Math.floor(left / 60000), sec = Math.floor(left / 1000) % 60;
  el.textContent = '😴 ' + m + ':' + String(sec).padStart(2, '0');
  el.style.display = 'block';
}

function _blackoutShow() {
  if (!betaOn('blackout-pause')) return;
  const area = document.getElementById('videoArea');
  if (!area) return;
  // Lecteur personnalisé : on cache seulement l'image (fond noir), les commandes restent utilisables
  if (typeof _cp !== 'undefined' && _cp && _cp.root.isConnected) { area.classList.add('beta-blackout-video'); return; }
  if (area.querySelector('.beta-blackout')) return;
  const d = document.createElement('div');
  d.className = 'beta-blackout';
  d.innerHTML = '<span>⏸</span>';
  d.onclick = () => { try { if (player) player.play(); } catch (e) {} };
  area.appendChild(d);
}
function _blackoutHide() {
  clearTimeout(_blackTimer);
  document.querySelectorAll('.beta-blackout').forEach(e => e.remove());
  document.getElementById('videoArea')?.classList.remove('beta-blackout-video');
}

// ─── Runtime : épisode suivant automatique ───────────────────────────────────
// Le compte à rebours s'affiche dans l'encart "ÉPISODE SUIVANT" (#nextOverlay) ;
// le fermer (✕), cliquer sur Annuler ou changer de vidéo l'arrête.
let _autoNextTick = null, _autoNextLeft = 0, _autoNextLaunching = false, _autoPlayThis = false;

function _autoNextCancel() {
  if (_autoNextTick) { clearInterval(_autoNextTick); _autoNextTick = null; }
  document.getElementById('betaAutoNext')?.remove();
}
function _autoNextStart() {
  _autoNextCancel();
  if (!betaOn('auto-next')) return;
  if (typeof inactivityPoints !== 'undefined' && inactivityPoints.length) return; // garde le choix "Reprendre au point…"
  const next = typeof getNextChapterOrVideo === 'function' ? getNextChapterOrVideo() : null;
  const overlay = document.getElementById('nextOverlay');
  if (!next || next.type !== 'video' || !overlay || overlay.style.display !== 'block') return;

  const box = document.createElement('div');
  box.id = 'betaAutoNext';
  box.className = 'beta-autonext';
  box.innerHTML = '<span></span><button type="button" class="btn btn-ghost">Annuler</button>';
  box.querySelector('button').onclick = _autoNextCancel;
  overlay.insertBefore(box, overlay.querySelector('.btn-primary'));

  _autoNextLeft = betaOpt('auto-next', 'seconds');
  const update = () => {
    if (overlay.style.display !== 'block') { _autoNextCancel(); return; } // encart fermé
    if (_autoNextLeft <= 0) {
      _autoNextCancel();
      _autoNextLaunching = true;
      loadNextVideoOrChapter();
      _autoNextLaunching = false;
      return;
    }
    box.querySelector('span').textContent = '▶ Lecture dans ' + _autoNextLeft + ' s';
    _autoNextLeft--;
  };
  update();
  _autoNextTick = setInterval(update, 1000);
}

// Appelé par player.js quand une nouvelle vidéo est chargée / quand le lecteur est prêt
// ─── Runtime : lecteur intégré (<video> réutilisée d'un épisode à l'autre) ───
// Imite l'API playerjs utilisée par le site (on/play/pause/setCurrentTime/getCurrentTime…).
// Garder LE MÊME élément <video> est ce qui permet la lecture auto avec le son :
// le navigateur le considère déjà autorisé après le premier clic.
let _nativeVideo = null, _nativeAdapter = null;

function _nativeMakeAdapter(video) {
  const h = {}, bound = [];
  const a = {
    _native: true, _h: h, _dead: false, _ready: false,
    on(ev, f) {
      (h[ev] ||= []).push(f);
      if (ev === 'ready') return;
      const fn = ev === 'timeupdate'
        ? () => f({ seconds: video.currentTime, duration: video.duration })
        : () => f();
      video.addEventListener(ev, fn);
      bound.push([ev, fn]);
    },
    off() {},
    _emitReady() {
      if (a._dead || a._ready) return;
      a._ready = true;
      (h.ready || []).forEach(f => { try { f(); } catch (e) { console.error('[beta native-player]', e); } });
    },
    _dispose() { a._dead = true; bound.forEach(([e, fn]) => video.removeEventListener(e, fn)); bound.length = 0; },
    play() { const r = video.play(); if (r && r.catch) { r.catch(() => {}); return r; } return Promise.resolve(); },
    pause() { video.pause(); },
    setCurrentTime(t) { try { video.currentTime = t; } catch (e) {} },
    getCurrentTime(cb) { if (cb) cb(video.currentTime); return video.currentTime; },
    getPaused(cb) { if (cb) cb(video.paused); return video.paused; },
    getDuration(cb) { if (cb) cb(video.duration); return video.duration; },
    setLoop(v) { video.loop = !!v; },
    mute() { video.muted = true; },
    unmute() { video.muted = false; },
    getMuted(cb) { if (cb) cb(video.muted); return video.muted; },
    supports() { return true; }
  };
  return a;
}

// Appelé par loadVideo à la place de l'iframe. Renvoie tout de suite un objet "player" ;
// le fichier est demandé à l'API publique de Streamable (le lien expire, on le redemande à chaque fois).
function betaNativeLoad(id, embedUrl) {
  const area = document.getElementById('videoArea');
  if (!_nativeVideo || !area.contains(_nativeVideo)) {
    area.innerHTML = '';
    const vid = document.createElement('video');
    vid.id = 'main-player';
    vid.controls = true; vid.preload = 'auto';
    vid.playsInline = true; vid.setAttribute('playsinline', '');
    area.appendChild(vid);
    _nativeVideo = vid;
  } else {
    [...area.children].forEach(c => { if (c !== _nativeVideo) c.remove(); });
  }
  if (_nativeAdapter) _nativeAdapter._dispose();
  const video = _nativeVideo, a = _nativeMakeAdapter(video);
  _nativeAdapter = a;
  video.pause(); video.muted = false;
  if (typeof betaCustomControls === 'function') betaCustomControls(video, area); // bêta : commandes perso

  fetch('https://api.streamable.com/videos/' + encodeURIComponent(id))
    .then(r => r.ok ? r.json() : null)
    .then(j => {
      const f = j && j.files;
      let src = f && ((f.mp4 && f.mp4.url) || (f['mp4-mobile'] && f['mp4-mobile'].url));
      if (!src) throw new Error('pas de fichier mp4');
      if (a._dead) return;
      if (src.startsWith('//')) src = 'https:' + src;
      video.addEventListener('loadedmetadata', () => a._emitReady(), { once: true });
      video.addEventListener('error', () => { if (!a._ready && !a._dead) _nativeFallback(a, embedUrl, 'fichier illisible'); }, { once: true });
      video.src = src;
      video.load();
    })
    .catch(err => { if (!a._dead) _nativeFallback(a, embedUrl, err); });
  return a;
}

// Repli : on remet l'iframe Embedly et on lui transfère les handlers 'ready' déjà branchés par loadVideo
function _nativeFallback(a, embedUrl, err) {
  console.warn('[beta native-player] retour à Embedly :', err);
  a._dispose();
  if (typeof _cpDestroy === 'function') _cpDestroy();
  if (_nativeVideo) { _nativeVideo.pause(); _nativeVideo.removeAttribute('src'); }
  _nativeVideo = null; _nativeAdapter = null;
  document.getElementById('videoArea').innerHTML =
    `<iframe id="main-player" src="${embedUrl}" allow="autoplay; fullscreen" allowfullscreen scrolling="no"></iframe>`;
  const real = new playerjs.Player(document.getElementById('main-player'));
  player = real;
  (a._h.ready || []).forEach(f => real.on('ready', f));
}

// ─── Runtime : bouton « activer le son » ─────────────────────────────────────
function _unmuteHide() { document.querySelectorAll('.beta-unmute').forEach(e => e.remove()); }
function _unmuteOffer(p) {
  if (!betaOn('unmute-button')) return;
  const area = document.getElementById('videoArea');
  if (!area || area.querySelector('.beta-unmute')) return;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'beta-unmute';
  b.textContent = '🔇 Toucher pour activer le son';
  b.onclick = () => {
    _unmuteHide();
    try { if (player === p) { p.unmute(); p.play(); } } catch (e) {}
  };
  area.appendChild(b);
}

function betaVideoLoaded() {
  _isPaused = false; clearTimeout(_pauseTimer); clearTimeout(_blackTimer);
  _autoNextCancel();
  _unmuteHide();
  _blackoutHide(); // nouvelle vidéo : on repart image visible
  if (typeof _cpCleanupIfDetached === 'function') _cpCleanupIfDetached();
  _autoPlayThis = _autoNextLaunching; // vidéo lancée par le compte à rebours → démarrer la lecture
}
function betaPlayerReady(p) {
  p.on('play', () => {
    _isPaused = false;
    clearTimeout(_pauseTimer); clearTimeout(_blackTimer);
    _blackoutHide();
    _sleepArm();
  });
  p.on('pause', () => {
    _isPaused = true;
    // le minuteur ignore les pauses fugitives (déplacement dans la barre, chargement)
    clearTimeout(_pauseTimer); clearTimeout(_blackTimer);
    _pauseTimer = setTimeout(() => { if (_isPaused) _sleepDisarm(); }, 1500);
    _blackoutShow(); // instantané : aucun délai, pour ne rien laisser voir
  });
  p.on('ended', () => {
    _isPaused = false; clearTimeout(_blackTimer);
    setTimeout(_autoNextStart, 0); // après showNextOverlay() (handler 'ended' de player.js)
  });
  if (_autoPlayThis) {
    _autoPlayThis = false;
    // petit délai : laisse player.js se placer au bon timecode avant de lancer
    // en muet : seule lecture auto que les navigateurs acceptent (Embedly ne délègue pas "autoplay")
    setTimeout(() => {
      try {
        if (player !== p) return;
        if (p._native) {
          // lecteur intégré : d'abord avec le son ; si le navigateur refuse, repli en muet
          p.play().catch(err => {
            if (player !== p || !err || err.name !== 'NotAllowedError') return;
            p.mute(); p.play(); _unmuteOffer(p);
          });
          return;
        }
        if (betaOn('auto-next-muted')) { p.mute(); _unmuteOffer(p); }
        p.play();
      } catch (e) {}
    }, 400);
  }
}

_betaLoad();
document.addEventListener('DOMContentLoaded', () => { _betaApplyAll(); renderBetaPanel(); });
