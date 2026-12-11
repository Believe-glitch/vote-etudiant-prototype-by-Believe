# URKIMeVote – Université Révérend Kim

**URKIMeVote** est le prototype du site de vote pour les élections étudiantes de Lingwala et N’djili :
CP, CPA et secrétaire de chaque promotion, président et vice-président de l’université.

Le circuit de travail : **VS Code → GitHub → Render → Neon**.

| Outil | Rôle |
|---|---|
| **VS Code** | Tu lis, modifies et testes le code sur ton PC. |
| **GitHub** | Garde toutes les versions du code. |
| **Render** | Fait tourner le serveur et donne l’adresse publique du site. |
| **Neon** | Héberge la base de données PostgreSQL (étudiants, codes, votes). |

---

## 1. Installer les outils (une seule fois)

1. **Git** : télécharge-le sur <https://git-scm.com/downloads>, installe-le en gardant les choix proposés.
2. **Node.js** : sur <https://nodejs.org>, prends la version marquée **LTS**, installe-la en gardant les choix proposés.
3. **Ferme puis rouvre VS Code** pour qu’il trouve Git et Node.js.
4. Vérifie dans le terminal de VS Code (menu **Terminal → Nouveau terminal**) :

   ```
   node --version
   git --version
   ```

   Chaque commande doit afficher un numéro de version (Node.js 22.12 ou plus récent).

---

## 2. Lancer le site sur ton PC

1. Décompresse le fichier `vote-etudiant-prototype.zip`.
2. Dans VS Code : **Fichier → Ouvrir le dossier…** et choisis le dossier `vote-etudiant-prototype`.
3. Ouvre un terminal (**Terminal → Nouveau terminal**) et installe les bibliothèques :

   ```
   npm install
   ```

4. Crée le fichier des réglages : dans l’explorateur de VS Code (à gauche), clic droit sur
   `.env.exemple` → **Copier**, puis clic droit dans le vide → **Coller**, et renomme la copie
   en `.env` (exactement, avec le point au début).
5. Remplis `.env` en suivant les explications qu’il contient :
   - `DATABASE_URL` : l’adresse **pooled** de Neon (bouton **Connect** dans Neon) ;
   - `CODE_SECRET` : une longue clé au hasard. Pour en fabriquer une :

     ```
     node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
     ```

   - `DONNEES_DEMO=oui` et un `DEMO_MOT_DE_PASSE` de ton choix.
6. Lance le serveur :

   ```
   npm run dev
   ```

   Ouvre <http://localhost:3000> dans ton navigateur. Au premier démarrage, le site crée
   tout seul les tables dans Neon et ajoute les données de démonstration.

   `npm run dev` redémarre le serveur à chaque fois que tu enregistres un fichier.
   Pour l’arrêter : **Ctrl + C** dans le terminal.

### Comptes de démonstration

| Identifiant | Rôle | Adresse |
|---|---|---|
| `appariteur` | Import de la liste officielle des étudiants | <http://localhost:3000/admin/> |
| `superviseur` | Candidats, ouverture des votes, dévoilement | <http://localhost:3000/admin/> |
| `distributeur` | Remise des codes | <http://localhost:3000/admin/> |
| `observateur` | Consulte tout, ne modifie rien | <http://localhost:3000/admin/> |

Le mot de passe des quatre comptes est celui que tu as mis dans `DEMO_MOT_DE_PASSE`.
Le compte `appariteur` est ajouté tout seul au démarrage s’il manque (sans toucher aux autres comptes).

---

## 3. Scénario de démonstration (pour la présentation)

Ouvre trois fenêtres : une pour le **distributeur**, une pour le **superviseur**, et un
**téléphone** pour l’étudiant. Une fenêtre de navigation privée permet d’être connecté
à deux comptes en même temps.

1. **Distributeur** → onglet *Inscription et codes* → choisis Lingwala, Sciences informatiques, L2.
   Tape un nom (ex. « Matondo », postnom « Lusala », prénom « Jonas ») → *Inscrire et remettre le code*.
   L’étudiant apparaît dans la liste de sa promotion, et son code s’affiche
   **une seule fois** : note-le. Le bouton *Imprimer la liste* donne une liste d’émargement.
2. **Superviseur** → onglet *Candidats et séances* → même promotion → sur le CP, durée **3** minutes →
   *Ouvrir le vote*.
3. **Visiteur** (sur le vidéoprojecteur) → *Résultats* → clique sur le CP en cours :
   la page attend le dévoilement en montrant la participation en direct.
