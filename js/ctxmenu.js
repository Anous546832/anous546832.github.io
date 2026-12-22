// ─── Menu clic droit maison ──────────────────────────────────────────────────
// Clic droit (appui long sur Android) sur : la vidéo du lecteur StreamVault, un épisode
// ou une carte « Reprendre » de la liste, une série, une saga ou un arc.
// Maj + clic droit = menu normal du navigateur. Les champs de texte gardent le menu normal.
// Les éléments de la liste portent leurs infos dans `el._sv` (posé par database.js).
let _ctxEl = null, _ctxOpenedAt = 0, _ctxPtr = 'mouse', _ctxEat = false;

// Fermeture : la liste de gauche (mode overlay) écoute « sv-ctx-close » pour se replier si la souris l'a quittée.
function _ctxClose() { if (_ctxEl) { _ctxEl.remove(); _ctxEl = null; document.dispatchEvent(new Event('sv-ctx-close')); } }

function _ctxOpen(x, y, items) {
  _ctxClose();
  const m = document.createElement('div');
  m.className = 'ctx-menu';
  m.setAttribute('role', 'menu');
  let lastSep = true; // pas de séparateur en tête ni en double
  items.filter(Boolean).forEach(it => {
    if (it === '-') {
      if (lastSep) return;
      const s = document.createElement('div'); s.className = 'ctx-sep'; m.appendChild(s); lastSep = true; return;
    }
    lastSep = false;
    if (it.head) {
      const h = document.createElement('div'); h.className = 'ctx-head'; h.textContent = it.head; m.appendChild(h); return;
    }
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'menuitem');
    b.innerHTML = '<span class="ctx-ic"></span><span class="ctx-t"></span>';
    b.querySelector('.ctx-ic').textContent = it.icon || '';
    b.querySelector('.ctx-t').textContent = it.label;
    b.onclick = e => {
      e.stopPropagation();
      if (_ctxPtr !== 'mouse' && Date.now() - _ctxOpenedAt < 400) return; // le doigt qui se relève après l'appui long
      _ctxClose(); it.run();
    };
    m.appendChild(b);
  });
  if (m.lastChild?.className === 'ctx-sep') m.lastChild.remove();
  // En plein écran, seul l'élément en plein écran est affiché : le menu doit être dedans.
  (document.fullscreenElement || document.webkitFullscreenElement || document.body).appendChild(m);
  const r = m.getBoundingClientRect(), W = innerWidth, H = innerHeight;
  m.style.left = Math.max(6, Math.min(x, W - r.width - 6)) + 'px';
  m.style.top = (y + r.height > H - 6 ? Math.max(6, y - r.height) : y) + 'px';
  _ctxEl = m; _ctxOpenedAt = Date.now();
}

// ─── Actions ─────────────────────────────────────────────────────────────────
// Même logique que toggleWatched (player.js) : marquer vu efface la position.
function _ctxSetWatched(ids, on) {
  const w = new Set(getWatched());
  ids.forEach(id => {
    if (w.has(id) === on) return;
    if (typeof jrLog === 'function') jrLog(on ? 'vu' : 'pas vu', { via: 'menu', nb: ids.length > 1 ? ids.length : null }, id);
    if (!on) { w.delete(id); return; }
    w.add(id);
    delete _liveTc[id];
    if (_syncAvailable()) svSetTimecode(id, null); else _legacyWriteTc(id, 0, true);
  });
  localStorage.setItem(WATCHED_KEY, JSON.stringify([...w]));
  saveWithSync(); skipAutoScroll = true; render();
}
function _ctxBulk(videos, on) {
  const w = getWatched();
  const ids = videos.map(v => v.id).filter(id => on ? !w.includes(id) : w.includes(id));
  if (!ids.length) return;
  const n = ids.length, s = n > 1 ? 's' : '';
  if (n > 1 && !confirm(on ? `Marquer ${n} vidéo${s} comme vue${s} ? (leur position sera effacée)` : `Marquer ${n} vidéo${s} comme non vue${s} ?`)) return;
  _ctxSetWatched(ids, on);
}
function _ctxClearTc(id) {
  if (typeof jrLog === 'function') jrLog('position', { a: 0, via: 'menu' }, id);
  delete _liveTc[id];
  if (_syncAvailable()) svSetTimecode(id, null); else _legacyWriteTc(id, 0, true);
  saveWithSync(); skipAutoScroll = true; render();
}
function _ctxFromStart(v) {
  if (currentVideo?.id === v.id && player) {
    try { player.setCurrentTime(0); player.play(); } catch (e) {}
    saveTimecode(v.id, 0);
    return;
  }
  delete _liveTc[v.id];
  if (_syncAvailable()) svSetTimecode(v.id, null); else _legacyWriteTc(v.id, 0, true);
  loadVideo(v);
}
function _ctxFirstToWatch(videos) {
  const w = getWatched();
  return videos.find(v => !w.includes(v.id)) || videos[0];
}
function _ctxPlayIn(cat, v, ch = 0) { category = cat; view = 'videos'; loadVideo(v, ch); }

