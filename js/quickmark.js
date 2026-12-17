// ─── Marquage rapide des épisodes (mode développeur) ─────────────────────────
// Une barre par-dessus la vidéo : « Début de l'épisode ici » (touche E) crée le chapitre
// « Épisode N » au moment actuel (numéro deviné puis incrémenté tout seul), puis saute 20 min plus
// loin pour chercher le suivant avec l'aperçu de la barre. Chapitres LOCAUX (orange), comme
// les autres : à vérifier puis « Exporter data.json ».

const QM_JUMP = 20 * 60; // saut après chaque marque (s)
let _qmOn = false, _qmN = 1, _qmDone = [], _qmVideo = null, _qmMsgTimer = null;

function _qmTime() {
  return new Promise(res => {
    if (!player || typeof player.getCurrentTime !== 'function') return res(0);
    let ok = false; const t = setTimeout(() => { if (!ok) res(getTimecodes()[currentVideo.id] || 0); }, 800);
    player.getCurrentTime(x => { ok = true; clearTimeout(t); res(Number(x) || 0); });
  });
}
function _qmSeek(t) { try { player.setCurrentTime(Math.max(0, t)); } catch (e) {} }
function _qmDuration() { return (_cp && _cp.root.isConnected && isFinite(_cp.video.duration)) ? _cp.video.duration : Infinity; }
const _qmRe = /[ée]pisode\s+(\d+)/i;
// Prochain numéro : celui qui suit le dernier « Épisode N » placé avant ce moment, sinon le 1er épisode de la vidéo
function _qmGuess(v, t) {
  let n = null;
  for (const c of getChapters(v)) { const m = c.start <= t + 1 && _qmRe.exec(c.title || ''); if (m) n = Number(m[1]); }
  return n != null ? n + 1 : (Number(v.startEp) || 1);
}
function _qmFmt(s) { s = Math.round(s); return Math.floor(s / 3600) + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
function _qmMsg(txt) {
  const el = document.querySelector('#qmBar .qm-msg'); if (!el) return;
  el.textContent = txt; clearTimeout(_qmMsgTimer); _qmMsgTimer = setTimeout(() => { el.textContent = ''; }, 4000);
}
function _qmRender() {
  const bar = document.getElementById('qmBar'); if (!bar || !_qmVideo) return;
  const end = Number(_qmVideo.endEp) || null;
  bar.querySelector('.qm-n').textContent = 'Épisode ' + _qmN;
  bar.querySelector('.qm-n').classList.toggle('over', !!end && _qmN > end);
  bar.querySelector('[data-a="undo"]').disabled = !_qmDone.length;
}
function _qmRefresh() {
  renderDevChapters();
  if (player && currentVideo) {
    const chapters = getChapters(currentVideo), t = getTimecodes()[currentVideo.id] || 0;
    updateChapterDisplay(chapters[findCurrentChapterIndex(t, chapters)] || chapters[0], chapters);
  }
}
// Ancien chapitrage automatique au son (retiré) : on efface ses données restées sur l'appareil
try { localStorage.removeItem('sv_autochap_v1'); localStorage.removeItem('sv_autochap_all'); } catch (e) {}

async function qmOpen() {
  if (!currentVideo || !player) { alert("Lance une vidéo d'abord"); return; }
  if (_qmOn) return;
  _qmOn = true; _qmVideo = currentVideo; _qmDone = [];
  _qmN = _qmGuess(_qmVideo, await _qmTime());
  const bar = document.createElement('div');
  bar.id = 'qmBar'; bar.className = 'qm-bar';
  bar.innerHTML = `
    <span class="qm-head">⚡ Marquage</span>
    <span class="qm-num"><button type="button" data-a="minus" title="Numéro précédent">−</button><b class="qm-n"></b><button type="button" data-a="plus" title="Numéro suivant">+</button></span>
    <button type="button" class="qm-main" data-a="mark" title="Crée le chapitre ici puis saute 20 min plus loin">✔ Début de l'épisode ici <kbd>E</kbd></button>
    <span class="qm-nav">
      <button type="button" data-a="back" title="Reculer d'1 min (Maj + ←)">⏪ 1 min</button>
      <button type="button" data-a="fwd" title="Avancer d'1 min (Maj + →)">1 min ⏩</button>
      <button type="button" data-a="jump" title="Avancer de 20 min (N)">20 min ⏭ <kbd>N</kbd></button>
      <button type="button" data-a="undo" title="Annuler la dernière marque (U)">↶ <kbd>U</kbd></button>
    </span>
    <button type="button" class="qm-close" data-a="close" title="Terminer (Échap)">✕</button>
    <span class="qm-msg"></span>`;
  bar.addEventListener('click', e => { const b = e.target.closest('button[data-a]'); if (b) _qmAction(b.dataset.a); });
  (document.querySelector('.container') || document.body).appendChild(bar);
  window.addEventListener('keydown', _qmKey, true);
  _qmRender();
  _qmMsg('Place la vidéo au début d\'un épisode (aperçu au survol de la barre), puis E.');
}
function qmClose() {
  _qmOn = false; _qmVideo = null;
  document.getElementById('qmBar')?.remove();
  window.removeEventListener('keydown', _qmKey, true);
}

async function _qmAction(a) {
  if (!_qmOn) return;
  const t = await _qmTime();
  if (currentVideo !== _qmVideo) { // autre vidéo ouverte : on repart de son 1er épisode (aucune action faite)
    if (!currentVideo) { qmClose(); return; }
    _qmVideo = currentVideo; _qmDone = []; _qmN = _qmGuess(_qmVideo, t); _qmRender();
    _qmMsg('Nouvelle vidéo : on repart de l\'épisode ' + _qmN);
    return;
  }
  if (a === 'minus') { _qmN = Math.max(1, _qmN - 1); _qmRender(); }
  else if (a === 'plus') { _qmN++; _qmRender(); }
  else if (a === 'back') _qmSeek(t - 60);
  else if (a === 'fwd') _qmSeek(t + 60);
  else if (a === 'jump') _qmSeek(Math.min(t + QM_JUMP, _qmDuration() - 5));
  else if (a === 'close') qmClose();
  else if (a === 'undo') {
    const last = _qmDone.pop(); if (!last) return;
    const v = _qmVideo;
    if (devChapters[v.id]) {
      devChapters[v.id] = devChapters[v.id].filter(c => !(c.start === last.start && c.title === last.title));
      if (!devChapters[v.id].length) delete devChapters[v.id];
      saveDevChapters();
    }
    _qmN = last.n; _qmRender(); _qmRefresh(); _qmSeek(last.start);
    _qmMsg('↶ ' + last.title + ' retiré');
  }
  else if (a === 'mark') {
    const v = _qmVideo, start = Math.round(t), title = 'Épisode ' + _qmN;
    const clash = getChapters(v).find(c => Math.abs(c.start - start) <= 3 && !String(c.id || '').endsWith('_default'));
    if (clash) { _qmMsg('Il y a déjà « ' + clash.title + ' » ici'); return; }
    (devChapters[v.id] = devChapters[v.id] || []).push({ title, start });
    devChapters[v.id].sort((x, y) => x.start - y.start);
    saveDevChapters();
    _qmDone.push({ title, start, n: _qmN });
    _qmN++; _qmRender(); _qmRefresh();
    const next = Math.min(start + QM_JUMP, _qmDuration() - 5);
    if (next > start + 60) _qmSeek(next);
    _qmMsg('✔ ' + title + ' à ' + _qmFmt(start) + (next > start + 60 ? ' — saut de 20 min' : ''));
  }
}
function _qmKey(e) {
  if (!_qmOn || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target instanceof Element ? e.target : null;
  if (t && t.closest('input, textarea, select, [contenteditable="true"]')) return;
  const k = e.key.toLowerCase();
  let a = null;
  if (k === 'e') a = 'mark';
  else if (k === 'u') a = 'undo';
  else if (k === 'n') a = 'jump';
  else if (e.shiftKey && k === 'arrowleft') a = 'back';
  else if (e.shiftKey && k === 'arrowright') a = 'fwd';
  else if (k === 'escape') a = 'close';
  if (!a) return;
  e.preventDefault(); e.stopImmediatePropagation(); // le lecteur ne reçoit pas la touche (Maj+→ ne fait pas aussi +10 s)
  _qmAction(a);
}
