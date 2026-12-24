/* global SV_VERSION, syncId, _stRpc, _stShort, _stName, _stAgo, _stDur, _stN, _stCatalog, _stUI, _escHtml, formatSeconds, openStats, closeDevPanel, closeSettings, jrLog, svViewEnter */

// ─── Menu admin (réservé au propriétaire) ────────────────────────────────────
// Le code secret n'est écrit nulle part ici : il est vérifié par Supabase (fonction admin_login), qui donne en
// échange un jeton propre à cet appareil. Les fonctions admin_* de la base refusent tout sans ce jeton.
//  - Ce qui est vraiment protégé : journal, liste des profils, copie (vérifié par la base).
//  - Pas de suppression ici : le propriétaire la demande à Claude, qui la fait en SQL. On peut seulement masquer (et remettre) :
//    lectures et sauts dans clean.js, lignes du journal ici (_adm.pick).
//  - Rien ne doit trahir ce menu tant que l'appareil n'est pas connecté : entrée du menu ☰ cachée, raccourci inactif,
//    entrée par un geste discret (_admTaps), fenêtre du code sans le mot « admin ».
//  - Ce qui est seulement caché aux autres (classe .adm-only) : mode développeur, choix du profil dans les statistiques.
// Tout ce qui vient de la base a pu être écrit par n'importe qui : toujours passer par _escHtml.

const ADM_KEY = 'sv_admin_v1';               // jeton de cet appareil (jamais le code)
const ADM_FREE = 500 * 1024 * 1024;          // base de données gratuite de Supabase
const ADM_STEP = 150;                        // évènements affichés à la fois
const _adm = { tab: 'profils', o: null, cat: null, msg: '', busy: false, pid: null, day: 0, grp: 'lecture', ev: null, max: ADM_STEP, req: 0,
  pick: '', sel: new Set() }; // pick : '' = lecture du journal, 'hide' = choisir des lignes à masquer, 'show' = voir les lignes masquées

function _admTok() { try { return localStorage.getItem(ADM_KEY) || ''; } catch (e) { return ''; } }
const admOn = () => !!_admTok();
function _admSet(tok) {
  try { if (tok) localStorage.setItem(ADM_KEY, tok); else localStorage.removeItem(ADM_KEY); } catch (e) {}
  document.body.classList.toggle('is-admin', admOn());
  if (!tok) { Object.assign(_adm, { o: null, ev: null, pid: null, tab: 'profils' }); closeDevPanel(); }
}
_admSet(_admTok());

async function _admCall(fn, args) {
  const r = await _stRpc(fn, { p_token: _admTok(), ...args });
  if (r.ok) return r.status === 204 ? null : r.json();
  const e = await r.json().catch(() => ({}));
  if (e.code === 'PT403') { _admSet(''); _adm.msg = 'Accès expiré : remets le code.'; _admRender(); }
  throw new Error(e.code || 'HTTP ' + r.status);
}
const admOverview = () => _admCall('admin_overview');

/* ═══ Fenêtre ════════════════════════════════════════════════════════════════ */

function openAdmin() {
  let o = document.getElementById('adminOverlay');
  if (!o) {
    o = document.createElement('div');
    o.id = 'adminOverlay'; o.className = 'watch-overlay';
    o.innerHTML = `<div class="watch-modal st-modal" role="dialog">
      <div class="st-top"><h3></h3><button type="button" class="st-x" data-adm="close" aria-label="Fermer">✕</button></div><div class="adm-body"></div></div>`;
    document.body.appendChild(o);
    o.addEventListener('click', _admClick);
    o.addEventListener('submit', e => { e.preventDefault(); _admLogin(document.getElementById('admCode').value); });
    o.addEventListener('keydown', e => { if ((e.target.id === 'admCode' && e.key === 'Enter') || (e.target.type === 'checkbox' && e.key === ' ')) e.stopPropagation(); }); // sinon le lecteur reprend le clavier avant l'envoi
    o.addEventListener('change', e => {
      const k = e.target.dataset.admk;
      if (k) { if (e.target.checked) _adm.sel.add(k); else _adm.sel.delete(k); _admBar(); }
      if (e.target.id === 'admWho') _admJournal(_adm.o.profiles[e.target.value].id); });
  }
  o.classList.add('active');
  Object.assign(_adm, { msg: '', cat: null });
  _admRender();
  if (admOn()) _admLoad(); else document.getElementById('admCode').focus();
}
// Geste discret : 5 appuis rapides sur le titre de la fenêtre Réglages (souris ou doigt)
let _admTaps = [];
document.querySelector('#settingsOverlay h3').addEventListener('click', () => {
  const now = Date.now();
  _admTaps = _admTaps.filter(t => now - t < 3000).concat(now);
  if (_admTaps.length < 5) return;
  _admTaps = [];
  closeSettings(); openAdmin();
});
// Seule la croix ferme : la fenêtre change souvent de taille, un clic à côté ou Échap la fermait par erreur
function closeAdmin() { document.getElementById('adminOverlay')?.classList.remove('active'); }