// ─── Contenu des menus ───────────────────────────────────────────────────────
function _ctxVideoItems(v) {
  const isW = getWatched().includes(v.id), cur = currentVideo?.id === v.id;
  const tc = getTimecodes()[v.id];
  const list = data[creator]?.categories[category]?.videos || [];
  const idx = list.findIndex(x => x.id === v.id);
  return [
    { head: v.title },
    cur ? null : { icon: '▶', label: tc && !isW ? `Reprendre à ${formatSeconds(tc)}` : 'Lire', run: () => loadVideo(v) },
    { icon: '⏮', label: cur ? 'Recommencer depuis le début' : 'Lire depuis le début', run: () => _ctxFromStart(v) },
    '-',
    isW ? { icon: '↩', label: 'Marquer comme non vu', run: () => _ctxSetWatched([v.id], false) }
        : { icon: '✓', label: 'Marquer comme vu', run: () => _ctxSetWatched([v.id], true) },
    idx > 0 ? { icon: '✓', label: "Marquer comme vu jusqu'ici", run: () => _ctxBulk(list.slice(0, idx + 1), true) } : null,
    tc && !isW && !cur ? { icon: '🧹', label: 'Effacer la position', run: () => _ctxClearTc(v.id) } : null,
  ];
}
function _ctxResumeItems(el, sv) {
  return [
    { head: sv.item.video?.title || '' },
    { icon: '▶', label: 'Reprendre', run: () => el.click() },
    '-',
    { icon: '✕', label: 'Retirer de « Reprendre »', run: () => { deleteFromResume(sv.key); render(); } },
  ];
}
function _ctxCatItems(el, k) {
  const cat = data[creator]?.categories[k];
  if (!cat) return null;
  const r = getResume()[creator + '__' + k];
  const rv = r?.video && (cat.videos.find(v => v.id === r.video.id) || r.video);
  const first = _ctxFirstToWatch(cat.videos);
  return [
    { head: cat.title },
    { icon: '📂', label: 'Ouvrir', run: () => el.click() },
    rv ? { icon: '▶', label: `Reprendre : ${rv.title}`, run: () => _ctxPlayIn(k, rv, r.chapterIndex || 0) }
       : first ? { icon: '▶', label: `Lire : ${first.title}`, run: () => _ctxPlayIn(k, first) } : null,
    '-',
    { icon: '✓', label: 'Tout marquer comme vu', run: () => _ctxBulk(cat.videos, true) },
    { icon: '↩', label: 'Tout marquer comme non vu', run: () => _ctxBulk(cat.videos, false) },
  ];
}
function _ctxGroupItems(el, sv) {
  const first = _ctxFirstToWatch(sv.videos);
  const open = el.classList.contains('open');
  return [
    { head: sv.title },
    first ? { icon: '▶', label: `Lire : ${first.title}`, run: () => loadVideo(first) } : null,
    sv.kind === 'saga' ? { icon: open ? '▴' : '▾', label: open ? 'Replier' : 'Déplier', run: () => el.click() } : null,
    '-',
    { icon: '✓', label: 'Tout marquer comme vu', run: () => _ctxBulk(sv.videos, true) },
    { icon: '↩', label: 'Tout marquer comme non vu', run: () => _ctxBulk(sv.videos, false) },
  ];
}
function _ctxPlayerItems() {
  const q = s => _cp.root.querySelector(s), btn = s => () => q(s)?.click();
  const paused = _cp.root.classList.contains('is-paused');
  const muted = _cp.video.muted || _cp.video.volume === 0;
  const next = typeof getNextChapterOrVideo === 'function' ? getNextChapterOrVideo() : null;
  const t = currentVideo ? getLiveTimecode(currentVideo.id) : _cp.video.currentTime;
  const tTxt = formatSeconds(t) || '0:00';
  const pip = q('.cp-pip'), fs = !!(document.fullscreenElement || document.webkitFullscreenElement);
  return [
    { icon: paused ? '▶' : '⏸', label: paused ? 'Lecture' : 'Pause', run: btn('.cp-play') },
    next ? { icon: '⏭', label: next.type === 'chapter' ? 'Chapitre suivant' : 'Épisode suivant', run: btn('.cp-next') } : null,
    '-',
    { icon: muted ? '🔊' : '🔇', label: muted ? 'Remettre le son' : 'Couper le son', run: btn('.cp-mute') },
    pip && !pip.hidden ? { icon: '⧉', label: pip.classList.contains('on') ? "Quitter l'image dans l'image" : "Image dans l'image", run: btn('.cp-pip') } : null,
    { icon: '⛶', label: fs ? 'Quitter le plein écran' : 'Plein écran', run: btn('.cp-full') },
    '-',
    { icon: '🕒', label: `Copier le moment (${tTxt})`, run: () => _ctxCopy(tTxt) },
    typeof _svCurrentFile !== 'undefined' && _svCurrentFile ? { icon: '⬇️', label: "Télécharger l'épisode", run: _svDownload } : null,
  ];
}
function _ctxCopy(txt) {
  const ok = () => showToast('Moment copié : ' + txt, 'ok');
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(txt).then(ok, () => showToast('Copie impossible : ' + txt, 'error'));
  else showToast('Copie impossible : ' + txt, 'error');
}