4. **Téléphone** → page d’accueil → tape le code → vote pour le CP. Essaie de revoter :
   c’est refusé. Essaie un faux code : refusé aussi.
5. À la fin du décompte, le vote se ferme tout seul. **Superviseur** → *Dévoiler les résultats* :
   la page projetée lance l’animation.
6. **Observateur** → onglet *Journal* : toutes les actions sont tracées, sans aucun code.

La démonstration compte **24 promotions** (251 étudiants fictifs) : Informatique, Droit, Médecine,
Communication et Sciences économiques à Lingwala ; Informatique, Santé publique et Sciences
économiques à N’djili. Chaque promotion a ses candidats et leurs portraits dessinés. Sur une
démonstration déjà en ligne, les promotions qui manquent sont ajoutées toutes seules au démarrage
(une seule fois), sans toucher à ce qui existe (`src/base/demo.js`, `PROMOTIONS_DEMO_AJOUTEES`).

Cas particuliers déjà prêts dans la démonstration :
- **L3 Génie logiciel (Lingwala), secrétaire** : un seul candidat → *Déclarer élu(e) d’office* ;
- **L1 Santé publique (N’djili), CPA** : aucun candidat → poste vacant ;
- **Présidence** : une séance par site ; choisis avant le vote le mode de dévoilement.

Pour **repartir propre avant la présentation** : **superviseur** → onglet *Nettoyage* →
*Tout remettre comme au départ* (retape ton mot de passe et écris `EFFACER`). Voir la section 11.

---

## 4. Envoyer le code sur GitHub (depuis VS Code)

1. Dans la barre de gauche de VS Code, clique sur l’icône **Contrôle de code source**
   (les trois ronds reliés).
2. Clique sur **Publier sur GitHub**, accepte la connexion à ton compte, choisis
   **dépôt public** (pour que ton doyen puisse voir le code) ou privé.
3. VS Code envoie le code. Le fichier `.env` ne part **pas** : c’est voulu, il contient tes secrets.

Ensuite, après chaque modification :
1. Onglet **Contrôle de code source** → écris un court message (ex. « Ajout de la faculté de droit ») ;
2. **Valider** (Commit), puis **Synchroniser les modifications** (Push).

Render met alors le site en ligne à jour tout seul.

---

## 5. Mettre le site en ligne sur Render

1. Sur <https://dashboard.render.com> : **New → Web Service**, puis choisis ton dépôt `vote-etudiant-prototype`.
2. Réglages :
   - **Region** : *Frankfurt (EU Central)* (la même région que ta base Neon) ;
   - **Build Command** : `npm install` ;
   - **Start Command** : `npm start` ;
   - **Instance Type** : *Free* pour la démonstration.
3. Dans **Environment Variables**, ajoute :

   | Nom | Valeur |
   |---|---|
   | `DATABASE_URL` | la même adresse Neon que dans ton `.env` |
   | `CODE_SECRET` | **la même clé** que dans ton `.env` |
   | `NODE_ENV` | `production` |
   | `DONNEES_DEMO` | `oui` |
   | `DEMO_MOT_DE_PASSE` | le même mot de passe que dans ton `.env` |

4. **Create Web Service**. Après quelques minutes, Render affiche l’adresse du site,
   du genre `https://urkim-evote.onrender.com`.

Le service gratuit **s’endort après 15 minutes sans visite** et met environ une minute à se
réveiller. Ouvre le site quelques minutes avant de le montrer. Pour le vrai scrutin, prends
une offre payante (pas de mise en veille) ou un serveur de l’université.

Ton PC et Render utilisent la même base Neon : un code généré sur l’un marche sur l’autre,
à condition que `CODE_SECRET` soit identique des deux côtés.

---

## 6. Les tests automatiques

Les tests vérifient chaque règle du vote : faux code, double vote, mauvaise promotion,
vote fermé, résultats cachés, rôles, remplacement de code, égalité, second tour, journal…

Ils utilisent une **base à part**, entièrement vidée à chaque lancement :

1. Dans Neon : **Databases → New database**, nomme-la `tests`.
2. Copie son adresse (bouton **Connect**, en choisissant la base `tests`) dans `.env`,
   à la ligne `TEST_DATABASE_URL=`. **Jamais** l’adresse de ta vraie base.
3. Lance :

   ```
   npm test
   ```

   Chaque ligne `ok` est une règle vérifiée. À la fin : `# fail 0`.

Lance les tests après chaque modification importante : si tu as cassé une règle sans le
vouloir, ils te le diront.

---

## 7. Comment le projet est organisé

