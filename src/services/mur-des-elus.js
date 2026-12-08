// Le Mur des élus : les étudiants élus par leurs camarades, affichés sur une
// page publique.
//
//   - Année en cours : les élus des scrutins DÉVOILÉS depuis le début de l'année
//     académique. Rien à remplir à la main : un élu apparaît dès le dévoilement.
//     Un second tour remplace le premier pour les places qu'il attribue.
//   - Anciens élus : quand le superviseur commence une nouvelle année, les élus
//     de l'année qui se termine sont copiés dans les archives.
//   - Démonstration : le superviseur peut montrer des élus FICTIFS (tirés des
//     candidats de démonstration), avec un bandeau bien visible sur la page.
//
// Rien ici ne révèle un vote : seuls les élus de résultats déjà dévoilés à
// tous apparaissent.

import { ErreurMetier } from './erreurs.js';
import { noterAuJournal } from './journal.js';
import { chargerScrutins, lireResultat, libellePromotion } from './scrutins.js';
import { nomDeLaPlace } from './resultats.js';

const POSTES_PROMOTION = ['CP', 'CPA', 'SECRETAIRE'];

// L'année académique d'une date : elle commence en octobre (2026-10 → 2026-2027).
export function anneeAcademique(date = new Date()) {
  const an = date.getFullYear();
  return date.getMonth() >= 8 ? `${an}-${an + 1}` : `${an - 1}-${an}`;
}
export function anneeSuivante(libelle) {
  const [debut] = libelle.split('-').map(Number);
  return `${debut + 1}-${debut + 2}`;
}

async function lireReglage(sql, cle, parDefaut) {
  const [ligne] = await sql`select valeur from reglage where cle = ${cle}`;
  return ligne ? ligne.valeur : parDefaut;
}
async function ecrireReglage(sql, cle, valeur) {
  await sql`
    insert into reglage (cle, valeur) values (${cle}, ${sql.json(valeur)})
    on conflict (cle) do update set valeur = excluded.valeur`;
}

// L'année en cours : { libelle, debut }. Au tout début, debut = null : tous les
// résultats dévoilés comptent.
export async function lireAnnee(sql) {
  return lireReglage(sql, 'annee', { libelle: anneeAcademique(), debut: null });
}

export async function etatMur(sql) {
  const annee = await lireAnnee(sql);
  const [{ n: archives }] = await sql`select count(*)::int as n from elu_archive`;
  return { annee: annee.libelle, debut: annee.debut, demo: await lireReglage(sql, 'demo_mur_des_elus', false), archives };
}

// --- Les élus de l'année en cours -------------------------------------------------

async function promotionsParId(sql) {
  const lignes = await sql`
    select pr.id, pr.campus_id, pr.faculte_id, pr.niveau, pr.filiere, f.nom as faculte_nom, c.nom as campus_nom
    from promotion pr join faculte f on f.id = pr.faculte_id join campus c on c.id = pr.campus_id`;
  return new Map(lignes.map((p) => [p.id, { ...p, libelle: libellePromotion(p) }]));
}

function elu(candidat, rang, poste, le) {
  return {
    rang, poste, nomPlace: nomDeLaPlace(poste, rang),
    nom: candidat.nom, slogan: candidat.slogan, photoId: candidat.photoId ?? null, eluLe: le ?? null,
  };
}

// Range une liste d'élus { poste, rang, promotionId… } en { presidence, promotions }.
function ranger(elus, promotions) {
  const presidence = elus.filter((x) => x.poste === 'PRESIDENCE').sort((a, b) => a.rang - b.rang);
  const parPromotion = new Map();
  for (const x of elus.filter((y) => y.poste !== 'PRESIDENCE')) {
    const p = promotions.get(x.promotionId);
    const entree = parPromotion.get(x.promotionId) ?? {
      promotionId: x.promotionId, libelle: p?.libelle ?? x.promotion, campusId: p?.campus_id ?? x.campusId,
      faculteId: p?.faculte_id ?? x.faculteId, elus: { CP: null, CPA: null, SECRETAIRE: null },
    };
    entree.elus[x.poste] = x;
    parPromotion.set(x.promotionId, entree);
  }
  const ordre = (a, b) => (a.campusId - b.campusId) || a.libelle.localeCompare(b.libelle, 'fr');
  return { presidence, promotions: [...parPromotion.values()].sort(ordre) };
}

// Les vrais élus : scrutins dévoilés depuis le début de l'année.
export async function elusReels(sql) {
  const annee = await lireAnnee(sql);
  const lignes = await sql`
    select id, devoile_le from scrutin
    where statut = 'devoile' ${annee.debut ? sql`and devoile_le >= ${annee.debut}` : sql``}
    order by tour, id`;
  const devoileLe = new Map(lignes.map((l) => [l.id, l.devoile_le]));
  // chargerScrutins range par id : on remet l'ordre des tours (un second tour après le premier).
  const scrutins = (await chargerScrutins(sql, { ids: lignes.map((l) => l.id) }))
    .sort((a, b) => a.tour - b.tour || a.id - b.id);
  const places = new Map();   // « poste|promotion|rang » → élu (un second tour remplace le premier)
  for (const s of scrutins) {
    const resultat = await lireResultat(sql, s.id);
    for (const place of resultat.places) {
      const candidat = s.candidats.find((c) => c.id === place.candidatId);
      if (!candidat) continue;
      places.set(`${s.poste}|${s.promotionId ?? ''}|${place.rang}`, {
        ...elu(candidat, place.rang, s.poste, devoileLe.get(s.id)),
        promotionId: s.promotionId,
      });
    }
  }
  return ranger([...places.values()], await promotionsParId(sql));
}

