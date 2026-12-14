// ─── Bêta : lecteur personnalisé (commandes StreamVault) ─────────────────────
// Ne marche qu'avec le lecteur intégré (beta.js → betaNativeLoad), qui donne une vraie <video>.
// Reconstruit à chaque vidéo : loadVideo vide #videoArea (sauf la <video>) à chaque changement.
// Tous les écouteurs passent par un AbortController → _cpDestroy() les retire d'un coup.

let _cp = null; // { root, ac, video, hideTimer, dragging, dragT, overBar, lastTap }

const _CP_SVG = {
  play:  '<path d="M8 5v14l11-7z"/>',
  pause: '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>',
  back:  '<path d="M12 5V2L7 6l5 4V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z"/><text x="12" y="16.5" font-size="6.5" font-weight="700" text-anchor="middle">10</text>',
  fwd:   '<path d="M12 5V2l5 4-5 4V7a6 6 0 1 0 6 6h2a8 8 0 1 1-8-8z"/><text x="12" y="16.5" font-size="6.5" font-weight="700" text-anchor="middle">10</text>',
  vol:   '<path d="M4 9v6h4l5 4V5L8 9H4zm12.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/>',
  mute:  '<path d="M4 9v6h4l5 4V5L8 9H4zm13.5 3 2.5-2.5-1-1-2.5 2.5-2.5-2.5-1 1 2.5 2.5-2.5 2.5 1 1 2.5-2.5 2.5 2.5 1-1z"/>',
  full:  '<path d="M4 9V4h5v2H6v3H4zm10-5h6v5h-2V6h-4V4zM4 15h2v3h3v2H4v-5zm14 3v-3h2v5h-5v-2h3z"/>',
  exit:  '<path d="M7 4h2v5H4V7h3V4zm8 0h2v3h3v2h-5V4zM4 15h5v5H7v-3H4v-2zm11 0h5v2h-3v3h-2v-5z"/>'
};
const _CP_RATES = [1, 1.25, 1.5, 1.75, 2, 0.75];

function _cpIcon(n) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + _CP_SVG[n] + '</svg>'; }
function _cpFmt(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
}

function _cpDestroy() {
  if (!_cp) return;
  _cp.ac.abort();
  clearTimeout(_cp.hideTimer);
  _cp.root.remove();
  if (_cp.video.isConnected) _cp.video.controls = true;
  if (_cp.video.parentElement) _cp.video.parentElement.classList.remove('beta-blackout-video'); // jamais d'image cachée sans commandes
  _cp = null;
}
// Appelé après chaque loadVideo : si l'iframe Embedly a remplacé le lecteur, on nettoie
function _cpCleanupIfDetached() { if (_cp && !_cp.root.isConnected) _cpDestroy(); }

