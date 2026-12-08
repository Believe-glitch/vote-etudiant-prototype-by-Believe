// Les coupons de code (réservés au distributeur).
//
// Comment ça se passe :
//   1. « Préparer les coupons » d'une promotion : un code est créé d'un coup
//      pour chaque étudiant qui n'en a pas encore. Les codes sont renvoyés
//      UNE seule fois, pour l'impression (coupons à découper + liste de signature) ;
//   2. dans l'auditoire, chaque étudiant reçoit SON coupon contre signature ;
//   3. « Clôturer la distribution » : le distributeur coche les coupons non
//      remis (pas de signature). Leurs codes sont annulés : un coupon perdu
//      ou resté dans le paquet ne sert plus à rien.
//
// Règles :
//   - une seule distribution en cours par promotion ;
//   - si l'impression a raté, on « refait » les coupons : les codes du lot
//     précédent sont annulés (sauf un code qui a déjà voté : son coupon a
//     forcément été remis), puis de nouveaux codes sont créés ;
//   - un code qui a déjà voté ne peut pas être annulé à la clôture ;
//   - les codes ne sont jamais gardés en clair (seulement leur empreinte) :
//     on ne peut pas réimprimer les mêmes coupons plus tard ;
//   - tout est noté au journal, jamais les codes eux-mêmes.

import QRCode from 'qrcode';
import { ErreurMetier } from './erreurs.js';
import { noterAuJournal } from './journal.js';
import { nomComplet, lireEtudiantPourCode, insererNouveauCode } from './distribution.js';
import { libellePromotion } from './scrutins.js';

const MOTIF_NON_REMIS = 'coupon non remis';
const MOTIF_REFAIT = 'coupons refaits (impression ratée)';

async function lirePromotion(tx, promotionId) {
  const [promotion] = await tx`
    select pr.id, pr.campus_id, pr.niveau, pr.filiere, f.nom as faculte_nom, c.nom as campus_nom
    from promotion pr
    join faculte f on f.id = pr.faculte_id
    join campus c on c.id = pr.campus_id
    where pr.id = ${promotionId}`;
  if (!promotion) throw new ErreurMetier('Promotion introuvable.', 404);
  return { ...promotion, libelle: libellePromotion(promotion) };
}

// Annule des codes « sans remplacement pour perte » : ils ne comptent pas dans
// les remplacements des statistiques (même repère que le nettoyage).
async function annulerCodes(tx, codeIds, motif) {
  if (codeIds.length === 0) return;
  await tx`
    update code_vote set statut = 'annule', motif_annulation = ${motif}, annule_le = now(), par_nettoyage = true
    where id in ${tx(codeIds)} and statut = 'actif'`;
  await tx`delete from session where type = 'etudiant' and reference_id in ${tx(codeIds)}`;
}

// --- La liste des promotions, avec l'état de leurs coupons -----------------------

export async function etatCoupons(sql) {
  const promotions = await sql`
    select pr.id, pr.campus_id, pr.niveau, pr.filiere, f.nom as faculte_nom, c.nom as campus_nom,
      count(e.id)::int as inscrits,
      count(e.id) filter (where not exists (
        select 1 from code_vote co where co.etudiant_id = e.id and co.statut = 'actif'))::int as sans_code
    from promotion pr
    join faculte f on f.id = pr.faculte_id
    join campus c on c.id = pr.campus_id
    left join etudiant e on e.promotion_id = pr.id
    group by pr.id, f.id, c.id
    order by c.id, f.nom, pr.niveau, pr.filiere`;
  const lots = await sql`
    select distinct on (l.promotion_id, l.statut = 'en_distribution')
      l.id, l.promotion_id, l.statut, l.nombre, l.non_remis, l.cree_le, l.cloture_le
    from lot_coupons l
    where l.statut <> 'refait'
    order by l.promotion_id, l.statut = 'en_distribution', l.id desc`;

  return promotions.map((p) => {
    const enCours = lots.find((l) => l.promotion_id === p.id && l.statut === 'en_distribution');
    const dernier = lots.find((l) => l.promotion_id === p.id && l.statut === 'cloture');
    return {
      promotionId: p.id,
      campusId: p.campus_id,
      libelle: libellePromotion(p),
      inscrits: p.inscrits,
      sansCode: p.sans_code,
      enCours: enCours ? { lotId: enCours.id, coupons: enCours.nombre, creeLe: enCours.cree_le } : null,
      dernierLot: dernier ? {
        lotId: dernier.id, coupons: dernier.nombre, nonRemis: dernier.non_remis, clotureLe: dernier.cloture_le,
      } : null,
    };
  });
}

