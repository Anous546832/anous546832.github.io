// ─── Lecteur StreamVault ─────────────────────────────────────────────────────
// Lecteur par défaut du site (ancienne bêta « lecteur intégré » + « lecteur personnalisé ») :
//  • svNativeLoad : lit le mp4 de Streamable dans une <video> du site, réutilisée d'un épisode à l'autre
//    (c'est ce qui permet la lecture auto avec le son). Repli sur l'iframe Embedly si Streamable ne répond pas.
//  • _cpBuild : commandes maison (barre + chapitres, ±10 s, volume, vitesse, ⚙️ réglages, plein écran),
//    reconstruites à chaque vidéo (loadVideo vide #videoArea sauf la <video>).
//    Tous les écouteurs passent par un AbortController → _cpDestroy() les retire d'un coup.
//  • Épisode suivant automatique (5 s), minuteur de veille (⚙️), pastille « son coupé ».
// Réglages par appareil : localStorage sv_player_v1 ({ sleepMin }).

// Version affichée tout en haut du lecteur, avec les commandes : à changer à CHAQUE push,
// avec la même valeur dans version.txt (lu toutes les 10 s par l'alerte de nouvelle version, app.js)
// (format AAAA.MM.JJ-n, n = numéro du push du jour), pour voir si le navigateur a la dernière version.
const SV_VERSION = '2026.12.24-15';

// Téléphone à l'horizontale : la version s'affiche en haut de l'écran (la barre accueille le chapitre)
(function _svVersionTop() {
  const el = document.createElement('div');
  el.id = 'svVersion'; el.textContent = 'v' + SV_VERSION;
  (document.body || document.documentElement).appendChild(el);
})();

let _cp = null; // { root, ac, video, hideTimer, dragging, dragT, overBar, lastTap, menuOpen }

