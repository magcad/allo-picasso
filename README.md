# Allô Picasso ?

Tu dessines, ton voisin devine, et tout part en vrille. Le téléphone arabe dessiné, à jouer en famille, chacun sur son téléphone.

👉 **[Jouer](https://magcad.github.io/allo-picasso/)** : magcad.github.io/allo-picasso

Rien à installer, aucun compte. Inspiré du principe de Gartic Phone, sans lien avec lui.

## Jouer

1. Sur un ordinateur relié à la télé : ouvrir le site, « Ouvrir l'écran télé ». Un QR code s'affiche.
2. Chacun le scanne avec l'appareil photo de son téléphone et donne son prénom (3 joueurs minimum).
3. Le premier arrivé choisit le rythme et lance la partie.
4. À la fin, les albums défilent : bouton « Suite » sur le téléphone de l'auteur, sur celui du
   premier arrivé, ou flèches du clavier de l'ordinateur.
5. Chacun vote pour le plus beau dessin (pas le sien), puis peut enregistrer les albums en images.

Sans télé, « Créer une partie » sur un téléphone suffit : la révélation défile sur tous les écrans.

**Mode Prophéties** (choisi au salon par celui qui lance) : chacun prédit l'année à venir d'un joueur
tiré au sort. La prédiction se déforme, et la dernière phrase de l'album devient l'oracle officiel.

Tant que tout le monde n'a pas validé, « Modifier » permet de reprendre sa phrase ou son dessin.

**En attendant les autres**, ceux qui ont fini gribouillent ensemble sur un mur commun, montré aussi sur
la télé (chacun sa couleur, un mur neuf à chaque tour), et touchent la tête d'un autre pour lui envoyer
une émoticône animée.

**Un téléphone s'éteint, change de réseau, recharge la page ?** Il retrouve sa place et son dessin
en cours. S'il ne revient pas, « Passer son tour » apparaît chez ceux qui attendent. Un joueur qui
change de téléphone rejoint avec le code et choisit « Je suis … ».

## Comment ça marche

Même principe que Ski7Laux : modules ES natifs, aucun build, site statique sur GitHub Pages.

Il n'y a pas de serveur de jeu. Les messages passent par deux relais MQTT publics (EMQX et HiveMQ),
**chiffrés sur le téléphone** (AES-GCM) avec une clé tirée du code de la partie, qui ne leur est
jamais envoyé. Chaque message est un registre que son auteur seul écrit ; tour en cours, révélation
et résultats se déduisent de l'ensemble (`src/game.js`). Aucun téléphone n'est maître. HiveMQ
conserve les messages, EMQX non : les joueurs se redonnent donc entre eux ce qui manque
(`Room.ask`), et un seul des deux relais suffit. Ces relais sont gratuits et sans garantie.

```
src/game.js     règles, fonctions pures
src/room.js     salon : chiffrement, registres, rattrapage     src/mqtt.js  protocole
src/main.js     état, actions, choix de l'écran                src/screens.js  écrans
src/draw.js     planche à dessin, relecture animée             src/album.js  images souvenirs
app.css         une couleur de fond par étape                  fonts/  Titan One, Fredoka (licence OFL)
src/wall.js     mur de gribouillis                             src/emotes.js  émoticônes animées
src/ideas.js    phrases proposées                              src/qr.js  QR code
```

```bash
python tools/serve.py     # http://localhost:8127
node --test               # règles, protocole, chiffrement

À chaque mise en ligne, changer la version dans `src/version.js` et `index.html` (un test le vérifie).
```

`test/partie.html` joue une partie entière avec quatre joueurs et une télé, à travers les vrais
relais (`?n=8`, `?mode=propheties`, `?cas=absent`, `?cas=chrono`, `?cas=modif`, `?cas=mur`). `?j=2` dans l'adresse du jeu donne un second joueur
dans le même navigateur.

Le jeu s'est d'abord appelé Gribouille : ce nom reste dans les clés de stockage du navigateur et du
salon, pour ne pas perdre les souvenirs déjà enregistrés.