async function _admLogin(code) {
  if (_adm.busy) return;
  if (!code.trim()) { _adm.msg = 'Écris ton code.'; return _admRender(); }
  _adm.busy = true; _adm.msg = 'Vérification…'; _admRender();
  let r = null;
  try { const x = await _stRpc('admin_login', { p_code: code }); r = x.ok ? await x.json() : null; } catch (e) {}
  _adm.busy = false;
  _adm.msg = !r ? 'Impossible de vérifier le code. Vérifie ta connexion.' : r.ok ? ''
    : r.why === 'vide' ? 'Aucun code défini.'
    : r.why === 'attente' ? `Trop d'erreurs. Réessaie dans ${r.min} min.` : 'Code incorrect.';
  if (typeof jrLog === 'function') jrLog('admin', { etat: r && r.ok ? 'connecte' : 'refus', why: r && r.why });
  if (r && r.ok) { _admSet(r.token); _admRender(); return _admLoad(); }
  _admRender();
  document.getElementById('admCode').focus();
}

async function _admLoad() {
  try { _adm.o = await admOverview(); _adm.msg = ''; }
  catch (e) { console.warn('[admin]', e); if (admOn()) _adm.msg = 'Impossible de charger. Vérifie ta connexion.'; }
  _admRender();
  if (_adm.o && _adm.tab === 'journal') _admJournal(_adm.pid);
}

const _admWho = p => [p.id === syncId ? 'Moi' : '', _stName(p.id)].filter(Boolean).join(' · ');
const _admMo = b => b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' Ko' : (b / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: b < 1e8 ? 1 : 0 }) + ' Mo';
const _admNb = n => Number(n || 0).toLocaleString('fr-FR');

function _admRender() {
  const box = document.querySelector('#adminOverlay .adm-body'); if (!box) return;
  const title = admOn() ? '🔑 Admin' : 'Code';
  document.querySelector('#adminOverlay h3').textContent = title;
  document.querySelector('#adminOverlay .st-modal').setAttribute('aria-label', title);
  const msg = _adm.msg ? `<p class="adm-msg" role="status">${_escHtml(_adm.msg)}</p>` : '';
  if (!admOn()) {
    box.innerHTML = `<form class="adm-login"><div class="st-form"><input id="admCode" type="password" autocomplete="current-password" aria-label="Code" placeholder="Code"${_adm.busy ? ' disabled' : ''}>
      <button type="submit" class="btn btn-primary"${_adm.busy ? ' disabled' : ''}>OK</button></div>${msg}</form>`;
    return;
  }
  const tab = (id, txt) => `<button type="button" data-adm="tab" data-val="${id}" class="${_adm.tab === id ? 'on' : ''}" aria-pressed="${_adm.tab === id}">${txt}</button>`;
  box.innerHTML = `<div class="st-tabs">${tab('profils', 'Profils')}${tab('journal', 'Journal')}${tab('place', 'Place utilisée')}</div>${msg}
    <div class="adm-page">${!_adm.o ? (msg ? '<div class="st-empty"><button type="button" class="btn btn-ghost" data-adm="reload">Réessayer</button></div>' : '<div class="st-empty">Chargement…</div>')
      : _adm.tab === 'journal' ? _admJournalHtml() : _adm.tab === 'place' ? _admPlaceHtml() : _admProfilesHtml()}</div>
    <p class="st-note st-foot">${_adm.o ? _stN(_adm.o.sessions, 'appareil connecté', 'appareils connectés') + ' à ce menu. ' : ''}Changer le code se fait dans Supabase et déconnecte tous les appareils.
      <button type="button" class="adm-link" data-adm="logout">Déconnecter cet appareil</button></p>`;
  _admBar();
}