const SV_PLAYER_KEY = 'sv_player_v1';
const SV_AUTONEXT_SECONDS = 5;
const SV_SLEEP_CHOICES = [[0, 'Désactivé'], [15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 h'], [90, '1 h 30'], [120, '2 h']];

function _svSettings() {
  try { const s = JSON.parse(localStorage.getItem(SV_PLAYER_KEY) || '{}'); return (s && typeof s === 'object') ? s : {}; }
  catch (e) { return {}; }
}
function _svSetSetting(key, val) {
  const s = _svSettings(); s[key] = val;
  try { localStorage.setItem(SV_PLAYER_KEY, JSON.stringify(s)); } catch (e) {}
}

const _CP_SVG = {
  play:  '<path d="M8 5v14l11-7z"/>',
  pause: '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>',
  back:  '<path d="M12 5V2L7 6l5 4V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z"/><text x="12" y="16.5" font-size="6.5" font-weight="700" text-anchor="middle">10</text>',
  fwd:   '<path d="M12 5V2l5 4-5 4V7a6 6 0 1 0 6 6h2a8 8 0 1 1-8-8z"/><text x="12" y="16.5" font-size="6.5" font-weight="700" text-anchor="middle">10</text>',
  vol:   '<path d="M4 9v6h4l5 4V5L8 9H4zm12.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/>',
  mute:  '<path d="M4 9v6h4l5 4V5L8 9H4zm13.5 3 2.5-2.5-1-1-2.5 2.5-2.5-2.5-1 1 2.5 2.5-2.5 2.5 1 1 2.5-2.5 2.5 2.5 1-1z"/>',
  full:  '<path d="M4 9V4h5v2H6v3H4zm10-5h6v5h-2V6h-4V4zM4 15h2v3h3v2H4v-5zm14 3v-3h2v5h-5v-2h3z"/>',
  exit:  '<path d="M7 4h2v5H4V7h3V4zm8 0h2v3h3v2h-5V4zM4 15h5v5H7v-3H4v-2zm11 0h5v2h-3v3h-2v-5z"/>',
  pip:   '<path d="M3 5h18v6h-2V7H5v10h6v2H3V5zm10 8h8v6h-8v-6z"/>',
  next:  '<path d="M6 18l8.5-6L6 6v12zM16 6h2v12h-2z"/>',
  gear:  '<path fill-rule="evenodd" d="M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.3 7.3 0 0 0-1.7-1L14.9 3.3h-4l-.4 2.6a7.3 7.3 0 0 0-1.7 1l-2.5-1-2 3.5L6.4 11a7.5 7.5 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.3 7.3 0 0 0 1.7 1l.4 2.6h4l.4-2.6a7.3 7.3 0 0 0 1.7-1l2.5 1 2-3.5zM12.9 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/>'
};
const _CP_RATES = [0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2]; // choix rapides du menu vitesse
const _CP_RATE_MIN = 0.25, _CP_RATE_MAX = 3, _CP_RATE_STEP = 0.05;   // boutons − / +
function _cpRate(r) { return String(+(+r).toFixed(2)).replace('.', ',') + '×'; }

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
  const pv = _cp.root.querySelector('.cp-prev video'); // libère le flux de l'aperçu
  if (pv && pv.getAttribute('src')) { pv.removeAttribute('src'); try { pv.load(); } catch (e) {} }
  _cp.root.remove();
  document.body.classList.remove('sv-cp');
  if (_cp.video.isConnected) _cp.video.controls = true;
  if (_cp.video.parentElement) _cp.video.parentElement.classList.remove('sv-blackout-video'); // jamais d'image cachée sans commandes
  _cp = null;
  _svDock();
}
// Appelé après chaque loadVideo : si l'iframe Embedly a remplacé le lecteur, on nettoie
function _cpCleanupIfDetached() { if (_cp && !_cp.root.isConnected) _cpDestroy(); }

function _cpBuild(video, area) {
  _cpDestroy();
  if (!video || !area) return;
  video.controls = false;

  const ac = new AbortController(), sig = { signal: ac.signal };
  const root = document.createElement('div');
  root.className = 'cp is-paused is-loading show';
  root.innerHTML = `
    <div class="cp-click"></div>
    <button type="button" class="cp-big" aria-label="Lecture">${_cpIcon('play')}</button>
    <div class="cp-spinner"></div>
    <div class="cp-hint left"></div><div class="cp-hint right"></div><div class="cp-gest"></div>
    <button type="button" class="cp-side" aria-label="Ouvrir la liste" title="Liste des vidéos"><span>›</span></button>
    <button type="button" class="cp-soundpill">🔇 Son coupé · toucher pour l'activer</button>
    <div class="cp-menu" role="dialog" aria-label="Réglages du lecteur">
      <div class="cp-page cp-page-main">
        <button type="button" class="cp-item cp-go-speed"><span class="cp-item-label">⏩ Vitesse de lecture</span><span class="cp-item-val cp-speed-val"></span><span class="cp-item-arrow">›</span></button>
        <button type="button" class="cp-item cp-go-quality" hidden><span class="cp-item-label">🎞️ Qualité</span><span class="cp-item-val"></span><span class="cp-item-arrow">›</span></button>
        <button type="button" class="cp-item cp-go-sleep"><span class="cp-item-label">😴 Minuteur de veille</span><span class="cp-item-val"></span><span class="cp-item-arrow">›</span></button>
        <button type="button" class="cp-item cp-toggle-next" role="switch"><span class="cp-item-label">⏭️ Épisode suivant auto</span><span class="cp-switch"></span></button>
        <button type="button" class="cp-item cp-toggle-black" role="switch"><span class="cp-item-label">⬛ Écran noir en pause</span><span class="cp-switch"></span></button>
        <button type="button" class="cp-item cp-cast"><span class="cp-item-label">📺 Envoyer sur un appareil</span><span class="cp-item-val cp-cast-val"></span></button>
        <button type="button" class="cp-item cp-dl"><span class="cp-item-label">⬇️ Télécharger l'épisode</span><span class="cp-item-val cp-dl-size"></span></button>
      </div>
      <div class="cp-page cp-page-speed">
        <button type="button" class="cp-item cp-item-head cp-go-main"><span class="cp-item-arrow">‹</span><span class="cp-item-label">Vitesse de lecture</span></button>
        <div class="cp-rate-step"><button type="button" class="cp-rate-btn" data-step="-1" aria-label="Moins vite">−</button><span class="cp-rate-val"></span><button type="button" class="cp-rate-btn" data-step="1" aria-label="Plus vite">+</button></div>
        <div class="cp-rates">${_CP_RATES.map(r => `<button type="button" class="cp-rate" data-rate="${r}">${r === 1 ? 'Normale' : _cpRate(r)}</button>`).join('')}</div>
        <div class="cp-menu-sub">Gardée sur cet appareil pour les prochaines vidéos.</div>
      </div>
      <div class="cp-page cp-page-quality">
        <button type="button" class="cp-item cp-item-head cp-go-main"><span class="cp-item-arrow">‹</span><span class="cp-item-label">Qualité</span></button>
        <div class="cp-qs"></div>
        <div class="cp-menu-sub">Gardée sur cet appareil. Si une vidéo ne l'a pas, la plus proche est choisie.</div>
      </div>
      <div class="cp-page cp-page-sleep">
        <button type="button" class="cp-item cp-item-head cp-go-main"><span class="cp-item-arrow">‹</span><span class="cp-item-label">Minuteur de veille</span></button>
        <div class="cp-menu-sub">Met la vidéo en pause après ce temps de lecture. S'annule si tu mets en pause.</div>
        ${SV_SLEEP_CHOICES.map(([m, t]) => `<button type="button" class="cp-item cp-opt" data-min="${m}"><span class="cp-check">✓</span><span class="cp-item-label">${t}</span></button>`).join('')}
      </div>
    </div>
    <div class="cp-vertop">v${SV_VERSION}</div>
    <div class="cp-bottom">
      <div class="cp-bar">
        <div class="cp-track"><div class="cp-buf"></div><div class="cp-fill"></div></div>
        <div class="cp-marks"></div><div class="cp-thumb"></div><div class="cp-tip"><div class="cp-prev"><video muted playsinline preload="none" disablepictureinpicture tabindex="-1"></video></div><span class="cp-tip-txt"></span></div>
      </div>
      <div class="cp-row">
        <button type="button" class="cp-btn cp-play" aria-label="Lecture / pause"></button>
        <button type="button" class="cp-btn cp-skip cp-back" aria-label="Reculer de 10 secondes">${_cpIcon('back')}</button>
        <button type="button" class="cp-btn cp-skip cp-fwd" aria-label="Avancer de 10 secondes">${_cpIcon('fwd')}</button>
        <button type="button" class="cp-btn cp-next" aria-label="Épisode suivant">${_cpIcon('next')}</button>
        <div class="cp-vol">
          <button type="button" class="cp-btn cp-mute" aria-label="Couper / remettre le son"></button>
          <input class="cp-volr" type="range" min="0" max="1" step="0.05" aria-label="Volume">
        </div>
        <div class="cp-time"></div>
        <div class="cp-sleep" title="Minuteur de veille"></div>
        <div class="cp-spacer"><span class="cp-ver" title="Version du site">v${SV_VERSION}</span><button type="button" class="cp-chapter" aria-label="Chapitres"><span class="cp-chapter-t"></span><span class="cp-chapter-a">▾</span></button></div>
        <button type="button" class="cp-upd" hidden>🔔<span class="cp-upd-t">Mettre à jour</span></button>
        <button type="button" class="cp-btn cp-speed" aria-label="Vitesse de lecture"></button>
        <button type="button" class="cp-btn cp-gear" aria-label="Réglages">${_cpIcon('gear')}</button>
        <button type="button" class="cp-btn cp-pip" aria-label="Image dans l'image" title="Image dans l'image">${_cpIcon('pip')}</button>
        <button type="button" class="cp-btn cp-full" aria-label="Plein écran"></button>
      </div>
    </div>`;
  area.appendChild(root);
  const $ = s => root.querySelector(s);
  const st = { root, ac, video, hideTimer: null, dragging: false, dragT: 0, overBar: false, lastTap: 0, menuOpen: false };
  _cp = st;
  document.body.classList.add('sv-cp'); // chapitre et « suivant » dans la barre, plus dans le header (style.css)
  _svDock();
  st.refresh = () => { syncState(); render(); if (st.menuOpen) renderMenu(); };
  _gcLoadSdk();

  const dur  = () => (_svHold ? _svHold.dur : isFinite(video.duration) ? video.duration : 0);
  const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

  // ── Affichage des commandes ──
  function hide() {
    if (video.paused || st.dragging || st.overBar || st.menuOpen || _svInPip(video)) return; // en PiP : jamais caché
    if ((typeof chapterDropdownOpen !== 'undefined' && chapterDropdownOpen) // liste des chapitres ou menu ☰ ouvert : on réessaie plus tard
      || document.querySelector(_svHover ? '#appMenu.active, .menu-wrap:hover' : '#appMenu.active')) {
      clearTimeout(st.hideTimer); st.hideTimer = setTimeout(hide, 2500); return;
    }
    root.classList.remove('show'); root.classList.add('hide-cursor');
  }
  function show() {
    root.classList.add('show'); root.classList.remove('hide-cursor');
    clearTimeout(st.hideTimer);
    if (!video.paused) st.hideTimer = setTimeout(hide, 2500);
  }

  // ── Actions ──
  function toggle() {
    if (_gcActive()) { _gc.rc.playOrPause(); return; } // vidéo sur la TV : on pilote la TV
    if (video.paused || video.ended) { const r = video.play(); if (r && r.catch) r.catch(() => {}); }
    else video.pause();
  }
  function setPos(t) {
    const d = dur(); if (!d) return;
    t = Math.min(Math.max(0, t), Math.max(0, d - 0.1));
    if (_gcActive()) { _gcSeek(t); render(); return; }
    _svSeek(video, t); render();
  }
  function hint(side, txt) {
    const h = $('.cp-hint.' + side);
    h.textContent = txt; h.classList.add('on');
    clearTimeout(h._t); h._t = setTimeout(() => h.classList.remove('on'), 600);
  }
  function skip(s) { setPos(curT() + s); hint(s < 0 ? 'left' : 'right', (s < 0 ? '− ' : '+ ') + Math.abs(s) + ' s'); show(); }
  function toggleMute() {
    if (video.muted || video.volume === 0) { video.muted = false; if (video.volume === 0) video.volume = 1; }
    else video.muted = true;
  }
  // Pastille « son coupé » : visible tant que le son est coupé ou à 0
  function soundPill() { root.classList.toggle('is-muted', video.muted || video.volume === 0); }
  // ── Menu ⚙️ ──
  // Façon YouTube : une page principale, et une sous-page pour le minuteur
  function renderMenu() {
    const s = _svSettings(), cur = Number(s.sleepMin) || 0;
    root.querySelectorAll('.cp-opt').forEach(c => c.classList.toggle('on', Number(c.dataset.min) === cur));
    const label = (SV_SLEEP_CHOICES.find(([m]) => m === cur) || [0, 'Désactivé'])[1];
    $('.cp-go-sleep .cp-item-val').textContent = label;
    const rate = video.playbackRate;
    $('.cp-speed-val').textContent = rate === 1 ? 'Normale' : _cpRate(rate);
    $('.cp-rate-val').textContent = _cpRate(rate);
    root.querySelectorAll('.cp-rate').forEach(b => b.classList.toggle('on', Math.abs(Number(b.dataset.rate) - rate) < 0.001));
    root.querySelectorAll('.cp-rate-btn').forEach(b => { b.disabled = b.dataset.step < 0 ? rate <= _CP_RATE_MIN + 0.001 : rate >= _CP_RATE_MAX - 0.001; });
    // Qualités fournies par Streamable pour cette vidéo (rien à choisir s'il n'y en a qu'une)
    $('.cp-go-quality').hidden = !(_nativeAdapter && _nativeAdapter._ready && _svFiles.length > 1);
    $('.cp-go-quality .cp-item-val').textContent = _svCurrentFile ? _svQName(_svCurrentFile) : '';
    $('.cp-qs').innerHTML = _svFiles.map((f, i) => `<button type="button" class="cp-item cp-q${f === _svCurrentFile ? ' on' : ''}" data-q="${i}"><span class="cp-check">✓</span><span class="cp-item-label">${_svQName(f)}</span><span class="cp-item-val">${f.rate ? (f.rate * 3600 / 8e9).toFixed(1).replace('.', ',') + ' Go/h' : ''}</span></button>`).join('');
    $('.cp-toggle-next').setAttribute('aria-checked', String(s.autonext !== false));
    $('.cp-toggle-next').classList.toggle('on', s.autonext !== false);
    $('.cp-toggle-black').setAttribute('aria-checked', String(!!s.blackout));
    $('.cp-toggle-black').classList.toggle('on', !!s.blackout);
    const f = _svCurrentFile;
    $('.cp-dl').disabled = !f;
    const cs = _svCastState(video);
    $('.cp-cast').hidden = !cs.supported;
    $('.cp-cast-val').textContent = cs.connected ? (cs.device || 'Connecté') : (cs.airplay ? 'AirPlay' : 'Chromecast');
    $('.cp-dl-size').textContent = f && f.size ? _svFmtSize(f.size) : '';
  }
  function setPage(name) { root.dataset.menuPage = name; renderMenu(); }
  function setMenu(open) {
    st.menuOpen = open; root.classList.toggle('menu-open', open);
    if (open) setPage('main');
    show();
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
  // Position affichée : celle de la TV pendant un envoi Chromecast
  function curT() { return _gcActive() ? _gc.rp.currentTime : _svHold ? _svHold.t : video.currentTime; }
  // Copie de la pastille du chapitre du header (cachée avec ce lecteur), au milieu de la barre
  const chBtn = $('.cp-chapter'), chSrc = document.getElementById('chapterTitleDisplay'), chBox = document.getElementById('chapterDisplay');
  function renderChapter() {
    if (!chSrc || !chBox) { chBtn.hidden = true; return; }
    if (chBtn.firstChild.textContent !== chSrc.textContent) chBtn.firstChild.textContent = chSrc.textContent;
    chBtn.hidden = chBox.style.display === 'none' || !chSrc.textContent || chSrc.textContent === '—';
    chBtn.classList.toggle('single', chBox.style.cursor === 'default');
  }
  if (chSrc && chBox) { // suit la pastille du header dès qu'elle change (pas seulement au prochain timeupdate)
    const mo = new MutationObserver(renderChapter);
    mo.observe(chSrc, { childList: true, characterData: true, subtree: true });
    mo.observe(chBox, { attributes: true, attributeFilter: ['style'] });
    ac.signal.addEventListener('abort', () => mo.disconnect());
  }
  function render() {
    renderChapter();
    const d = dur(), t = st.dragging ? st.dragT : curT();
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
    const paused = _gcActive() ? _gc.rp.isPaused : video.paused;
    root.classList.toggle('is-paused', paused);
    root.classList.toggle('is-casting', _gcActive());
    $('.cp-play').innerHTML = _cpIcon(paused ? 'play' : 'pause');
    $('.cp-mute').innerHTML = _cpIcon(video.muted || video.volume === 0 ? 'mute' : 'vol');
    $('.cp-volr').value = video.muted ? 0 : video.volume;
    $('.cp-speed').textContent = _cpRate(video.playbackRate);
    $('.cp-full').innerHTML = _cpIcon(isFs() ? 'exit' : 'full');
    // Nouvelle version en ligne (affiché en plein écran, où le bandeau 🔔 n'est pas visible)
    const up = $('.cp-upd');
    up.hidden = !_svUpdVer;
    if (_svUpdVer) up.title = 'Nouvelle version v' + _svUpdVer + ' : recharger le site';
    // Bouton « suivant » (même place en mode normal et en plein écran)
    const nx = typeof getNextChapterOrVideo === 'function' ? getNextChapterOrVideo() : null, nb = $('.cp-next');
    nb.hidden = !nx;
    if (nx) {
      const what = nx.type === 'chapter' ? 'Chapitre suivant' : 'Épisode suivant';
      nb.title = what + ' : ' + (nx.type === 'chapter' ? nx.chapter.title : nx.video.title);
      nb.setAttribute('aria-label', what);
    }
  }

  // ── Barre de progression (souris + tactile, avec glisser) ──
  const bar = $('.cp-bar'), tip = $('.cp-tip'), tipTxt = $('.cp-tip-txt');
  // Aperçu d'image : une 2e <video> muette, chargée seulement au survol, qui se place au temps visé.
  // Une seule recherche à la fois (la dernière position demandée gagne) pour limiter le réseau.
  const prev = $('.cp-prev video'), pv = { want: -1, busy: false };
  function prevSeek() {
    if (pv.busy || pv.want < 0 || Math.abs(prev.currentTime - pv.want) < 0.5) return;
    pv.busy = true;
    try { prev.currentTime = pv.want; } catch (e) { pv.busy = false; }
  }
  function prevAt(t) {
    const f = _svCurrentFile;
    if (!f || !f.url) return;
    if (prev.dataset.src !== f.url) { // nouvel épisode (ou lien renouvelé)
      prev.dataset.src = f.url; prev.preload = 'metadata'; prev.src = f.url;
      pv.busy = false; tip.classList.remove('has-img');
    }
    pv.want = Math.round(t);
    if (prev.readyState >= 1) prevSeek();
  }
  prev.addEventListener('loadedmetadata', prevSeek, sig);
  prev.addEventListener('seeked', () => { pv.busy = false; tip.classList.add('has-img'); prevSeek(); }, sig);
  prev.addEventListener('error', () => { pv.busy = false; tip.classList.remove('has-img'); }, sig);
  const ratioAt = e => { const r = bar.getBoundingClientRect(); return r.width ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0; };
  function tipAt(ratio) {
    const d = dur(); if (!d) return;
    const t = ratio * d, ch = chapterAt(t);
    tipTxt.textContent = '';
    if (ch) { const b = document.createElement('b'); b.textContent = ch; tipTxt.appendChild(b); }
    tipTxt.appendChild(document.createTextNode(_cpFmt(t)));
    prevAt(t);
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
  // Gestes tactiles : appui court (0,25 s) puis glisser.
  // ↕ sur la moitié droite = volume ; ↔ = avancer / reculer (aperçu sur la barre), appliqué au relâchement.
  const gestBox = $('.cp-gest');
  let g = null;
  function gestShow(txt) { clearTimeout(gestBox._t); gestBox.textContent = txt; gestBox.classList.add('on'); }
  function gestEnd(apply) {
    if (!g) return;
    clearTimeout(g.timer);
    if (g.mode === 'seek') {
      st.dragging = false; root.classList.remove('dragging'); tip.classList.remove('on');
      if (apply) setPos(st.dragT);
      render();
    }
    if (g.armed) { clearTimeout(gestBox._t); gestBox._t = setTimeout(() => gestBox.classList.remove('on'), g.mode ? 500 : 0); show(); }
    g = null;
  }
  layer.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || st.menuOpen) return;
    if (g) { gestEnd(false); return; } // 2e doigt : on annule
    const r = layer.getBoundingClientRect();
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, right: e.clientX - r.left > r.width / 2, w: r.width, h: r.height, armed: false, mode: null };
    g.timer = setTimeout(() => {
      if (!g) return;
      g.armed = true;
      try { if (navigator.vibrate) navigator.vibrate(15); } catch (err) {}
      gestShow(g.right ? '↕ Volume · ↔ Avancer / reculer' : '↔ Avancer / reculer');
      show();
    }, 250);
  }, sig);
  layer.addEventListener('pointermove', e => {
    if (!g || e.pointerId !== g.id) return;
    let dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.armed) { if (Math.hypot(dx, dy) > 10) gestEnd(false); return; } // a bougé avant l'appui : geste normal
    if (!g.mode) {
      if (Math.hypot(dx, dy) < 10) return;
      if (Math.abs(dy) > Math.abs(dx)) g.mode = g.right ? 'vol' : 'none'; // volume : moitié droite seulement
      else if (dur()) { g.mode = 'seek'; g.t0 = curT(); st.dragging = true; st.dragT = g.t0; root.classList.add('dragging'); }
      else g.mode = 'none';
      g.x = e.clientX; g.y = e.clientY; dx = dy = 0;
      g.v0 = video.muted ? 0 : video.volume;
      show();
    }
    if (g.mode === 'vol') {
      const v = Math.round(Math.min(1, Math.max(0, g.v0 - dy / Math.min(320, Math.max(150, g.h * 0.7)))) * 100) / 100;
      video.muted = v === 0;
      if (v > 0) video.volume = v;
      if (v > 0 && Math.abs(video.volume - v) > 0.02) gestShow('🔊 Ici, le volume se règle avec les boutons du téléphone'); // iPhone : volume en lecture seule
      else gestShow((v === 0 ? '🔇' : v < 0.5 ? '🔉' : '🔊') + ' ' + Math.round(v * 100) + ' %');
    } else if (g.mode === 'seek') {
      const d = dur(), r = dx / g.w, secs = Math.round(Math.sign(r) * (360 * Math.abs(r) + 1440 * r * r) / 5) * 5; // par pas de 5 s ; plus on va loin, plus ça accélère (bord = ±30 min)
      st.dragT = Math.min(Math.max(0, g.t0 + secs), Math.max(0, d - 0.1));
      const diff = st.dragT - g.t0;
      gestShow((diff < 0 ? '⏪ − ' : '⏩ + ') + _cpFmt(Math.abs(diff)));
      render(); tipAt(st.dragT / d);
    }
  }, sig);
  layer.addEventListener('pointerup', e => {
    if (!g || e.pointerId !== g.id) return;
    const armed = g.armed;
    gestEnd(true);
    if (armed) { e.stopImmediatePropagation(); st.lastTap = 0; } // pas de toucher / pause après un geste
  }, sig);
  layer.addEventListener('pointercancel', () => gestEnd(false), sig);
  layer.addEventListener('touchmove', e => { if (g && g.armed && e.cancelable) e.preventDefault(); }, { passive: false, signal: ac.signal }); // pas de défilement de la page pendant le geste
  layer.addEventListener('contextmenu', e => { if (lastType !== 'mouse' || g) e.preventDefault(); }, sig); // pas de menu de l'appui long
  layer.addEventListener('pointerup', e => {
    lastType = e.pointerType;
    if (st.menuOpen) { setMenu(false); return; } // un toucher à côté ferme le menu ⚙️
    if (e.pointerType === 'mouse') { if (e.button === 0) { toggle(); show(); } return; }
    const now = Date.now(), r = layer.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
    if (now - st.lastTap < 300 && (x < 0.35 || x > 0.65)) { st.lastTap = 0; skip(x < 0.35 ? -10 : 10); return; }
    if (x >= 0.35 && x <= 0.65) { st.lastTap = 0; toggle(); show(); return; } // milieu : lecture / pause
    st.lastTap = now;
    if (root.classList.contains('show') && !video.paused) { clearTimeout(st.hideTimer); hide(); }
    else show();
  }, sig);
  layer.addEventListener('dblclick', () => { if (lastType === 'mouse') toggleFs(); }, sig);
  root.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') show(); }, sig);

  // ── Boutons ──
  $('.cp-big').addEventListener('click', () => { toggle(); show(); }, sig);
  chBtn.addEventListener('click', e => { if (typeof toggleChapterDropdown === 'function') toggleChapterDropdown(e); _svDdPlace(chBtn); show(); }, sig);
  $('.cp-play').addEventListener('click', () => { toggle(); show(); }, sig);
  $('.cp-back').addEventListener('click', () => skip(-10), sig);
  $('.cp-fwd').addEventListener('click', () => skip(10), sig);
  $('.cp-next').addEventListener('click', () => { if (getNextChapterOrVideo()) loadNextVideoOrChapter(); }, sig);
  $('.cp-upd').addEventListener('click', e => {
    e.currentTarget.disabled = true; e.currentTarget.querySelector('.cp-upd-t').textContent = 'Mise à jour…';
    if (typeof _upReload === 'function') _upReload();
  }, sig);
  $('.cp-side').addEventListener('click', e => { e.stopPropagation(); _svFsSide(true); }, sig);
  $('.cp-mute').addEventListener('click', () => { toggleMute(); show(); }, sig);
  $('.cp-volr').addEventListener('input', e => { const v = +e.target.value; video.volume = v; video.muted = v === 0; show(); }, sig);
  // Molette sur le volume (bouton + barre) : ±5 % par cran ; le pavé tactile envoie de petits pas, on les cumule
  let wheelAcc = 0;
  $('.cp-vol').addEventListener('wheel', e => {
    e.preventDefault();
    wheelAcc += e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1);
    if (Math.abs(wheelAcc) < 40) return;
    keyVol(wheelAcc < 0 ? 0.05 : -0.05);
    wheelAcc = 0;
  }, { passive: false, signal: sig.signal });
  // Vitesse : menu avec choix rapides + boutons −/+ (pas de 0,05), gardée sur cet appareil
  function setRate(r) {
    r = Math.min(_CP_RATE_MAX, Math.max(_CP_RATE_MIN, Math.round(r * 100) / 100));
    video.playbackRate = r; video.defaultPlaybackRate = r; // garde la vitesse d'un épisode à l'autre
    _svSetSetting('speed', r);
    renderMenu(); show();
  }
  $('.cp-speed').addEventListener('click', () => {
    if (st.menuOpen && root.dataset.menuPage === 'speed') { setMenu(false); return; }
    setMenu(true); setPage('speed');
  }, sig);
  $('.cp-go-speed').addEventListener('click', () => { setPage('speed'); show(); }, sig);
  root.querySelectorAll('.cp-rate').forEach(b => b.addEventListener('click', () => setRate(Number(b.dataset.rate)), sig));
  root.querySelectorAll('.cp-rate-btn').forEach(b => b.addEventListener('click', () => setRate(video.playbackRate + Number(b.dataset.step) * _CP_RATE_STEP), sig));
  $('.cp-full').addEventListener('click', () => { toggleFs(); show(); }, sig);
  $('.cp-gear').addEventListener('click', () => setMenu(!st.menuOpen), sig);
  $('.cp-go-quality').addEventListener('click', () => { setPage('quality'); show(); }, sig);
  $('.cp-qs').addEventListener('click', e => {
    const b = e.target.closest('.cp-q'), f = b && _svFiles[Number(b.dataset.q)];
    if (f) { _svSetQuality(f); setPage('main'); show(); }
  }, sig);
  $('.cp-go-sleep').addEventListener('click', () => { setPage('sleep'); show(); }, sig);
  root.querySelectorAll('.cp-go-main').forEach(b => b.addEventListener('click', () => { setPage('main'); show(); }, sig));
  root.querySelectorAll('.cp-opt').forEach(c => c.addEventListener('click', () => {
    _svSetSetting('sleepMin', Number(c.dataset.min) || 0);
    _sleepDisarm();
    if (!video.paused) _sleepArm(); // pris en compte tout de suite si la vidéo tourne
    setPage('main'); show();
  }, sig));
  $('.cp-toggle-next').addEventListener('click', () => {
    const on = _svSettings().autonext === false; // activé par défaut (jamais réglé = activé)
    _svSetSetting('autonext', on);
    if (!on) _autoNextCancel(); else if (_svEnded) _autoNextStart(); // décompte arrêté / relancé tout de suite
    renderMenu(); show();
  }, sig);
  $('.cp-toggle-black').addEventListener('click', () => {
    const on = !_svSettings().blackout;
    _svSetSetting('blackout', on);
    if (!on) _blackoutHide(); else if (video.paused && video.currentTime > 0) _blackoutShow();
    renderMenu(); show();
  }, sig);
  $('.cp-dl').addEventListener('click', () => { _svDownload(); setMenu(false); }, sig);
  $('.cp-cast').addEventListener('click', () => { _svCast(video); setMenu(false); }, sig);
  // Image dans l'image : bouton caché si le navigateur ne sait pas faire (ex. Firefox, qui a son propre bouton)
  const pipBtn = $('.cp-pip');
  pipBtn.hidden = !_svPipSupported(video);
  pipBtn.addEventListener('click', () => { _svTogglePip(video); show(); }, sig);
  const pipChanged = () => { pipBtn.classList.toggle('on', _svInPip(video)); show(); }; // show() relance le masquage à la sortie
  video.addEventListener('enterpictureinpicture', pipChanged, sig);
  video.addEventListener('leavepictureinpicture', pipChanged, sig);
  video.addEventListener('webkitpresentationmodechanged', pipChanged, sig); // iPhone
  pipBtn.classList.toggle('on', _svInPip(video));
  // Pendant un envoi Chromecast, la vidéo du PC ne joue jamais en même temps que la TV
  video.addEventListener('play', () => { if (_gcActive()) video.pause(); }, sig);
  if (video.remote) {
    video.remote.addEventListener('connect', () => { renderMenu(); if (typeof showToast === 'function') showToast('📺 Vidéo envoyée sur l\'appareil', 'ok'); }, sig);
    video.remote.addEventListener('disconnect', () => renderMenu(), sig);
  }
  $('.cp-soundpill').addEventListener('click', () => {
    if (video.volume === 0) video.volume = 0.1; // son à 0 → on remet 10 %
    video.muted = false;
    show();
  }, sig);

  // ── Clavier (partout, sauf quand on tape dans un champ de texte) ──
  // Un bouton ou le volume qui a gardé le focus n'empêche rien : Espace met pause au lieu de « recliquer » le bouton.
  document.addEventListener('keydown', e => {
    if (!root.isConnected || e.ctrlKey || e.metaKey || e.altKey || _svIsTyping(e.target)) return;
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'k') { e.preventDefault(); toggle(); show(); }
    else if (k === 'arrowleft' || k === 'j') { e.preventDefault(); skip(-10); }
    else if (k === 'arrowright' || k === 'l') { e.preventDefault(); skip(10); }
    else if (k === 'f') { e.preventDefault(); toggleFs(); }
    else if (k === 'm') { e.preventDefault(); toggleMute(); show(); }
    else if (k === 'arrowup' || k === 'arrowdown') { e.preventDefault(); keyVol(k === 'arrowup' ? 0.05 : -0.05); }
  }, sig);
  // ↑/↓ : volume par pas de 5 %, valeur affichée dans la bulle du milieu
  function keyVol(d) {
    let v = video.muted ? 0 : video.volume;
    v = Math.min(1, Math.max(0, Math.round((v + d) * 100) / 100));
    video.volume = v; video.muted = v === 0;
    gestShow((v === 0 ? '🔇' : v < 0.5 ? '🔉' : '🔊') + ' ' + Math.round(v * 100) + ' %');
    gestBox._t = setTimeout(() => gestBox.classList.remove('on'), 900);
    show();
  }

  // ── Événements de la vidéo ──
  ['play', 'pause', 'ended', 'ratechange'].forEach(ev => video.addEventListener(ev, () => { syncState(); show(); }, sig));
  video.addEventListener('volumechange', () => {
    syncState(); soundPill();
    _svSetSetting('volume', video.volume); // niveau gardé sur cet appareil (le muet, lui, n'est pas gardé)
  }, sig);
  video.addEventListener('timeupdate', render, sig);
  video.addEventListener('progress', render, sig);
  ['loadedmetadata', 'durationchange'].forEach(ev => video.addEventListener(ev, () => { marks(); render(); }, sig));
  ['waiting', 'seeking'].forEach(ev => video.addEventListener(ev, () => root.classList.add('is-loading'), sig));
  ['playing', 'canplay', 'seeked'].forEach(ev => video.addEventListener(ev, () => root.classList.remove('is-loading'), sig));
  document.addEventListener('fullscreenchange', syncState, sig);
  document.addEventListener('webkitfullscreenchange', syncState, sig);

  if (video.readyState >= 1) { marks(); if (video.readyState >= 3) root.classList.remove('is-loading'); }
  syncState(); render(); soundPill(); _sleepUpdate();
}

