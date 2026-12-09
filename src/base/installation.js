// Préparation de la base au démarrage du serveur :
//   1. créer les tables qui manquent (schema.sql) ;
//   2. remplir une base vide avec la démonstration (si DONNEES_DEMO=oui) ;
//   3. créer les scrutins et les séances de chaque promotion ;
//   4. créer les comptes admin de démonstration (si DEMO_MOT_DE_PASSE est défini) ;
//   5. démonstration : portraits dessinés des candidats, codes déjà remis.
//
// Tout est prévu pour pouvoir être relancé sans rien casser ni dupliquer.

import { readFile } from 'node:fs/promises';
import argon2 from 'argon2';
import {
  remplirStructureDemo, ajouterPromotionsDemo, ajouterCandidatsDemo, ajouterCandidatsPromotionsDemo,
  ajouterCodesDemo, creerCodesDemo, ajouterPhotosDemo,
} from './demo.js';

export async function preparerBase(sql, config) {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  // "unsafe" permet d'exécuter un fichier SQL complet. Ce n'est pas dangereux
  // ici : le texte vient de notre propre fichier, jamais d'un utilisateur.
  await sql.unsafe(schema);

  // Promotions ajoutées à une démonstration déjà en ligne (voir demo.js).
  let promotionsAjoutees = [];
  if (config.donneesDemo) {
    const [{ nombre }] = await sql`select count(*)::int as nombre from campus`;
    if (nombre === 0) await remplirStructureDemo(sql);
    promotionsAjoutees = await ajouterPromotionsDemo(sql);
  }

  await creerScrutinsManquants(sql);

  if (config.donneesDemo) {
    await ajouterCandidatsDemo(sql);
    await ajouterCandidatsPromotionsDemo(sql, promotionsAjoutees);
  }
  if (config.motDePasseDemo) await creerComptesDemo(sql, config.motDePasseDemo);
  if (config.donneesDemo) {
    await ajouterPhotosDemo(sql);
    if (config.codesDemo !== false) {
      await ajouterCodesDemo(sql, config.cleSecreteCodes);
      if (promotionsAjoutees.length > 0) {
        await sql.begin((tx) => creerCodesDemo(tx, config.cleSecreteCodes, { promotionIds: promotionsAjoutees }));
      }
    }
  }
}

// Chaque promotion a trois scrutins (CP, CPA, secrétaire) et l'université
// a un scrutin de présidence. Appelée au démarrage, et à chaque ajout d'une
// promotion ou d'un site (onglet « Structure de l'université », import).
export async function creerScrutinsManquants(sql) {
  await sql.begin((tx) => creerScrutinsManquantsDans(tx));
}

// La même chose, dans une transaction déjà ouverte.
export async function creerScrutinsManquantsDans(tx) {
  await tx`
    insert into scrutin (poste, promotion_id)
    select poste, pr.id
    from promotion pr
    cross join (values ('CP'), ('CPA'), ('SECRETAIRE')) as postes(poste)
    on conflict do nothing`;

  // La présidence attribue deux places : président (1er) et vice-président (2e).
  await tx`
    insert into scrutin (poste, promotion_id, nombre_places)
    values ('PRESIDENCE', null, 2)
    on conflict do nothing`;

  // Une séance pour le site de la promotion…
  await tx`
    insert into seance (scrutin_id, campus_id)
    select s.id, pr.campus_id
    from scrutin s
    join promotion pr on pr.id = s.promotion_id
    on conflict do nothing`;

  // … et une séance par site pour la présidence (seulement pour les
  // tours qui n'ont pas encore commencé).
  await tx`
    insert into seance (scrutin_id, campus_id)
    select s.id, c.id
    from scrutin s
    cross join campus c
    where s.poste = 'PRESIDENCE' and s.statut = 'preparation'
    on conflict do nothing`;
}

async function creerComptesDemo(sql, motDePasse) {
  // Les anciens comptes de démo s'appelaient « Superviseur (démonstration) »… : on retire la mention.
  await sql`
    update compte_admin set nom_complet = replace(nom_complet, ' (démonstration)', '')
    where identifiant in ('superviseur', 'distributeur', 'observateur')
      and nom_complet like '% (démonstration)'`;

  const [{ nombre }] = await sql`select count(*)::int as nombre from compte_admin`;
  const empreinte = await argon2.hash(motDePasse, { type: argon2.argon2id });

  // Le compte de démonstration de l'appariteur est arrivé après les autres :
  // on l'ajoute s'il manque (sans jamais toucher à un compte existant).
  await sql`
    insert into compte_admin (identifiant, nom_complet, mot_de_passe_hache, role)
    values ('appariteur', 'Appariteur', ${empreinte}, 'appariteur')
    on conflict (identifiant) do nothing`;
  if (nombre > 0) return; // on ne touche jamais à des comptes existants

  await sql`
    insert into compte_admin (identifiant, nom_complet, mot_de_passe_hache, role) values
      ('superviseur',  'Superviseur',  ${empreinte}, 'superviseur'),
      ('distributeur', 'Distributeur', ${empreinte}, 'distributeur'),
      ('observateur',  'Observateur',  ${empreinte}, 'observateur')`;
}