```
vote-etudiant-prototype/
├── serveur.js                 Point de départ : lance le serveur
├── src/
│   ├── configuration.js       Lecture des réglages (.env)
│   ├── application.js         Assemblage : sécurité, pages, routes
│   ├── base/
│   │   ├── schema.sql         Les tables et les règles de la base
│   │   ├── installation.js    Création des tables et des scrutins au démarrage
│   │   ├── connexion.js       Connexion à PostgreSQL
│   │   └── demo.js            Les données de démonstration
│   ├── services/              La logique du vote (sans rien de web)
│   │   ├── vote.js            Enregistrement d’un vote et ses 5 vérifications
│   │   ├── codes.js           Fabrication et vérification des codes
│   │   ├── distribution.js    Remise et remplacement des codes, statistiques
│   │   ├── corrections.js     Corrections de la liste (nom, code, retrait, promotion)
│   │   ├── scrutins.js        Séances, dévoilement, second tour, candidats
│   │   ├── resultats.js       Calcul des élus et des égalités
│   │   ├── direct.js          Le direct (décompte et participation en temps réel)
│   │   ├── sessions.js        Connexions des étudiants et des officiels
│   │   ├── limiteur.js        Blocage des essais ratés à répétition
│   │   ├── journal.js         Journal des actions des officiels
│   │   ├── nettoyage.js       Nettoyage du superviseur (votes, codes, sessions…)
│   │   └── erreurs.js         Les erreurs expliquées à l’utilisateur
│   └── routes/                Les adresses de l’API (/api/…)
│       ├── public.js          Ouvertes à tous
│       ├── etudiant.js        Espace étudiant
│       ├── admin.js           Connexion des officiels, statistiques, journal
│       ├── admin-codes.js     Distributeurs (et corrections de la liste)
│       ├── admin-scrutins.js  Superviseur
│       └── admin-nettoyage.js Nettoyage (superviseur)
├── public/                    Les pages du site (HTML, CSS, JavaScript)
│   ├── index.html             Accueil
│   ├── candidats.html         Candidats
│   ├── voter.html             Espace de vote de l’étudiant
│   ├── resultats.html         Résultats et animation du dévoilement
│   ├── regles.html, apropos.html
│   ├── admin/                 Espace officiels
│   ├── css/style.css          L’apparence de tout le site
│   ├── images/                L’écusson de l’université et l’icône du site
│   ├── polices/               La police des titres (Poppins)
│   └── js/                    Le JavaScript de chaque page
├── scripts/creer-admin.js     Création d’un compte officiel
└── tests/                     Les tests automatiques
```

La règle de séparation : **`services/` décide, `routes/` reçoit les demandes, `public/` affiche**.
Pour changer une règle du vote, regarde d’abord dans `services/`.

---

## 8. Modifications courantes

**Changer un texte d’une page** : modifie le fichier `.html` correspondant dans `public/`.

**Changer les couleurs** : en haut de `public/css/style.css`, les variables `--encre`, `--accent`…

**Créer un vrai compte officiel** (après avoir rempli `.env`) :

```
npm run creer-admin -- jean.kabeya "Jean Kabeya" distributeur
```

Le mot de passe est demandé au clavier. Rôles possibles : `appariteur`, `superviseur`, `distributeur`, `observateur`.

**Modifier un compte existant** (nom ou mot de passe, sans changer le rôle) :

```
npm run modifier-admin -- jean.kabeya --nom "Jean Kabeya Mbuyi"
npm run modifier-admin -- jean.kabeya --mot-de-passe
npm run modifier-admin -- jean.kabeya --identifiant jean.kabeya.mbuyi
```

Le second mot de passe est demandé au clavier, comme à la création.

**Ajouter une faculté, une promotion ou des étudiants** : dans Neon, **SQL Editor**, par exemple :

```sql
insert into faculte (sigle, nom) values ('ECO', 'Sciences économiques')
on conflict (sigle) do nothing;   -- ne fait rien si elle existe déjà

insert into promotion (campus_id, faculte_id, niveau, filiere)
select c.id, f.id, 'L2', '' from campus c, faculte f
where c.sigle = 'LIN' and f.sigle = 'ECO';

insert into etudiant (promotion_id, matricule, nom, postnom, prenom) values
  (12, '2026-LIN-1001', 'Kabeya', 'Mukendi', 'Jean');
```

(remplace `12` par le numéro de la promotion). Redémarre ensuite le serveur : les scrutins
CP, CPA et secrétaire de la nouvelle promotion sont créés tout seuls.

---

## 9. La remise des codes

Deux façons de remettre les codes, toutes deux réservées au **distributeur** :

