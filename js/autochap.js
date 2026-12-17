// ─── Chapitrage automatique (mode développeur) ───────────────────────────────
// Un passage qui revient à chaque épisode (opening, ending, générique de début du live…) est
// « appris » une fois depuis un chapitre existant : on calcule son empreinte sonore (chroma :
// les 12 notes de la gamme, 4 mesures par seconde). On cherche ensuite cette empreinte dans le son
// d'autres vidéos de la série et on crée des chapitres LOCAUX aux endroits trouvés (à vérifier,
// puis « Exporter data.json » comme d'habitude).
// Le son est lu dans le mp4 « mobile » de Streamable (360p, léger), téléchargé en continu et décodé
// par le navigateur (WebCodecs) : la vidéo n'est jamais gardée en mémoire.

const AC_KEY = 'sv_autochap_v1';  // modèles appris, par série (cet appareil)
const AC_HOP = 0.25;              // secondes entre deux mesures
const AC_WIN = 2048;              // fenêtre FFT (à ~5,5 kHz ≈ 0,37 s)
const AC_MAXREF = 90;             // durée max d'une empreinte (s)
const AC_MIN_SCORE = 0.45;        // ressemblance minimale pour retenir un passage (0 → 1)

let _acBusy = false, _acAbort = null;

// ── Modèles (localStorage) ──
function _acLoad() {
  try { const m = JSON.parse(localStorage.getItem(AC_KEY) || '[]'); return Array.isArray(m) ? m : []; }
  catch (e) { return []; }
}
function _acSave(m) { localStorage.setItem(AC_KEY, JSON.stringify(m)); }
function _acSeries() { return (typeof currentCreator !== 'undefined' && currentCreator && currentCategory) ? currentCreator + '/' + currentCategory : ''; }
function _acToB64(f32) {
  const q = new Int8Array(f32.length);
  for (let i = 0; i < f32.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(f32[i] * 127)));
  let s = ''; const u = new Uint8Array(q.buffer);
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
}
function _acFromB64(b64) {
  const s = atob(b64), q = new Int8Array(s.length);
  for (let i = 0; i < s.length; i++) q[i] = (s.charCodeAt(i) << 24) >> 24;
  const f = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) f[i] = q[i] / 127;
  return f;
}

