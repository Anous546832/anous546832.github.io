/* global syncId, data, getWatched, _escHtml, _ctxSetWatched, _stUI, _stRange, _stRangeLabel, _stPeriod, _stLoad, _stRender, _stSend, _stDur, _stN, _stFmtD, _stDay, _stIsLocal, _stCatalog, _stShort, ST_PERIODS, ST_PAUSE_MAX_S, admOn, _admCall, jrLog */

// ─── 🧹 Nettoyer un profil (réservé au propriétaire, depuis les statistiques) ─
// On MASQUE, on ne supprime jamais : la base garde tout (colonne hidden_at, table private.hidden_skips) et ne renvoie plus ce qui est
// masqué. Les statistiques sont donc propres sur tous les appareils du profil, et tout peut être remis.
//  - une ligne = une vidéo pendant une séance (coupure de plus de 30 min = autre ligne) ; le journal de ce moment est masqué avec ;
//  - un épisode « sauté » est calculé dans la page : on garde seulement la liste de ceux à ne plus montrer (stats_hidden).
// Le nettoyage du journal, ligne par ligne, est dans admin.js.

const CL_STEP = 200;       // lignes affichées à la fois
const CL_SHORT_S = 120;    // « moins de 2 min » : sans doute un essai
const _cl = { on: false, sel: new Set(), rows: new Map(), hidden: null, busy: false, msg: '', untick: false, max: CL_STEP };

const _clWho = () => _stUI.who || syncId;
function clSet(on) { // ouvre ou ferme le nettoyage (appelé aussi à l'ouverture de la page et au changement de profil)
  Object.assign(_cl, { on: !!on && admOn() && !_stIsLocal(_clWho()), hidden: null, msg: '', untick: false, max: CL_STEP });
  _cl.sel.clear();
  if (_cl.on) _clHiddenLoad();
}
async function _clHiddenLoad() {
  const who = _clWho();
  try {
    const h = await _admCall('admin_hidden', { p_profile: who });
    if (who !== _clWho() || !_cl.on) return;
    _cl.hidden = h;
  } catch (e) { console.warn('[nettoyage] liste', e); if (!_cl.on || !admOn()) return; _cl.msg = 'Impossible de lire ce qui est déjà masqué.'; }
  if (_stUI.M) _stRender();
}

// Lectures de la période : une ligne par vidéo et par séance
function _clViews(M, [a, b]) {
  const out = [];
  M.videos.forEach(V => {
    let R = null;
    V.segs.filter(s => s.s >= a && s.s < b).forEach(s => {
      if (R && s.s - R.e <= ST_PAUSE_MAX_S * 1000) { R.t = s.s; R.e = Math.max(R.e, s.e); R.w += s.w; }
      else out.push(R = { V, f: s.s, t: s.s, e: s.e, w: s.w });
    });
  });
  return out.sort((x, y) => y.f - x.f);
}
const _clHour = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const _clTitle = V => V.info ? V.info.v.title : 'Vidéo retirée du site';
const _clRow = (key, title, right, sub) => `<label class="cl-row"><input type="checkbox" data-clk="${_escHtml(key)}"${_cl.sel.has(key) ? ' checked' : ''}><span>${_escHtml(title)}<small>${_escHtml(sub)}</small></span><b>${right}</b></label>`;
const _clAll = (keys, txt) => keys.length ? `<button type="button" class="adm-link" data-cl="all" data-keys="${_escHtml(JSON.stringify(keys))}">${txt}</button>` : '';