function betaCustomControls(video, area) {
  _cpDestroy();
  if (!video || !area) return;
  if (!betaOn('custom-controls')) { video.controls = true; return; }
  video.controls = false;

  const ac = new AbortController(), sig = { signal: ac.signal };
  const root = document.createElement('div');
  root.className = 'cp is-paused is-loading show';
  root.innerHTML = `
    <div class="cp-click"></div>
    <button type="button" class="cp-big" aria-label="Lecture">${_cpIcon('play')}</button>
    <div class="cp-spinner"></div>
    <div class="cp-hint left"></div><div class="cp-hint right"></div>
    <div class="cp-bottom">
      <div class="cp-bar">
        <div class="cp-track"><div class="cp-buf"></div><div class="cp-fill"></div></div>
        <div class="cp-marks"></div><div class="cp-thumb"></div><div class="cp-tip"></div>
      </div>
      <div class="cp-row">
        <button type="button" class="cp-btn cp-play" aria-label="Lecture / pause"></button>
        <button type="button" class="cp-btn cp-skip cp-back" aria-label="Reculer de 10 secondes">${_cpIcon('back')}</button>
        <button type="button" class="cp-btn cp-skip cp-fwd" aria-label="Avancer de 10 secondes">${_cpIcon('fwd')}</button>
        <div class="cp-vol">
          <button type="button" class="cp-btn cp-mute" aria-label="Couper / remettre le son"></button>
          <input class="cp-volr" type="range" min="0" max="1" step="0.05" aria-label="Volume">
        </div>
        <div class="cp-time"></div>
        <div class="cp-spacer"></div>
        <button type="button" class="cp-btn cp-speed" aria-label="Vitesse de lecture"></button>
        <button type="button" class="cp-btn cp-full" aria-label="Plein écran"></button>
      </div>
    </div>`;
  area.appendChild(root);
  const $ = s => root.querySelector(s);
  const st = { root, ac, video, hideTimer: null, dragging: false, dragT: 0, overBar: false, lastTap: 0 };
  _cp = st;

  const dur  = () => (isFinite(video.duration) ? video.duration : 0);
  const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

  // ── Affichage des commandes ──
  function hide() {
    if (video.paused || st.dragging || st.overBar) return;
    root.classList.remove('show'); root.classList.add('hide-cursor');
  }
  function show() {
    root.classList.add('show'); root.classList.remove('hide-cursor');
    clearTimeout(st.hideTimer);
    if (!video.paused) st.hideTimer = setTimeout(hide, 2500);
  }

  // ── Actions ──
  function toggle() {
    if (video.paused || video.ended) { const r = video.play(); if (r && r.catch) r.catch(() => {}); }
    else video.pause();
  }
  function setPos(t) { const d = dur(); if (d) video.currentTime = Math.min(Math.max(0, t), Math.max(0, d - 0.1)); }
  function hint(side, txt) {
    const h = $('.cp-hint.' + side);
    h.textContent = txt; h.classList.add('on');
    clearTimeout(h._t); h._t = setTimeout(() => h.classList.remove('on'), 600);
  }
  function skip(s) { setPos(video.currentTime + s); hint(s < 0 ? 'left' : 'right', (s < 0 ? '− ' : '+ ') + Math.abs(s) + ' s'); show(); }
  function toggleMute() {
    if (video.muted || video.volume === 0) { video.muted = false; if (video.volume === 0) video.volume = 1; }
    else video.muted = true;
  }
  function toggleFs() {
    if (isFs()) { const ex = document.exitFullscreen || document.webkitExitFullscreen; if (ex) ex.call(document); return; }
    const el = area.closest('.container') || area; // .container : garde l'encart "épisode suivant" visible
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) {
      const r = req.call(el);
      const lock = () => { try { if (matchMedia('(hover: none)').matches && screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); } catch (e) {} };
      if (r && r.then) r.then(lock).catch(() => {}); else lock();
    } else if (video.webkitEnterFullscreen) {
      video.webkitEnterFullscreen(); // iPhone : seul plein écran possible (commandes d'iOS)
    }
  }

  // ── Rendu ──
  function chapterAt(t) {
    if (typeof getChapters !== 'function' || !currentVideo) return '';
    const chs = getChapters(currentVideo);
    if (chs.length <= 1) return '';
    const ch = chs[findCurrentChapterIndex(t, chs)];
    return ch ? ch.title : '';
  }
  function marks() {
    const box = $('.cp-marks'), d = dur();
    box.innerHTML = '';
    if (!d || typeof getChapters !== 'function' || !currentVideo) return;
    getChapters(currentVideo).forEach(ch => {
      if (ch.start > 0 && ch.start < d) {
        const m = document.createElement('div');
        m.className = 'cp-mark'; m.style.left = (ch.start / d * 100) + '%';
        box.appendChild(m);
      }
    });
  }
  function render() {
    const d = dur(), t = st.dragging ? st.dragT : video.currentTime;
    const pct = d ? Math.min(100, t / d * 100) : 0;
    $('.cp-fill').style.width = pct + '%';
    $('.cp-thumb').style.left = pct + '%';
    $('.cp-time').innerHTML = '<b>' + _cpFmt(t) + '</b> / ' + _cpFmt(d);
    let be = 0;
    const b = video.buffered;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= video.currentTime + 1) be = Math.max(be, b.end(i));
    $('.cp-buf').style.width = (d ? Math.min(100, be / d * 100) : 0) + '%';
  }
  function syncState() {
    root.classList.toggle('is-paused', video.paused);
    $('.cp-play').innerHTML = _cpIcon(video.paused ? 'play' : 'pause');
    $('.cp-mute').innerHTML = _cpIcon(video.muted || video.volume === 0 ? 'mute' : 'vol');
    $('.cp-volr').value = video.muted ? 0 : video.volume;
    $('.cp-speed').textContent = String(video.playbackRate).replace('.', ',') + '×';
    $('.cp-full').innerHTML = _cpIcon(isFs() ? 'exit' : 'full');
  }

  // ── Barre de progression (souris + tactile, avec glisser) ──
  const bar = $('.cp-bar'), tip = $('.cp-tip');
  const ratioAt = e => { const r = bar.getBoundingClientRect(); return r.width ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0; };
  function tipAt(ratio) {
    const d = dur(); if (!d) return;
    const t = ratio * d, ch = chapterAt(t);
    tip.textContent = '';
    if (ch) { const b = document.createElement('b'); b.textContent = ch; tip.appendChild(b); }
    tip.appendChild(document.createTextNode(_cpFmt(t)));
    const w = bar.getBoundingClientRect().width, tw = tip.offsetWidth;
    tip.style.left = Math.min(w - tw / 2, Math.max(tw / 2, ratio * w)) + 'px';
    tip.classList.add('on');
  }
  bar.addEventListener('pointerdown', e => {
    if (!dur()) return;
    e.preventDefault();
    try { bar.setPointerCapture(e.pointerId); } catch (err) {}
    st.dragging = true; root.classList.add('dragging');
    st.dragT = ratioAt(e) * dur(); tipAt(ratioAt(e)); render(); show();
  }, sig);
  bar.addEventListener('pointermove', e => {
    const r = ratioAt(e);
    if (st.dragging) { st.dragT = r * dur(); render(); }
    if (st.dragging || e.pointerType === 'mouse') tipAt(r);
  }, sig);
  const endDrag = () => {
    if (!st.dragging) return;
    st.dragging = false; root.classList.remove('dragging');
    setPos(st.dragT); tip.classList.remove('on'); render(); show();
  };
  bar.addEventListener('pointerup', endDrag, sig);
  bar.addEventListener('pointercancel', endDrag, sig);
  bar.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') st.overBar = true; }, sig);
  bar.addEventListener('pointerleave', () => { st.overBar = false; if (!st.dragging) tip.classList.remove('on'); show(); }, sig);

  // ── Zone de la vidéo : clic (souris) / toucher, double-toucher pour ±10 s ──
  const layer = $('.cp-click');
  let lastType = 'mouse';
  layer.addEventListener('pointerup', e => {
    lastType = e.pointerType;
    if (e.pointerType === 'mouse') { if (e.button === 0) { toggle(); show(); } return; }
    const now = Date.now(), r = layer.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
    if (now - st.lastTap < 300 && (x < 0.35 || x > 0.65)) { st.lastTap = 0; skip(x < 0.35 ? -10 : 10); return; }
    st.lastTap = now;
    if (root.classList.contains('show') && !video.paused) { clearTimeout(st.hideTimer); hide(); }
    else show();
  }, sig);
  layer.addEventListener('dblclick', () => { if (lastType === 'mouse') toggleFs(); }, sig);
  root.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') show(); }, sig);

  // ── Boutons ──
  $('.cp-big').addEventListener('click', () => { toggle(); show(); }, sig);
  $('.cp-play').addEventListener('click', () => { toggle(); show(); }, sig);
  $('.cp-back').addEventListener('click', () => skip(-10), sig);
  $('.cp-fwd').addEventListener('click', () => skip(10), sig);
  $('.cp-mute').addEventListener('click', () => { toggleMute(); show(); }, sig);
  $('.cp-volr').addEventListener('input', e => { const v = +e.target.value; video.volume = v; video.muted = v === 0; show(); }, sig);
  $('.cp-speed').addEventListener('click', () => {
    const i = _CP_RATES.indexOf(video.playbackRate);
    const next = _CP_RATES[(i + 1) % _CP_RATES.length];
    video.playbackRate = next; video.defaultPlaybackRate = next; // garde la vitesse d'un épisode à l'autre
    show();
  }, sig);
  $('.cp-full').addEventListener('click', () => { toggleFs(); show(); }, sig);

  // ── Clavier (pas quand on tape dans un champ) ──
  document.addEventListener('keydown', e => {
    if (!root.isConnected || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target instanceof Element ? e.target : null;
    if (t && t.closest('input, textarea, select, [contenteditable="true"]')) return;
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'k') { if (k === ' ' && t && t.closest('button')) return; e.preventDefault(); toggle(); show(); }
    else if (k === 'arrowleft' || k === 'j') { e.preventDefault(); skip(-10); }
    else if (k === 'arrowright' || k === 'l') { e.preventDefault(); skip(10); }
    else if (k === 'f') { e.preventDefault(); toggleFs(); }
    else if (k === 'm') { e.preventDefault(); toggleMute(); show(); }
  }, sig);

  // ── Événements de la vidéo ──
  ['play', 'pause', 'ended', 'ratechange'].forEach(ev => video.addEventListener(ev, () => { syncState(); show(); }, sig));
  video.addEventListener('volumechange', () => {
    syncState();
    if (!video.muted && typeof _unmuteHide === 'function') _unmuteHide(); // le son est revenu : plus besoin du bouton
  }, sig);
  video.addEventListener('timeupdate', render, sig);
  video.addEventListener('progress', render, sig);
  ['loadedmetadata', 'durationchange'].forEach(ev => video.addEventListener(ev, () => { marks(); render(); }, sig));
  ['waiting', 'seeking'].forEach(ev => video.addEventListener(ev, () => root.classList.add('is-loading'), sig));
  ['playing', 'canplay', 'seeked'].forEach(ev => video.addEventListener(ev, () => root.classList.remove('is-loading'), sig));
  document.addEventListener('fullscreenchange', syncState, sig);
  document.addEventListener('webkitfullscreenchange', syncState, sig);

  if (video.readyState >= 1) { marks(); if (video.readyState >= 3) root.classList.remove('is-loading'); }
  syncState(); render();
}