// ── Lecture du mp4 : boîtes, table des échantillons audio ──
async function _acRange(url, a, b, signal) {
  const r = await fetch(url, { headers: { Range: `bytes=${a}-${b}` }, signal });
  if (r.status !== 206) throw new Error('Le serveur vidéo refuse la lecture partielle (HTTP ' + r.status + ')');
  return new Uint8Array(await r.arrayBuffer());
}
const _acU32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const _acU64 = (b, o) => _acU32(b, o) * 4294967296 + _acU32(b, o + 4);
const _acTy = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
function _acKids(b, d, e) {
  const out = []; let o = d;
  while (o + 8 <= e) {
    let size = _acU32(b, o), hdr = 8;
    const type = _acTy(b, o + 4);
    if (size === 1) { size = _acU64(b, o + 8); hdr = 16; } else if (size === 0) size = e - o;
    if (size < hdr) break;
    out.push({ type, s: o, d: o + hdr, e: Math.min(o + size, e) });
    o += size;
  }
  return out;
}
function _acPath(b, box, path) {
  let cur = box;
  for (const t of path) { cur = _acKids(b, cur.d, cur.e).find(k => k.type === t); if (!cur) return null; }
  return cur;
}
function _acDesc(b, o) { // descripteur MPEG-4 : tag + taille variable
  const tag = b[o++]; let len = 0;
  for (let i = 0; i < 4; i++) { const c = b[o++]; len = (len << 7) | (c & 0x7f); if (!(c & 0x80)) break; }
  return { tag, d: o, e: o + len };
}
async function _acMoov(url, signal) {
  let off = 0;
  for (let i = 0; i < 32; i++) {
    const h = await _acRange(url, off, off + 15, signal);
    let size = _acU32(h, 0);
    if (size === 1) size = _acU64(h, 8);
    if (_acTy(h, 4) === 'moov') return _acRange(url, off, off + size - 1, signal);
    if (!size) break;
    off += size;
  }
  throw new Error('Structure mp4 introuvable');
}
// Renvoie { codec, sampleRate, channels, asc, off[], size[], time[] } pour la piste audio
function _acAudioTrack(b) {
  const moov = { d: 8, e: b.length };
  for (const trak of _acKids(b, moov.d, moov.e).filter(k => k.type === 'trak')) {
    const hdlr = _acPath(b, trak, ['mdia', 'hdlr']);
    if (!hdlr || _acTy(b, hdlr.d + 8) !== 'soun') continue;
    const mdhd = _acPath(b, trak, ['mdia', 'mdhd']);
    const ts = b[mdhd.d] === 1 ? _acU32(b, mdhd.d + 20) : _acU32(b, mdhd.d + 12);
    const stbl = _acPath(b, trak, ['mdia', 'minf', 'stbl']);
    const get = t => _acKids(b, stbl.d, stbl.e).find(k => k.type === t);
    // stsd → mp4a → esds → AudioSpecificConfig
    const stsd = get('stsd'), ent = stsd.d + 8, entEnd = ent + _acU32(b, ent);
    if (_acTy(b, ent + 4) !== 'mp4a') throw new Error('Son non AAC (' + _acTy(b, ent + 4) + ')');
    const channels = (b[ent + 24] << 8) | b[ent + 25], sampleRate = _acU32(b, ent + 32) >>> 16;
    const esds = _acKids(b, ent + 36, entEnd).find(k => k.type === 'esds');
    let asc = null, oti = 0x40;
    { let d = _acDesc(b, esds.d + 4); let o = d.d + 2; const fl = b[o++];
      if (fl & 0x80) o += 2; if (fl & 0x40) o += 1 + b[o]; if (fl & 0x20) o += 2;
      const dc = _acDesc(b, o); oti = b[dc.d];
      const ds = _acDesc(b, dc.d + 13); if (ds.tag === 5) asc = b.slice(ds.d, ds.e); }
    if (!asc) throw new Error('Configuration audio introuvable');
    const codec = 'mp4a.' + oti.toString(16) + '.' + (asc[0] >> 3);
    // stts (durées), stsc (échantillons par bloc), stsz (tailles), stco/co64 (positions)
    const stts = get('stts'), stsc = get('stsc'), stsz = get('stsz'), stco = get('stco') || get('co64');
    const n = _acU32(b, stsz.d + 8), fixed = _acU32(b, stsz.d + 4);
    const size = new Uint32Array(n), time = new Float64Array(n), off = new Float64Array(n);
    for (let i = 0; i < n; i++) size[i] = fixed || _acU32(b, stsz.d + 12 + i * 4);
    { let i = 0, t = 0; const ne = _acU32(b, stts.d + 4);
      for (let k = 0; k < ne && i < n; k++) { const c = _acU32(b, stts.d + 8 + k * 8), dl = _acU32(b, stts.d + 12 + k * 8);
        for (let j = 0; j < c && i < n; j++, i++) { time[i] = t / ts; t += dl; } } }
    { const is64 = stco.type === 'co64', nc = _acU32(b, stco.d + 4), ne = _acU32(b, stsc.d + 4);
      const co = i => is64 ? _acU64(b, stco.d + 8 + i * 8) : _acU32(b, stco.d + 8 + i * 4);
      let s = 0;
      for (let k = 0; k < ne; k++) {
        const first = _acU32(b, stsc.d + 8 + k * 12) - 1, spc = _acU32(b, stsc.d + 12 + k * 12);
        const last = k + 1 < ne ? _acU32(b, stsc.d + 8 + (k + 1) * 12) - 1 : nc;
        for (let c = first; c < last && s < n; c++) { let o = co(c); for (let j = 0; j < spc && s < n; j++, s++) { off[s] = o; o += size[s]; } }
      } }
    return { codec, sampleRate, channels, asc, off, size, time };
  }
  throw new Error('Pas de piste audio');
}

// ── Empreinte : chroma (12 notes) toutes les 0,25 s ──
function _acFFT(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a), h = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < h; k++) {
        const p = i + k, q = p + h, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}