/* ═══ Profils ════════════════════════════════════════════════════════════════ */

function _admUa(ua, kind) {
  ua = String(ua || '');
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  const nav = /Edg/.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return [os, nav].filter(Boolean).join(' · ') || { pc: 'Ordinateur', mobile: 'Téléphone', tv: 'TV' }[kind] || 'Appareil inconnu';
}
const _admIcon = ua => /iPhone|Android|Téléphone/.test(ua) ? '📱' : /^TV/.test(ua) ? '📺' : '💻';

function _admProfilesHtml() {
  return _adm.o.profiles.map((p, i) => {
    const who = _admWho(p), btn = (act, txt) => `<button type="button" class="btn btn-ghost" data-adm="${act}" data-i="${i}">${txt}</button>`;
    const devs = p.dev.map(d => {
      const n = _admUa(d.ua, d.k), fresh = d.ver === SV_VERSION;
      return `<li>${_admIcon(n)} ${_escHtml(n)}${d.app ? ' (appli)' : ''}<small>${d.ver ? `v${_escHtml(d.ver)}${fresh ? ' ✓ à jour' : ' · à recharger'} · ` : ''}${_escHtml(_stAgo(d.t))}</small></li>`;
    }).join('');
    return `<section class="adm-card"><div class="adm-head"><b>${_escHtml(who || _stShort(p.id))}</b>${who ? `<span>${_escHtml(_stShort(p.id))}</span>` : ''}</div>
      <p class="adm-facts">Dernière activité : ${_escHtml(_stAgo(p.t) || 'inconnue')}<br>${_stN(p.vus, 'vidéo vue', 'vidéos vues')} · ${_stDur(p.w)} de visionnage mesuré · ${_admNb(p.ev)} ${p.ev > 1 ? 'évènements' : 'évènement'} au journal</p>
      <ul class="adm-dev">${devs || "<li><small>Aucun appareil n'a encore ouvert le site avec le journal : il faut le recharger dessus.</small></li>"}</ul>
      <div class="adm-acts">${btn('stats', '📊 Statistiques')}${btn('journal', '📖 Journal')}${btn('clean', '🧹 Nettoyer')}${btn('copy', '💾 Copie')}${p.id === syncId ? '' : btn('view', '👁️ Voir son site')}</div></section>`;
  }).join('') || '<div class="st-empty">Aucun profil.</div>';
}
// Copie sur l'appareil : tout ce que la base contient (« complet »), et de quoi rouvrir le profil avec 📥 dans les statistiques
async function _admCopy(p) {
  _adm.msg = 'Préparation de la copie…'; _admRender();
  try {
    const [all, seg] = await Promise.all([_admCall('admin_export', { p_profile: p.id }), _stRpc('stats_get', { p_profile: p.id }).then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)))]);
    if (!all.progress && !all.watch_segments.length && !all.watch_events.length && !all.progress_history.length) throw new Error('vide');
    const file = { type: 'streamvault-stats', id: p.id, name: _stName(p.id) || _stShort(p.id), simulation: false, source: [_stShort(p.id)], date: new Date().toISOString(),
      progress: all.progress ? all.progress.data : null, segments: seg, complet: all };
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' })), d = new Date();
    a.href = url; a.download = `streamvault-${p.id.replace(/[^\w-]/g, '').slice(-6)}-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    _adm.msg = `Copie enregistrée dans tes téléchargements : ${a.download}`;
    if (typeof jrLog === 'function') jrLog('admin', { etat: 'copie', p: _stShort(p.id) });
  } catch (e) { console.warn('[admin] copie', e); if (admOn()) _adm.msg = "La copie n'a pas pu être faite. Rien n'a été modifié."; }
  _admRender();
}

/* ═══ Journal ════════════════════════════════════════════════════════════════ */

const _admPos = s => s == null || isNaN(s) ? '' : formatSeconds(Number(s)) || '00:00';
function _admVia(v) { // geste à l'origine de l'action, en clair
  v = String(v || '').replace(/^touche Arrow(\w+)/, (m, k) => 'touche ' + ({ Left: '←', Right: '→', Up: '↑', Down: '↓' }[k] || k));
  return !v ? '' : v === 'auto' ? 'automatique' : /^souris/.test(v) ? 'à la souris' : /^doigt/.test(v) ? 'au doigt' : /^stylet/.test(v) ? 'au stylet' : v === 'veille' ? 'minuteur de veille' : v === 'ensemble' ? "par l'hôte (à plusieurs)" : v;
}
const _admWords = s => String(s || '').split(' ').filter(Boolean).length;
// type → [groupe, icône, nom (texte ou d → texte), d → détails]
const ADM_EV = new Map(Object.entries({
  site: ['app', '🌐', 'Site ouvert', d => [_admUa(d.ua), d.appli && 'appli', d.ver && 'v' + d.ver]],
  quitte: ['app', '🚪', 'Site quitté', d => [d.s && 'après ' + _stDur(d.s)]],
  cache: ['app', '🙈', 'Onglet caché ou écran verrouillé'],
  visible: ['app', '👀', 'De retour sur la page'],
  retour: ['app', '↩️', 'Page rouverte avec « précédent »'],
  gel: ['app', '💤', 'Onglet endormi par le navigateur'],
  degel: ['app', '💤', 'Onglet réveillé'],
  fenetre: ['app', '🪟', 'Fenêtre redimensionnée', d => [d.fen]],
  maj: ['app', '🔔', 'Nouvelle version proposée', d => [d.ver && 'v' + d.ver]],
  profil: ['app', '🔗', 'Appareil lié à un autre profil', d => [d.de && d.de + ' → ' + d.vers]],
  ailleurs: ['app', '🔄', 'Changé depuis un autre appareil', d => [d.vu && _stN(_admWords(d.vu), 'vue ajoutée', 'vues ajoutées'), d.pasvu && _stN(_admWords(d.pasvu), 'vue retirée', 'vues retirées'), d.pos && _stN(_admWords(d.pos), 'position changée', 'positions changées')]],
  admin: ['app', '🔑', 'Menu admin', d => [d.etat, d.p]],
  message: ['app', '💬', 'Message affiché', d => [d.m]],
  chapitres: ['app', '📑', "Chapitres de l'appareil", d => [_stN(Number(d.nb) || 0, 'chapitre')]],
  ouvre: ['lecture', '📂', 'Vidéo ouverte', d => [d.reprise ? 'reprise à ' + _admPos(d.reprise) : 'depuis le début', d.deja && 'déjà vue', _admVia(d.via)]],
  demarre: ['lecture', '▶️', 'Lecture démarrée', d => [d.ms && `après ${(d.ms / 1000).toFixed(1).replace('.', ',')} s`, d.tv && 'sur la TV']],
  lit: ['lecture', '▶️', 'Lecture', d => [_admVia(d.via), d.tv && 'sur la TV']],
  pause: ['lecture', '⏸️', 'Pause', d => [_admVia(d.via), d.cache && 'page cachée', d.tv && 'sur la TV']],
  saut: ['lecture', d => Number(d.a) < Number(d.de) ? '⏪' : '⏩', d => Number(d.a) < Number(d.de) ? 'Retour en arrière' : 'Saut en avant', d => [_admPos(d.de) + ' → ' + _admPos(d.a), _admVia(d.via)]],
  fin: ['lecture', '🏁', 'Fin de la vidéo'],
  ferme: ['lecture', '⏹️', 'Vidéo fermée', d => [d.why, d.s && 'restée ouverte ' + _stDur(d.s), !d.lue && 'jamais lancée', d.coupures && _stN(d.coupures, 'coupure')]],
  chapitre: ['lecture', '📑', 'Chapitre atteint', d => [d.ti, d.via === 'saut' && 'par un saut']],
  vitesse: ['lecture', '⏱️', 'Vitesse', d => [d.a && String(d.a).replace('.', ',') + '×', _admVia(d.via)]],
  qualite: ['lecture', '🎞️', 'Qualité changée', d => [d.de + 'p → ' + d.a + 'p', d.ms && `en ${(d.ms / 1000).toFixed(1).replace('.', ',')} s`]],
  vu: ['lecture', '✅', 'Marquée vue', d => [d.via === 'suivant' ? 'en passant à la suite' : _admVia(d.via)]],
  'pas vu': ['lecture', '⬜', 'Marquée pas vue', d => [_admVia(d.via)]],
  position: ['lecture', '📍', 'Position changée à la main', d => [_admPos(d.a || 0)]],
  tv: ['lecture', '📺', d => d.on ? 'Envoyée sur un appareil' : 'Retour sur cet écran', d => [d.app]],
  ensemble: ['lecture', '👥', d => d.on ? 'Session à plusieurs' : 'Fin de la session à plusieurs', d => [d.hote && 'hôte']],
  attente: ['pb', '⏳', 'Chargement', d => [d.s && String(d.s).replace('.', ',') + ' s', d.saut && 'après un saut']],
  erreur: ['pb', '⚠️', 'Erreur de la vidéo', d => [d.m || (d.code && 'code ' + d.code)]],
  repli: ['pb', '🛟', 'Lecteur de secours utilisé', d => [d.m]],
  bug: ['pb', '🐞', 'Erreur du site', d => [d.m, d.f && d.f + (d.l ? ':' + d.l : '')]],
  synchro: ['pb', '🔄', d => d.panne ? 'Synchro en panne' : 'Synchro rétablie'],
  reseau: ['pb', '📶', d => d.on ? 'Connexion revenue' : 'Connexion perdue'],
  pret: ['', '⏳', 'Vidéo chargée', d => [d.ms && `en ${(d.ms / 1000).toFixed(1).replace('.', ',')} s`, d.h && d.h + 'p']],
  image: ['', '🖼️', "Qualité d'image", d => [d.h && d.h + 'p']],
  son: ['', '🔊', 'Volume', d => [d.muet ? 'muet' : Math.round((Number(d.vol) || 0) * 100) + ' %', _admVia(d.via)]],
  'plein ecran': ['', '⛶', d => d.on ? 'Plein écran' : 'Fin du plein écran', d => [_admVia(d.via)]],
  pip: ['', '🖼️', d => d.on ? "Image dans l'image" : "Fin de l'image dans l'image"],
  clic: ['', '👆', 'Clic', d => [d.l || d.b]],
  menu: ['', '👆', 'Clic droit', d => [d.b]],
  choix: ['', '👆', 'Choix', d => [d.b]],
  navigue: ['', '🧭', 'Liste', d => [d.c || d.vue]],
  liste: ['', '📋', 'Panneau de gauche', d => [d.etat]],
  suite: ['', '⏭️', 'Encart « épisode suivant »', d => [d.etat]],
  apercu: ['', '🔎', 'Aperçu sur la barre', d => [_admPos(d.de) + ' → ' + _admPos(d.a)]],
  reglages: ['', '⚙️', 'Réglage du lecteur changé'],
  beta: ['', '🧪', 'Bêta changée'],
}));
const ADM_GROUPS = [['lecture', 'Lecture'], ['pb', 'Problèmes'], ['app', 'Appareil'], ['tout', 'Tout']];

const _admDay = t => { const d = new Date(t); return +new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
const _admNext = t => { const d = new Date(t); return +new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); };

// Ouvre le journal d'un profil, sur son dernier jour actif
function _admJournal(id) {
  const list = _adm.o.profiles, p = list.find(x => x.id === id) || list.find(x => x.ev) || list[0];
  _adm.tab = 'journal'; _adm.ev = null; _adm.max = ADM_STEP; _adm.msg = ''; _adm.pick = '';
  if (!p) return _admRender();
  _adm.pid = p.id; _adm.day = _admDay(p.evt || Date.now());
  _admRender();
  if (p.ev) _admDayLoad();
}
async function _admDayLoad(day = _adm.day) {
  const req = ++_adm.req;
  _adm.day = day; _adm.max = ADM_STEP; _adm.ev = null; _adm.sel.clear(); _admRender();
  try {
    const ev = await _admCall('admin_events', { p_profile: _adm.pid, p_from: day, p_to: _admNext(day) });
    if (req !== _adm.req) return;
    _adm.ev = ev; _adm.msg = '';
  } catch (e) { console.warn('[admin] journal', e); if (req !== _adm.req || !admOn()) return; _adm.msg = 'Impossible de charger ce jour. Vérifie ta connexion.'; }
  _admRender();
}

// Lignes du jour pour le filtre choisi : les masquées (r[8]) sont à part
const _admRows = () => _adm.ev.rows.filter(r => (_adm.grp === 'tout' || (ADM_EV.get(r[1]) || [''])[0] === _adm.grp) && !!r[8] === (_adm.pick === 'show'));
const _admKey = r => r[6] + '|' + r[7];
function _admBar() {
  const bar = document.querySelector('#adminOverlay .cl-bar'), n = _adm.sel.size; if (!bar) return;
  bar.classList.toggle('on', n > 0);
  bar.innerHTML = n ? `<button type="button" class="btn btn-ghost" data-adm="none">Tout décocher</button><button type="button" class="btn btn-primary" data-adm="mask"${_adm.busy ? ' disabled' : ''}>${_adm.pick === 'show' ? 'Remettre' : 'Masquer'} (${_admNb(n)})</button>` : '';
}
async function _admMask() {
  if (_adm.busy || !_adm.sel.size) return;
  const ev = _adm.ev, pid = _adm.pid, off = _adm.pick === 'show' ? 0 : 1, rows = ev.rows.filter(r => _adm.sel.has(_admKey(r))), p_events = rows.map(r => ({ n: r[6], i: r[7] }));
  _adm.busy = true; _admBar();
  try {
    await (off ? _admCall('admin_hide', { p_profile: pid, p_views: [], p_skips: [], p_events }) : _admCall('admin_show', { p_profile: pid, p_items: [], p_events }));
    rows.forEach(r => { r[8] = off; });
    if (ev === _adm.ev) { _adm.sel.clear(); _adm.msg = `${_stN(rows.length, 'ligne')} ${off ? 'masquée' : 'remise'}${rows.length > 1 ? 's' : ''}.`; }
    if (typeof jrLog === 'function') jrLog('admin', { etat: off ? 'masque' : 'remis', p: _stShort(pid) });
  } catch (e) { console.warn('[admin] masquer', e); if (admOn()) _adm.msg = "Rien n'a été changé. Vérifie ta connexion."; }
  _adm.busy = false;
  _admRender();
}

function _admJournalHtml() {
  const ps = _adm.o.profiles, p = ps.find(x => x.id === _adm.pid), ev = _adm.ev;
  if (!p) return '<div class="st-empty">Aucun profil.</div>';
  const pick = `<div class="st-who"><label for="admWho">Profil</label><select id="admWho">${ps.map((x, i) => `<option value="${i}"${x === p ? ' selected' : ''}>${_escHtml([_admWho(x), _stShort(x.id), x.ev ? '' : 'journal vide'].filter(Boolean).join(' · '))}</option>`).join('')}</select></div>`;
  if (!p.ev) return pick + "<div class=\"st-empty\">Rien au journal pour ce profil.<br><small>Il se remplira dès que ses appareils auront rechargé le site.</small></div>";
  const nav = `<div class="st-nav"><button type="button" data-adm="day" data-val="prev" aria-label="Jour précédent"${ev && ev.prev ? '' : ' disabled'}>‹</button><span>${new Date(_adm.day).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span><button type="button" data-adm="day" data-val="next" aria-label="Jour suivant"${ev && ev.next ? '' : ' disabled'}>›</button></div>`;
  const tabs = `<div class="st-tabs">${ADM_GROUPS.map(([k, t]) => `<button type="button" data-adm="grp" data-val="${k}" class="${_adm.grp === k ? 'on' : ''}" aria-pressed="${_adm.grp === k}">${t}</button>`).join('')}</div>`;
  if (!ev) return pick + nav + tabs + (_adm.msg ? '' : '<div class="st-empty">Chargement…</div>');
  const rows = _admRows(), pk = _adm.pick, hid = ev.rows.filter(r => r[8]).length, link = (act, txt, val = '') => `<button type="button" class="adm-link" data-adm="${act}" data-val="${val}">${txt}</button>`;
  const tools = `<p class="cl-pick">${pk ? link('pick', '← Retour au journal') + (rows.length ? link('all', 'Tout cocher') : '') : link('pick', '🧹 Masquer des lignes', 'hide') + (hid ? link('pick', `Voir les lignes masquées (${_admNb(hid)})`, 'show') : '')}</p>`;
  const devs = new Map(p.dev.map(d => [d.id, _admUa(d.ua, d.k)]));
  _adm.cat = _adm.cat || _stCatalog();
  return pick + nav + tabs + `<p class="st-note adm-count">${rows.length ? _admNb(rows.length) + (rows.length > 1 ? ' évènements' : ' évènement') + ', du plus récent au plus ancien. ' + (pk ? 'Coche les lignes à ' + (pk === 'show' ? 'remettre.' : 'masquer.') : 'Touche une ligne pour tout voir.') : pk === 'show' ? 'Aucune ligne masquée de ce type ce jour-là.' : 'Rien de ce type ce jour-là.'}${ev.n > ev.rows.length ? ` Seuls les ${_admNb(ev.rows.length)} derniers de la journée sont chargés.` : ''}</p>` + tools
    + rows.slice(0, _adm.max).map(r => _admEvHtml(r, devs)).join('')
    + (rows.length > _adm.max ? `<button type="button" class="btn btn-ghost st-more" data-adm="more">Afficher la suite (${_admNb(rows.length - _adm.max)})</button>` : '') + (pk ? '<div class="cl-bar"></div>' : '');
}
function _admEvHtml(r, devs) {
  let [t, type, vid, pos, d, dev, page] = r;
  d = d && typeof d === 'object' ? d : {};
  const E = ADM_EV.get(type) || ['', '•', String(type)], C = vid && _adm.cat.get(vid);
  let name = String(type), ico = '•', det = [];
  try { ico = typeof E[1] === 'function' ? E[1](d) : E[1]; name = typeof E[2] === 'function' ? E[2](d) : E[2]; det = E[3] ? E[3](d).filter(Boolean) : []; } catch (e) {} // donnée inattendue : la ligne reste lisible
  const sub = [vid && (C ? C.title + ' · ' + C.v.title : 'Vidéo retirée (' + vid + ')'), vid && pos != null && 'à ' + _admPos(pos), devs.size > 1 && (devs.get(dev) || 'Autre appareil'), d.qm && 'marquage rapide'].filter(Boolean);
  const raw = [...Object.entries(d).map(([k, v]) => k + ' : ' + (typeof v === 'object' ? JSON.stringify(v) : v)), vid && 'vidéo : ' + vid, pos != null && 'position : ' + pos + ' s', 'appareil : ' + (dev || '?'), 'ouverture du site : ' + page].filter(Boolean).join('\n');
  const line = `<time>${new Date(t).toLocaleTimeString('fr-FR')}</time><i aria-hidden="true">${ico}</i><span><b>${_escHtml(name)}</b>${det.length ? ' ' + _escHtml(det.join(' · ')) : ''}${sub.length ? `<small>${_escHtml(sub.join(' · '))}</small>` : ''}</span>`;
  if (_adm.pick) return `<label class="adm-ev adm-pick"><input type="checkbox" data-admk="${_escHtml(_admKey(r))}"${_adm.sel.has(_admKey(r)) ? ' checked' : ''}>${line}</label>`;
  return `<details class="adm-ev"><summary>${line}</summary><pre>${_escHtml(raw)}</pre></details>`;
}

/* ═══ Place utilisée ═════════════════════════════════════════════════════════ */

function _admPlaceHtml() {
  const o = _adm.o, T = o.tables, part = o.base / ADM_FREE, days = (Date.now() / 1000 - o.since) / 86400;
  const month = o.b30 / Math.min(30, Math.max(1, days)) * 30, years = (ADM_FREE - o.base) / month / 12;
  const rows = [['watch_events', 'Journal complet', 'évènement'], ['watch_segments', 'Passages regardés (statistiques)', 'passage'], ['progress', 'Progression des profils', 'profil'], ['progress_history', 'Copie quotidienne des progressions', 'copie']];
  const mine = rows.reduce((n, [k]) => n + T[k][0], 0);
  const left = years < 1 ? 'dans environ ' + _stN(Math.max(1, Math.round(years * 12)), 'mois', 'mois') : years > 20 ? 'dans plus de 20 ans' : 'dans environ ' + _stN(Math.round(years), 'an');
  return `<div class="st-hero"><b>${_admMo(o.base)}</b><span>sur 500 Mo gratuits (${part < 0.01 ? 'moins de 1' : Math.round(part * 100)} %)</span></div>
    <div class="adm-meter" role="img" aria-label="${Math.round(part * 100)} % de la place utilisée"><i style="width:${Math.min(100, Math.max(0.5, part * 100)).toFixed(1)}%"></i></div>
    <p class="st-note">${days >= 3 ? `Au rythme actuel : environ ${_admMo(month)} de plus par mois. La limite serait atteinte ${left}.` : "Le rythme sera estimé après 3 jours d'enregistrement."}</p>
    ${rows.map(([k, t, u]) => `<div class="st-ep"><span>${t}</span><b>${_admMo(T[k][0])}</b><small>${_admNb(T[k][1])} ${T[k][1] > 1 ? u + 's' : u}</small></div>`).join('')}
    <div class="st-ep"><span>Fonctionnement de Supabase</span><b>${_admMo(Math.max(0, o.base - mine))}</b><small>présent même sans aucune donnée</small></div>`;
}

/* ═══ Clics ══════════════════════════════════════════════════════════════════ */

function _admClick(e) {
  const b = e.target.closest('[data-adm]'); if (!b || b.disabled) return;
  const act = b.dataset.adm, val = b.dataset.val, p = _adm.o && _adm.o.profiles[b.dataset.i];
  if (act === 'close') return closeAdmin();
  if (act === 'reload') { _adm.msg = ''; _admRender(); return _admLoad(); }
  if (act === 'logout') {
    _stRpc('admin_logout', { p_token: _admTok() }).catch(() => {});
    if (typeof jrLog === 'function') jrLog('admin', { etat: 'deconnecte' });
    _admSet('');
    return closeAdmin();
  }
  if (act === 'tab') { _adm.tab = val; _adm.msg = ''; if (val === 'journal' && _adm.o && !_adm.ev) return _admJournal(_adm.pid); return _admRender(); }
  if (act === 'grp') { _adm.grp = val; _adm.max = ADM_STEP; _adm.sel.clear(); return _admRender(); }
  if (act === 'pick') { _adm.pick = val; _adm.max = ADM_STEP; _adm.msg = ''; _adm.sel.clear(); return _admRender(); }
  if (act === 'all' || act === 'none') {
    const keys = act === 'all' ? _admRows().map(_admKey) : [], full = keys.every(k => _adm.sel.has(k));
    _adm.sel = new Set(full ? [] : keys);
    document.querySelectorAll('#adminOverlay [data-admk]').forEach(c => { c.checked = _adm.sel.has(c.dataset.admk); });
    return _admBar();
  }
  if (act === 'mask') return _admMask();
  if (act === 'day') return _admDayLoad(_admDay(_adm.ev[val]));
  if (act === 'more') { _adm.max += ADM_STEP; return _admRender(); }
  if (!p) return;
  if (act === 'stats' || act === 'clean') { closeAdmin(); _stUI.list = _adm.o.profiles; return openStats(p.id, act === 'clean'); }
  if (act === 'journal') return _admJournal(p.id);
  if (act === 'copy') return _admCopy(p);
  if (act === 'view') { // le site se recharge comme sur son appareil, en lecture seule (view.js)
    if (typeof jrLog === 'function') jrLog('admin', { etat: 'vue', p: _stShort(p.id) });
    if (!svViewEnter(p.id)) { _adm.msg = "La vue n'a pas pu s'ouvrir dans ce navigateur."; _admRender(); }
  }
}