function _ctxItemsFor(t) {
  let el;
  if ((el = t.closest('[data-video-id]')) && el._sv) return _ctxVideoItems(el._sv.v);
  if ((el = t.closest('.resume-card')) && el._sv) return _ctxResumeItems(el, el._sv);
  if ((el = t.closest('.cat-card')) && el._sv) return _ctxCatItems(el, el._sv.cat);
  if ((el = t.closest('.saga-header, .arc-header')) && el._sv) return _ctxGroupItems(el, el._sv);
  if (_cp && _ctxPtr === 'mouse' && t.closest('#videoArea') && !t.closest('.cp-menu')) return _ctxPlayerItems();
  return null;
}

// ─── Écouteurs ───────────────────────────────────────────────────────────────
document.addEventListener('contextmenu', e => {
  const t = e.target;
  if (t.closest?.('.ctx-menu')) { e.preventDefault(); return; }
  if (e.shiftKey || e.defaultPrevented || !t.closest || t.closest('input, textarea, [contenteditable="true"]')) { _ctxClose(); return; }
  const items = _ctxItemsFor(t);
  if (!items) { _ctxClose(); return; }
  e.preventDefault();
  _ctxOpen(e.clientX, e.clientY, items);
});
// Un clic / toucher à côté ferme le menu sans rien déclencher dessous (pause, autre vidéo…).
// Un clic droit à côté le rouvre à la nouvelle place.
document.addEventListener('pointerdown', e => {
  _ctxPtr = e.pointerType || 'mouse';
  if (!_ctxEl || _ctxEl.contains(e.target)) return;
  _ctxClose();
  if (e.button === 2) return;
  _ctxEat = true; setTimeout(() => { _ctxEat = false; }, 600);
  e.stopPropagation(); e.preventDefault();
}, true);
['pointerup', 'click'].forEach(type => document.addEventListener(type, e => {
  if (!_ctxEat) return;
  e.stopPropagation(); e.preventDefault();
  if (type === 'click') _ctxEat = false;
}, true));
// Clavier : Échap ferme, ↑/↓ passent d'une ligne à l'autre ; rien n'atteint le lecteur pendant ce temps.
['keydown', 'keyup'].forEach(type => window.addEventListener(type, e => {
  if (!_ctxEl) return;
  e.stopImmediatePropagation();
  if (type !== 'keydown') return;
  if (e.key === 'Escape') { e.preventDefault(); _ctxClose(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const bs = [..._ctxEl.querySelectorAll('button')];
    const i = bs.indexOf(document.activeElement);
    bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1 + (i < 0 ? 1 : 0))) % bs.length]?.focus();
  } else if (e.key === 'Tab') e.preventDefault();
}, true));
document.addEventListener('scroll', e => { if (_ctxEl && !_ctxEl.contains(e.target)) _ctxClose(); }, true);
window.addEventListener('resize', _ctxClose);
window.addEventListener('blur', _ctxClose);
document.addEventListener('fullscreenchange', _ctxClose);
document.addEventListener('webkitfullscreenchange', _ctxClose);