// ─── Chargement : <video> réutilisée d'un épisode à l'autre ──────────────────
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
        ? () => { if (!_svHold) f({ seconds: video.currentTime, duration: video.duration }); }
        : () => { if (!_svHold) f(); }; // changement de qualité : le reste du site ne voit pas la coupure
      video.addEventListener(ev, fn);
      bound.push([ev, fn]);
    },
    off() {},
    _emitReady() {
      if (a._dead || a._ready) return;
      a._ready = true;
      (h.ready || []).forEach(f => { try { f(); } catch (e) { console.error('[lecteur]', e); } });
    },
    _dispose() { a._dead = true; bound.forEach(([e, fn]) => video.removeEventListener(e, fn)); bound.length = 0; },
    play() {
      if (_gcActive()) { if (_gc.rp.isPaused) _gc.rc.playOrPause(); return Promise.resolve(); } // sur la TV
      const r = video.play(); if (r && r.catch) { r.catch(() => {}); return r; } return Promise.resolve();
    },
    pause() { if (_gcActive() && !_gc.rp.isPaused) _gc.rc.playOrPause(); video.pause(); },
    setCurrentTime(t) { if (_gcActive()) { _gcSeek(t); return; } try { _svSeek(video, t); } catch (e) {} },
    getCurrentTime(cb) { const t = _gcActive() ? _gc.rp.currentTime : _svHold ? _svHold.t : video.currentTime; if (cb) cb(t); return t; },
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

