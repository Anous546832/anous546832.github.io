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
