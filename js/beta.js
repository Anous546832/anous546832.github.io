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
  _ovPlaying = false;
  if (_ovOn && !_ovPinned()) _ovSetSide(false); // vidéo choisie : la liste se replie
  _ovWake();
}
function betaPlayerReady(p) {
  p.on('play', () => { _ovPlaying = true; _ovWake(); });
  p.on('pause', () => { _ovPlaying = false; _ovWake(); });
  p.on('ended', () => { _ovPlaying = false; _ovWake(); });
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
  // Souris : ouverture au survol. Toucher : seulement au clic (sinon la liste s'ouvrait avant le clic,
  // qui retombait alors sur la vidéo de la liste sous le doigt et la lançait)
  edge.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') _ovSetSide(true); }, sig);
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
  // (pas pendant le menu clic droit : il est hors de la liste, la souris la « quitte » pour aller dessus)
  list.addEventListener('mouseleave', () => {
    if (_ovPinned() || (typeof _ctxEl !== 'undefined' && _ctxEl)) return;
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
    if (!list.contains(e.target) && !edge.contains(e.target) && e.target !== scrim && !e.target.closest?.('.ctx-menu')) _ovSetSide(false);
  }, sig);
  // Menu clic droit refermé : la liste se replie si la souris n'est plus dessus (au doigt, elle reste ouverte)
  document.addEventListener('sv-ctx-close', () => {
    if (_ovPinned() || !document.body.classList.contains('ov-side-open') || _ctxPtr !== 'mouse' || list.matches(':hover')) return;
    clearTimeout(_ovCloseTimer);
    _ovCloseTimer = setTimeout(() => _ovSetSide(false), 300);
  }, sig);
  ['pointermove', 'pointerdown', 'keydown', 'wheel'].forEach(ev => document.addEventListener(ev, _ovWake, { passive: true, signal: _ovAc.signal }));
  _ovWake();
}