// ── Qualité (⚙️) : Streamable garde plusieurs fichiers de la même vidéo, de même durée ──
// `mp4` = fichier de base (720p ou 1080p), `mp4-high` = 1080p quand `mp4` est en 720p, `mp4-mobile` = 360p.
const SV_QUALITY = 1080; // tant que rien n'est choisi sur l'appareil
let _svFiles = [];  // fichiers de la vidéo en cours, du plus net au plus léger
let _svHold = null; // changement en cours : { t, dur, on, … } = position et état annoncés au reste du site en attendant

const _svQName = f => (f.h ? f.h + 'p' + (f.fps > 40 ? Math.round(f.fps) : '') : 'Normale');
function _svFileList(files) {
  return Object.entries(files || {})
    .filter(([k, f]) => f && f.url && (k === 'mp4' || (/^mp4/.test(k) && (f.status == null || f.status === 2)))) // 2 = prêt
    .map(([k, f]) => ({ url: f.url.startsWith('//') ? 'https:' + f.url : f.url, size: f.size || 0, h: Number(f.height) || 0, fps: Number(f.framerate) || 0, rate: Number(f.bitrate) || 0, std: k === 'mp4' }))
    .sort((a, b) => b.h - a.h);
}
function _svFetchFiles(id) {
  return fetch('https://api.streamable.com/videos/' + encodeURIComponent(id))
    .then(r => r.ok ? r.json() : null)
    .then(j => { const l = _svFileList(j && j.files); if (!l.length) throw new Error('pas de fichier mp4'); return l; });
}
const _svStdFile = l => l.find(f => f.std) || l[0];
// Fichier à lire : la qualité choisie sur cet appareil (1080p par défaut) ou la plus proche (à égalité, la plus nette)
function _svPickFile(l) {
  const want = Number(_svSettings().quality) || SV_QUALITY;
  return l.reduce((a, b) => Math.abs(b.h - want) < Math.abs(a.h - want) ? b : a);
}
function _svSeek(video, t) {
  if (_svHold) { _svHold.t = t; if (video.readyState < 1) return; } // placé dès que le nouveau fichier répond
  video.currentTime = t;
}
function _svHoldDrop() {
  const H = _svHold; if (!H) return;
  _svHold = null; _svLoading = false;
  H.ac.abort();
  if (H.shot) H.shot.remove();
}
// Change de fichier sans quitter la vidéo : même position, même vitesse, même son. La dernière image reste affichée.
function _svSetQuality(file) {
  _svSetSetting('quality', file.h);
  const video = _nativeVideo, a = _nativeAdapter, old = _svHold;
  if (!video || !a || !a._ready || file === _svCurrentFile) return;
  let shot = old && old.shot;
  if (!shot) {
    shot = document.createElement('canvas'); shot.className = 'cp-freeze';
    shot.width = video.videoWidth; shot.height = video.videoHeight;
    try { shot.getContext('2d').drawImage(video, 0, 0); } catch (e) {}
    video.after(shot);
  }
  const H = {
    t: a.getCurrentTime(), dur: old ? old.dur : video.duration, on: old ? old.on : !video.paused && !video.ended,
    play: old ? old.play : !video.paused && !video.ended, from: old ? old.from : _svCurrentFile.h, at: Date.now(), ac: new AbortController(), shot
  };
  if (old) old.ac.abort();
  _svHold = H; _svLoading = true;
  const rate = video.playbackRate, sig = { signal: H.ac.signal };
  let tries = 0;
  const put = f => {
    _svCurrentFile = f;
    video.src = f.url; video.load(); video.playbackRate = rate;
    if (H.play) video.play().catch(e => { if (_svHold === H && e.name === 'NotAllowedError') { video.muted = true; video.play().catch(() => {}); } });
    if (_cp) _cp.root.classList.add('is-loading');
  };
  const done = () => {
    if (_svHold !== H || video.seeking || video.readyState < 2) return;
    _svHoldDrop();
    if (typeof jrLog === 'function') jrLog('qualite', { de: H.from, a: _svCurrentFile.h, ms: Date.now() - H.at });
    if (_gcActive()) _gcLoad(video); // la TV passe aussi à cette qualité
    else if (video.paused === H.on) video.dispatchEvent(new Event(H.on ? 'pause' : 'play')); // pause / lecture faite entre-temps
    if (_cp) _cp.refresh();
  };
  // Pause / lecture demandée pendant le changement (un fichier refusé met aussi en pause : ça ne compte pas)
  video.addEventListener('pause', () => { if (!video.error) H.play = false; }, sig);
  video.addEventListener('play', () => { H.play = true; }, sig);
  const fail = e => { if (_svHold === H) _nativeFallback(a, a._embed, e); };
  video.addEventListener('loadedmetadata', () => { video.currentTime = H.t; }, sig);
  ['seeked', 'canplay'].forEach(ev => video.addEventListener(ev, done, sig));
  video.addEventListener('error', () => { // lien expiré (page ouverte depuis des jours) → liens neufs ; puis fichier de base
    if (tries++ > 1 || !currentVideo) return fail('fichier illisible');
    _svFetchFiles(currentVideo.id).then(l => {
      if (_svHold !== H) return;
      _svFiles = l;
      const same = tries === 1 && l.find(f => f.h === file.h);
      if (!same && typeof showToast === 'function') showToast('Cette qualité n\'est pas disponible pour cette vidéo', 'error');
      put(same || _svStdFile(l));
    }).catch(fail);
  }, sig);
  put(file);
}