### a) Les coupons, pour toute une promotion (onglet *Coupons*)

1. **Préparer les coupons** : un code est créé d’un coup pour chaque étudiant de la promotion qui
   n’en a pas encore (par exemple après l’import de la liste officielle). **Les codes ne s’affichent
   qu’une fois**, le temps d’imprimer.
2. **Imprimer** :
   - *les coupons* : 8 par page A4, à découper. Chacun porte le nom, la promotion, **le code**,
     un QR code qui ouvre le site (il ne contient pas le code), 3 étapes et « Code personnel » ;
   - *la liste de signature* : N°, nom, matricule, heure, signature. **Aucun code dessus**.
   Puis cliquer sur *J’ai imprimé*. Le site prévient si on quitte la page avant.
3. **Dans l’auditoire** : appeler l’étudiant, vérifier sa carte, lui donner **son** coupon, le faire signer.
4. **Clôturer la distribution** : cocher les coupons **non remis** (pas de signature). Leurs codes sont
   annulés tout de suite. Un absent reçoit plus tard un nouveau code au bureau (méthode b).

Règles : une seule distribution en cours par promotion ; si l’impression a raté, *Refaire les coupons*
annule les codes du lot raté (sauf un code qui a déjà voté) et en crée de nouveaux ; un coupon qui a
déjà servi à voter ne peut pas être déclaré « non remis ». Les codes annulés de cette façon ne
comptent pas comme des « codes remplacés » dans les statistiques. Tout est noté au journal.
Le code : `src/services/coupons.js`, `public/js/admin/coupons.js`, tests `tests/coupons.test.js`.

### b) Un par un, au bureau (onglet *Inscription et codes*)

Pour les retardataires, les codes perdus et les absents du jour de la distribution.

- Le distributeur choisit le site, la faculté et la promotion, puis **cherche l’étudiant dans la
  liste officielle** (nom ou matricule) et clique sur *Remettre le code* (affiché une seule fois).
- **Étudiant hors liste** : s’il n’est vraiment pas sur la liste, *Ajouter hors liste…* demande son
  nom et un **motif obligatoire** (« inscrit en retard : attestation montrée », « oublié dans la liste
  du secrétariat », ou autre). Il est marqué **« Hors liste »** : pastille et motif dans la liste,
  « (hors liste) » sur les listes imprimées. Le superviseur, l’observateur et l’appariteur ont le
  filtre *Hors liste seulement* et le total pour toute l’université. Si un import de la liste
  officielle le contient plus tard, la mention disparaît ; sinon, l’import le garde (jamais retiré
  comme « absent »).
- Si un nom identique existe déjà dans la promotion, le site prévient : soit c’est la même personne
  (utiliser *Remplacer (perdu)*), soit c’est un homonyme (confirmer).
- La liste se filtre par nom et s’imprime (liste d’émargement avec une colonne *Signature*).
  **Les codes n’apparaissent jamais sur la liste** : une liste avec les codes donnerait le droit
  de vote de toute la promotion à celui qui la trouve.
- **Corriger la liste** (bouton *Corriger…* sur chaque ligne) : le **distributeur** et le **superviseur** peuvent
  - corriger le nom, le postnom, le prénom ou le matricule (faute de frappe) ;
  - changer l’étudiant de promotion (son ancien code est supprimé, le distributeur lui en remet un nouveau) ;
  - annuler son code (il ne marche plus tout de suite ; ses votes déjà faits restent comptés) ;
  - le retirer de la liste s’il a été inscrit par erreur.

  On ne peut ni retirer ni changer de promotion un étudiant **qui a déjà voté**. Chaque correction
  demande un motif (sauf la faute de frappe) et est notée au journal. Le superviseur corrige,
  mais il ne crée **jamais** de code : c’est le distributeur qui les remet.
- La colonne **A voté** montre pour quels postes l’étudiant a déjà voté (✓ CP, ✓ CPA…), jamais
  **pour qui**. Au remplacement d’un code perdu, le site rappelle les postes déjà votés : le
  nouveau code ne pourra pas revoter pour eux.
- L’observateur consulte les listes, sans pouvoir les modifier (l’appariteur aussi).
- Côté étudiant, les **tirets du code se placent tout seuls**, dès qu’une partie est finie (comme
  les « / » d’une date de carte bancaire) : il tape `L2INF`, le tiret apparaît ; puis `LIN`, le
  second tiret apparaît (les sites LIN et NDJI sont reconnus). Sous le champ, une aide vérifie en
  direct : faculté inconnue, site inconnu, caractère interdit (0, O, 1, I, L), « Encore 3 caractères »,
  puis « ✓ Le code est complet ».
