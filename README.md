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

Choisir une collection dans le menu ou cliquer sur un compteur pour afficher les articles correspondants. La recherche partielle est insensible aux accents et à la casse ; elle peut porter sur toutes les colonnes ou sur une colonne précise. Cliquer sur un en-tête pour trier, choisir le nombre de lignes par page, ou exporter **tous les résultats filtrés et triés** en CSV UTF-8 avec séparateur point-virgule. Les valeurs pouvant être interprétées comme des formules par un tableur sont préfixées d'une apostrophe dans le CSV par sécurité. Pour conserver les zéros initiaux, importer les colonnes concernées en tant que texte dans Excel plutôt que d'ouvrir directement le CSV. Le bouton de thème mémorise le choix dans le navigateur.

## Sauvegarde et maintenance

Les données sont stockées dans `~/.collection/collection.sqlite3` (droits locaux restreints). Arrêter l'application avant de sauvegarder ou restaurer ce fichier. Un autre emplacement peut être défini avec `COLLECTION_DATA_DIR`. Télécharger également le classeur source avant un nouvel import pour conserver l'ancienne version. Pour vérifier le code : `python3 -m unittest -v test_app.py`.

## Périmètre et limites

Cette version est un socle de lecture et d'import manuel, **pas l'application complète décrite dans le cahier des charges**. Elle ne propose pas encore de synchronisation Google, d'édition ou d'administration, d'authentification multi-utilisateur, de gestion des conflits, de sauvegardes automatiques, de graphiques croisés ou tableaux croisés, d'export XLSX filtré, de galerie ou de pochettes. Les fonctions avancées de tableau et de recherche, les analyses de qualité et les statistiques autres que les comptes par collection restent à développer. Les données sont chargées dans le navigateur ; les performances sur de très grandes collections n'ont pas été validées. La conformité des données et des totaux avec le classeur réel doit être contrôlée après import.


## Doublons et éditions

Un même titre présent plusieurs fois correspond à des éditions différentes : l'application ne supprime, ne fusionne et ne déduplique **jamais** les lignes. Les totaux affichent séparément articles (éditions), titres distincts et exemplaires (somme de `Nb`).

## Import du classeur `cds2014-3.xlsx`

`python3 app.py --import cds2014-3.xlsx` importe le classeur en ligne de commande. Les lignes de totaux, de notes et les lignes vides sont écartées (compte rendu affiché) ; l'onglet Marillion, sans en-tête, et l'onglet Tee shirts, présenté en deux listes côte à côte, sont traités spécifiquement. Les libellés de colonnes vides ou erronés (« Joe Keery » pour le support) sont déduits du contenu ; le classeur original reste intact.