// Appelé par loadVideo. Renvoie tout de suite un objet "player" ; le fichier est demandé
// à l'API publique de Streamable (le lien expire, on le redemande à chaque fois).
function svNativeLoad(id, embedUrl) {
  const area = document.getElementById('videoArea');
  if (!_nativeVideo || !area.contains(_nativeVideo)) {
    area.innerHTML = '';
    const vid = document.createElement('video');
    vid.id = 'main-player';
    vid.preload = 'auto';
    vid.playsInline = true; vid.setAttribute('playsinline', '');
    area.appendChild(vid);
    _nativeVideo = vid;
  } else {
    [...area.children].forEach(c => { if (c !== _nativeVideo) c.remove(); });
  }
  if (_nativeAdapter) _nativeAdapter._dispose();
  const video = _nativeVideo, a = _nativeMakeAdapter(video);
  _nativeAdapter = a; a._embed = embedUrl;
  _svHoldDrop();
  _svLoading = true;
  video.pause(); video.muted = false;
  const savedVol = Number(_svSettings().volume);
  if (_svSettings().volume !== undefined && savedVol >= 0 && savedVol <= 1) video.volume = savedVol; // volume de cet appareil
  const savedRate = Number(_svSettings().speed); // vitesse de cet appareil
  if (savedRate >= _CP_RATE_MIN && savedRate <= _CP_RATE_MAX) { video.defaultPlaybackRate = savedRate; video.playbackRate = savedRate; }
  _svCurrentFile = null; _svFiles = [];
  _cpBuild(video, area);

  _svFetchFiles(id)
    .then(files => {
      if (a._dead) return;
      const std = _svStdFile(files);
      const start = f => { _svCurrentFile = f; video.src = f.url; video.load(); };
      const bad = () => {
        if (a._ready || a._dead) { video.removeEventListener('error', bad); return; }
        if (_svCurrentFile !== std) { start(std); return; } // cette qualité ne passe pas : fichier de base
        video.removeEventListener('error', bad);
        _nativeFallback(a, embedUrl, 'fichier illisible');
      };
      _svFiles = files;
      video.addEventListener('loadedmetadata', () => { if (!a._dead) _svLoading = false; a._emitReady(); if (!a._dead && _cp) _cp.refresh(); }, { once: true });
      video.addEventListener('error', bad);
      start(_svPickFile(files));
    })
    .catch(err => { if (!a._dead) _nativeFallback(a, embedUrl, err); });
  return a;
}