- Après la connexion, l’étudiant **reste sur l’accueil** : un message « Connexion réussie » lui
  indique combien de votes l’attendent, et c’est lui qui clique sur *Mes votes*.
- En démonstration, la plupart des étudiants fictifs ont déjà reçu leur code ; les deux derniers
  de chaque promotion pas encore. Les candidats fictifs ont un portrait dessiné (dossier
  `src/base/photos-demo`) ; un vrai candidat reçoit sa vraie photo depuis l’onglet *Candidats et séances*.

### L’import de la liste officielle (appariteur)

L’appariteur importe la liste des étudiants envoyée par le secrétariat (onglet *Listes officielles*) :

1. **Déposer le fichier** : Excel (`.xlsx`) ou CSV. Le bouton *Télécharger le modèle Excel* donne
   `public/modeles/modele-liste-urkimevote.xlsx` (colonnes Nom, Postnom, Prénom, Matricule, Niveau,
   Faculté, Filière, Site, avec un exemple et un mode d’emploi). Le site trouve tout seul la ligne des
   titres, même s’il y a un titre au-dessus, et reconnaît les titres courants (« POST-NOM », « PROMOTION »…).
2. **Compléter ce qui manque** : si le site, la faculté ou le niveau ne sont pas dans le fichier (une liste
   d’une seule promotion, avec juste les noms), la page les demande une fois pour tout le fichier.
3. **L’aperçu** (rien n’est encore enregistré) :
   - les **lignes ignorées** (nom manquant, site inconnu, promotion inconnue…) et les **doublons** ;
   - les **nouveaux étudiants**, les **corrections** de nom, les **changements de promotion** ;
   - les **étudiants absents du fichier** : ils sont retirés de la liste (case à décocher pour les garder),
     sauf ceux qui **ont déjà voté**, toujours gardés ;
   - une alerte si le fichier contient beaucoup moins d’étudiants que la liste actuelle ;
   - les **facultés et promotions qui n’existent pas encore** (ex. « L1 · Sciences politiques ») :
     une case *Créer ces facultés et promotions pendant l’import* les crée avec leurs votes. Le sigle
     d’une nouvelle faculté est proposé d’après son nom (Sciences politiques → POL). Les sites, eux,
     ne se créent pas ici.
4. **Appliquer** : tout est enregistré d’un coup et noté au journal (« Liste officielle importée »).

Règles importantes :
- le **matricule est facultatif**. S’il est là, il reconnaît l’étudiant même si son nom a changé. Sinon,
  le site compare les noms, et un nom presque identique (« Ester » / « Esther ») est proposé comme
  *correction probable*, que l’appariteur confirme ou refuse ;
- seules les **promotions présentes dans le fichier** sont comparées : une liste de L2 ne touche pas aux autres ;
- **pendant un vote ouvert, l’import est bloqué** ;
- les étudiants importés **n’ont pas encore de code** : le distributeur le leur remettra ;
- l’appariteur voit la liste des inscrits, mais ne remet pas de code et n’ouvre pas de vote.

Le code est dans `src/services/import-liste.js` (lecture, comparaison, enregistrement) et
`public/js/admin/import.js` (la page). Les tests : `tests/import.test.js`.

### La structure de l’université (appariteur)

Onglet *Structure de l’université* : les **sites**, les **facultés** (avec leur sigle de 3 lettres)
et leurs **promotions** (niveau et filière), site par site. L’appariteur ajoute, corrige et supprime ;
le superviseur et l’observateur consultent.

- **Chaque nouvelle promotion reçoit ses votes** (CP, CPA, secrétaire) ; chaque nouveau site, sa
  séance pour la présidence.
- Le **sigle** d’un site (LIN) ou d’une faculté (INF) et le **niveau** d’une promotion (L2) sont dans
  les codes (L2INF-LIN-…) : ils ne changent plus dès qu’un code a été créé avec eux. Les noms et la
  filière, oui.
- On ne supprime qu’une **promotion vide** (aucun étudiant, aucun candidat, aucun vote) et une
  **faculté sans promotion**.
- Le niveau s’écrit avec une lettre et un chiffre : G1, L2, M1, B3…

Pour le site réel (base vide), l’ordre est : créer les sites et facultés ici, puis importer les
listes (les promotions peuvent être créées pendant l’import). Le code est dans
`src/services/structure.js` et `public/js/admin/structure.js`. Les tests : `tests/structure.test.js`.

---