function _acFeaturer(sampleRate) {
  const dec = Math.max(1, Math.round(sampleRate / 5512)), rate = sampleRate / dec;
  const hop = Math.round(rate * AC_HOP);
  const map = new Int8Array(AC_WIN / 2).fill(-1);
  for (let k = 1; k < AC_WIN / 2; k++) {
    const f = k * rate / AC_WIN;
    if (f >= 80 && f <= 2000) map[k] = ((Math.round(12 * Math.log2(f / 440)) % 12) + 12) % 12;
  }
  const hann = new Float64Array(AC_WIN).map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (AC_WIN - 1)));
  const pcm = new Float32Array(AC_WIN * 2); let fill = 0, acc = 0, accN = 0;
  const re = new Float64Array(AC_WIN), im = new Float64Array(AC_WIN), c = new Float64Array(12);
  const chunks = []; let cur = new Float32Array(12 * 4096), nCur = 0, frames = 0;
  function frame() {
    for (let i = 0; i < AC_WIN; i++) { re[i] = pcm[i] * hann[i]; im[i] = 0; }
    _acFFT(re, im); c.fill(0);
    for (let k = 1; k < AC_WIN / 2; k++) if (map[k] >= 0) c[map[k]] += Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    let sum = 0; for (let i = 0; i < 12; i++) sum += c[i];
    const o = nCur * 12;
    if (sum > 1e-3) { // centré (moyenne 0) puis normé : produit scalaire = ressemblance
      let n2 = 0; for (let i = 0; i < 12; i++) { c[i] = c[i] / sum - 1 / 12; n2 += c[i] * c[i]; }
      n2 = Math.sqrt(n2) || 1; for (let i = 0; i < 12; i++) cur[o + i] = c[i] / n2;
    } else for (let i = 0; i < 12; i++) cur[o + i] = 0; // silence
    if (++nCur === 4096) { chunks.push(cur); cur = new Float32Array(12 * 4096); nCur = 0; }
    frames++;
  }
  return {
    push(x) {
      for (let i = 0; i < x.length; i++) {
        acc += x[i]; if (++accN < dec) continue;
        pcm[fill++] = acc / dec; acc = 0; accN = 0;
        if (fill === AC_WIN) { frame(); pcm.copyWithin(0, hop, AC_WIN); fill = AC_WIN - hop; }
      }
    },
    done() { const out = new Float32Array(frames * 12); let o = 0;
      for (const ch of chunks) { out.set(ch, o); o += ch.length; } out.set(cur.subarray(0, nCur * 12), o);
      return { feat: out, n: frames }; }
  };
}

// Décode le son entre t0 et t1 (secondes) et renvoie { t0, feat, n }
async function _acAnalyze(url, tr, t0, t1, onProgress, signal) {
  let a = 0; while (a < tr.time.length && tr.time[a] < t0) a++;
  let z = a; while (z < tr.time.length && tr.time[z] < t1) z++;
  if (z <= a) throw new Error('Passage vide');
  const fstart = tr.off[a], fend = tr.off[z - 1] + tr.size[z - 1] - 1, total = fend - fstart + 1;
  const fe = _acFeaturer(tr.sampleRate);
  let failure = null;
  const dec = new AudioDecoder({
    output: ad => {
      try {
        const n = ad.numberOfFrames, x = new Float32Array(n);
        try { ad.copyTo(x, { planeIndex: 0, format: 'f32-planar' }); }
        catch (e) { const all = new Float32Array(n * ad.numberOfChannels); ad.copyTo(all, { planeIndex: 0 });
          for (let i = 0; i < n; i++) x[i] = all[i * ad.numberOfChannels]; }
        fe.push(x);
      } finally { ad.close(); }
    },
    error: e => { failure = e; }
  });
  dec.configure({ codec: tr.codec, sampleRate: tr.sampleRate, numberOfChannels: tr.channels, description: tr.asc });
  const res = await fetch(url, { headers: { Range: `bytes=${fstart}-${fend}` }, signal });
  if (res.status !== 206) throw new Error('HTTP ' + res.status);
  const reader = res.body.getReader();
  let buf = new Uint8Array(0), bufAt = fstart, got = 0, s = a;
  while (s < z) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    const nb = new Uint8Array(buf.length + value.length); nb.set(buf); nb.set(value, buf.length); buf = nb;
    while (s < z && tr.off[s] + tr.size[s] <= bufAt + buf.length) {
      const o = tr.off[s] - bufAt;
      dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(tr.time[s] * 1e6), data: buf.subarray(o, o + tr.size[s]) }));
      s++;
      if (dec.decodeQueueSize > 64) await new Promise(r => dec.addEventListener('dequeue', r, { once: true }));
      if (failure) throw failure;
    }
    // on jette ce qui précède le prochain échantillon (sans dépasser ce qui est déjà reçu)
    if (s < z) { const keep = Math.min(tr.off[s] - bufAt, buf.length); buf = buf.slice(keep); bufAt += keep; } else buf = new Uint8Array(0);
    if (onProgress) onProgress(got / total);
  }
  try { reader.cancel(); } catch (e) {}
  await dec.flush(); dec.close();
  if (failure) throw failure;
  const { feat, n } = fe.done();
  return { t0: tr.time[a], feat, n };
}

