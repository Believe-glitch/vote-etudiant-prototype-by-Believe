// Le bureau de vote : l'étudiant vote sur place, dans un isoloir, après que
// l'agent (un distributeur ou le superviseur) a vérifié son identité.
//
// Comment ça marche :
//   1. un officiel installe un isoloir sur une tablette ou un téléphone :
//      l'appareil quitte son compte et ne sert plus qu'à voter ;
//   2. l'agent cherche l'étudiant, vérifie sa carte (ou son nom complet),
//      puis l'autorise à voter dans un isoloir libre ;
//   3. l'isoloir affiche les bulletins de SA promotion ; l'étudiant vote seul ;
//   4. quand il a fini (ou après 3 minutes sans rien faire), l'isoloir se libère.
//
// Une seule voix par étudiant et par poste, quel que soit le chemin : l'isoloir
// vote avec le code de l'étudiant (celui qu'il a déjà, ou un code créé pour
// l'occasion, que personne ne voit et qui est annulé à la sortie). Les règles
// du vote en ligne s'appliquent donc toutes, et le choix ne va que dans le
// compteur « voix », sans lien avec l'étudiant.

import { ErreurMetier } from './erreurs.js';
import { noterAuJournal } from './journal.js';
import { enregistrerVote } from './vote.js';
import { libellePromotion } from './scrutins.js';
import { NOMS_POSTES } from './resultats.js';
import { lireEtudiantPourCode, insererNouveauCode, nomComplet } from './distribution.js';

export const MINUTES_ISOLOIR = 3;   // sans activité, l'autorisation tombe
const LIMITE_RECHERCHE = 30;

// ---------------------------------------------------------------------
// Ce que l'étudiant peut voter au bureau, maintenant
// ---------------------------------------------------------------------

// Les scrutins ouverts sur le site de l'étudiant, pour sa promotion (ou la
// présidence), qui se votent au bureau : mode « bureau », ou mode en ligne avec
// un bureau d'appoint ouvert sur ce site. aVote dit s'il a déjà voté (par
// n'importe lequel de ses codes, en ligne ou au bureau).
async function scrutinsAuBureau(sql, etudiantIds) {
  if (etudiantIds.length === 0) return new Map();
  const lignes = await sql`
    select e.id as etudiant_id, s.id, s.poste, s.tour, s.mode_vote,
      exists (
        select 1 from participation pa join code_vote co on co.id = pa.code_id
        where pa.scrutin_id = s.id and co.etudiant_id = e.id
      ) as a_vote
    from etudiant e
    join promotion pr on pr.id = e.promotion_id
    join scrutin s on (s.promotion_id = pr.id or s.promotion_id is null)
    join seance se on se.scrutin_id = s.id and se.campus_id = pr.campus_id
    where e.id in ${sql(etudiantIds)}
      and se.statut = 'ouverte' and se.fin > now()
      and (s.mode_vote = 'bureau' or se.bureau_appoint)
    order by e.id, case s.poste when 'CP' then 1 when 'CPA' then 2 when 'SECRETAIRE' then 3 else 4 end, s.tour`;
  const parEtudiant = new Map();
  for (const l of lignes) {
    const liste = parEtudiant.get(l.etudiant_id) ?? [];
    liste.push({ id: l.id, poste: l.poste, nomPoste: NOMS_POSTES[l.poste], tour: l.tour, modeVote: l.mode_vote, aVote: l.a_vote });
    parEtudiant.set(l.etudiant_id, liste);
  }
  return parEtudiant;
}

// ---------------------------------------------------------------------
// Les isoloirs
// ---------------------------------------------------------------------

// Libère les isoloirs dont l'autorisation a expiré (l'étudiant est parti sans
// finir, ou n'a rien touché pendant 3 minutes). Le code créé pour le bureau
// est annulé ; les votes déjà faits restent.
export async function libererIsoloirsEchus(tx) {
  const echus = await tx`
    select id, code_id, code_interne from isoloir
    where code_id is not null and expire_le <= now()
    for update skip locked`;
  for (const isoloir of echus) await liberer(tx, isoloir);
  return echus.length;
}

// Remet l'isoloir « libre ». Le compteur « servis » n'augmente que si
// l'étudiant a voté au moins une fois (il ne dit ni qui, ni quand).
async function liberer(tx, isoloir) {
  if (isoloir.code_interne) {
    // par_nettoyage : un code annulé sans être « perdu », qui ne compte pas
    // dans les remplacements.
    await tx`
      update code_vote
      set statut = 'annule', par_nettoyage = true, annule_le = now(),
          motif_annulation = 'Code interne du bureau de vote'
      where id = ${isoloir.code_id} and statut = 'actif'`;
  }
  await tx`
    update isoloir
    set code_id = null, code_interne = false, expire_le = null,
        servis = servis + (case when vote_fait then 1 else 0 end), vote_fait = false
    where id = ${isoloir.id}`;
}