## 9 ter. Le bureau de vote (vote sur place, dans un isoloir)

Avec des codes distribués en avance, un étudiant peut donner ou vendre son code. Le **bureau de
vote** ferme cette faille : l’étudiant vote sur place, après vérification de son identité, et
aucun code ne quitte le bureau.

**Deux modes, au choix du superviseur pour chaque poste** (onglet *Candidats et séances*, champ
*Mode de vote*, avant l’ouverture ; le formulaire *Toute la promotion en une fois* a aussi un
choix *Mode*) :

| Mode | Comment on vote |
|---|---|
| **En ligne, avec les codes** | Sur son téléphone, avec son code. Le superviseur peut **en plus** ouvrir un *bureau d’appoint* sur un site (bouton dans la séance), pour ceux qui n’ont pas de téléphone ou ont perdu leur code. |
| **Au bureau de vote seulement** | Uniquement dans un isoloir. Un code tapé en ligne est refusé : *Ce vote se fait au bureau de vote*. |

Le mode se verrouille à l’ouverture. Dans tous les cas, **une seule voix par étudiant et par
poste** : s’il a voté en ligne, le bureau le refuse ; s’il a voté au bureau, son code ne sert plus
pour ce poste.

**Le jour du vote (onglet *Bureau de vote*)**

1. **Installer les isoloirs** : sur chaque tablette ou téléphone qui servira d’isoloir, un
   distributeur (ou le superviseur) se connecte, ouvre *Bureau de vote*, choisit le site et touche
   *Installer un isoloir sur cet appareil*. L’appareil se déconnecte du compte et devient
   *Isoloir 1*, *Isoloir 2*… Il ne sert plus qu’à voter (page `/isoloir`, sans menu).
2. **Vérifier l’identité** : l’agent (le distributeur, sur son propre téléphone) demande la carte
   d’étudiant, ou à défaut le nom complet, et cherche l’étudiant (les mots peuvent être dans
   n’importe quel ordre). Les choix *Faculté* et *Promotion* resserrent la recherche ; quand une
   seule promotion vote au bureau, elle est choisie automatiquement.
3. **Autoriser** : *Autoriser à voter · Isoloir 1*. L’isoloir affiche les bulletins de la
   promotion de l’étudiant, **jamais son nom**. L’étudiant vote seul ; l’isoloir dit *Votre vote
   est enregistré* puis revient en attente. Sans activité pendant 3 minutes, il se libère tout seul.
4. Un étudiant absent de la liste s’ajoute *hors liste* dans *Inscription et codes*, comme avant.

L’**observateur** voit l’état des isoloirs (libre, occupé) et le nombre de passages, sans noms.

**Le secret du vote reste entier** : l’isoloir vote avec le code de l’étudiant (le sien, ou un code
créé pour l’occasion, que personne ne voit et qui est annulé à la sortie). Le choix ne va que dans
le compteur de voix, sans heure ni ordre : rien ne relie un étudiant à son choix, même pour
l’agent qui l’a vu entrer dans l’isoloir.

Le code est dans `src/services/bureau.js`, `src/routes/bureau.js`, `public/js/admin/bureau.js`
et `public/js/isoloir.js`.

---

## 10. Ouvrir plusieurs votes d’un coup et voir les résultats en grand

- **Ouverture groupée** : dans l’onglet *Candidats et séances*, quand une promotion est choisie, la carte
  *Toute la promotion en une fois* ouvre les postes cochés (CP, CPA, secrétaire) avec la même
  durée. Un vote qui ne peut pas s’ouvrir (un seul candidat, déjà ouvert…) est signalé et laissé
  de côté. Un bouton ferme d’un coup tous les votes ouverts de la promotion.
- **Accueil** : il montre au plus 3 votes en cours (ceux qui se ferment le plus tôt) et un lien
  *Voir tous les votes en cours* vers la page Résultats, qui a les filtres.
- Page **Résultats** : quatre filtres (site, faculté, promotion, poste). Sur téléphone, ils sont
  repliés derrière le bouton *Filtrer*, qui montre combien de filtres sont choisis, ex. *Filtrer (2)*.
- **Résultat en plein écran** : un clic sur *Voir le résultat* (page Résultats, *Mes votes* ou
  Candidats) ouvre une fenêtre au centre, sur un fond sombre ; la page derrière est bloquée et
  l’animation se joue (*Rejouer* et *Fermer* en haut, un clic à côté ou la touche Échap pour sortir).
  Sur téléphone, la fenêtre prend tout l’écran. Le code est dans `public/js/resultat-anime.js`.
  Le lien direct `/resultats?scrutin=12` reste utilisable pour projeter.