async function _acSource(id, signal) {
  const j = await (await fetch('https://api.streamable.com/videos/' + encodeURIComponent(id), { signal })).json();
  const f = (j.files && (j.files['mp4-mobile'] || j.files.mp4)) || null;
  if (!f || !f.url) throw new Error('Fichier vidéo indisponible');
  const url = f.url.startsWith('//') ? 'https:' + f.url : f.url;
  const tr = _acAudioTrack(await _acMoov(url, signal));
  return { url, tr };
}

// ── Recherche d'une empreinte dans une vidéo ──
function _acScore(S, nS, R, nR) {
  const out = new Float32Array(Math.max(0, nS - nR + 1));
  for (let t = 0; t < out.length; t++) {
    let s = 0;
    for (let i = 0, a = t * 12, b = 0; i < nR; i++, a += 12, b += 12)
      s += S[a] * R[b] + S[a + 1] * R[b + 1] + S[a + 2] * R[b + 2] + S[a + 3] * R[b + 3] + S[a + 4] * R[b + 4] + S[a + 5] * R[b + 5]
         + S[a + 6] * R[b + 6] + S[a + 7] * R[b + 7] + S[a + 8] * R[b + 8] + S[a + 9] * R[b + 9] + S[a + 10] * R[b + 10] + S[a + 11] * R[b + 11];
    out[t] = s / nR;
  }
  return out;
}
function _acPeaks(sc, nR, minScore) {
  const order = Array.from(sc.keys()).filter(i => sc[i] >= minScore).sort((x, y) => sc[y] - sc[x]);
  const taken = [];
  for (const i of order) if (!taken.some(j => Math.abs(j - i) < nR)) taken.push(i);
  return taken.sort((x, y) => x - y);
}

// ── Interface (panneau du mode développeur) ──
function _acStatus(html) { const el = document.getElementById('acStatus'); if (el) el.innerHTML = html; }
function acRender() {
  const box = document.getElementById('acModels');
  if (!box) return;
  const ser = _acSeries(), mine = _acLoad().filter(m => m.series === ser);
  box.innerHTML = !ser ? '<div class="beta-empty">Lance une vidéo pour voir les modèles de sa série</div>'
    : !mine.length ? '<div class="beta-empty">Aucun modèle pour cette série : clique 🎓 sur un chapitre (ex. un OPENING) pour l\'apprendre</div>'
    : mine.map(m => `<div class="dev-chapter-item"><span class="dev-chapter-name">🎓 ${_esc(m.title)}${m.after ? ' <span style="opacity:.6">→ ' + _esc(m.after) + ' (+' + m.afterOffset + ' s)</span>' : ''}</span>
        <span class="dev-chapter-time">${Math.round(m.n * AC_HOP)} s</span>
        <button class="dev-chapter-delete" onclick="acDeleteModel(${_esc(JSON.stringify(m.id))})">✕</button></div>`).join('');
  document.querySelectorAll('.ac-run').forEach(b => { b.disabled = _acBusy || !mine.length || !currentVideo; b.style.opacity = b.disabled ? '0.4' : '1'; });
  const stop = document.getElementById('acStopBtn'); if (stop) stop.style.display = _acBusy ? '' : 'none';
  const all = document.getElementById('acAll'); if (all) all.checked = _acAll();
}
function acDeleteModel(id) {
  if (!confirm('Supprimer ce modèle ?')) return;
  _acSave(_acLoad().filter(m => m.id !== id)); acRender();
}
function acStop() { if (_acAbort) _acAbort.abort(); }
function _acAll() { return localStorage.getItem('sv_autochap_all') === '1'; }
function acSetAll(on) { localStorage.setItem('sv_autochap_all', on ? '1' : '0'); }
// Titre du chapitre → modèle : le numéro d'épisode devient {n}
function _acTemplate(title, ep) {
  if (ep != null && new RegExp('\\b' + ep + '\\b').test(title)) return title.replace(new RegExp('\\b' + ep + '\\b'), '{n}');
  return title.replace(/\d+/, '{n}');
}