// Repli : on remet l'iframe Embedly et on lui transfère les handlers 'ready' déjà branchés par loadVideo
function _nativeFallback(a, embedUrl, err) {
  console.warn('[lecteur] retour à Embedly :', err);
  if (typeof jrLog === 'function') jrLog('repli', { m: String((err && err.message) || err).slice(0, 120) });
  a._dispose();
  _cpDestroy();
  _svHoldDrop();
  _svLoading = false;
  _svCurrentFile = null; _svFiles = [];
  if (_nativeVideo) { _nativeVideo.pause(); _nativeVideo.removeAttribute('src'); }
  _nativeVideo = null; _nativeAdapter = null;
  document.getElementById('videoArea').innerHTML =
    `<iframe id="main-player" src="${embedUrl}" allow="autoplay; fullscreen" allowfullscreen scrolling="no"></iframe>`;
  const real = new playerjs.Player(document.getElementById('main-player'));
  player = real;
  (a._h.ready || []).forEach(f => real.on('ready', f));
}

// ─── Minuteur de veille (réglé dans ⚙️) ──────────────────────────────────────
// Démarre à la lecture ; une vraie pause (> 1,5 s) l'annule. Il survit au passage
// à l'épisode suivant (fin d'épisode et chargement ne comptent pas comme une pause).
let _sleepDeadline = 0, _sleepTick = null, _svPaused = false, _svEnded = false, _svLoading = false, _svPauseTimer = null;

function _sleepArm() {
  const min = Number(_svSettings().sleepMin) || 0;
  if (_sleepDeadline || !min) return;
  _sleepDeadline = Date.now() + min * 60000;
  _sleepTick = setInterval(_sleepUpdate, 1000);
  _sleepUpdate();
}
function _sleepDisarm() {
  _sleepDeadline = 0;
  if (_sleepTick) { clearInterval(_sleepTick); _sleepTick = null; }
  _sleepUpdate();
}
function _sleepUpdate() {
  const el = _cp && _cp.root.querySelector('.cp-sleep');
  if (!_sleepDeadline) { if (el) el.textContent = ''; return; }
  const left = _sleepDeadline - Date.now();
  if (left <= 0) {
    _sleepDisarm();
    try { if (player) player.pause(); } catch (e) {}
    return;
  }
  if (el) el.textContent = '😴 ' + Math.floor(left / 60000) + ':' + String(Math.floor(left / 1000) % 60).padStart(2, '0');
}

// ─── Épisode suivant automatique (5 s) ───────────────────────────────────────
// Interrupteur dans ⚙️ (réglage `autonext`, par appareil, activé par défaut) : désactivé,
// l'encart s'affiche toujours à la fin, mais sans décompte.
// Le compte à rebours s'affiche dans l'encart "ÉPISODE SUIVANT" (#nextOverlay) ;
// le fermer (✕), cliquer sur Annuler ou changer de vidéo l'arrête.
// Pendant le décompte, le bouton « Regarder maintenant » se remplit (classe .sv-counting).
let _autoNextTick = null, _autoNextLeft = 0, _autoNextLaunching = false, _autoPlayThis = false;

