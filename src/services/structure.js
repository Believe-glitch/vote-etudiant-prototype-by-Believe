// La structure de l'université : sites, facultés, promotions (avec leur filière).
//
// L'appariteur la tient à jour (onglet « Structure de l'université »), ou la
// complète pendant l'import d'une liste. Règles pour que rien ne casse :
//   - le sigle d'une faculté (INF) ou d'un site (LIN) et le niveau d'une
//     promotion (L2) sont dans les codes (L2INF-LIN-…) : ils ne changent plus
//     dès qu'un code a été créé avec eux ;
//   - on ne supprime qu'une promotion vide (aucun étudiant, aucun candidat,
//     aucun vote commencé), une faculté sans promotion ;
//   - chaque nouvelle promotion reçoit ses votes (CP, CPA, secrétaire), et
//     chaque nouveau site sa séance pour la présidence.

import { ErreurMetier } from './erreurs.js';
import { noterAuJournal } from './journal.js';
import { nettoyerNom } from './distribution.js';
import { creerScrutinsManquantsDans } from '../base/installation.js';

const FORME_SIGLE_SITE = /^[A-Z]{2,5}$/;
const FORME_SIGLE_FACULTE = /^[A-Z]{3}$/;
const FORME_NIVEAU = /^[A-Z][0-9]$/;

// « inf » → « INF » ; les accents disparaissent (« ÉCO » → « ECO »).
export function normaliserSigle(texte) {
  return String(texte ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '');
}