// 🎓 Apprendre un chapitre (sa durée = jusqu'au chapitre suivant, empreinte limitée à 90 s)
async function acLearn(start) {
  if (_acBusy || !currentVideo) return;
  const chs = getChapters(currentVideo), i = chs.findIndex(c => c.start === start);
  if (i < 0) return;
  const ch = chs[i], next = chs[i + 1];
  const gap = next ? next.start - ch.start : AC_MAXREF;
  const len = Math.min(gap, AC_MAXREF);
  if (len < 10) { alert('Passage trop court (moins de 10 s) pour être appris.'); return; }
  const ep = currentVideo.startEp;
  const title = prompt('Titre des chapitres créés à chaque passage trouvé ({n} = numéro de l\'épisode) :', _acTemplate(ch.title, ep));
  if (title === null || !title.trim()) return;
  const after = next ? prompt(`Chapitre à ajouter ${gap} s après (vide = aucun) :`, _acTemplate(next.title, ep)) : '';
  if (after === null) return;
  _acBusy = true; _acAbort = new AbortController(); acRender();
  try {
    _acStatus('🎓 Lecture du passage…');
    const { url, tr } = await _acSource(currentVideo.id, _acAbort.signal);
    const r = await _acAnalyze(url, tr, ch.start, ch.start + len, p => _acStatus(`🎓 Lecture du passage… ${Math.round(p * 100)} %`), _acAbort.signal);
    const models = _acLoad();
    models.push({ id: 'm' + Date.now(), series: _acSeries(), title: title.trim(), after: (after || '').trim(), afterOffset: gap,
      n: r.n, feat: _acToB64(r.feat), from: { video: currentVideo.id, start: ch.start } });
    _acSave(models);
    _acStatus(`✅ Modèle « ${_esc(title.trim())} » appris (${Math.round(r.n * AC_HOP)} s). Clique « Chercher » pour l'utiliser.`);
  } catch (e) { _acStatus(e.name === 'AbortError' ? '⏹ Arrêté' : '❌ ' + _esc(e.message || e)); }
  _acBusy = false; _acAbort = null; acRender();
}