function _autoNextCancel() {
  if (_autoNextTick) { clearInterval(_autoNextTick); _autoNextTick = null; }
  document.getElementById('svAutoNext')?.remove();
  document.getElementById('nextOverlay')?.classList.remove('sv-counting');
}
function _autoNextStart() {
  _autoNextCancel();
  if (_svSettings().autonext === false) return;
  const next = typeof getNextChapterOrVideo === 'function' ? getNextChapterOrVideo() : null;
  const overlay = document.getElementById('nextOverlay');
  if (!next || next.type !== 'video' || !overlay || overlay.style.display !== 'block') return;

  const box = document.createElement('div');
  box.id = 'svAutoNext';
  box.className = 'sv-autonext';
  box.innerHTML = '<span></span><button type="button" class="btn btn-ghost">Annuler</button>';
  box.querySelector('button').onclick = _autoNextCancel;
  overlay.insertBefore(box, overlay.querySelector('.btn-primary'));

  _autoNextLeft = SV_AUTONEXT_SECONDS;
  overlay.style.setProperty('--sv-an', SV_AUTONEXT_SECONDS + 's');
  void overlay.offsetWidth; // relance l'animation de remplissage
  overlay.classList.add('sv-counting');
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

// ─── Branchements appelés par player.js (loadVideo) ──────────────────────────
function svVideoLoaded() {
  _msMeta();
  _svFsSide(false); // plein écran : la liste se replie quand on choisit une vidéo
  _autoNextCancel();
  _blackoutHide(); // nouvelle vidéo : on repart image visible
  _cpCleanupIfDetached();
  clearTimeout(_svPauseTimer);
  _autoPlayThis = _autoNextLaunching; // vidéo lancée par le compte à rebours → démarrer la lecture
}
function svPlayerReady(p) {
  if (typeof jrPlayer === 'function') jrPlayer(p);
  p.on('play', () => {
    _svPaused = false; _svEnded = false;
    clearTimeout(_svPauseTimer);
    _sleepArm();
    _blackoutHide();
  });
  p.on('pause', () => {
    _svPaused = true;
    // le minuteur ignore les pauses fugitives (barre, chargement) et la fin d'épisode
    clearTimeout(_svPauseTimer);
    _svPauseTimer = setTimeout(() => { if (_svPaused && !_svEnded && !_svLoading) _sleepDisarm(); }, 1500);
    _blackoutShow(); // instantané : aucun délai, pour ne rien laisser voir
  });
  p.on('play', () => _msState('playing'));
  p.on('pause', () => _msState('paused'));
  let msTick = 0;
  p.on('timeupdate', res => {
    const now = Date.now();
    if (now - msTick < 1000 || !res || !(res.seconds >= 0)) return;
    msTick = now; _msTick(res.seconds);
  });
  p.on('ended', () => {
    _svEnded = true;
    setTimeout(_autoNextStart, 0); // après showNextOverlay() (handler 'ended' de player.js)
  });
  if (_gcActive() && p._native) { // envoi Chromecast en cours : le nouvel épisode part sur la TV
    _autoPlayThis = false;
    setTimeout(() => { if (player === p && _gcActive()) _gcLoad(_nativeVideo); }, 600);
  }
  if (_autoPlayThis) {
    _autoPlayThis = false;
    // petit délai : laisse player.js se placer au bon timecode avant de lancer
    setTimeout(() => {
      try {
        if (player !== p) return;
        if (p._native) {
          // d'abord avec le son ; si le navigateur refuse, en muet (la pastille « son coupé » s'affiche)
          p.play().catch(err => {
            if (player !== p || !err || err.name !== 'NotAllowedError') return;
            p.mute(); p.play();
          });
          return;
        }
        p.play(); // repli Embedly : le navigateur peut refuser (pas d'autorisation autoplay chez Embedly)
      } catch (e) {}
    }, 400);
  }
}

// ─── Le lecteur garde le clavier ──────────────────────────────────────────────
// Seuls les champs où l'on tape gardent les touches. Un bouton cliqué à la souris / au doigt ne garde pas
// le focus (sinon Espace le « recliquait » : › rouvrait la liste au lieu de mettre pause), et Entrée / Échap
// dans un champ de texte rendent la main au lecteur (Entrée valide la case de temps de la liste).
function _svIsTyping(t) {
  if (!(t instanceof Element)) return false;
  if (t.isContentEditable || t.closest('textarea, select')) return true;
  return t.tagName === 'INPUT' && !/^(range|checkbox|radio|button|submit|reset|color|file)$/i.test(t.type);
}
document.addEventListener('click', e => {
  if (!e.detail) return; // clic fait au clavier : le focus reste
  const b = e.target instanceof Element && e.target.closest('button, [role="button"], input[type="range"], input[type="checkbox"]');
  if (b && b === document.activeElement) b.blur();
}, true);
document.addEventListener('keydown', e => {
  if (_svIsTyping(e.target) && (e.key === 'Escape' || (e.key === 'Enter' && e.target.tagName === 'INPUT'))) e.target.blur();
});

// ─── Plein écran (sur .container) ─────────────────────────────────────────────
// Le header n'est plus visible : la liste de gauche passe par-dessus la vidéo (poignée › à gauche, visible
// avec les commandes), et le bouton « suivant » va dans la barre.
// Version plus récente trouvée par l'alerte de mise à jour (app.js) : null si rien ou si le bandeau a été fermé
let _svUpdVer = null;
function svUpdateNotice(ver) { _svUpdVer = ver || null; if (_cp && _cp.refresh) _cp.refresh(); }
function _svFsBox() { return document.querySelector('.container'); }
function _svFsSide(open) {
  const c = _svFsBox();
  if (c) c.classList.toggle('fs-side-open', !!open && c.classList.contains('sv-fs'));
}
// Éléments du header déplacés dans .container (seul affiché en plein écran), puis remis à leur place :
// la liste des chapitres dès que le lecteur StreamVault est là, le menu ☰ le temps du plein écran.
const _svHover = matchMedia('(hover: hover)').matches;
const _svHomes = new Map();
function _svDockEl(el, c, on) {
  if (!el || !c) return;
  if (on && el.parentElement !== c) { _svHomes.set(el, { parent: el.parentElement, next: el.nextSibling }); c.appendChild(el); }
  else if (!on && _svHomes.has(el)) { const h = _svHomes.get(el); _svHomes.delete(el); h.parent.insertBefore(el, h.next); }
}
function _svDock() {
  const c = _svFsBox(); if (!c) return;
  const fs = c.classList.contains('sv-fs');
  _svDockEl(document.getElementById('chapterDropdown'), c, fs || !!_cp);
  _svDockEl(document.querySelector('.menu-wrap'), c, fs);
}
// Place la liste des chapitres juste au-dessus de la barre, centrée sur le bouton (sans sortir de l'écran)
function _svDdPlace(btn) {
  const c = _svFsBox(), dd = document.getElementById('chapterDropdown'); if (!c || !dd || dd.parentElement !== c) return;
  const b = c.getBoundingClientRect(), r = btn.getBoundingClientRect();
  const bar = btn.closest('.cp').querySelector('.cp-bar').getBoundingClientRect();
  const half = Math.min(420, b.width - 20) / 2 + 10;
  dd.style.setProperty('--dd-x', Math.min(Math.max(r.left + r.width / 2 - b.left, half), b.width - half) + 'px');
  dd.style.setProperty('--dd-b', Math.round(b.bottom - Math.min(bar.top, r.top) + 8) + 'px');
}
window.addEventListener('resize', () => { if (_cp && typeof chapterDropdownOpen !== 'undefined' && chapterDropdownOpen) closeChapterDropdown(); });
function _svFsUpdate() {
  const c = _svFsBox(); if (!c) return;
  const on = (document.fullscreenElement || document.webkitFullscreenElement) === c;
  c.classList.toggle('sv-fs', on);
  if (typeof closeAppMenu === 'function') closeAppMenu();
  _svDock();
  if (!on) { c.classList.remove('fs-side-open'); return; }
  if (!c.querySelector('.fs-scrim')) {
    // Zone à droite de la liste ouverte : un toucher la referme sans rien déclencher dessous (pause, plein écran…)
    const scrim = document.createElement('div');
    scrim.className = 'fs-scrim';
    const swallow = e => { e.preventDefault(); e.stopPropagation(); };
    ['pointerdown', 'pointerup', 'touchstart', 'mousedown', 'mouseup', 'dblclick'].forEach(ev => scrim.addEventListener(ev, swallow, { passive: false }));
    scrim.addEventListener('touchend', e => { swallow(e); _svFsSide(false); }, { passive: false });
    scrim.addEventListener('click', e => { swallow(e); _svFsSide(false); });
    c.appendChild(scrim);
  }
}
document.addEventListener('fullscreenchange', _svFsUpdate);
document.addEventListener('webkitfullscreenchange', _svFsUpdate);

// ─── Commandes sur l'écran verrouillé / notification / écouteurs (Media Session) ─
// Titre affiché : « Épisode N · titre de la vidéo » quand la vidéo a des chapitres « Épisode N ».
// Piste suivante : épisode suivant dans la même vidéo, sinon vidéo suivante. Piste précédente :
// début de l'épisode en cours (ou le précédent si on vient de commencer).
function _epList(v) { // épisodes d'une vidéo = chapitres « Épisode N » / « Episode N » (avec ou sans suite)
  if (!v || typeof getChapters !== 'function') return [];
  const byN = new Map();
  getChapters(v).forEach(ch => {
    const m = /^\s*[ÉEée]pisode\s+(\d+(?:x\d+)?)/i.exec(ch.title || '');
    if (!m) return;
    const cur = byN.get(m[1]);
    if (!cur || ch.start < cur.start) byN.set(m[1], { n: m[1], start: Number(ch.start) || 0 });
  });
  return [...byN.values()].sort((a, b) => a.start - b.start);
}
function _epAt(eps, t) {
  let i = -1;
  eps.forEach((e, k) => { if (e.start <= t + 0.5) i = k; });
  return i;
}
function _epJump(dir) {
  if (!player || !currentVideo) return false;
  const eps = _epList(currentVideo); if (!eps.length) return false;
  const t = getLiveTimecode(currentVideo.id), i = _epAt(eps, t);
  const target = dir > 0 ? eps[i + 1] : i >= 0 ? ((t - eps[i].start > 5 || i === 0) ? eps[i] : eps[i - 1]) : null;
  if (!target) return false;
  player.setCurrentTime(target.start);
  saveTimecode(currentVideo.id, target.start);
  return true;
}
const _msOk = 'mediaSession' in navigator;
let _msLastEp = null;
function _msSeekBy(d) {
  if (player) player.getCurrentTime(t => player.setCurrentTime(Math.max(0, (Number(t) || 0) + d)));
}
function _msSetup() {
  if (!_msOk) return;
  const h = {
    play: () => player && player.play(),
    pause: () => player && player.pause(),
    seekbackward: d => _msSeekBy(-((d && d.seekOffset) || 10)),
    seekforward: d => _msSeekBy((d && d.seekOffset) || 10),
    seekto: d => { if (player && d && d.seekTime >= 0) player.setCurrentTime(d.seekTime); },
    previoustrack: () => { if (!_epJump(-1)) _msSeekBy(-10); },
    nexttrack: () => { if (!_epJump(1) && getNextChapterOrVideo()) loadNextVideoOrChapter(); }
  };
  Object.keys(h).forEach(a => { try { navigator.mediaSession.setActionHandler(a, d => { if (typeof jrMark === 'function') jrMark('système ' + a); h[a](d); }); } catch (e) {} });
}
function _msMeta(t) {
  if (!_msOk || !currentVideo || typeof MediaMetadata === 'undefined') return;
  const cat = data[currentCreator] && data[currentCreator].categories[currentCategory];
  const eps = _epList(currentVideo);
  const i = eps.length ? _epAt(eps, t !== undefined ? t : getLiveTimecode(currentVideo.id)) : -1;
  _msLastEp = currentVideo.id + ':' + i;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: i >= 0 ? 'Épisode ' + eps[i].n + ' · ' + currentVideo.title : currentVideo.title,
      artist: (cat && cat.title) || 'StreamVault',
      album: (data[currentCreator] && data[currentCreator].name) || 'StreamVault',
      artwork: [
        { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }
      ]
    });
  } catch (e) {}
}
function _msState(s) { if (_msOk) { try { navigator.mediaSession.playbackState = s; } catch (e) {} } }
function _msTick(t) {
  if (!_msOk || !currentVideo) return;
  const eps = _epList(currentVideo);
  if (eps.length && _msLastEp !== currentVideo.id + ':' + _epAt(eps, t)) _msMeta(t); // l'épisode a changé
  const v = _nativeVideo, d = v && isFinite(v.duration) ? v.duration : 0;
  if (d > 0 && player && player._native && navigator.mediaSession.setPositionState) {
    try { navigator.mediaSession.setPositionState({ duration: d, playbackRate: v.playbackRate || 1, position: Math.min(d, Math.max(0, t)) }); } catch (e) {}
  }
}
_msSetup();

// ─── Écran noir en pause (réglé dans ⚙️, anti-spoil) ─────────────────────────
// Lecteur StreamVault : on cache seulement l'image, le lecteur garde ses commandes.
// Repli Embedly (iframe) : bloc noir par-dessus, toucher pour reprendre.
let _blackTimer = null;

function _blackoutShow() {
  if (!_svSettings().blackout) return;
  const area = document.getElementById('videoArea');
  if (!area) return;
  if (_cp && _cp.root.isConnected) { area.classList.add('sv-blackout-video'); return; }
  if (area.querySelector('.sv-blackout')) return;
  const d = document.createElement('div');
  d.className = 'sv-blackout';
  d.innerHTML = '<span>⏸</span>';
  d.onclick = () => { try { if (player) player.play(); } catch (e) {} };
  area.appendChild(d);
}
function _blackoutHide() {
  clearTimeout(_blackTimer);
  document.querySelectorAll('.sv-blackout').forEach(e => e.remove());
  document.getElementById('videoArea')?.classList.remove('sv-blackout-video');
}
// Ancienne bêta « écran noir » cochée sur cet appareil → on garde le réglage
(function _blackoutMigrate() {
  if (_svSettings().blackout !== undefined) return;
  try {
    const b = JSON.parse(localStorage.getItem('sv_beta_v1') || '{}');
    if (b && b.master && b.flags && b.flags['blackout-pause']) _svSetSetting('blackout', true);
  } catch (e) {}
})();

// ─── Téléchargement de l'épisode (⚙️) ────────────────────────────────────────
// Streamable envoie le fichier en « pièce jointe » (Content-Disposition: attachment) :
// suivre le lien lance le téléchargement sans quitter la page.
let _svCurrentFile = null; // fichier de la vidéo en cours (un de _svFiles), null avec le repli Embedly