export async function etatBureau(sql, campusId) {
  await sql.begin((tx) => libererIsoloirsEchus(tx));
  const [campus] = await sql`select id, nom from campus where id = ${campusId}`;
  if (!campus) throw new ErreurMetier('Site introuvable.', 404);

  const isoloirs = await sql`
    select id, numero, code_id is not null as occupe, expire_le, servis
    from isoloir where campus_id = ${campusId} and actif
    order by numero`;

  // Les votes qui se font au bureau sur ce site en ce moment.
  const votes = await sql`
    select s.id, s.poste, s.tour, s.mode_vote, s.promotion_id, se.bureau_appoint, se.fin,
      pr.niveau, pr.filiere, f.nom as faculte_nom, c.nom as campus_nom
    from seance se
    join scrutin s on s.id = se.scrutin_id
    left join promotion pr on pr.id = s.promotion_id
    left join faculte f on f.id = pr.faculte_id
    left join campus c on c.id = pr.campus_id
    where se.campus_id = ${campusId} and se.statut = 'ouverte' and se.fin > now()
      and (s.mode_vote = 'bureau' or se.bureau_appoint)
    order by s.promotion_id nulls last, s.poste`;

  return {
    campus: { id: campus.id, nom: campus.nom },
    isoloirs: isoloirs.map((i) => ({
      id: i.id, numero: i.numero, occupe: i.occupe, expireLe: i.expire_le, servis: i.servis,
    })),
    servis: isoloirs.reduce((total, i) => total + i.servis, 0),
    votes: votes.map((v) => ({
      scrutinId: v.id,
      nomPoste: NOMS_POSTES[v.poste],
      tour: v.tour,
      promotion: v.niveau ? libellePromotion(v) : 'Toute l’université',
      promotionId: v.promotion_id,   // null : la présidence
      appoint: v.mode_vote === 'en_ligne',
      fin: v.fin,
    })),
  };
}

// Installe un isoloir sur l'appareil de l'officiel. Renvoie l'isoloir créé ;
// la route ouvre ensuite une session « isoloir » sur cet appareil.
export async function installerIsoloir(sql, adminId, campusId) {
  return sql.begin(async (tx) => {
    const [campus] = await tx`select id, nom from campus where id = ${campusId}`;
    if (!campus) throw new ErreurMetier('Site introuvable.', 404);
    // Verrou sur le site : deux installations en même temps n'auront pas le même numéro.
    await tx`select pg_advisory_xact_lock(4242, ${campusId})`;
    const [{ numero }] = await tx`
      select coalesce(min(n), 1)::int as numero
      from generate_series(1, (select count(*) + 1 from isoloir where campus_id = ${campusId} and actif)::int) n
      where not exists (select 1 from isoloir where campus_id = ${campusId} and actif and numero = n)`;
    const [isoloir] = await tx`
      insert into isoloir (campus_id, numero, installe_par)
      values (${campusId}, ${numero}, ${adminId})
      returning id, numero`;
    await noterAuJournal(tx, adminId, 'isoloir_installe', { campusId, numero });
    return { id: isoloir.id, numero: isoloir.numero, campus: campus.nom };
  });
}

export async function retirerIsoloir(sql, adminId, isoloirId) {
  await sql.begin(async (tx) => {
    const [isoloir] = await tx`
      select id, campus_id, numero, code_id, code_interne from isoloir
      where id = ${isoloirId} and actif for update`;
    if (!isoloir) throw new ErreurMetier('Isoloir introuvable.', 404);
    if (isoloir.code_id) await liberer(tx, isoloir);
    await tx`update isoloir set actif = false where id = ${isoloirId}`;
    await tx`delete from session where type = 'isoloir' and reference_id = ${isoloirId}`;
    await noterAuJournal(tx, adminId, 'isoloir_retire', { campusId: isoloir.campus_id, numero: isoloir.numero });
  });
}

// ---------------------------------------------------------------------
// L'agent : chercher un étudiant, l'autoriser à voter
// ---------------------------------------------------------------------