- **Espace étudiant** : un étudiant connecté voit d’abord ce qui le concerne. *Mes votes* suit
  chacun de ses postes (pas encore ouvert → ouvert → voté → résultats dévoilés, avec le nom de
  l’élu) ; le menu affiche *Mes votes* en premier, avec le nombre de votes qui l’attendent ; les
  pages Candidats et Résultats s’ouvrent sur sa promotion et la présidence, avec un bouton
  *Voir toute l’université*. Un visiteur sans code ne voit aucun changement.

---

## 10 bis. Le Mur des élus

Page publique **/elus** (lien « Élus » dans le menu) : les étudiants élus par leurs camarades.

- **Année en cours** : la présidence (président(e) et vice-président(e), en grandes cartes), puis les
  délégués de chaque promotion (CP, CPA, secrétaire), avec un filtre site → faculté → promotion.
  **Rien à remplir à la main** : un élu apparaît dès que son résultat est dévoilé (un second tour
  remplace le premier). La page se met à jour toute seule.
- **Anciens élus** : au départ, le message « Ici seront présentés tous les candidats élus à partir
  de l’année académique 2026-2027 ». Ensuite, un choix d’année.
- **Onglet *Mur des élus* (superviseur ; l’observateur voit sans modifier)** :
  - **Démonstration** : activer / désactiver des élus **fictifs** (tirés des candidats de démo, avec
    une année passée fictive). Un bandeau « Démonstration » prévient les visiteurs ; tant qu’elle est
    activée, les vrais élus ne sont pas affichés ;
  - **Clôturer l’année et commencer la suivante** : les élus de l’année sont copiés dans « Anciens élus »,
    puis le mur repart de zéro (seuls les résultats dévoilés ensuite comptent). Impossible pendant un
    vote ouvert ; noté au journal.
- *Tout remettre comme au départ* (Nettoyage) vide aussi les archives et revient à l’année en cours.

Le code : `src/services/mur-des-elus.js`, `src/routes/mur.js`, `public/elus.html`, `public/js/elus.js`,
`public/js/admin/mur.js`. Les tests : `tests/mur.test.js`.

## 11. Le nettoyage (superviseur)

Onglet *Nettoyage*, réservé au superviseur, pour remettre le site en ordre après des essais :

| Nettoyage | Ce qu’il fait |
|---|---|
| Effacer les votes d’un scrutin | Le scrutin revient « en préparation » ; ses candidats sont gardés. |
| Effacer tous les votes | Tous les scrutins reviennent « en préparation » ; les seconds tours d’essai sont supprimés. |
| Annuler les codes remis | D’une promotion ou de toutes. Les étudiants restent dans la liste mais doivent recevoir un nouveau code. Un étudiant qui avait déjà voté ne peut pas revoter avec le nouveau code. |
| Déconnecter tout le monde | Ferme toutes les sessions, sauf celle du superviseur. |
| Tout remettre comme au départ | Votes, codes, listes et candidats reviennent à la démonstration. **Seulement si `DONNEES_DEMO=oui`.** |

Les protections :
- il faut **retaper son mot de passe** et écrire le mot **`EFFACER`** ;
- **impossible pendant qu’un vote est ouvert** ;
- **le journal n’est jamais effacé** : chaque nettoyage y est noté (qui, quand, combien).

En dernier recours (base abîmée), on peut encore tout effacer depuis Neon : **SQL Editor** →
`drop schema public cascade; create schema public;`, puis redémarrer le serveur.

---

## 12. L’identité visuelle (nom, logo, couleurs)

- **Le nom** s’écrit `URKIMeVote` : le « e » toujours en minuscule.
- **Le logo** est écrit directement dans l’en-tête de chaque page (`<span class="logo-mot">`) :
  les lettres sont du texte, et le V est un petit dessin (une coche qui sort d’un téléphone).
  Son apparence se règle dans `public/css/style.css`, section « Le logo URKIMeVote ».
  Le « e », le téléphone et le V restent toujours en or. Sur un fond clair, ajoute la classe
  `sur-clair` : les lettres deviennent foncées.
- **L’icône de l’onglet** est `public/favicon.svg` ; celle des téléphones, `public/images/icone-180.png`.
- **Les numéros de version sont automatiques.** Dans les pages, la feuille de style, le script du
  thème et les icônes s’écrivent avec `?v=auto` (ex. `/css/style.css?v=auto`). Au démarrage, le
  serveur remplace `auto` par une empreinte du fichier : dès qu’il change, les navigateurs prennent
  la nouvelle version ; tant qu’il ne change pas, ils le gardent en mémoire (pages plus rapides).
  Il n’y a plus rien à changer à la main (`src/services/pages.js`).
