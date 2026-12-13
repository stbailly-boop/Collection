# My Rock & Metal Collection

Première version locale de consultation de collections musicales, sans données fictives ni service externe. Python 3.10 ou plus récent suffit ; aucune dépendance supplémentaire n'est nécessaire.

## Installation et démarrage

```sh
python3 app.py
```

Ouvrir **http://127.0.0.1:8000** sur le même ordinateur. Arrêter le serveur avec Ctrl+C. Le port peut être modifié, par exemple `PORT=8080 python3 app.py`. Le serveur écoute uniquement sur l'interface locale : ne pas l'exposer sur Internet ou sur un réseau partagé. Cette version ne possède pas de comptes utilisateurs ; toute personne ayant accès à la session locale peut consulter la collection.

## Importer les données

1. Dans Google Sheets, se connecter avec son compte Google autorisé, puis sélectionner **Fichier → Télécharger → Microsoft Excel (.xlsx)**. Aucun identifiant Google n'est transmis à l'application.
2. Dans l'application, choisir **Importer un fichier XLSX**. Le classeur doit contenir exactement les noms d'onglets attendus : `Hors Maiden`, `Iron Maiden`, `Marillion` et `Tee shirts`. Les autres onglets ne sont pas analysés.
3. Vérifier les nombres affichés. Chaque nouvel import remplace l'import précédent après confirmation. Si la lecture échoue, l'ancien import reste intact.

Le classeur Google Sheets fourni n'était pas accessible depuis l'environnement de développement ; son contenu et sa structure n'ont donc pas pu être analysés ni vérifiés. L'import détecte les colonnes du fichier fourni, sans présumer de leurs noms. La première ligne non vide de chaque onglet est considérée comme l'en-tête ; les lignes suivantes non vides sont comptées comme articles. Les colonnes sans titre reçoivent un libellé d'affichage, sans modification du fichier source. Les formules sont affichées selon leur dernière valeur enregistrée dans le classeur, ou sous forme de formule si aucune valeur enregistrée n'est disponible. Les formats Excel (notamment dates et zéros ajoutés par un format numérique) ne sont pas interprétés : les valeurs numériques brutes peuvent donc différer de l'affichage dans Excel.

Le classeur original complet est conservé et téléchargeable depuis l'application, avec ses formules, formats et autres onglets. Les cellules textuelles, notamment les références et leurs zéros initiaux, sont conservées dans la vue. L'application ne modifie pas Google Sheets et n'envoie aucune donnée à des API externes.

## Utilisation

