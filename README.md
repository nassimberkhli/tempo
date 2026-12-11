# Test colis — suivi des ventes au retrait de colis

Outil pour **mesurer si une promotion proposée au moment du retrait d'un colis fait acheter davantage** dans un commerce qui sert de point relais (Relais Pickup, Mondial Relay, etc.).

## L'idée

Un point relais touche seulement quelques centimes par colis. Le vrai intérêt est que le client vienne en magasin et **achète autre chose** pendant qu'il y est.

L'hypothèse à tester :

> Si le client voit une offre sur son téléphone (via un QR code à la caisse) quand il vient chercher son colis, il achète plus.

Rien ne prouve encore que ça marche. Cette application sert à **le prouver ou à l'infirmer avec des chiffres**, avant de proposer l'idée à un réseau ou à une enseigne.

## Le principe du test

1. **Semaine « base » (sans offre) :** le gérant note combien de colis sont retirés et ce que ces clients achètent, sans rien changer.
2. **Semaines « test » (avec offre) :** une affichette avec un QR code propose 2 ou 3 offres. Le gérant continue de noter les mêmes choses.
3. **Comparaison :** l'application calcule le nombre d'achats **pour 100 colis** avant et pendant le test. Si l'écart est trop faible, l'idée ne tient pas comme service payé par le magasin.
4. **Preuves :** le gérant joint l'export de ventes de sa caisse, la photo du ticket Z ou une feuille de comptage. Chaque fichier reçoit une empreinte SHA-256 qui permet de vérifier qu'il n'a pas été modifié.

## Ce que fait l'application

**Pour un gérant (compte magasin) :**
- **Achats :** un client venu chercher un colis a acheté tel produit (quantité, prix normal, prix promo, nom de la promo, offre montrée ou non sur le téléphone). Chaque achat est classé « base » ou « test ».
- **Colis du jour :** nombre de colis retirés par jour.
- **Pièces jointes :** export de caisse, ticket Z, photos (CSV, Excel, PDF, PNG, JPG, TXT ; 4 Mo maximum).
- **Synthèse :** tableau base / test avec achats pour 100 colis, ventes par colis, remises accordées. Export CSV de tous ses achats.

**Pour l'administrateur :** un onglet **Admin** en lecture seule avec la synthèse de tous les magasins réunis, la liste des magasins, le détail de chacun (achats, colis, fichiers) et un export CSV global.

L'application ne lit pas l'export de caisse : c'est une pièce justificative, pas une source de calcul.

## Fonctionnement technique

| Élément | Choix |
|---|---|
| Front | React 18 + Vite (`client/`) |
| API | Express, exécuté comme fonction Vercel (`api/index.js` → `server/app.js`) |
| Données | Postgres (Neon via le Marketplace Vercel), fichiers inclus (colonne `bytea`) |
| Comptes | Mot de passe haché (scrypt), session par cookie `httpOnly`, 14 jours |
| Hébergement | Vercel |

Pourquoi les fichiers sont dans la base : Vercel n'a pas de disque durable (chaque exécution repart d'un disque vide). La limite de 4 Mo vient du plafond de 4,5 Mo de Vercel sur les requêtes.

```
api/index.js      point d'entrée Vercel (toutes les routes /api/*)
server/app.js     routes de l'API, authentification, espace admin
server/db.js      connexion Postgres et création des tables
server/dev.js     serveur local de développement
client/           application React
vercel.json       build, dossier de sortie, redirection /api
```

## Variables d'environnement

| Variable | Rôle | Obligatoire |
|---|---|---|
| `DATABASE_URL` | Adresse de la base Postgres. Créée automatiquement par Vercel quand on ajoute une base au projet. | Oui |
| `INVITE_CODE` | Code demandé à l'inscription. Sans lui, n'importe qui peut créer un compte. | Conseillé en ligne |
| `ADMIN_EMAILS` | Emails (séparés par des virgules) des comptes qui voient l'onglet Admin. | Pour l'admin |

Les variables ne s'appliquent qu'aux déploiements **suivants** : redéployer après un changement.

## Déployer sur Vercel

1. Importer le dépôt GitHub dans Vercel.
2. **Root Directory** : laisser vide (racine du dépôt). **Framework Preset** : `Other`. Le reste vient de `vercel.json`.
3. **Storage** → créer une base **Postgres** : `DATABASE_URL` est ajoutée toute seule.
4. Ajouter `INVITE_CODE` et `ADMIN_EMAILS` dans les variables d'environnement.
5. Déployer (ou redéployer).
6. **Créer le compte admin en premier**, avec l'email listé dans `ADMIN_EMAILS`. Il n'y a pas de réinitialisation de mot de passe : le noter dans un gestionnaire de mots de passe.

Les tables se créent toutes seules au premier appel.

## Développement en local

Prérequis : Node 22 ou plus récent, une base Postgres.

```bash
npm install
npm --prefix client install
cp .env.example .env        # puis renseigner DATABASE_URL
npm run dev                 # front sur http://localhost:5173, API sur le port 3001
```

Utiliser une base **de test** : ne pas pointer le `.env` local vers la base des vrais magasins. Le fichier `.env` est ignoré par git.

## Limites connues

- Pas de réinitialisation de mot de passe (cela demanderait l'envoi d'emails).
- Les fichiers sont limités à 4 Mo ; une grosse photo de téléphone peut dépasser.
- L'admin est en lecture seule : un gérant corrige lui-même ses saisies.
- « Achats pour 100 colis » compte des lignes d'achat : un client qui achète trois produits compte pour trois, sauf si le gérant saisit une seule ligne par client.
- Pas de pagination : prévu pour quelques magasins, pas pour des centaines.
- La page d'offres que voit le client (derrière le QR code) n'est pas dans ce projet : ici, on enregistre et on compare, on n'affiche pas les promos.
- Le déploiement sur Vercel n'a pas été vérifié de bout en bout au moment de l'écriture de ce fichier ; l'API a été testée en local sur une vraie base Postgres.

## Avant de présenter les résultats

Ce qui rend un test crédible, c'est qu'il soit **vérifiable** : un export de caisse du magasin vaut plus que des chiffres saisis à la main. Garder une semaine « base », ne rien changer d'autre pendant le test (autre promo, jour férié), et noter les mauvais résultats comme les bons. Les chiffres de vente appartiennent au magasin : obtenir son accord écrit avant de les utiliser dans une présentation, et ne stocker aucune donnée personnelle de client.