export function normaliserNiveau(texte) {
  return String(texte ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// Propose un sigle de 3 lettres à partir du nom de la faculté :
// « Sciences économiques » → ECO, « Communication » → COM, « Théologie » → THE.
// Les mots trop généraux (sciences, faculté, de…) sont sautés. Si le sigle
// existe déjà, on essaie d'autres lettres du même mot.
const MOTS_SANS_SENS = new Set(['de', 'des', 'du', 'la', 'le', 'les', 'et', 'en', 'd', 'l', 'a', 'aux', 'au',
  'science', 'sciences', 'faculte', 'facultes', 'institut', 'ecole']);

export function proposerSigle(nom, pris = []) {
  const dejaPris = new Set(pris.map(normaliserSigle));
  const mots = String(nom ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .split(/[^A-Z]+/).filter(Boolean);
  const utiles = mots.filter((m) => !MOTS_SANS_SENS.has(m.toLowerCase()));
  const lettres = (utiles.length ? utiles : mots).join('');
  if (lettres.length === 0) return null;
  const candidats = [];
  if (lettres.length >= 3) candidats.push(lettres.slice(0, 3));
  // Première lettre + deux autres lettres du mot, dans l'ordre.
  for (let i = 1; i < lettres.length; i++) {
    for (let j = i + 1; j < lettres.length; j++) candidats.push(lettres[0] + lettres[i] + lettres[j]);
  }
  const libre = candidats.find((c) => !dejaPris.has(c));
  if (libre) return libre;
  for (const lettre of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const essai = (lettres + 'XX').slice(0, 2) + lettre;
    if (!dejaPris.has(essai)) return essai;
  }
  return null;
}

// ---------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------

export async function etatStructure(sql) {
  const campus = await sql`
    select c.id, c.sigle, c.nom,
      exists (select 1 from code_vote co join etudiant e on e.id = co.etudiant_id
              join promotion pr on pr.id = e.promotion_id where pr.campus_id = c.id) as a_des_codes
    from campus c order by c.id`;
  const facultes = await sql`
    select f.id, f.sigle, f.nom,
      exists (select 1 from code_vote co join etudiant e on e.id = co.etudiant_id
              join promotion pr on pr.id = e.promotion_id where pr.faculte_id = f.id) as a_des_codes,
      (select count(*)::int from promotion where faculte_id = f.id) as promotions
    from faculte f order by f.nom`;
  const promotions = await sql`
    select pr.id, pr.campus_id, pr.faculte_id, pr.niveau, pr.filiere,
      (select count(*)::int from etudiant where promotion_id = pr.id) as etudiants,
      exists (select 1 from code_vote co join etudiant e on e.id = co.etudiant_id where e.promotion_id = pr.id) as a_des_codes,
      exists (select 1 from scrutin s left join candidat ca on ca.scrutin_id = s.id
              where s.promotion_id = pr.id and (s.statut <> 'preparation' or ca.id is not null)) as a_des_votes
    from promotion pr
    order by pr.niveau, pr.filiere`;
  return {
    campus: campus.map((c) => ({ id: c.id, sigle: c.sigle, nom: c.nom, aDesCodes: c.a_des_codes })),
    facultes: facultes.map((f) => ({
      id: f.id, sigle: f.sigle, nom: f.nom, aDesCodes: f.a_des_codes, promotions: f.promotions,
    })),
    promotions: promotions.map((p) => ({
      id: p.id, campusId: p.campus_id, faculteId: p.faculte_id, niveau: p.niveau, filiere: p.filiere,
      etudiants: p.etudiants, aDesCodes: p.a_des_codes,
      supprimable: p.etudiants === 0 && !p.a_des_votes,
    })),
  };
}

// ---------------------------------------------------------------------
// Contrôles communs
// ---------------------------------------------------------------------

function verifierNom(nom, quoi) {
  const propre = nettoyerNom(nom);
  if (propre.length < 2) throw new ErreurMetier(`Indiquez le nom ${quoi}.`);
  if (propre.length > 80) throw new ErreurMetier('Nom trop long (80 caractères au plus).');
  return propre;
}

async function verifierSigleFaculteLibre(tx, sigle, saufId = 0) {
  if (!FORME_SIGLE_FACULTE.test(sigle)) {
    throw new ErreurMetier('Le sigle d’une faculté fait exactement 3 lettres (ex. INF, DRO, ECO).');
  }
  const [pris] = await tx`select nom from faculte where sigle = ${sigle} and id <> ${saufId}`;
  if (pris) throw new ErreurMetier(`Le sigle ${sigle} est déjà pris par « ${pris.nom} ».`, 409);
}

async function verifierNomFaculteLibre(tx, nom, saufId = 0) {
  const [pris] = await tx`select sigle from faculte where lower(nom) = lower(${nom}) and id <> ${saufId}`;
  if (pris) throw new ErreurMetier(`La faculté « ${nom} » existe déjà (${pris.sigle}).`, 409);
}

function verifierNiveau(niveau) {
  const n = normaliserNiveau(niveau);
  if (!FORME_NIVEAU.test(n)) throw new ErreurMetier('Le niveau s’écrit avec une lettre et un chiffre (ex. L1, G2, M1).');
  return n;
}

async function verifierPromotionLibre(tx, { campusId, faculteId, niveau, filiere }, saufId = 0) {
  const [prise] = await tx`
    select id from promotion
    where campus_id = ${campusId} and faculte_id = ${faculteId} and niveau = ${niveau}
      and lower(filiere) = lower(${filiere}) and id <> ${saufId}`;
  if (prise) throw new ErreurMetier('Cette promotion existe déjà.', 409);
}

// ---------------------------------------------------------------------
// Sites
// ---------------------------------------------------------------------

export async function ajouterSite(sql, adminId, { sigle, nom }) {
  return sql.begin(async (tx) => {
    const s = normaliserSigle(sigle);
    if (!FORME_SIGLE_SITE.test(s)) throw new ErreurMetier('Le sigle d’un site fait de 2 à 5 lettres (ex. LIN, NDJI).');
    const n = verifierNom(nom, 'du site');
    const [pris] = await tx`select nom from campus where sigle = ${s} or lower(nom) = lower(${n})`;
    if (pris) throw new ErreurMetier(`Ce site existe déjà (${pris.nom}).`, 409);
    const [site] = await tx`insert into campus (sigle, nom) values (${s}, ${n}) returning id`;
    await creerScrutinsManquantsDans(tx);   // sa séance pour la présidence
    await noterAuJournal(tx, adminId, 'site_ajoute', { campusId: site.id, sigle: s, nom: n });
    return { id: site.id };
  });
}

export async function modifierSite(sql, adminId, campusId, { sigle, nom }) {
  await sql.begin(async (tx) => {
    const [site] = await tx`select id, sigle, nom from campus where id = ${campusId} for update`;
    if (!site) throw new ErreurMetier('Site introuvable.', 404);
    const n = verifierNom(nom, 'du site');
    const s = sigle === undefined ? site.sigle : normaliserSigle(sigle);
    if (!FORME_SIGLE_SITE.test(s)) throw new ErreurMetier('Le sigle d’un site fait de 2 à 5 lettres (ex. LIN, NDJI).');
    if (s !== site.sigle) {
      const [code] = await tx`select 1 from code_vote co join etudiant e on e.id = co.etudiant_id
        join promotion pr on pr.id = e.promotion_id where pr.campus_id = ${campusId} limit 1`;
      if (code) throw new ErreurMetier('Des codes contiennent déjà ce sigle : il ne peut plus changer. Le nom, oui.', 409);
    }
    const [pris] = await tx`select nom from campus where (sigle = ${s} or lower(nom) = lower(${n})) and id <> ${campusId}`;
    if (pris) throw new ErreurMetier(`Ce nom ou ce sigle est déjà celui de ${pris.nom}.`, 409);
    await tx`update campus set sigle = ${s}, nom = ${n} where id = ${campusId}`;
    await noterAuJournal(tx, adminId, 'site_modifie', { campusId, avant: `${site.nom} (${site.sigle})`, apres: `${n} (${s})` });
  });
}

// ---------------------------------------------------------------------
// Facultés
// ---------------------------------------------------------------------

export async function ajouterFaculte(sql, adminId, { sigle, nom }) {
  return sql.begin((tx) => ajouterFaculteDans(tx, adminId, { sigle, nom }));
}

export async function ajouterFaculteDans(tx, adminId, { sigle, nom }) {
  const n = verifierNom(nom, 'de la faculté');
  const s = normaliserSigle(sigle);
  await verifierSigleFaculteLibre(tx, s);
  await verifierNomFaculteLibre(tx, n);
  const [faculte] = await tx`insert into faculte (sigle, nom) values (${s}, ${n}) returning id`;
  await noterAuJournal(tx, adminId, 'faculte_ajoutee', { faculteId: faculte.id, sigle: s, nom: n });
  return { id: faculte.id, sigle: s, nom: n };
}

export async function modifierFaculte(sql, adminId, faculteId, { sigle, nom }) {
  await sql.begin(async (tx) => {
    const [faculte] = await tx`select id, sigle, nom from faculte where id = ${faculteId} for update`;
    if (!faculte) throw new ErreurMetier('Faculté introuvable.', 404);
    const n = verifierNom(nom, 'de la faculté');
    const s = sigle === undefined ? faculte.sigle : normaliserSigle(sigle);
    if (s !== faculte.sigle) {
      const [code] = await tx`select 1 from code_vote co join etudiant e on e.id = co.etudiant_id
        join promotion pr on pr.id = e.promotion_id where pr.faculte_id = ${faculteId} limit 1`;
      if (code) throw new ErreurMetier('Des codes contiennent déjà ce sigle : il ne peut plus changer. Le nom, oui.', 409);
      await verifierSigleFaculteLibre(tx, s, faculteId);
    }
    await verifierNomFaculteLibre(tx, n, faculteId);
    await tx`update faculte set sigle = ${s}, nom = ${n} where id = ${faculteId}`;
    await noterAuJournal(tx, adminId, 'faculte_modifiee', { faculteId, avant: `${faculte.nom} (${faculte.sigle})`, apres: `${n} (${s})` });
  });
}

export async function supprimerFaculte(sql, adminId, faculteId) {
  await sql.begin(async (tx) => {
    const [faculte] = await tx`select id, sigle, nom from faculte where id = ${faculteId} for update`;
    if (!faculte) throw new ErreurMetier('Faculté introuvable.', 404);
    const [promotion] = await tx`select 1 from promotion where faculte_id = ${faculteId} limit 1`;
    if (promotion) throw new ErreurMetier('Cette faculté a encore des promotions : supprimez-les d’abord.', 409);
    await tx`delete from faculte where id = ${faculteId}`;
    await noterAuJournal(tx, adminId, 'faculte_supprimee', { sigle: faculte.sigle, nom: faculte.nom });
  });
}

// ---------------------------------------------------------------------
// Promotions
// ---------------------------------------------------------------------

export async function ajouterPromotion(sql, adminId, valeurs) {
  return sql.begin(async (tx) => {
    const promotion = await ajouterPromotionDans(tx, adminId, valeurs);
    await creerScrutinsManquantsDans(tx);
    return promotion;
  });
}

// Sans créer les votes : l'appelant appelle creerScrutinsManquantsDans ensuite
// (une seule fois pour tout un import).
export async function ajouterPromotionDans(tx, adminId, { campusId, faculteId, niveau, filiere }) {
  const [site] = await tx`select id, nom from campus where id = ${campusId}`;
  if (!site) throw new ErreurMetier('Site introuvable.', 404);
  const [faculte] = await tx`select id, nom from faculte where id = ${faculteId}`;
  if (!faculte) throw new ErreurMetier('Faculté introuvable.', 404);
  const n = verifierNiveau(niveau);
  const f = nettoyerNom(filiere);
  if (f.length > 80) throw new ErreurMetier('Nom de filière trop long (80 caractères au plus).');
  await verifierPromotionLibre(tx, { campusId, faculteId, niveau: n, filiere: f });
  const [promotion] = await tx`
    insert into promotion (campus_id, faculte_id, niveau, filiere)
    values (${campusId}, ${faculteId}, ${n}, ${f}) returning id`;
  await noterAuJournal(tx, adminId, 'promotion_ajoutee', {
    promotionId: promotion.id, campusId, libelle: `${n}${f ? ` ${f}` : ''} · ${faculte.nom} · ${site.nom}`,
  });
  return { id: promotion.id };
}

export async function modifierPromotion(sql, adminId, promotionId, { niveau, filiere }) {
  await sql.begin(async (tx) => {
    const [promotion] = await tx`select * from promotion where id = ${promotionId} for update`;
    if (!promotion) throw new ErreurMetier('Promotion introuvable.', 404);
    const n = niveau === undefined ? promotion.niveau : verifierNiveau(niveau);
    const f = filiere === undefined ? promotion.filiere : nettoyerNom(filiere);
    if (f.length > 80) throw new ErreurMetier('Nom de filière trop long (80 caractères au plus).');
    if (n !== promotion.niveau) {
      const [code] = await tx`select 1 from code_vote co join etudiant e on e.id = co.etudiant_id
        where e.promotion_id = ${promotionId} limit 1`;
      if (code) throw new ErreurMetier('Des codes contiennent déjà ce niveau : il ne peut plus changer. La filière, oui.', 409);
    }
    await verifierPromotionLibre(tx, { campusId: promotion.campus_id, faculteId: promotion.faculte_id, niveau: n, filiere: f }, promotionId);
    await tx`update promotion set niveau = ${n}, filiere = ${f} where id = ${promotionId}`;
    await noterAuJournal(tx, adminId, 'promotion_modifiee', {
      promotionId, campusId: promotion.campus_id,
      avant: `${promotion.niveau}${promotion.filiere ? ` ${promotion.filiere}` : ''}`,
      apres: `${n}${f ? ` ${f}` : ''}`,
    });
  });
}

export async function supprimerPromotion(sql, adminId, promotionId) {
  await sql.begin(async (tx) => {
    const [promotion] = await tx`select * from promotion where id = ${promotionId} for update`;
    if (!promotion) throw new ErreurMetier('Promotion introuvable.', 404);
    const [etudiant] = await tx`select 1 from etudiant where promotion_id = ${promotionId} limit 1`;
    if (etudiant) throw new ErreurMetier('Cette promotion a des étudiants : elle ne peut pas être supprimée.', 409);
    const scrutins = await tx`select id, statut from scrutin where promotion_id = ${promotionId} for update`;
    const ids = scrutins.map((s) => s.id);
    if (scrutins.some((s) => s.statut !== 'preparation')) {
      throw new ErreurMetier('Un vote de cette promotion a déjà eu lieu : elle ne peut pas être supprimée.', 409);
    }
    if (ids.length > 0) {
      const [candidat] = await tx`select 1 from candidat where scrutin_id in ${tx(ids)} limit 1`;
      if (candidat) throw new ErreurMetier('Cette promotion a des candidats : retirez-les d’abord.', 409);
      await tx`delete from seance where scrutin_id in ${tx(ids)}`;
      await tx`delete from scrutin where id in ${tx(ids)}`;
    }
    await tx`delete from lot_coupons where promotion_id = ${promotionId}`;
    await tx`delete from promotion where id = ${promotionId}`;
    await noterAuJournal(tx, adminId, 'promotion_supprimee', {
      campusId: promotion.campus_id,
      libelle: `${promotion.niveau}${promotion.filiere ? ` ${promotion.filiere}` : ''}`,
    });
  });
}