// Les élus fictifs de la démonstration : un candidat de chaque scrutin (premier
// tour), qu'il y ait eu un vote ou non. « decalage » choisit un autre candidat,
// pour une année passée fictive.
async function elusFictifs(sql, decalage = 0) {
  const ids = (await sql`select id from scrutin where tour = 1 order by id`).map((l) => l.id);
  const scrutins = await chargerScrutins(sql, { ids });
  const elus = [];
  for (const s of scrutins) {
    if (s.candidats.length === 0) continue;
    const choisi = (k) => s.candidats[(k + decalage) % s.candidats.length];
    if (s.poste === 'PRESIDENCE') {
      elus.push({ ...elu(choisi(0), 1, 'PRESIDENCE'), promotionId: null });
      if (s.candidats.length > 1) elus.push({ ...elu(choisi(1), 2, 'PRESIDENCE'), promotionId: null });
    } else {
      elus.push({ ...elu(choisi(0), 1, s.poste), promotionId: s.promotionId });
    }
  }
  return ranger(elus, await promotionsParId(sql));
}

// --- Les anciens élus -----------------------------------------------------------------

async function archives(sql) {
  const lignes = await sql`select * from elu_archive order by annee desc, poste, rang, id`;
  const annees = [...new Set(lignes.map((l) => l.annee))];
  return annees.map((annee) => {
    const elus = lignes.filter((l) => l.annee === annee).map((l) => ({
      rang: l.rang, poste: l.poste, nomPlace: nomDeLaPlace(l.poste, l.rang),
      nom: l.nom, slogan: l.slogan, photoId: l.photo_id, eluLe: l.elu_le,
      promotionId: `archive-${l.promotion}`, promotion: l.promotion, campusId: l.campus_id, faculteId: l.faculte_id,
    }));
    return { annee, ...ranger(elus, new Map()) };
  });
}

// --- Ce que voit la page publique -------------------------------------------------------

export async function murDesElus(sql) {
  const etat = await etatMur(sql);
  if (etat.demo) {
    const actuels = await elusFictifs(sql, 0);
    const passee = await elusFictifs(sql, 1);
    const [debut] = etat.annee.split('-').map(Number);
    return {
      demo: true,
      annee: etat.annee,
      ...actuels,
      anciens: [{ annee: `${debut - 1}-${debut}`, ...passee }],
    };
  }
  return { demo: false, annee: etat.annee, ...(await elusReels(sql)), anciens: await archives(sql) };
}

// --- Les réglages du superviseur ----------------------------------------------------------

export async function changerDemo(sql, adminId, active) {
  await ecrireReglage(sql, 'demo_mur_des_elus', Boolean(active));
  await noterAuJournal(sql, adminId, active ? 'mur_demo_active' : 'mur_demo_desactivee');
  return etatMur(sql);
}

// Commencer une nouvelle année : les élus de l'année qui se termine sont copiés
// dans les archives, puis le mur repart de zéro (seuls les résultats dévoilés à
// partir de maintenant compteront).
export async function commencerNouvelleAnnee(sql, adminId, { anneeAttendue }) {
  return sql.begin(async (tx) => {
    await tx`lock table reglage in exclusive mode`;
    const annee = await lireAnnee(tx);
    if (anneeAttendue && anneeAttendue !== annee.libelle) {
      throw new ErreurMetier('L’année a déjà changé entre-temps. Rechargez la page.', 409);
    }
    const [ouverte] = await tx`select 1 from seance where statut = 'ouverte' limit 1`;
    if (ouverte) throw new ErreurMetier('Un vote est ouvert : attendez sa fermeture pour changer d’année.', 409);

    const { presidence, promotions } = await elusReels(tx);
    const elus = [
      ...presidence.map((x) => ({ ...x, promotion: null, campusId: null, faculteId: null })),
      ...promotions.flatMap((p) => POSTES_PROMOTION.map((poste) => p.elus[poste])
        .filter(Boolean)
        .map((x) => ({ ...x, promotion: p.libelle, campusId: p.campusId, faculteId: p.faculteId }))),
    ];
    for (const x of elus) {
      await tx`
        insert into elu_archive (annee, poste, rang, promotion, campus_id, faculte_id, nom, slogan, photo_id, elu_le)
        values (${annee.libelle}, ${x.poste}, ${x.rang}, ${x.promotion}, ${x.campusId}, ${x.faculteId},
                ${x.nom}, ${x.slogan ?? ''}, ${x.photoId}, ${x.eluLe})`;
    }
    const nouvelle = { libelle: anneeSuivante(annee.libelle), debut: new Date().toISOString() };
    await ecrireReglage(tx, 'annee', nouvelle);
    await noterAuJournal(tx, adminId, 'nouvelle_annee', { avant: annee.libelle, nom: nouvelle.libelle, elusArchives: elus.length });
    return { annee: nouvelle.libelle, elusArchives: elus.length };
  });
}
