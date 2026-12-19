# Buzzer 🔔

Le quiz de la famille : **la télé affiche le jeu, les téléphones servent de manettes**.
Hébergé sur le NAS (Docker), sans compte ni installation pour les joueurs.

## Les trois écrans

| Adresse | Pour qui | Rôle |
|---|---|---|
| `http://NAS:18110/tv` | le PC branché en HDMI sur la télé | plateau de jeu (plein écran : F11) |
| `http://NAS:18110/j` | chaque joueur, sur son téléphone | manette : réponses, buzzer |
| `http://NAS:18110/admin` | l'animateur | lancer, piloter, régler (code animateur) |

Les joueurs scannent le QR code affiché sur la télé, tapent leur prénom, choisissent leur
niveau (enfant jusqu'à 14 ans, ado de 15 à 20 ans, adulte) et leur avatar.

## Les manches

- 🧠 **Culture générale** : une question par niveau, 4 / 6 / 8 propositions (réglable).
- 🔍 **Zoom mystère** et 🖼️ **Photos à deviner** : l'image floue se dévoile peu à peu.
- 🎵 **Blind test** : extraits Deezer de 30 s (Internet requis) + tes MP3.
- 🔴 **Buzzer** : le premier qui buzze répond à voix haute, l'animateur valide.
  Les enfants peuvent buzzer tout de suite, les ados après 2 s, les adultes après 4 s.

Points : de 500 à 1 000 selon la rapidité. En équipes, le score est la moyenne des membres.

## Installation sur le NAS Synology

1. Copier ce dossier sur le NAS (par exemple `/volume1/docker/buzzer`).
2. Dans `docker-compose.yml`, changer `ADMIN_PIN`.
3. Container Manager → Projet → Créer → choisir le dossier → Construire et démarrer.
4. Ouvrir `http://ADRESSE-DU-NAS:18110/tv` sur le PC relié à la télé.

Les téléphones doivent être sur le même Wi-Fi que le NAS (un QR code Wi-Fi pour les invités
se règle dans la page animateur), ou passer par un proxy inversé HTTPS de DSM
(penser à activer WebSocket dans les en-têtes personnalisés).

## Ton contenu (dossier `data/`)

- `data/images/` : photos à deviner, le nom du fichier est la réponse.
- `data/blindtest/` : MP3 nommés « Artiste - Titre.mp3 ».
- `data/questions/` : questions perso en JSON (voir le `LISEZMOI.txt` de chaque dossier).

Après un ajout : page animateur → Réglages → « Recharger le contenu ».

## Développement

```
npm install
npm start            # http://localhost:8090
npm test             # moteur de jeu
python3 test/screens.py   # partie complète simulée + captures (serveur lancé, ADMIN_PIN=1234)
```

Pilotage au clavier sur la page télé : Espace = suivant, P = pause, S = lancer,
O / N = bonne ou mauvaise réponse au buzzer.