Menu latéral rétractable (bouton ☰) : **Accueil** (indicateurs et graphiques cliquables, sélection d'albums, derniers ajouts), **Toutes mes collections**, une page par collection (indicateurs, graphiques et tableau propres), **Statistiques** (choix des collections, de la dimension, du type de graphique, tableau croisé, prix, qualité des données), **Recherche avancée** (critères multiples ET/OU sur plusieurs collections, recherches enregistrées), **Gestion des collections** (ajout, modification, suppression, doublons potentiels) et **Administration** (import XLSX, classeur original, sauvegarde JSON, export CSV, préférences).

Tableaux : tri par colonne (Maj+clic pour un tri multiple), filtres par colonne (`texte`, `>1990`, `<=2000`, `1980..1989`, `=CD`, `vide`), recherche insensible aux accents, déplacement des colonnes par glisser-déposer, redimensionnement, affichage/masquage, colonnes figées, en-têtes fixes, regroupement avec sous-totaux, pagination 25/50/100/250, sélection multiple, modes tableau et galerie, export CSV du résultat filtré. Les préférences d'affichage sont mémorisées dans le navigateur. Les pochettes ne figurent pas dans le classeur : la galerie affiche des vignettes générées (initiales), sans image inventée.

Les modifications faites dans l'application sont enregistrées dans la base locale ; le classeur original reste intact. Les articles ajoutés reçoivent la date du jour (colonne « Ajouté le »).

## Authentification (Gestion et Administration)

Les pages **Gestion des collections** et **Administration** demandent un mot de passe.

- **En local** : au premier lancement, un mot de passe est généré et affiché dans le terminal (haché dans `~/.collection/admin.json`). Pour le changer : `python3 app.py --set-password`, ou variable `COLLECTION_ADMIN_PASSWORD`. Les écritures (`/api/save`, `/api/refresh`, `/api/import`, `/api/source`) sont refusées (401) sans session ; cookie `HttpOnly`/`SameSite=Strict`, expiration 8 h, ralentissement après échecs.
- **Sur GitHub Pages** : site statique, donc pas de vraie authentification serveur. Définissez le secret de dépôt `ADMIN_PASSWORD` (Settings → Secrets and variables → Actions) ; son empreinte PBKDF2 est publiée dans `data.json` et vérifiée dans le navigateur. Sans secret, ces pages sont désactivées. Ce verrou protège l'interface mais pas les données : `data.json` et `cds2014-3.xlsx` restent publics tant que le dépôt l'est.

## Mise à jour des données depuis `cds2014-3.xlsx`

- **En local** : remplacez `cds2014-3.xlsx`, puis **Administration → ↻ Mettre à jour depuis cds2014-3.xlsx** (ou `python3 app.py --import cds2014-3.xlsx`). Toutes les données, y compris les modifications faites dans l'application, sont remplacées.
- **En ligne** : remplacez `cds2014-3.xlsx` sur la branche `main` ; le workflow `.github/workflows/pages.yml` exécute les tests, régénère `data.json` (`python3 app.py --export-static data.json`) et republie le site. Sur le site publié, les modifications sont stockées uniquement dans le navigateur du visiteur ; après une mise à jour du classeur, elles sont mises de côté (téléchargeables dans l'Administration) et les données du classeur sont réaffichées.

## Mise en ligne (GitHub Pages)

Le site est servi en statique à partir de `data.json`, sans serveur Python. Réglage : Settings → Pages → Source : **GitHub Actions**. Le dépôt étant public, les données du classeur le sont aussi.

## Sauvegarde et maintenance

Les données sont stockées dans `~/.collection/collection.sqlite3` (droits locaux restreints). Arrêter l'application avant de sauvegarder ou restaurer ce fichier. Un autre emplacement peut être défini avec `COLLECTION_DATA_DIR`. Télécharger également le classeur source avant un nouvel import pour conserver l'ancienne version. Pour vérifier le code : `python3 -m unittest -v test_app.py`.

## Périmètre et limites

Application locale mono-utilisateur, sans authentification ni synchronisation automatique avec Google Sheets (import manuel du fichier XLSX). Le classeur ne contient ni labels, ni pochettes, ni dates d'acquisition : ces indicateurs ne sont donc pas inventés (les dates n'existent que pour les articles ajoutés dans l'application). Les artistes des tee-shirts ne sont pas comptés dans « Artistes et groupes ». Les graphiques sont dessinés en SVG sans bibliothèque externe. L'export XLSX filtré, l'historique des modifications et les sauvegardes automatiques ne sont pas encore disponibles. Les performances au-delà de quelques dizaines de milliers de lignes n'ont pas été validées.

## Doublons et éditions

Un même titre présent plusieurs fois correspond à des éditions différentes : l'application ne supprime, ne fusionne et ne déduplique **jamais** les lignes. Les totaux affichent séparément articles (éditions), titres distincts et exemplaires (somme de `Nb`).

## Import du classeur `cds2014-3.xlsx`

`python3 app.py --import cds2014-3.xlsx` importe le classeur en ligne de commande. Les lignes de totaux, de notes et les lignes vides sont écartées (compte rendu affiché) ; l'onglet Marillion, sans en-tête, et l'onglet Tee shirts, présenté en deux listes côte à côte, sont traités spécifiquement. Les libellés de colonnes vides ou erronés (« Joe Keery » pour le support) sont déduits du contenu ; le classeur original reste intact.
