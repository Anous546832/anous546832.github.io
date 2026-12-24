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
- **À chaque push qui touche le site** : changer `SV_VERSION` en haut de `js/custom-player.js` **et la même valeur dans `version.txt`** (format `AAAA.MM.JJ-n`,
  n = numéro du push du jour). Elle s'affiche tout en haut du lecteur, avec les commandes : c'est ainsi qu'il vérifie qu'il a la mise à jour.
- `js/utils.js` est en fins de ligne CRLF : ne pas le réécrire en entier, éviter les diffs de fins de ligne.

## Structure
- `index.html` : une seule page. Ordre des scripts important :
  `view.js (toujours en premier) → utils.js → supabase.js → database.js → player.js → beta.js → custom-player.js → devmode.js → quickmark.js → ctxmenu.js → stats.js → journal.js → admin.js → clean.js → app.js`
- `css/style.css` : tout le style (variables `--bg`, `--bg3`, `--text`, `--text-dim`, `--border`, `--red`).
- `data/data.json` : créateurs → catégories → vidéos (id Streamable), chapitres, sagas/arcs.
- `js/player.js` : lecture, chapitres, reprise, "vidéo suivante", mode cinéma.
- `js/supabase.js` : synchro v4 (voir ci-dessous). `js/database.js` : accès aux données locales.
- `js/devmode.js` : mode développeur (chapitres, export data.json, import/copie de progression, logs sync). Réservé au propriétaire (`admOn()`).
- `js/admin.js` : **🔑 menu Admin** (caché, code secret). Voir « Menu admin » ci-dessous.
- Onglet **⚙️ Réglages** (menu ☰, `openSettings()` dans `app.js`, `#settingsOverlay`) : contient seulement les bêtas
  (réglages du lecteur et aide d'installation retirés à la demande : ils sont dans la roue ⚙️ du lecteur).
  Le mode développeur reste réservé au chapitrage / export / logs.
- `js/view.js` : **👁️ vue d'un profil** en lecture seule. Voir « Vue d'un profil » ci-dessous.
- `js/beta.js` : fonctionnalités bêta.
- Chapitrage automatique au son (empreinte de l'opening, WebCodecs) : **essayé puis retiré** à la demande du propriétaire
  (déc. 2026). Il marchait techniquement (HXH : ±5 s) mais l'opening change au fil des séries, le streamer le saute
  souvent, et aucun son ne revient de façon fiable à chaque épisode ; avoir les épisodes d'origine serait trop long.
  Ce qu'il veut : savoir à quel épisode on en est → marquage rapide. Ne pas reproposer l'automatique au son.
- `js/quickmark.js` : **⚡ Marquage rapide des épisodes** (bouton en haut du mode dev). Barre par-dessus la vidéo
  (`#qmBar`, dans `.container` pour rester visible en plein écran) : E = chapitre local « Épisode N » au moment actuel
  (N deviné : dernier « Épisode N » avant ce moment + 1, sinon `startEp`) puis saut de 20 min (`QM_JUMP`) ; N = +20 min,
  Maj+←/→ = ±1 min (la touche n'atteint pas le lecteur), U = annuler, Échap = fermer. Autre vidéo ouverte → repart
  de son 1er épisode.
- `js/ctxmenu.js` : **menu clic droit maison** (appui long sur Android ; Maj + clic droit = menu du navigateur ; champs de texte
  exclus). Vidéo du lecteur (souris seulement : l'appui long y reste aux gestes), épisode, carte « Reprendre », série (`.cat-card`),
  saga, arc. Les éléments de la liste portent leurs infos dans `el._sv` (posé dans `database.js`). Un clic à côté ferme sans rien
  déclencher dessous ; ajouté dans l'élément en plein écran. « Marquer vu » suit `toggleWatched` (efface la position) ; actions
  groupées → `confirm()` avec le nombre de vidéos.
  Mode overlay : la liste de gauche reste ouverte tant que le menu est ouvert (événement `sv-ctx-close` à la fermeture).
- `js/stats.js` : **📊 Statistiques** (menu ☰, `openStats()`), par profil (= `syncId`, commun aux appareils liés). Voir « Statistiques » ci-dessous.
- `js/clean.js` : **🧹 nettoyage d'un profil** (admin seulement). Voir « Nettoyage » ci-dessous.
- `js/custom-player.js` : **lecteur StreamVault (lecteur par défaut)**. Voir « Lecteur » ci-dessous.

## Lecteur StreamVault (`js/custom-player.js`)
- `svNativeLoad()` (appelé par `loadVideo`) lit le mp4 donné par l'API publique `https://api.streamable.com/videos/<id>`
  (CORS ouvert, lien signé qui expire → redemandé à chaque vidéo) dans une `<video>` du site, **réutilisée** d'un
  épisode à l'autre : c'est ce qui autorise la lecture auto AVEC le son. Un adaptateur imite l'API playerjs, donc le
  reste du code (`player.on/play/pause/setCurrentTime/getCurrentTime`) ne voit pas la différence.
- Repli : si l'API échoue → iframe Embedly (`_nativeFallback`), sans commandes maison. Si le navigateur refuse le son
  (`NotAllowedError`) → lecture en muet.
- `_cpBuild()` : commandes maison (barre + repères de chapitres, ±10 s, volume, vitesse, ⚙️, plein écran), reconstruites
  à chaque vidéo ; écouteurs liés à un AbortController (`_cpDestroy()` nettoie tout). Plein écran sur `.container`
  (garde l'encart « épisode suivant » visible). En plein écran (classe `.container.sv-fs`, `_svFsUpdate()`), le header est
  invisible : la liste passe par-dessus (poignée `.cp-side`, visible avec les commandes ; `.fs-side-open`, zone `.fs-scrim`
  qui referme sans rien déclencher), menu ☰ (`.menu-wrap`) déplacé dans `.container` le temps du plein écran (`_svDock`), à la même place, visible avec les commandes ; ses entrées font sortir du plein écran (`menuAction`), sauf la synchro.
  **Mêmes emplacements en mode normal et en plein écran** (demande du propriétaire, 24/12/2026 ; classe `body.sv-cp` = lecteur StreamVault présent) : `.cp-next` (>|) et le chapitre (`.cp-chapter`, liste `#chapterDropdown` placée au-dessus par `_svDdPlace`) dans la barre, version tout en haut (`.cp-vertop`, opacité 0,7 : plus transparente, il ne la distinguait pas). `#chapterDisplay` et `#headerNextBtn` du header sont cachés mais restent la source du texte, et reviennent avec le repli Embedly. Lecteur étroit : règles `@container cp`, pas la largeur de l'écran. Les entrées du menu ☰ dans ⚙️ ont été essayées puis retirées (pas pertinentes). Clavier (partout sauf champs de texte, `_svIsTyping` ; un bouton cliqué perd le focus, Entrée/Échap dans un champ rendent la main) : espace/K, ←/→ (J/L) ±10 s, ↑/↓ volume ±5 % (bulle `.cp-gest`, aussi à la molette sur `.cp-vol`), F, M. Téléphone : toucher = afficher, double-toucher gauche/droite = ±10 s.
  Gestes tactiles (appui 0,25 s puis glisser, `.cp-gest` affiche la valeur) : ↕ sur la moitié droite = volume
  (iPhone : volume en lecture seule, message), ↔ = avancer / reculer par pas de 5 s avec accélération (bord = ±30 min), aperçu sur la
  barre via `st.dragging`/`tipAt`, appliqué au relâchement ; bouger avant 0,25 s = rien (geste normal).
- Intégré par défaut (anciennes bêtas) : épisode suivant auto (5 s, `SV_AUTONEXT_SECONDS`, interrupteur dans ⚙️ réglage `autonext`, activé par défaut : coupé, l'encart reste mais sans décompte ; le bouton « Regarder maintenant » se remplit pendant le décompte ;
  `#nextOverlay` en `z-index:20`, au-dessus de la barre ; la reprise aux « moments d'inactivité » a été retirée), pastille « son coupé » quand muet ou volume 0 (clic → son remis, 10 % si le volume était à 0),
  volume gardé par appareil.
- Aperçu au survol de la barre : 2e `<video>` muette dans `.cp-tip` (chargée au survol seulement, une recherche
  à la fois). Coût réseau : quelques Mo par position survolée.
- Bouton PiP (caché si `pictureInPictureEnabled` est faux, ex. Firefox ; `webkitSetPresentationMode` sur iPhone).
  ⚙️ « Envoyer sur un appareil » : `video.remote.prompt()` (Chromecast, Chrome/Edge, exige un vrai clic) ou
  `webkitShowPlaybackTargetPicker()` (AirPlay, Safari, prioritaire). Sur PC (Chrome/Edge, `pointer: fine`), l'API générique
  répond « aucun appareil » : on charge le kit Google Cast (`_gc`, Default Media Receiver). La TV lit le mp4,
  la `<video>` du PC reste en pause ; `toggle/setPos` et l'adaptateur (`play/pause/setCurrentTime/getCurrentTime`)
  pilotent la TV via `_gcActive()`. Fin sur la TV → `ended` local → épisode suivant envoyé à la TV.
- Vitesse : le bouton de la barre (et ⚙️ → ⏩) ouvre la sous-page `speed` : choix rapides `_CP_RATES` (dont 1,1×) + boutons
  −/+ par 0,05 (0,25× à 3×), gardée par appareil (`speed`), réappliquée à chaque vidéo.
- Qualité (⚙️ → 🎞️, réglage `quality` = hauteur voulue, par appareil ; 1080p par défaut, `SV_QUALITY`, demande du propriétaire) : Streamable garde 2 ou 3
  fichiers par vidéo (`_svFiles`) : `mp4` (fichier de base, 720p ou 1080p), `mp4-high` (1080p quand `mp4` est en 720p : presque tout One Piece), `mp4-mobile` (360p). `_svPickFile` prend la plus proche.
  `_svSetQuality` change le fichier de la même `<video>` ; pendant ce temps `_svHold` annonce au reste du site la position gardée et retient les évènements
  (sinon un 0 ou une fausse pause partirait vers la synchro) : lire la position par `player.getCurrentTime`, jamais `_nativeVideo.currentTime`. Dernière image
  figée (`.cp-freeze`). Fichier refusé → liens neufs, puis fichier de base, puis repli Embedly (TV : fichier de base). Entrée cachée s'il n'y a qu'un fichier.
- Menu ⚙️ façon YouTube (page principale + sous-pages) : minuteur de veille (survit au passage à l'épisode suivant,
  annulé par une vraie pause), écran noir en pause (`#videoArea.sv-blackout-video` cache l'image ; bloc `.sv-blackout`
  avec le repli Embedly), téléchargement (lien direct du mp4 : Streamable l'envoie en pièce jointe).
- Écran verrouillé / notification / écouteurs (par défaut) : `navigator.mediaSession` (`_msSetup`, `_msMeta`, `_msTick`).
  Titre « Épisode N · vidéo » via `_epList(v)` (chapitres « Épisode N » / « Episode N », même avec une suite) ; piste suivante =
  épisode suivant dans la vidéo (`_epJump`), sinon vidéo suivante. Les réactions durent souvent 1 à 2 h par épisode :
  ne jamais deviner la fin d'un épisode à partir de sa durée d'anime.
- Branchements dans `loadVideo` : `svNativeLoad`, `svVideoLoaded()`, `svPlayerReady(player)` (puis les `beta*`).

## Appli installable
`manifest.webmanifest` + `icons/` (192, 512, maskable 512, apple-touch-icon 180, dessinées comme le logo `.logo-icon`) + balises
`apple-*` dans `index.html`. **Pas de service worker** (volontaire : pas de cache en plus). L'aide d'installation (onglet Réglages)
a été retirée à la demande du propriétaire. Sur iPhone, l'appli a un stockage séparé
de Safari : il faut relier la synchro (🔗 Lier un appareil) après l'installation.

## Contraintes du repli Embedly (iframe)
Lecture auto AVEC le son impossible : l'iframe interne d'Embedly n'a pas `allow="autoplay"` ; un clic simulé ne compte
pas. Streamable en direct (sans Embedly) ne répond pas à playerjs. Dans ce mode, la vidéo est une **iframe tierce** :
- impossible de la styler, de lire ses pixels, ou de capter les clics/souris faits dedans ;
- la déplacer dans le DOM la recharge ;
- seules les méthodes playerjs existent : `play`, `pause`, `getCurrentTime`, `setCurrentTime`, `setLoop`
  et les événements `ready`, `timeupdate`, `play`, `pause`, `ended`.
- Les handlers playerjs se branchent **dans le callback `ready`** (voir `loadVideo`).
- `#videoArea` est `position: relative` : on peut superposer un élément par-dessus l'iframe (ex. écran noir).
  `loadVideo` remplace le contenu de `#videoArea` (innerHTML) : tout ce qu'on y ajoute disparaît au changement de vidéo.
Ces limites ne concernent que le repli : le lecteur StreamVault, lui, est entièrement maîtrisé.

## Stockage local (localStorage)
`sv_res_v1` (reprise), `sv_wat_v1` (vus), `sv_time_v1` (timecodes), `sv_dev_chapters` (chapitres ajoutés en mode dev,
**non synchronisés**), `sv_sync_id`, `sv_device_id`, `sv_doc_v4` / `sv_dirty_v4` (document de synchro),
`sv_stats_q_v1` / `sv_stats_prof_v1` (statistiques en attente d'envoi, profil suivi), `sv_stats_local_v1` / `sv_stats_names_v1` (profils importés, noms des profils : jamais envoyés), `sv_journal_q_v1` (journal en attente d'envoi), `sv_journal_ch_v1` (chapitres locaux déjà notés), `sv_admin_v1` (jeton du menu Admin, jamais le code), `sv_beta_v1` (bêta, par appareil), `sv_player_v1` (réglages du lecteur, par appareil : `volume`, `speed`, `quality`, `sleepMin`, `blackout`, `autonext`).

## Synchro Supabase (v4) — fragile, ne pas toucher à la légère
- Un document unique avec horloges vectorielles, stocké dans la table REST `progress`.
- Verrou optimiste : PATCH avec filtre `updated_at=eq.<valeur>` (jamais d'écrasement aveugle).
- Realtime + polling (vérifié le 22/12/2026 : la table n'est pas dans la publication `supabase_realtime`, donc le Realtime n'envoie rien ; c'est la
  relecture toutes les 30 s et au retour sur la page qui synchronise). Les modifications natives (timecode, vu) doivent être **absorbées**
  (`_absorbNativeChanges()`) avant `_project()`, sinon elles sont perdues entre appareils.
- Bugs déjà corrigés à ne pas réintroduire : 0 enregistré pendant le chargement de la vidéo (l'échantillonneur
  `_sampleTick` attend `player._ready` du lecteur StreamVault), tampon `_tcBuf` obsolète qui écrase, timecodes non absorbés,
  règle de conflit sur la reprise, course au démarrage, push/flush qui écrase à l'aveugle.
- `loadVideo(v, ch, restoring)` : la restauration au démarrage (`restoring=true`) n'écrit pas la reprise ; toute
  ouverture par l'utilisateur met à jour `time` (c'est elle qui choisit la série rouverte à l'actualisation).
- Après toute modif de synchro : tester avec deux "appareils" simulés (PC → téléphone et inverse).

## Statistiques (`js/stats.js`) — indépendant de la synchro
- Suivi : `_stTick` (1 s) prolonge un « passage » tant que la position avance normalement ; saut, pause > 5 s, changement de vidéo /
  vitesse / jour → nouveau passage. Rien n'est suivi pendant le chargement ni pendant le marquage rapide (`_qmOn`).
- File locale `sv_stats_q_v1` → Supabase, table `watch_segments` (1 ligne = 1 passage : vidéo, positions, secondes regardées, vitesse,
  appareil). Accès **uniquement** par les fonctions `stats_save` / `stats_get` / `stats_move` / `stats_known` (RLS sans règle, voulu). Même id renvoyé =
  passage prolongé, jamais compté deux fois. Appareil lié à un autre profil → `stats_move` (`sv_stats_prof_v1` = dernier profil connu).
- Liste « Profil » en haut de la page (`_stWhoRender`) : tous les identifiants, **visible seulement si l'appareil est connecté au menu Admin** (classe `.adm-only`,
  liste donnée par `admin_overview`) ; les autres ne voient que leurs propres statistiques. Identifiants abrégés à l'écran exprès (`_stShort`).
  La page se rouvre toujours sur son propre profil, sauf `openStats(id)` depuis le menu Admin.
- Profils importés (📥, `_stImport` / `_stParse`) : fichier JSON `type:'streamvault-stats'` (`id`, `name`, `simulation`, `source` = vrais profils
  abrégés, `progress` = doc v4, `segments` = lignes de `stats_get`), gardé sur l'appareil sous l'identifiant `local:<id>`, rien n'est envoyé.
  ✏️ renomme n'importe quel profil, sur l'appareil seulement ; la ligne `.st-link` rappelle le vrai profil. Fichiers du propriétaire dans
  `Documents/StreamVault-sauvegardes` : **ne jamais les mettre dans ce dépôt (public)**.
- Tout le reste est calculé dans la page (`_stModel`, `_stPeriod`, `_stRecords`) : part vue par tranches de 10 s, « vu N fois » = au moins
  la moitié vue N fois, « sauté » = presque rien vu ET un vrai saut par-dessus (sinon on ne sait pas : vu avant le suivi).
  Vidéo « cochée vue, jamais lue » (`_stUnread`) : compteur `vv` de sa position entre 1 et 59 (une lecture fait ~1 toutes les 3 s), entre deux
  vidéos lues de la série, 25 vidéos d'écart au plus ; sans compteur (anciennes versions) on ne signale rien.
- Revisionnages : `_stViews` découpe les passages d'une vidéo en visionnages (nouveau visionnage = ~25 % de la vidéo revue, 10 % après 14 jours ; un
  retour en arrière, une scène revue ou une vidéo finie plus tard n'en ouvrent pas), affichés dans le détail de la vidéo (`_stViewRows`). `_stRuns`
  regroupe par série : 1re fois, « Revu dans la foulée » (< 14 jours), Revisionnage 1, 2… (rubrique « Revisionnages », toujours depuis le début du suivi).
  Fonction `stats_known` = vidéos déjà vues avant leur 1re lecture mesurée (temps « ? ») : cochées à leur 1re ouverture du journal, ou cochées un jour d'avant dans une
  copie quotidienne (`private.ticked`, rempli par un déclencheur sur `progress_history`) ; une coche mise et enlevée le même jour n'y est pas ;
  elle ne renvoie que des identifiants de vidéos.
- **Règles « sauté »** (24/12/2026, demande du propriétaire : le site doit comprendre seul, sans qu'il ait à masquer). Il **décoche tout avant de revoir** une série :
  décocher ne doit rien changer (`ever` = la synchro garde `v:false`). Aller sur une vidéo déjà vue ne saute rien ; une vidéo déjà vue n'est jamais sautée. Seule une vraie
  lecture (`ST_REAL_S` = 10 min, ou 20 % d'une vidéo courte) peut faire sauter des vidéos ; revenir avant dans les 14 jours met le saut en attente, repasser par-dessus le
  remet. Mêmes idées pour les épisodes dans une vidéo. Toute retouche : rejouer ces cas (vrai saut, essai court, retour, revisionnage décoché, deux endroits en parallèle).
- Détail par épisode seulement si la vidéo a des chapitres « Épisode N » ; sinon estimation (`≈`). Suivi commencé le 22/12/2026, rien avant.
- Tests : remplacer `fetch` pour `rpc/stats_*`, ou utiliser un profil `sv_test_…` et supprimer ses lignes ensuite.

## Journal complet (`js/journal.js`) — données brutes, pour plus tard
- Demande du propriétaire (22/12/2026) : **enregistrer le maximum, même sans l'afficher**, pour ne jamais manquer d'une donnée. Nouvelle fonction
  du lecteur ou du site → ajouter un `jrLog('type', { … })` (avec `typeof jrLog === 'function'`).
- Il **observe seulement** : aucune erreur n'en sort (`_jrTry`), ne jamais y mettre de logique de lecture ou de synchro.
- Table `watch_events` (1 ligne = 1 évènement : `page` = ouverture du site, `seq`, heure, `type`, vidéo, position, `d` = détails). Types : `site ouvre pret
  demarre lit pause saut fin ferme attente vitesse son image erreur vu 'pas vu' position clic reglages beta 'plein ecran' pip tv ensemble cache visible
  fenetre reseau quitte bug chapitre chapitres qualite ailleurs navigue liste suite apercu menu choix message repli synchro profil maj retour gel degel admin`.
  `d.via` = geste qui a causé l'action (`auto` = aucun, `système …` = écran verrouillé / écouteurs, `lecteur iPhone`, `synchro`, `ensemble`, `veille`) ;
  `d.qm` = pendant le marquage rapide ; `d.tv` = sur la TV ; `d.emb` = repli Embedly. Valeur absente = non / zéro.
- `ailleurs` = vus et positions changés par un autre appareil, un autre onglet ou un import (`_jrElsewhere` ; `pos` = `id:avant>après`, seulement un recul
  > 30 s ou une avance > 10 min : sert à retrouver une position perdue). `chapitre` = épisode atteint ; `chapitres` = chapitres locaux de l'appareil.
- Chromecast : la `<video>` du PC n'est qu'une copie, ses évènements sont ignorés ; l'état de la TV est relevé par `_jrTv`. Repli Embedly : `jrPlayer`.
- `received_at` = heure du serveur (`at` = horloge de l'appareil, qui peut être fausse).
- `watch_segments.ctx` (`jrPass`) = contexte d'un passage, en secondes : `mu` sans son, `fs` plein écran, `hi` onglet caché, `nf` autre fenêtre devant,
  `pi` PiP, `en` regarder ensemble ; `vo` volume, `h` hauteur d'image, `sn`/`ss` coupures, `ac` souris/doigt/clavier en action, `ia` plus longue durée sans geste, `n` page, `ver`, `tz`, `emb` repli Embedly, `f` raison de l'arrêt.
- Table `progress_history` : photo de la progression, 1 par profil et par jour (faite par `events_save`). Sert à dater ce qui a été coché, et de sauvegarde.
- Envoi par `events_save` toutes les 2 min, à la mise en arrière-plan et au retour. Lecture : seulement avec le jeton du menu Admin
  (`admin_events`), ou en SQL. Jamais noté : texte tapé, IP, position géographique, identifiant de
  synchro complet, noms donnés aux profils et profils importés. Environ 200 octets par évènement.

## Menu admin (`js/admin.js`) — réservé au propriétaire
- **Personne ne doit savoir qu'il existe** (demande du propriétaire) : rien de visible tant que l'appareil n'est pas connecté (`.adm-only` sur l'entrée du menu ☰,
  Ctrl+Maj+D inactif), entrée par un geste discret (`_admTaps`), fenêtre du code neutre. Ne jamais ajouter de texte, message ou bouton visible qui en parle.
- Le code secret est choisi par le propriétaire dans l'éditeur SQL de Supabase (`select private.admin_set_code('…');`, 8 caractères minimum ; le changer
  déconnecte tous les appareils). **Ne jamais le demander, l'écrire dans le dépôt ni le noter** ; seule son empreinte bcrypt est dans `private.admin_code`.
- `admin_login` (8 erreurs = 15 min d'attente) → jeton par appareil (`sv_admin_v1`, 180 jours sans utilisation), exigé par `admin_overview`, `admin_events`,
  `admin_export` (`private.admin_check`, refus = HTTP 403 `PT403` → l'appareil est déconnecté). Le schéma `private` n'est pas exposé par l'API.
- Réellement protégé : journal, liste des profils, copie. Seulement **caché** (`body:not(.is-admin) .adm-only`) : mode développeur, choix du profil
  dans les statistiques ; la table `progress` reste ouverte (choix du propriétaire).
- La fenêtre se ferme **seulement avec ✕** (ni clic à côté, ni Échap : demande du propriétaire).
- Onglets : Profils (appareils et leur version, 📊, 📖, 💾 copie), Journal (un jour à la fois,
  noms en clair dans `ADM_EV` : y ajouter chaque nouveau type de `jrLog`), Place utilisée (limite gratuite 500 Mo).
- **Pas de bouton de suppression, voulu** : le propriétaire la demande à Claude, qui la fait en SQL (sauvegarde dans `Documents/StreamVault-sauvegardes` d'abord,
  puis `progress`, `progress_history`, `watch_segments`, `watch_events`, `private.hidden_skips`, `private.ticked`). Ne pas remettre le bouton.
- **Piège** : par l'API, Supabase refuse tout `DELETE`/`UPDATE` sans `WHERE` (`safeupdate`, erreur 400), même dans une fonction ; l'éditeur SQL, lui, l'accepte.
  Une fonction appelée par le site doit donc être essayée **par l'API** (HTTP), pas seulement en SQL.
- La copie est au format `streamvault-stats` (réimportable avec 📥 dans les statistiques) avec toutes les lignes brutes dans `complet`.
- Le contenu de la base peut avoir été écrit par n'importe qui : tout passe par `_escHtml`. Le journal ne note ni texte ni valeur choisie dans `#adminOverlay`.

## Nettoyage (`js/clean.js`) — masquer, jamais supprimer
- Demande du propriétaire (24/12/2026) : garder l'interdiction de supprimer un profil, mais pouvoir le rendre propre après des essais. Choix retenu : **masquer**
  (réversible). Entrées : 🧹 dans la carte du profil (menu Admin, ouvre sur « Tout ») et à côté de 📥 dans les statistiques ; pas pour les profils importés.
- `watch_segments.hidden_at` / `watch_events.hidden_at` (même heure = même nettoyage) et `private.hidden_skips` (sauts, `unit` = « Épisode N » ou `''` pour la
  vidéo entière, `upto` = sauts jusqu'à cette heure ; un vrai saut plus tard réapparaît). `stats_get` ne renvoie plus les lignes masquées : tous les appareils sont propres.
- Fonctions avec jeton : `admin_hide`, `admin_show`, `admin_hidden`. Publique : `stats_hidden` (sauts à ne plus montrer + vidéos dont une lecture est masquée,
  pour qu'elles ne deviennent pas « sautées »), appliquée par `isHid` dans `_stModel`.
- Une ligne = une vidéo pendant une séance. Masquer une lecture masque aussi le journal de cette vidéo à ce moment (± 10 min) et les sauts qu'elle avait créés.
  Les lignes du journal se masquent aussi une par une (menu Admin → Journal, `_adm.pick`). La copie 💾 garde tout dans `complet`.
- « Remettre aussi en non vu » : seulement sur son propre profil (`_ctxSetWatched`, comme le clic droit). On ne touche jamais à la progression des autres.

## Vue d'un profil (`js/view.js`) — ouverte depuis le menu Admin (👁️ Voir son site)
- La page se recharge avec `sessionStorage.sv_view_v1` = identifiant du profil : tout le site se comporte comme sur son appareil, et suit sa lecture en direct.
  Bandeau `.view-bar` en bas (état, « Suivre sa lecture », « Quitter la vue »). Sans jeton admin sur l'appareil, la vue ne s'ouvre pas.
- **Rien ne doit pouvoir être écrit, ni chez lui ni chez nous.** Trois protections, à garder toutes les trois : `localStorage` remplacé par une copie en
  mémoire (d'où `view.js` chargé AVANT tout autre script), écritures Supabase bloquées dans `fetch` (`VIEW_READ` = seules fonctions permises : y ajouter
  toute nouvelle fonction de **lecture** utile), et `window.svView` dans `supabase.js` (`_put`, `syncNow`, `saveWithSync`), `stats.js`, `journal.js`.
- Les données du profil passent par `svView.clean` (retire de quoi former du HTML : n'importe qui peut écrire dans `progress`).
- Direct (`changed` / `steer`) : son appareil enregistre sa position toutes les ~3 s ; la vue relit `updated_at` toutes les 3 s. Position qui avance = il regarde ;
  immobile 10 s = « Pas en lecture » (pause ou site fermé : impossible à distinguer). Pause, saut ou autre vidéo choisis dans la vue → on arrête de suivre.
- Élément du menu ☰ à cacher pendant une vue : classe `view-hide`.
- Tests : deux ports locaux (= deux stockages) sur une fausse base commune, et compter les écritures reçues du port de la vue.

## Système de bêta (`js/beta.js`)
Interrupteurs **par appareil** (non synchronisés), dans Menu ☰ → ⚙️ Réglages → 🧪 Fonctionnalités bêta (plus dans le mode dev)
(interrupteur général + une case par fonctionnalité ; l'interrupteur général est rallumé une fois sur chaque appareil
quand `BETA_DEFAULTS_V` augmente, avec les bêtas `def: true`, puis le choix manuel est respecté, voir `_betaDefaults`).
Pour ajouter une bêta :
1. ajouter une entrée dans `BETA_FEATURES` (`id`, `label`, `desc`, optionnel `select` pour un réglage, optionnel `onChange(on)`,
   optionnel `def: true` = cochée par défaut tant que la case n'a jamais été changée) ;
2. dans le code : `if (betaOn('mon-id')) { ... }`, ou en CSS `body.beta-mon-id ...` ;
3. pour réagir au lecteur : `betaPlayerReady(player)` est appelé dans `loadVideo` (événements play/pause/ended).
Bêta existantes : `real-time-grab` (⏱️ lit la vraie position), `overlay-mode` (🪟 header flottant sans logo, caché
pendant la lecture via `body.ov-idle` ; liste repliée sur le bord gauche, `body.ov-side-open` au survol (souris seulement : `pointerenter` + `pointerType`) ou au clic/toucher
(ouvrir au survol tactile faisait retomber le clic sur une vidéo de la liste),
`body.ov-pinned` quand ancrée avec 📌, zone invisible `#ovScrim` à droite de la liste ouverte (non ancrée) : un toucher la referme sans rien déclencher dessous, réglage `betaOpt('overlay-mode','pinned')` ; zone du bord 48 px, arrêtée au-dessus des
commandes du lecteur ; libellé « CHAPITRE » masqué).
Bêtas essayées puis retirées (déc. 2026, jugées inutiles par le propriétaire) : bouton « épisode suivant dans la vidéo »,
liste par épisode dans la liste de gauche. Ne pas les reproposer.
Alerte de nouvelle version (pour tous, dans `app.js`, `_upCheck`) : lit `version.txt` (quelques octets) en ligne
toutes les 10 s, seulement si la page est affichée (et au retour sur l'onglet) ; bandeau `#svUpdate` « Recharger » qui re-télécharge chaque fichier avec
`cache:'reload'` puis recharge. C'est pour ça que `SV_VERSION` et `version.txt` doivent changer ensemble à chaque push.
En plein écran le bandeau est invisible (hors de `.container`) : `svUpdateNotice(ver)` affiche à la place le bouton
`.cp-upd` « 🔔 Mettre à jour » dans la barre du lecteur (plein écran seulement ; ✕ sur le bandeau le retire aussi).
Devenues des fonctions du lecteur (ne plus les chercher dans beta.js) : lecteur intégré, lecteur personnalisé,
épisode suivant auto, épisode suivant muet (supprimé), minuteur de veille, bouton « activer le son », écran noir.
La barre de recherche a été retirée (à refaire plus tard, en mieux).

## Vérifier ses changements
- `node --check js/*.js` pour la syntaxe.
- Tester avec Playwright en local (`file://`), en bloquant le réseau ; `data` est un `let` global (pas `window.data`).
- Pour le lecteur, utiliser un faux `player` (l'iframe externe n'est pas testable hors ligne).