// faculteId et promotionId (facultatifs) resserrent la recherche : moins
// d'homonymes quand le bureau ne sert qu'une promotion.
export async function chercherAuBureau(sql, campusId, recherche, { faculteId = null, promotionId = null } = {}) {
  const texte = (recherche ?? '').trim();
  if (texte.length < 2) throw new ErreurMetier('Tapez au moins 2 lettres du nom, ou le matricule.');
  const motif = `%${texte.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  // Le nom complet peut être tapé dans n'importe quel ordre : chaque mot doit
  // se retrouver dans le nom, le postnom, le prénom ou le matricule.
  const mots = texte.split(/\s+/).filter(Boolean).slice(0, 4);
  const filtreMots = mots
    .map((mot) => {
      const m = `%${mot.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
      return sql`(e.nom ilike ${m} or e.postnom ilike ${m} or e.prenom ilike ${m} or e.matricule ilike ${m})`;
    })
    .reduce((tout, condition) => sql`${tout} and ${condition}`);

  const lignes = await sql`
    select e.id, e.matricule, e.nom, e.postnom, e.prenom, e.hors_liste,
      pr.niveau, pr.filiere, f.nom as faculte_nom, c.nom as campus_nom,
      (select i.numero from isoloir i join code_vote co on co.id = i.code_id
        where co.etudiant_id = e.id and i.expire_le > now()) as isoloir_en_cours
    from etudiant e
    join promotion pr on pr.id = e.promotion_id
    join faculte f on f.id = pr.faculte_id
    join campus c on c.id = pr.campus_id
    where pr.campus_id = ${campusId}
      ${faculteId ? sql`and pr.faculte_id = ${faculteId}` : sql``}
      ${promotionId ? sql`and pr.id = ${promotionId}` : sql``}
      and (${filtreMots} or e.matricule ilike ${motif})
    order by e.nom, e.postnom, e.prenom
    limit ${LIMITE_RECHERCHE}`;

  const scrutins = await scrutinsAuBureau(sql, lignes.map((l) => l.id));
  return lignes.map((l) => {
    const votes = scrutins.get(l.id) ?? [];
    return {
      id: l.id,
      matricule: l.matricule,
      nomComplet: nomComplet(l),
      promotion: libellePromotion(l),
      horsListe: l.hors_liste,
      isoloirEnCours: l.isoloir_en_cours,
      aVoter: votes.filter((v) => !v.aVote).map((v) => v.nomPoste),
      dejaVote: votes.filter((v) => v.aVote).map((v) => v.nomPoste),
    };
  });
}

export async function autoriserAVoter(sql, adminId, etudiantId, isoloirId, cleSecrete) {
  const resultat = await sql.begin(async (tx) => {
    await libererIsoloirsEchus(tx);

    const [isoloir] = await tx`
      select id, campus_id, numero, code_id from isoloir where id = ${isoloirId} and actif for update`;
    if (!isoloir) throw new ErreurMetier('Cet isoloir n’existe plus. Rechargez la page.', 404);
    if (isoloir.code_id) throw new ErreurMetier(`L’isoloir ${isoloir.numero} est occupé. Choisissez-en un autre.`, 409);

    const etudiant = await lireEtudiantPourCode(tx, etudiantId);
    if (etudiant.campus_id !== isoloir.campus_id) {
      throw new ErreurMetier('Cet étudiant est inscrit sur un autre site : il vote au bureau de son site.', 409);
    }
    // Une seule autorisation à la fois pour un étudiant (verrou sur son code actif).
    const [actif] = await tx`
      select id from code_vote where etudiant_id = ${etudiantId} and statut = 'actif' for update`;
    if (actif) {
      const [ailleurs] = await tx`select numero from isoloir where code_id = ${actif.id}`;
      if (ailleurs) throw new ErreurMetier(`Cet étudiant est déjà dans l’isoloir ${ailleurs.numero}.`, 409);
    }

    const aVoter = ((await scrutinsAuBureau(tx, [etudiantId])).get(etudiantId) ?? []).filter((v) => !v.aVote);
    if (aVoter.length === 0) {
      throw new ErreurMetier('Cet étudiant n’a rien à voter au bureau : il a déjà voté, ou aucun vote n’est ouvert pour sa promotion.', 409);
    }

    // Le code avec lequel l'isoloir votera : le sien s'il en a un, sinon un
    // code créé pour l'occasion (son texte n'est montré à personne).
    let codeId = actif?.id;
    let interne = false;
    if (!codeId) {
      const nouveau = await insererNouveauCode(tx, etudiant, adminId, cleSecrete);
      codeId = nouveau.id;
      interne = true;
    }

    await tx`
      update isoloir
      set code_id = ${codeId}, code_interne = ${interne},
          expire_le = now() + make_interval(mins => ${MINUTES_ISOLOIR})
      where id = ${isoloir.id}`;
    await noterAuJournal(tx, adminId, 'bureau_autorisation', {
      etudiantId, nom: etudiant.nom_complet, matricule: etudiant.matricule,
      campusId: isoloir.campus_id, isoloir: isoloir.numero,
    });
    return { isoloir: isoloir.numero, postes: aVoter.map((v) => v.nomPoste) };
  });
  return resultat;
}