function _svFmtSize(b) {
  if (!b) return '';
  return b >= 1e9 ? (b / 1e9).toFixed(1).replace('.', ',') + ' Go' : Math.round(b / 1e6) + ' Mo';
}
function _svDownload() {
  if (!_svCurrentFile) return;
  const a = document.createElement('a');
  a.href = _svCurrentFile.url; a.download = ''; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  if (typeof showToast === 'function') {
    const size = _svFmtSize(_svCurrentFile.size);
    showToast('Téléchargement lancé' + (size ? ' (' + size + ')' : ''), 'ok');
  }
}

// ─── Image dans l'image (PiP) ────────────────────────────────────────────────
function _svInPip(video) {
  return !!video && (document.pictureInPictureElement === video || video.webkitPresentationMode === 'picture-in-picture');
}
function _svPipSupported(video) {
  return !!((document.pictureInPictureEnabled && video.requestPictureInPicture) ||
            (video.webkitSupportsPresentationMode && video.webkitSupportsPresentationMode('picture-in-picture')));
}
async function _svTogglePip(video) {
  try {
    if (document.pictureInPictureEnabled && video.requestPictureInPicture) {
      if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } else if (video.webkitSetPresentationMode) { // Safari sur iPhone
      video.webkitSetPresentationMode(video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture');
    }
  } catch (e) {
    console.warn('[lecteur] PiP', e);
    if (typeof showToast === 'function') showToast('Image dans l\'image indisponible pour le moment', 'error');
  }
}

// ─── Envoi sur un appareil du wifi (⚙️) ──────────────────────────────────────
// Chrome / Edge : Chromecast (API Remote Playback). Safari : AirPlay.
// La <video> reste la télécommande : nos commandes pilotent l'appareil.
function _svCastState(video) {
  const airplay = !!video.webkitShowPlaybackTargetPicker;
  const remote = !!(video.remote && video.remote.prompt);
  return {
    supported: remote || airplay || _gc.ready,
    airplay: airplay && !remote,
    connected: _gcActive() || !!(video.remote && video.remote.state === 'connected') || !!video.webkitCurrentPlaybackTargetIsWireless,
    device: _gcActive() ? _gcDeviceName() : ''
  };
}
async function _svCast(video) {
  const toast = (m, k) => { if (typeof showToast === 'function') showToast(m, k || 'error'); };
  // PC (Chrome / Edge) : kit Google Cast, il voit les mêmes appareils que le menu « Caster » de Chrome
  if (_gc.ready) {
    cast.framework.CastContext.getInstance().requestSession()
      .then(() => { if (_gcActive()) _gcLoad(video); })
      .catch(code => {
        if (code === 'cancel') return; // fenêtre fermée sans choisir
        toast(code === 'receiver_unavailable' ? 'Aucun appareil Chromecast trouvé sur le réseau'
            : code === 'session_error' ? 'Le navigateur n\'a pas pu ouvrir la fenêtre Cast (essaie dans Chrome, menu ⋮ → Caster…)'
            : 'Envoi impossible (' + code + ')');
      });
    return;
  }
  // Safari (iPhone, Mac) : le sélecteur AirPlay natif, plus fiable que l'API générique
  if (video.webkitShowPlaybackTargetPicker) {
    try { video.webkitShowPlaybackTargetPicker(); } catch (e) { toast('AirPlay indisponible (' + (e.name || 'erreur') + ')'); }
    return;
  }
  if (!(video.remote && video.remote.prompt)) { toast('Ce navigateur ne peut pas envoyer la vidéo sur un appareil'); return; }
  toast('📺 Recherche des appareils sur le wifi…', 'info');
  const t0 = Date.now();
  try {
    await video.remote.prompt(); // appelé tout de suite : le navigateur exige que ce soit dans le clic
  } catch (e) {
    const n = e && e.name;
    console.warn('[lecteur] cast', e);
    toast(n === 'NotFoundError' ? 'Aucun appareil trouvé sur le wifi (Chromecast, TV compatible…)'
        : n === 'NotAllowedError' && Date.now() - t0 < 1000 // refus immédiat, sans fenêtre de choix
          ? 'Le navigateur ne voit aucun appareil (même wifi ? Chromecast allumé ? essaie avec Chrome)'
        : n === 'NotAllowedError' ? 'Envoi annulé'
        : n === 'NotSupportedError' ? 'Ce navigateur ne peut pas envoyer cette vidéo (essaie avec Chrome)'
        : 'Envoi impossible (' + (n || 'erreur') + ')');
  }
}

// ─── Chromecast sur PC : kit officiel Google Cast ────────────────────────────
// Chrome / Edge sur ordinateur refusent l'API générique (« aucun appareil ») : on charge le kit Google
// (Default Media Receiver, sans inscription). La TV lit le mp4 elle-même ; les commandes du site la pilotent,
// la vidéo du PC reste en pause. Fin de l'épisode sur la TV → 'ended' local → épisode suivant auto.
const _gc = { loading: false, ready: false, rp: null, rc: null, lastSync: 0, lastTime: 0 };

function _gcActive() { return !!(_gc.ready && _gc.rp && _gc.rp.isConnected); }
function _gcDeviceName() {
  try { return cast.framework.CastContext.getInstance().getCurrentSession().getCastDevice().friendlyName || ''; }
  catch (e) { return ''; }
}
function _gcLoadSdk() {
  if (_gc.loading || !window.chrome || !matchMedia('(pointer: fine)').matches) return; // PC Chrome / Edge seulement
  _gc.loading = true;
  window.__onGCastApiAvailable = (ok) => { if (ok) _gcInit(); };
  const sc = document.createElement('script');
  sc.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
  sc.async = true;
  document.head.appendChild(sc);
}
function _gcInit() {
  try {
    cast.framework.CastContext.getInstance().setOptions({
      receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED
    });
    const rp = new cast.framework.RemotePlayer(), rc = new cast.framework.RemotePlayerController(rp);
    const E = cast.framework.RemotePlayerEventType;
    _gc.rp = rp; _gc.rc = rc; _gc.ready = true;
    const refresh = () => { if (_cp) _cp.refresh(); };
    rc.addEventListener(E.IS_CONNECTED_CHANGED, () => {
      const v = _nativeVideo;
      if (rp.isConnected) {
        if (v) v.pause();
        if (typeof showToast === 'function') showToast('📺 Connecté à ' + (_gcDeviceName() || "l'appareil"), 'ok');
      } else {
        if (v && _gc.lastTime > 0) { try { v.currentTime = _gc.lastTime; } catch (e) {} } // reprise sur le PC
        if (typeof showToast === 'function') showToast('📺 Envoi arrêté : la vidéo reprend ici', 'info');
      }
      refresh();
    });
    rc.addEventListener(E.IS_PAUSED_CHANGED, refresh);
    rc.addEventListener(E.CURRENT_TIME_CHANGED, () => {
      if (!rp.isConnected) return;
      if (rp.currentTime > 0) _gc.lastTime = rp.currentTime;
      if (_cp) _cp.refresh();
      // la vidéo du PC suit la TV de temps en temps : la reprise / le timecode restent à jour
      const v = _nativeVideo, now = Date.now();
      if (v && now - _gc.lastSync > 60000 && Math.abs(v.currentTime - rp.currentTime) > 5) {
        _gc.lastSync = now;
        try { v.currentTime = rp.currentTime; } catch (e) {}
      }
    });
    rc.addEventListener(E.PLAYER_STATE_CHANGED, () => {
      const v = _nativeVideo;
      // épisode fini sur la TV → on prévient le site comme une fin normale (marqué vu, épisode suivant auto)
      if (rp.isConnected && rp.playerState === 'IDLE' && v && isFinite(v.duration) && _gc.lastTime >= v.duration - 5) {
        _gc.lastTime = 0;
        try { v.currentTime = v.duration; } catch (e) {}
        v.dispatchEvent(new Event('ended'));
      }
      refresh();
    });
  } catch (e) { console.warn('[lecteur] Google Cast', e); }
}
function _gcLoad(video, f = _svCurrentFile) {
  const session = cast.framework.CastContext.getInstance().getCurrentSession();
  if (!f || !f.url || !session) return;
  const info = new chrome.cast.media.MediaInfo(f.url, 'video/mp4');
  info.metadata = new chrome.cast.media.GenericMediaMetadata();
  info.metadata.title = (typeof currentVideo !== 'undefined' && currentVideo && currentVideo.title) || 'StreamVault';
  const req = new chrome.cast.media.LoadRequest(info);
  req.currentTime = video.currentTime || 0;
  req.autoplay = true;
  video.pause();
  _gc.lastTime = req.currentTime;
  session.loadMedia(req).catch(code => {
    console.warn('[lecteur] Cast loadMedia', code);
    const std = _svStdFile(_svFiles);
    if (_svFiles.includes(f) && f !== std) return _gcLoad(video, std); // appareil qui ne lit pas cette qualité : fichier de base
    if (typeof showToast === 'function') showToast('La TV n\'a pas pu lire la vidéo (' + code + ')', 'error');
  });
}
function _gcSeek(t) {
  _gc.rp.currentTime = t;
  _gc.rc.seek();
  _gc.lastTime = t;
}
