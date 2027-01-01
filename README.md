# Filigrane-local

Ajoute un filigrane et masque des informations sur un PDF, un JPEG, un PNG ou une photo d'iPhone (HEIC). Le résultat est un JPEG, un PNG ou un PDF composé uniquement d'images. Tout se passe dans le navigateur, même sans Internet : aucun document n'est envoyé.

Utilisable en ligne : <https://filigrane.rames.be/> (secours : <https://olivier-sgo.github.io/filigrane-local/>). La page se charge depuis Internet, mais vos documents ne quittent pas votre appareil.

## Notice

1. Téléchargez `Filigrane-local.html` sur votre ordinateur.
2. Ouvrez-le par un double-clic, dans Firefox, Chrome, Edge ou Safari. Ne l'utilisez pas dans une fenêtre d'aperçu.
3. Choisissez un document, écrivez le filigrane, tracez les zones à masquer.
4. Choisissez JPEG, PNG ou PDF, cliquez sur « Créer », puis sur le lien vert pour l'enregistrer.
5. Ouvrez le fichier obtenu pour le vérifier avant de l'envoyer.
6. Cliquez sur « Retirer le document et tout effacer ».

Pour une information confidentielle, utilisez le rectangle noir, pas le flou.

## Conteneur

```sh
docker compose up -d      # puis http://adresse-du-serveur:8095
```

Le conteneur distribue seulement la page : aucun dossier à monter, aucun envoi accepté, pas de journal d'accès, système de fichiers en lecture seule. En HTTP simple, la page elle-même circule en clair sur le réseau ; hors d'un réseau de confiance, placez-la derrière un proxy HTTPS.

**Unraid** : copiez `unraid/filigrane-local.xml` dans `/boot/config/plugins/dockerMan/templates-user/` sous le nom `my-filigrane-local.xml`, puis Docker > Add Container > Template > filigrane-local.

## Publication

À chaque envoi sur `main`, GitHub Actions vérifie que le HTML correspond aux sources, lance les tests, puis publie l'image (amd64 et arm64) sur GHCR. Docker Hub (`olivier12/filigrane-local`) s'ajoute dès que le secret `DOCKERHUB_TOKEN` existe.

## Développement

`src/` contient le code lisible ; `npm ci && npm run build` régénère le HTML, `npm test` lance les tests sur des documents fictifs.

## Limites

- Résolution : les PDF sont convertis à 300 ppp, moins pour les très grandes pages (A0 : 254 ppp). La page l'indique.
- Couleurs : les profils ICC et CMJN des PDF sont approchés, pas reproduits exactement.
- Le PDF créé ne contient que des images : son texte n'est ni sélectionnable, ni lisible par un lecteur d'écran.
- Photos HEIC : seule la photo principale est lue (ni vidéo Live Photo, ni effet HDR).
- La transparence des PNG est remplacée par du blanc.
- Un filigrane dissuade, mais peut être retiré par un logiciel de retouche.
- La politique de sécurité bloque les connexions de la page. Elle ne contrôle ni le navigateur, ni ses extensions, ni une synchronisation du dossier de téléchargements.
- Le navigateur récupère la mémoire à son rythme ; fermer l'onglet est le plus sûr.

## Licences

Code : MIT. Composants intégrés (PDF.js, libheif sous LGPL 3, polices, décodeurs) : `LICENCES-TIERCES.txt`, également affichées dans la page.