- **Les couleurs des cartes** suivent une règle, décrite en tête de la section « Cartes » de
  `style.css` : trait bleu pour un contenu, pas de trait pour un outil (filtres, formulaires), cadre
  or seulement pour un vote ouvert ou les élus, trait rouge pour ce qui efface.
- **Le logo en image**, pour tes diapositives et tes documents : `public/images/logo-urkimevote-fond-fonce.png`
  (lettres blanches, à poser sur un fond bleu) et `logo-urkimevote-fond-clair.png` (lettres bleues, pour
  un fond blanc). Leur fond est transparent.
- **Les couleurs** sont des variables, tout en haut de `public/css/style.css` : le bleu et le blanc
  dominent, le noir sert aux boutons principaux, et l’or (`--or`) est réservé au logo, à l’Espace
  officiels et aux **votes ouverts** (leur carte est encadrée d’or). Change une valeur, tout le site suit.
- **Le mode clair et le mode sombre** : le bloc `[data-theme="sombre"]` du même fichier donne les
  couleurs du mode sombre. Le petit fichier `public/js/theme.js` choisit le mode : le site s'ouvre
  en mode clair et, à la **première visite**, une fenêtre demande « Mode clair ou sombre ? » (un clic
  sur le rond change le mode en direct, *Continuer* retient le choix dans le navigateur). Elle ne
  s'affiche ni sur l'Espace officiels, ni sur un résultat ouvert pour la projection. Ensuite, on
  change de mode avec le bouton ◐. Sur téléphone, ce
  bouton rond est dans la barre du haut, à côté du menu, sur toutes les pages.
- **Le menu** : sur ordinateur, les liens sont dans la barre du haut ; sur téléphone et tablette,
  ils sont dans le menu « trois barres » (géré aussi par `public/js/theme.js`).
- **L’écusson de l’université** est dans `public/images/` (deux tailles). Il est affiché dans le bandeau
  de l’accueil (dans la barre du haut sur téléphone), en bas des pages et sur la connexion des officiels. Pour le vrai scrutin, demande à
  l’université l’autorisation d’utiliser son écusson.
- **La police des titres** (Poppins) est dans `public/polices/`, avec sa licence libre.

---

## 13. Sécurité : ce qui est déjà en place

- Le code complet n’est **jamais** rangé dans la base : seulement son empreinte (HMAC-SHA-256).
- Les règles du vote sont vérifiées par le **serveur**, et les plus importantes par la **base** elle-même.
- **Secret du vote** : la participation et les voix sont dans deux tables sans lien, sans heure.
- Les mots de passe des officiels sont protégés avec **Argon2**.
- Les essais ratés à répétition sont bloqués (codes et mots de passe).
- Le journal des officiels ne peut être **ni modifié ni effacé**.
- Politique de sécurité du contenu (CSP) : aucun script venu d’ailleurs ne peut s’exécuter.

### Avant un vrai scrutin

1. Une **base Neon neuve**, avec `DONNEES_DEMO=non` et sans `DEMO_MOT_DE_PASSE`.
2. Préparer les listes : soit importer les inscrits fournis par l’université, soit inscrire chaque étudiant au moment où il vient chercher son code.
3. Créer les **vrais comptes** officiels avec `npm run creer-admin`, avec des mots de passe solides.
4. Un **nouveau** `CODE_SECRET`, gardé secret.
5. Un hébergement **sans mise en veille** (offre payante ou serveur de l’université).
6. Une **répétition complète** avec de faux codes et de faux candidats.
7. Faire valider les règles par l’administration et la commission.

---

## 14. En cas de problème

| Message | Solution |
|---|---|
| `La variable DATABASE_URL est manquante` | Le fichier `.env` n’existe pas, ou n’est pas nommé exactement `.env`. |
| `CODE_SECRET doit contenir au moins 32 caractères` | Fabrique une clé avec la commande de la section 2. |
| `'npm' n'est pas reconnu…` | Node.js n’est pas installé, ou VS Code n’a pas été redémarré. |
| `password authentication failed` | L’adresse Neon est mal copiée : recopie-la depuis le bouton **Connect**. |
| `Code inconnu ou plus valide` alors que le code est bon | `CODE_SECRET` est différent entre ton PC et Render. |
| Le site en ligne met une minute à répondre | Normal avec l’offre gratuite de Render : il se réveillait. |