// --- 1. Préparer les coupons d'une promotion --------------------------------------

// Renvoie les coupons AVEC les codes en clair : c'est la seule fois qu'ils apparaissent.
//   refaire     : la distribution en cours est remplacée (impression ratée) ;
//   adresseSite : l'adresse imprimée sur les coupons et dans le QR code.
export async function preparerCoupons(sql, adminId, promotionId, { refaire = false, adresseSite, cleSecrete }) {
  const resultat = await sql.begin(async (tx) => {
    const promotion = await lirePromotion(tx, promotionId);
    // Deux distributeurs qui cliquent en même temps : un seul passe.
    await tx`select id from promotion where id = ${promotionId} for update`;

    const [enCours] = await tx`
      select id from lot_coupons where promotion_id = ${promotionId} and statut = 'en_distribution'`;
    let anciensAnnules = 0;
    if (enCours && !refaire) {
      throw new ErreurMetier(
        'Des coupons de cette promotion sont déjà en distribution. Clôturez-la, ou refaites les coupons si l’impression a raté.',
        409, { enCours: true });
    }
    if (enCours) {
      // Les codes du lot raté qui n'ont pas voté sont annulés.
      const aAnnuler = (await tx`
        select co.id from code_vote co
        where co.lot_id = ${enCours.id} and co.statut = 'actif'
          and not exists (select 1 from participation pa where pa.code_id = co.id)`).map((c) => c.id);
      await annulerCodes(tx, aAnnuler, MOTIF_REFAIT);
      anciensAnnules = aAnnuler.length;
      await tx`update lot_coupons set statut = 'refait', cloture_par = ${adminId}, cloture_le = now() where id = ${enCours.id}`;
      await noterAuJournal(tx, adminId, 'coupons_refaits', {
        promotionId, campusId: promotion.campus_id, lotId: enCours.id, codes: anciensAnnules,
      });
    }

    // Les étudiants sans code actif, dans l'ordre alphabétique (celui de la liste de signature).
    const etudiants = await tx`
      select e.id, e.hors_liste from etudiant e
      where e.promotion_id = ${promotionId}
        and not exists (select 1 from code_vote co where co.etudiant_id = e.id and co.statut = 'actif')
      order by lower(e.nom), lower(e.postnom), lower(e.prenom), e.id`;
    if (etudiants.length === 0) {
      throw new ErreurMetier('Tous les étudiants de cette promotion ont déjà un code : il n’y a aucun coupon à préparer.', 409);
    }
    const [{ avec_code: dejaAvecCode }] = await tx`
      select count(*)::int as avec_code from etudiant e
      where e.promotion_id = ${promotionId}
        and exists (select 1 from code_vote co where co.etudiant_id = e.id and co.statut = 'actif')`;

    const [lot] = await tx`
      insert into lot_coupons (promotion_id, nombre, cree_par)
      values (${promotionId}, ${etudiants.length}, ${adminId})
      returning id, cree_le`;

    const coupons = [];
    for (const { id, hors_liste: horsListe } of etudiants) {
      const etudiant = await lireEtudiantPourCode(tx, id);
      const code = await insererNouveauCode(tx, etudiant, adminId, cleSecrete);
      if (!code) continue;   // un code vient de lui être remis au bureau
      const rang = coupons.length + 1;
      await tx`update code_vote set lot_id = ${lot.id}, rang_coupon = ${rang} where id = ${code.id}`;
      coupons.push({ rang, etudiantId: id, nomComplet: nomComplet(etudiant), matricule: etudiant.matricule, horsListe, code: code.texte });
    }
    if (coupons.length !== etudiants.length) {
      await tx`update lot_coupons set nombre = ${coupons.length} where id = ${lot.id}`;
    }

    await noterAuJournal(tx, adminId, 'coupons_prepares', {
      promotionId, campusId: promotion.campus_id, lotId: lot.id, coupons: coupons.length,
    });
    return {
      lotId: lot.id, creeLe: lot.cree_le, promotion: promotion.libelle,
      coupons, dejaAvecCode, anciensAnnules,
    };
  });

  // Le QR code ouvre simplement le site : il ne contient pas le code de l'étudiant.
  const qrSvg = await QRCode.toString(adresseSite, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  return { ...resultat, adresseSite, qrSvg };
}

// --- La liste d'un lot (sans les codes) --------------------------------------------

export async function lireLot(sql, lotId) {
  const [lot] = await sql`
    select l.id, l.promotion_id, l.statut, l.nombre, l.non_remis, l.cree_le, l.cloture_le
    from lot_coupons l where l.id = ${lotId}`;
  if (!lot) throw new ErreurMetier('Distribution introuvable.', 404);
  const promotion = await lirePromotion(sql, lot.promotion_id);
  const coupons = await sql`
    select co.rang_coupon, co.statut, co.motif_annulation, e.id as etudiant_id, e.nom, e.postnom, e.prenom, e.matricule, e.hors_liste,
      exists (select 1 from participation pa where pa.code_id = co.id) as a_vote
    from code_vote co
    join etudiant e on e.id = co.etudiant_id
    where co.lot_id = ${lotId}
    order by co.rang_coupon`;
  return {
    lotId: lot.id,
    statut: lot.statut,
    promotionId: lot.promotion_id,
    promotion: promotion.libelle,
    creeLe: lot.cree_le,
    clotureLe: lot.cloture_le,
    total: lot.nombre,
    nonRemis: lot.non_remis,
    coupons: coupons.map((c) => ({
      rang: c.rang_coupon,
      etudiantId: c.etudiant_id,
      nomComplet: nomComplet(c),
      matricule: c.matricule,
      horsListe: c.hors_liste,
      actif: c.statut === 'actif',
      nonRemis: c.motif_annulation === MOTIF_NON_REMIS,
      aVote: c.a_vote,
    })),
  };
}

// --- 2. Clôturer la distribution ------------------------------------------------------

// nonRemis : les étudiants dont le coupon n'a pas été remis (pas de signature).
export async function cloturerLot(sql, adminId, lotId, nonRemis) {
  return sql.begin(async (tx) => {
    const [lot] = await tx`select id, promotion_id, statut, nombre from lot_coupons where id = ${lotId} for update`;
    if (!lot) throw new ErreurMetier('Distribution introuvable.', 404);
    if (lot.statut !== 'en_distribution') throw new ErreurMetier('Cette distribution est déjà clôturée.', 409);
    const promotion = await lirePromotion(tx, lot.promotion_id);

    const choisis = [...new Set(nonRemis)];
    const codes = choisis.length === 0 ? [] : await tx`
      select co.id, co.etudiant_id, e.nom, e.postnom, e.prenom,
        exists (select 1 from participation pa where pa.code_id = co.id) as a_vote
      from code_vote co
      join etudiant e on e.id = co.etudiant_id
      where co.lot_id = ${lotId} and co.statut = 'actif' and co.etudiant_id in ${tx(choisis)}`;
    const ontVote = codes.filter((c) => c.a_vote);
    if (ontVote.length > 0) {
      throw new ErreurMetier(
        `${ontVote.map((c) => nomComplet(c)).join(', ')} : ce code a déjà servi à voter, son coupon a donc bien été remis.`, 409);
    }
    await annulerCodes(tx, codes.map((c) => c.id), MOTIF_NON_REMIS);

    await tx`
      update lot_coupons set statut = 'cloture', non_remis = ${codes.length}, cloture_par = ${adminId}, cloture_le = now()
      where id = ${lotId}`;
    await noterAuJournal(tx, adminId, 'coupons_clotures', {
      promotionId: lot.promotion_id, campusId: promotion.campus_id, lotId,
      remis: lot.nombre - codes.length, nonRemis: codes.length,
      nomsNonRemis: codes.map((c) => nomComplet(c)),
    });
    return { promotion: promotion.libelle, remis: lot.nombre - codes.length, nonRemis: codes.length };
  });
}