// ---------------------------------------------------------------------
// L'isoloir lui-même
// ---------------------------------------------------------------------

async function lireIsoloir(sql, isoloirId) {
  const [isoloir] = await sql`
    select i.id, i.numero, i.campus_id, i.code_id, i.code_interne, i.expire_le, c.nom as campus
    from isoloir i join campus c on c.id = i.campus_id
    where i.id = ${isoloirId} and i.actif`;
  if (!isoloir) throw new ErreurMetier('Cet appareil n’est plus un isoloir.', 401);
  return isoloir;
}

// Ce que l'isoloir affiche : « en attente », ou les bulletins de l'étudiant
// autorisé (sans jamais afficher son nom : seulement sa promotion).
export async function etatIsoloir(sql, isoloirId) {
  await sql.begin((tx) => libererIsoloirsEchus(tx));
  const isoloir = await lireIsoloir(sql, isoloirId);
  const base = { numero: isoloir.numero, campus: isoloir.campus, maintenant: new Date().toISOString() };
  if (!isoloir.code_id) return { ...base, bulletin: null };

  const [fiche] = await sql`
    select e.id as etudiant_id, pr.niveau, pr.filiere, f.nom as faculte_nom, c.nom as campus_nom
    from code_vote co
    join etudiant e on e.id = co.etudiant_id
    join promotion pr on pr.id = e.promotion_id
    join faculte f on f.id = pr.faculte_id
    join campus c on c.id = pr.campus_id
    where co.id = ${isoloir.code_id}`;
  const aVoter = ((await scrutinsAuBureau(sql, [fiche.etudiant_id])).get(fiche.etudiant_id) ?? [])
    .filter((v) => !v.aVote);
  const ids = aVoter.map((v) => v.id);
  const candidats = ids.length
    ? await sql`select id, scrutin_id, nom, slogan, photo_id from candidat where scrutin_id in ${sql(ids)} order by id`
    : [];

  return {
    ...base,
    bulletin: {
      promotion: libellePromotion(fiche),
      expireLe: isoloir.expire_le,
      scrutins: aVoter.map((v) => ({
        id: v.id,
        nomPoste: v.nomPoste,
        tour: v.tour,
        presidence: v.poste === 'PRESIDENCE',
        candidats: candidats
          .filter((c) => c.scrutin_id === v.id)
          .map((c) => ({ id: c.id, nom: c.nom, slogan: c.slogan, photoId: c.photo_id })),
      })),
    },
  };
}

// Un vote dans l'isoloir. Renvoie le nombre de bulletins qui restent ; à 0,
// l'isoloir se libère tout seul.
export async function voterDansIsoloir(sql, isoloirId, scrutinId, candidatId) {
  await sql.begin((tx) => libererIsoloirsEchus(tx));
  const isoloir = await lireIsoloir(sql, isoloirId);
  if (!isoloir.code_id) {
    throw new ErreurMetier('Le temps est écoulé : retournez voir l’agent du bureau de vote.', 409);
  }
  await enregistrerVote(sql, isoloir.code_id, scrutinId, candidatId, { canal: 'bureau' });

  return sql.begin(async (tx) => {
    const [encore] = await tx`
      select id, code_id, code_interne from isoloir
      where id = ${isoloirId} and code_id = ${isoloir.code_id} for update`;
    if (!encore) return { restants: 0 };
    const [{ etudiant_id: etudiantId }] = await tx`select etudiant_id from code_vote where id = ${isoloir.code_id}`;
    const restants = ((await scrutinsAuBureau(tx, [etudiantId])).get(etudiantId) ?? []).filter((v) => !v.aVote).length;
    await tx`update isoloir set vote_fait = true where id = ${isoloirId}`;
    if (restants === 0) {
      await liberer(tx, encore);
    } else {
      await tx`update isoloir set expire_le = now() + make_interval(mins => ${MINUTES_ISOLOIR}) where id = ${isoloirId}`;
    }
    return { restants };
  });
}

// L'étudiant a fini (il ne veut pas voter pour les postes qui restent).
export async function terminerIsoloir(sql, isoloirId) {
  await sql.begin(async (tx) => {
    const [isoloir] = await tx`
      select id, code_id, code_interne from isoloir where id = ${isoloirId} and actif for update`;
    if (!isoloir) throw new ErreurMetier('Cet appareil n’est plus un isoloir.', 401);
    if (isoloir.code_id) await liberer(tx, isoloir);
  });
}
