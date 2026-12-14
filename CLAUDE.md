# StreamVault — notes pour Claude

Site perso (GitHub Pages) de réactions d'anime façon Netflix. JS vanilla, sans build, sans framework.
Vidéos = iframes Streamable via Embedly (API playerjs). Synchro cloud via Supabase. Hébergé sur `main` :
tout push sur `main` met le site en ligne en ~1 min.

## Façon de travailler avec le propriétaire (JBhappy2)
- Il parle **français** : répondre en français, simplement, sans jargon inutile.
- Faire des **corrections ciblées** : ne pas réécrire ni refactorer ce qui n'est pas demandé.
- **Le design actuel est validé** ("top tier"). Ne pas proposer de refonte visuelle.
- Ne pas pousser de listes d'idées de fonctionnalités non demandées.
- Les nouveautés expérimentales passent par le **système de bêta** (voir plus bas), pour qu'il les teste en production sans impacter le reste.
- Il édite via GitHub web / PC : pousser directement sur `main` est accepté, **un commit par changement**, message clair en français.
- Ne jamais écraser `data/data.json` sans demande : c'est son contenu (exporté depuis le mode développeur).
- `js/utils.js` est en fins de ligne CRLF : ne pas le réécrire en entier, éviter les diffs de fins de ligne.

## Structure
- `index.html` : une seule page. Ordre des scripts important :
  `utils.js → supabase.js → database.js → player.js → beta.js → custom-player.js → devmode.js → app.js`
- `css/style.css` : tout le style (variables `--bg`, `--bg3`, `--text`, `--text-dim`, `--border`, `--red`).
- `data/data.json` : créateurs → catégories → vidéos (id Streamable), chapitres, sagas/arcs.
- `js/player.js` : lecture, chapitres, reprise, "vidéo suivante", mode cinéma.
- `js/supabase.js` : synchro v4 (voir ci-dessous). `js/database.js` : accès aux données locales.
- `js/devmode.js` : mode développeur (chapitres, export data.json, import/copie de progression, logs sync).
- `js/beta.js` : fonctionnalités bêta.
- `js/custom-player.js` : bêta `custom-controls` (🎛️ lecteur personnalisé), commandes maison posées sur la `<video>`
  du lecteur intégré. Reconstruit à chaque vidéo par `betaNativeLoad` ; écouteurs liés à un AbortController
  (`_cpDestroy()` nettoie tout). Plein écran sur `.container` (garde l'encart « épisode suivant » visible).

## Contraintes du lecteur (important)
La vidéo est dans une **iframe tierce** qu'on ne maîtrise pas :
- impossible de la styler, de lire ses pixels, ou de capter les clics/souris faits dedans ;
- la déplacer dans le DOM la recharge ;
- seules les méthodes playerjs existent : `play`, `pause`, `getCurrentTime`, `setCurrentTime`, `setLoop`
  et les événements `ready`, `timeupdate`, `play`, `pause`, `ended`.
- Les handlers playerjs se branchent **dans le callback `ready`** (voir `loadVideo`).
- `#videoArea` est `position: relative` : on peut superposer un élément par-dessus l'iframe (ex. écran noir).
  `loadVideo` remplace le contenu de `#videoArea` (innerHTML) : tout ce qu'on y ajoute disparaît au changement de vidéo.
Toute idée de design/fonction qui suppose de modifier l'intérieur du lecteur est irréalisable.

## Stockage local (localStorage)
`sv_res_v1` (reprise), `sv_wat_v1` (vus), `sv_time_v1` (timecodes), `sv_dev_chapters` (chapitres ajoutés en mode dev,
**non synchronisés**), `sv_sync_id`, `sv_device_id`, `sv_doc_v4` / `sv_dirty_v4` (document de synchro),
`sv_beta_v1` (bêta, par appareil).

## Synchro Supabase (v4) — fragile, ne pas toucher à la légère
- Un document unique avec horloges vectorielles, stocké dans la table REST `progress`.
- Verrou optimiste : PATCH avec filtre `updated_at=eq.<valeur>` (jamais d'écrasement aveugle).
- Realtime + polling. Les modifications natives (timecode, vu) doivent être **absorbées**
  (`_absorbNativeChanges()`) avant `_project()`, sinon elles sont perdues entre appareils.
- Bugs déjà corrigés à ne pas réintroduire : tampon `_tcBuf` obsolète qui écrase, timecodes non absorbés,
  règle de conflit sur la reprise, course au démarrage, push/flush qui écrase à l'aveugle.
- Après toute modif de synchro : tester avec deux "appareils" simulés (PC → téléphone et inverse).

## Système de bêta (`js/beta.js`)
Interrupteurs **par appareil** (non synchronisés), dans Mode développeur → 🧪 Fonctionnalités bêta
(interrupteur général + une case par fonctionnalité).
Pour ajouter une bêta :
1. ajouter une entrée dans `BETA_FEATURES` (`id`, `label`, `desc`, optionnel `select` pour un réglage, optionnel `onChange(on)`) ;
2. dans le code : `if (betaOn('mon-id')) { ... }`, ou en CSS `body.beta-mon-id ...` ;
3. pour réagir au lecteur : `betaPlayerReady(player)` est appelé dans `loadVideo` (événements play/pause/ended).
Bêta existantes : `real-time-grab` (⏱️ lit la vraie position), `sleep-timer` (pause auto après un délai),
`blackout-pause` (écran noir instantané en pause, toucher pour reprendre),
`auto-next` (épisode suivant après un compte à rebours dans `#nextOverlay` ; pas si `inactivityPoints` non vide ;
`play()` est appelé au `ready` du nouvel épisode), `auto-next-muted` (fait `mute()` avant ce `play()`).
Lecture auto AVEC le son impossible : l'iframe interne d'Embedly n'a pas `allow="autoplay"`, donc le navigateur
bloque `play()` sans geste de l'utilisateur ; un clic simulé ne compte pas. En muet, c'est autorisé.
Streamable en direct (sans Embedly) ne répond pas à playerjs : garder Embedly.
`native-player` (🎬 lecteur intégré) : contourne tout ça. `betaNativeLoad()` lit le mp4 donné par l'API publique
`https://api.streamable.com/videos/<id>` (CORS ouvert, lien signé qui expire → redemandé à chaque vidéo) dans un
`<video>` du site, **réutilisé** d'un épisode à l'autre (c'est ce qui autorise le son en lecture auto) ; un adaptateur
imite l'API playerjs. Si l'API échoue → repli sur l'iframe Embedly (`_nativeFallback`). Si le navigateur refuse le son
(`NotAllowedError`) → repli en muet. Avec ce lecteur, les contraintes "iframe tierce" ci-dessus ne s'appliquent pas.
`unmute-button` (🔊) : bouton « activer le son » quand un épisode a démarré en muet.

## Vérifier ses changements
- `node --check js/*.js` pour la syntaxe.
- Tester avec Playwright en local (`file://`), en bloquant le réseau ; `data` est un `let` global (pas `window.data`).
- Pour le lecteur, utiliser un faux `player` (l'iframe externe n'est pas testable hors ligne).