function clRender(body, M) {
  const { per, off } = _stUI, first = M.segs.length ? M.segs[0].s : Date.now(), range = _stRange(per, off, first), r = [+range[0], +range[1]];
  const views = _clViews(M, r), skips = _stPeriod(M, per, range).skipped;
  _cl.rows = new Map();
  views.forEach(x => _cl.rows.set(`v|${x.V.id}|${x.f}`, { view: x }));
  skips.forEach(x => _cl.rows.set(`s|${x.v}|${x.u}`, { skip: x }));
  [..._cl.sel].forEach(k => { if (!_cl.rows.has(k)) _cl.sel.delete(k); }); // jamais rien de choisi qui ne soit pas à l'écran

  const tabs = `<div class="st-tabs" role="tablist">${ST_PERIODS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === per}" class="${k === per ? 'on' : ''}" data-st="per" data-val="${k}">${l}</button>`).join('')}</div>`;
  const nav = `<div class="st-nav"><button type="button" data-st="nav" data-val="-1" ${per !== 'all' && r[0] > first ? '' : 'disabled'} aria-label="Période précédente">‹</button><span>${_stRangeLabel(per, off, range)}</span><button type="button" data-st="nav" data-val="1" ${per !== 'all' && off < 0 ? '' : 'disabled'} aria-label="Période suivante">›</button></div>`;

  const list = views.slice(0, _cl.max), days = [];
  list.forEach(x => { const d = _stDay(x.f), D = days[days.length - 1]; if (D && D.d === d) D.l.push(x); else days.push({ d, l: [x] }); });
  const keyV = x => `v|${x.V.id}|${x.f}`, short = views.filter(x => x.w < CL_SHORT_S);
  const lect = views.length ? `<p class="cl-pick">${_clAll(views.map(keyV), 'Tout cocher')}${_clAll(short.map(keyV), `Cocher les moins de 2 min (${short.length})`)}</p>` + days.map(D =>
    `<div class="cl-day"><span>${_stFmtD(D.l[0].f, { weekday: 'long', day: 'numeric', month: 'long' })}</span>${D.l.length > 1 ? _clAll(D.l.map(keyV), 'Cocher ce jour') : ''}</div>` + D.l.map(x =>
      _clRow(keyV(x), _clTitle(x.V), _stDur(x.w), `${_clHour(x.f)}${_clHour(x.f) !== _clHour(x.e) ? ' → ' + _clHour(x.e) : ''} · ${x.V.info ? x.V.info.title : x.V.c.split('/')[1] || ''}`)).join('')).join('')
    + (views.length > list.length ? `<button type="button" class="btn btn-ghost st-more" data-cl="more">Voir la suite (${views.length - list.length})</button>` : '') : '';
  const saut = skips.length ? `<p class="cl-pick">${_clAll(skips.map(x => `s|${x.v}|${x.u}`), 'Tout cocher')}</p>` + skips.map(x =>
    _clRow(`s|${x.v}|${x.u}`, x.txt, '<span class="st-badge skip">⏭ Sauté</span>', `${x.sub} · le ${_stFmtD(x.t, { day: 'numeric', month: 'long' })}`)).join('') : '';

  body.innerHTML = `<div class="cl-head"><b>🧹 Nettoyage</b><button type="button" class="btn btn-ghost" data-cl="quit">Terminé</button></div>
    <p class="st-note">Coche ce qui ne doit plus compter. C'est masqué dans les statistiques et le journal, jamais supprimé : tu peux tout remettre en bas de cette page.</p>
    ${tabs}${nav}
    ${lect ? `<section class="st-sec"><h4>Lectures</h4><p class="st-note">Masquer une lecture enlève aussi les épisodes qu'elle avait fait passer en « sauté ».</p>${lect}</section>` : '<div class="st-empty">Aucune lecture sur cette période.</div>'}
    ${saut ? `<section class="st-sec"><h4>Sautés</h4>${saut}</section>` : ''}
    ${_clHiddenHtml()}
    <div class="cl-bar" role="status"></div>`;
  _clBar();
}

// Ce qui est déjà masqué, regroupé par nettoyage
function _clHiddenHtml() {
  const H = _cl.hidden; if (!H) return '';
  const cat = _stCatalog(), by = new Map(), name = id => cat.has(id) ? cat.get(id).v.title : 'Vidéo retirée du site';
  const get = at => by.get(at) || by.set(at, { rows: [], ev: 0 }).get(at);
  const row = (at, v, u, txt, sub) => `<div class="st-ep"><span>${_escHtml(txt)}</span><button type="button" class="adm-link" data-cl="show" data-at="${_escHtml(at)}" data-v="${_escHtml(v)}"${u == null ? '' : ` data-u="${_escHtml(u)}"`}>Remettre</button><small>${_escHtml(sub)}</small></div>`;
  H.views.forEach(([at, v, s, e, w]) => get(at).rows.push(row(at, v, null, name(v), `${_stDur(w)} · le ${_stFmtD(s * 1000, { day: 'numeric', month: 'long' })}${_stDay(s * 1000) === _stDay(e * 1000) ? ' à ' + _clHour(s * 1000) : ' au ' + _stFmtD(e * 1000, { day: 'numeric', month: 'long' })}`)));
  H.skips.forEach(([at, v, u]) => get(at).rows.push(row(at, v, u, u || name(v), 'sauté' + (u ? ' · ' + name(v) : ''))));
  H.events.forEach(([at, n]) => { get(at).ev = n; });
  if (!by.size) return '';
  const html = [...by].sort((x, y) => Date.parse(y[0]) - Date.parse(x[0])).map(([at, B]) =>
    `<div class="cl-day"><span>Masqué le ${_stFmtD(at, { day: 'numeric', month: 'long' })} à ${_clHour(at)}${B.ev ? ` · ${_stN(B.ev, 'ligne')} du journal` : ''}</span><button type="button" class="adm-link" data-cl="show" data-at="${_escHtml(at)}">Tout remettre</button></div>${B.rows.join('')}`).join('');
  return `<section class="st-sec"><h4>Déjà masqué</h4>${html}</section>`;
}

function _clBar() { // barre du bas : seule partie redessinée quand on coche
  const bar = document.querySelector('#statsOverlay .cl-bar'); if (!bar) return;
  const n = _cl.sel.size, seen = _stUI.who ? [] : _clTicked();
  bar.classList.toggle('on', n > 0 || !!_cl.msg);
  bar.innerHTML = `${_cl.msg ? `<span class="cl-msg">${_escHtml(_cl.msg)}</span>` : ''}${n ? `${seen.length ? `<label><input type="checkbox" id="clUntick"${_cl.untick ? ' checked' : ''}> Remettre aussi en « non vu » dans la liste (${seen.length})</label>` : ''}
    <button type="button" class="btn btn-ghost" data-cl="none"${_cl.busy ? ' disabled' : ''}>Tout décocher</button><button type="button" class="btn btn-primary" data-cl="hide"${_cl.busy ? ' disabled' : ''}>Masquer (${n})</button>` : ''}`;
}
// Vidéos choisies qui portent la coche « vu » (mon profil seulement : on ne touche pas à la progression des autres)
function _clTicked() {
  const w = new Set(getWatched());
  return [...new Set([..._cl.sel].map(k => _cl.rows.get(k)).filter(x => x && (x.view || !x.skip.u)).map(x => x.view ? x.view.V.id : x.skip.v))].filter(id => w.has(id));
}

async function _clRun(fn, args, done, fail) {
  if (_cl.busy) return null;
  const who = _clWho();
  _cl.busy = true; _cl.msg = 'Un instant…'; _clBar();
  let r = null;
  try {
    if (!_stUI.who) await _stSend(); // ce qui attend encore sur cet appareil doit être dans la base
    r = await _admCall(fn, { p_profile: who, ...args });
  } catch (e) { console.warn('[nettoyage]', e); }
  _cl.busy = false;
  if (!admOn()) { _cl.on = false; _stRender(); return null; } // accès expiré
  if (who !== _clWho() || !_cl.on) return r;
  _cl.msg = r == null ? fail : done(r);
  if (r == null) { _clBar(); return null; }
  _cl.sel.clear();
  if (typeof jrLog === 'function') jrLog('admin', { etat: fn === 'admin_hide' ? 'masque' : 'remis', p: _stShort(who) });
  await _stLoad();
  _clHiddenLoad();
  return r;
}
async function _clHide() {
  const rows = [..._cl.sel].map(k => _cl.rows.get(k)).filter(Boolean), ticked = _cl.untick && !_stUI.who ? _clTicked() : [];
  if (!rows.length) return;
  const r = await _clRun('admin_hide', {
    p_views: rows.filter(x => x.view).map(({ view: x }) => ({ v: x.V.id, f: Math.round(x.f / 1000), t: Math.round(x.t / 1000), e: Math.round(x.e / 1000) })),
    p_skips: rows.filter(x => x.skip).map(({ skip: x }) => ({ v: x.v, u: x.u, t: Math.round(x.t / 1000) })), p_events: []
  }, () => 'C\'est masqué.' + (ticked.length ? ` ${_stN(ticked.length, 'vidéo remise', 'vidéos remises')} en « non vu ».` : ''), 'Rien n\'a été masqué. Vérifie ta connexion.');
  if (!r || !ticked.length) return;
  _ctxSetWatched(ticked, false); // même chemin que le clic droit → « Marquer comme non vu »
  _cl.untick = false;
  _stLoad();
}

document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('#statsOverlay [data-cl]'); if (!b || b.disabled) return;
  const act = b.dataset.cl;
  if (act === 'open') { clSet(!_cl.on); if (_stUI.M) _stRender(); return; }
  if (act === 'quit') { clSet(false); return _stRender(); }
  if (act === 'more') { _cl.max += CL_STEP; return _stRender(); }
  if (act === 'hide') return _clHide();
  if (act === 'show') {
    const it = { at: b.dataset.at };
    if (b.dataset.v !== undefined) it.v = b.dataset.v;
    if (b.dataset.u !== undefined) it.u = b.dataset.u;
    return _clRun('admin_show', { p_items: [it], p_events: [] }, () => 'C\'est remis.', 'Rien n\'a été remis. Vérifie ta connexion.');
  }
  if (_cl.busy) return;
  _cl.msg = '';
  if (act === 'none') _cl.sel.clear();
  if (act === 'all') { // déjà tout coché : on décoche
    const keys = JSON.parse(b.dataset.keys), full = keys.every(k => _cl.sel.has(k));
    keys.forEach(k => { if (full) _cl.sel.delete(k); else _cl.sel.add(k); });
  }
  document.querySelectorAll('#statsOverlay [data-clk]').forEach(c => { c.checked = _cl.sel.has(c.dataset.clk); });
  _clBar();
});
document.addEventListener('change', e => {
  const c = e.target;
  if (c.id === 'clUntick') { _cl.untick = c.checked; return; }
  if (!c.dataset || c.dataset.clk === undefined) return;
  if (_cl.busy) { c.checked = !c.checked; return; }
  if (c.checked) _cl.sel.add(c.dataset.clk); else _cl.sel.delete(c.dataset.clk);
  _cl.msg = '';
  _clBar();
});
