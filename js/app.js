// ─── Init ─────────────────────────────────────────────────────────────────────
// Masque le bruit des WebSockets Realtime. On garde l'original : l'ancienne version
// s'appelait elle-même (récursion infinie) pour toute autre erreur.
const _origConsoleError = console.error.bind(console);
console.error = (...a) => {
  if (typeof a[0] === 'string' && (a[0].includes('WebSocket') || a[0].includes('socket'))) return;
  _origConsoleError(...a);
};

loadDevChapters();

document.addEventListener("DOMContentLoaded", async () => {
  // On attend la 1re synchro (max 2,5 s) AVANT de restaurer la dernière vidéo :
  // sinon l'appareil redémarre sur sa position locale périmée au lieu de celle de l'autre appareil.
  if (window.svBootSync) await Promise.race([window.svBootSync, new Promise(r => setTimeout(r, 2500))]);
  await loadDatabase();
});

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.shiftKey && e.key === 'D') { e.preventDefault(); toggleDevMode(); }
});

['mousemove', 'keydown', 'touchstart', 'click', 'scroll'].forEach(eventName => {
  document.addEventListener(eventName, () => {
    lastInteraction = Date.now();
  });
});

// ─── Menu du header ──────────────────────────────────────────────────────────
function toggleAppMenu(e) {
  if (e) e.stopPropagation();
  const menu = document.getElementById('appMenu');
  const open = !menu.classList.contains('active');
  menu.classList.toggle('active', open);
  document.getElementById('menuBtn').setAttribute('aria-expanded', String(open));
  if (open && typeof _setSyncState === 'function') _setSyncState(window.svSyncState || 'idle');
}
function closeAppMenu() {
  document.getElementById('appMenu')?.classList.remove('active');
  document.getElementById('menuBtn')?.setAttribute('aria-expanded', 'false');
}
function menuAction(fn) { closeAppMenu(); fn(); }

// ─── Réglages (séparés du mode développeur) ─────────────────────────────────
function openSettings() {
  if (typeof svRenderSettings === 'function') svRenderSettings();
  if (typeof renderBetaPanel === 'function') renderBetaPanel();
  renderInstallHelp();
  document.getElementById('settingsOverlay').classList.add('active');
}
function closeSettings() { document.getElementById('settingsOverlay')?.classList.remove('active'); }

// ─── Appli installable (manifest.webmanifest + icons/) ───────────────────────
// Pas de service worker : le site reste toujours en ligne, sans cache en plus à gérer.
// Chrome peut quand même proposer « Installer » (beforeinstallprompt) : on garde l'événement pour le bouton.
let _installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); _installEvt = e; renderInstallHelp(); });
window.addEventListener('appinstalled', () => { _installEvt = null; renderInstallHelp(); });
function _isInstalledApp() {
  return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
}
function renderInstallHelp() {
  const box = document.getElementById('settingsInstall');
  if (!box) return;
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let html;
  if (_isInstalledApp()) html = '✓ Tu utilises déjà l\'appli StreamVault sur cet appareil.';
  else if (_installEvt) html = '<button type="button" class="btn-dev btn-dev-export" onclick="installApp()">📲 Installer StreamVault</button>';
  else if (ios) html = 'Dans <b>Safari</b> : bouton <b>Partager</b> <span aria-hidden="true">⬆️</span> → <b>« Sur l\'écran d\'accueil »</b>.' +
    '<small>Sur iPhone, l\'appli garde ses données à part de Safari : une fois installée, ouvre Menu ☰ → 🔗 Lier un appareil pour retrouver ta progression.</small>';
  else html = 'Menu <b>⋮</b> du navigateur → <b>« Ajouter à l\'écran d\'accueil »</b> ou <b>« Installer l\'appli »</b> (Chrome, Edge, Samsung Internet).' +
    '<small>Ta progression et tes réglages sont repris tels quels.</small>';
  box.innerHTML = html;
}
async function installApp() {
  if (!_installEvt) return;
  const e = _installEvt; _installEvt = null;
  try { await e.prompt(); } catch (err) {}
  renderInstallHelp();
}
document.addEventListener('click', (e) => { if (!e.target.closest('.menu-wrap')) closeAppMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeAppMenu(); closeSettings(); } });

// ─── Alerte de nouvelle version (pour tous) ──────────────────────────────────
// Relit SV_VERSION dans js/custom-player.js en ligne (sans cache) et la compare à celle qui tourne.
let _upTimer = null, _upLast = 0, _upFound = null, _upDismissed = null;
function _upSetup() {
  _upTimer = setInterval(_upCheck, 10 * 1000); // version.txt fait quelques octets : on peut vérifier souvent
  document.addEventListener('visibilitychange', _upVisible);
  setTimeout(_upCheck, 15000);
}
function _upVisible() { if (!document.hidden && Date.now() - _upLast > 5000) _upCheck(); }
async function _upCheck() {
  if (document.hidden || typeof SV_VERSION === 'undefined') return;
  _upLast = Date.now();
  try {
    // version.txt = même valeur que SV_VERSION (custom-player.js), mise à jour à chaque push
    const r = await fetch('version.txt?v=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const m = /^\s*(\d{4}\.\d{2}\.\d{2}-\d+)\s*$/.exec(await r.text());
    if (m && m[1] !== SV_VERSION && m[1] !== _upDismissed) _upShow(m[1]);
  } catch (e) {}
}
function _upShow(ver) {
  if (ver === _upFound && document.getElementById('svUpdate')) return; // déjà affiché (vérif toutes les 10 s)
  _upFound = ver;
  let box = document.getElementById('svUpdate');
  if (!box) {
    box = document.createElement('div');
    box.id = 'svUpdate'; box.setAttribute('role', 'status');
    document.body.appendChild(box);
  }
  box.innerHTML = `<span>🔔 Nouvelle version <b>v${_esc(ver)}</b> disponible</span><button type="button" class="sv-up-go">Recharger</button><button type="button" class="sv-up-x" aria-label="Plus tard">✕</button>`;
  box.querySelector('.sv-up-go').onclick = _upReload;
  box.querySelector('.sv-up-x').onclick = () => { _upDismissed = ver; box.remove(); svUpdateNotice(null); };
  svUpdateNotice(ver); // plein écran : le bandeau est caché, le lecteur affiche un bouton à la place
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
_upSetup();