// Cherche les modèles de la série dans une vidéo ; renvoie les chapitres trouvés
async function _acScanVideo(v, onProgress, signal) {
  const models = _acLoad().filter(m => m.series === _acSeries());
  const { url, tr } = await _acSource(v.id, signal);
  const S = await _acAnalyze(url, tr, 0, Infinity, onProgress, signal);
  const found = [];
  for (const m of models) {
    const R = _acFromB64(m.feat);
    const sc = _acScore(S.feat, S.n, R, m.n);
    let peaks = _acPeaks(sc, m.n, AC_MIN_SCORE);
    // Sans {n} (ex. « Début ») : le passage le plus ressemblant. Avec {n} : le 1er passage = 1er épisode
    // de la vidéo (sûr) ; les suivants seulement si demandé, car le streamer saute souvent l'opening
    // (la numérotation « dans l'ordre » peut alors être fausse).
    if (!m.title.includes('{n}')) peaks = peaks.length ? [peaks.reduce((x, y) => sc[y] > sc[x] ? y : x)] : [];
    else if (!_acAll()) peaks = peaks.slice(0, 1);
    peaks.forEach((p, k) => {
      const t = Math.round(S.t0 + p * AC_HOP), ep = (Number(v.startEp) || 1) + k;
      found.push({ title: m.title.replace('{n}', ep), start: t, score: sc[p] });
      if (m.after) found.push({ title: m.after.replace('{n}', ep), start: t + m.afterOffset, score: sc[p] });
    });
  }
  return found.sort((x, y) => x.start - y.start);
}
function _acAddChapters(v, found) {
  const existing = [...(v.chapters || []), ...(devChapters[v.id] || [])];
  let added = 0;
  for (const f of found) {
    if (existing.some(c => Math.abs(c.start - f.start) <= 3)) continue;
    (devChapters[v.id] = devChapters[v.id] || []).push({ title: f.title, start: f.start });
    existing.push(f); added++;
  }
  if (devChapters[v.id]) devChapters[v.id].sort((a, b) => a.start - b.start);
  saveDevChapters();
  return added;
}
function _acRefreshCurrent() {
  renderDevChapters();
  if (player && currentVideo) {
    const chapters = getChapters(currentVideo), t = getTimecodes()[currentVideo.id] || 0;
    updateChapterDisplay(chapters[findCurrentChapterIndex(t, chapters)] || chapters[0], chapters);
  }
}

// 🔍 Cette vidéo
async function acScanCurrent() {
  if (_acBusy || !currentVideo) return;
  const v = currentVideo;
  _acBusy = true; _acAbort = new AbortController(); acRender();
  try {
    const found = await _acScanVideo(v, p => _acStatus(`🔍 Analyse du son… ${Math.round(p * 100)} %`), _acAbort.signal);
    const added = _acAddChapters(v, found);
    _acStatus(found.length ? `✅ ${found.length} chapitre(s) trouvé(s), ${added} ajouté(s) en LOCAL (orange) : vérifie-les puis exporte data.json.`
      : '🤷 Aucun passage reconnu dans cette vidéo.');
    if (currentVideo === v) _acRefreshCurrent();
  } catch (e) { _acStatus(e.name === 'AbortError' ? '⏹ Arrêté' : '❌ ' + _esc(e.message || e)); }
  _acBusy = false; _acAbort = null; acRender();
}

// 🔍 Toute la série : les vidéos sans aucun chapitre, l'une après l'autre (reprend où elle s'était arrêtée)
async function acScanSeries() {
  if (_acBusy || !currentVideo) return;
  const vids = data[currentCreator].categories[currentCategory].videos
    .filter(v => !(v.chapters && v.chapters.length) && !(devChapters[v.id] && devChapters[v.id].length));
  if (!vids.length) { _acStatus('✅ Toutes les vidéos de la série ont déjà des chapitres.'); return; }
  if (!confirm(`${vids.length} vidéo(s) sans chapitre dans cette série.\nLe son de chacune va être téléchargé et analysé (version 360p, ~5 Mo par minute de vidéo).\nGarde l'onglet ouvert. Continuer ?`)) return;
  _acBusy = true; _acAbort = new AbortController(); acRender();
  let done = 0, total = 0, empty = 0;
  try {
    for (const v of vids) {
      const found = await _acScanVideo(v, p => _acStatus(`🔍 Vidéo ${done + 1}/${vids.length} — ${_esc(v.title)} — ${Math.round(p * 100)} %`), _acAbort.signal);
      total += _acAddChapters(v, found); if (!found.length) empty++;
      done++;
      if (currentVideo === v) _acRefreshCurrent();
    }
    _acStatus(`✅ ${done} vidéo(s) analysée(s), ${total} chapitre(s) ajouté(s) en LOCAL${empty ? `, ${empty} sans passage reconnu` : ''}. Vérifie-les puis exporte data.json.`);
  } catch (e) {
    _acStatus((e.name === 'AbortError' ? '⏹ Arrêté' : '❌ ' + _esc(e.message || e)) + ` — ${done}/${vids.length} vidéo(s) faites (relance pour continuer).`);
  }
  _acBusy = false; _acAbort = null; acRender();
}
