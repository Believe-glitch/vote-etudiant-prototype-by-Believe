// Les listes importées, et leur retrait (liste erronée).
//
// Une liste peut être retirée seulement si aucun vote n'est ouvert. Si des
// étudiants de la liste ont déjà voté, on ne retire que les autres : les
// votants restent, pour être corrigés un par un (annuler leur code, etc.).

import { ErreurMetier } from './erreurs.js';
import { noterAuJournal } from './journal.js';
import { voteOuvert } from './import-liste.js';
import { nomComplet } from './distribution.js';

// Les listes encore présentes, avec le nombre d'étudiants et de votants.
export async function listesImportees(sql) {
  const lignes = await sql`
    select l.id, l.nom_fichier, l.le, a.nom_complet as par,
      count(e.id)::int as etudiants,
      (count(e.id) filter (where exists (
        select 1 from code_vote v join participation p on p.code_id = v.id
        where v.etudiant_id = e.id
      )))::int as ont_vote
    from import_liste l
    join etudiant e on e.import_id = l.id
    left join compte_admin a on a.id = l.par
    group by l.id, a.nom_complet
    order by l.id desc`;
  return lignes.map((l) => ({
    id: l.id, fichier: l.nom_fichier, le: l.le, par: l.par,
    etudiants: l.etudiants, ontVote: l.ont_vote,
  }));
}

// Retire les étudiants d'une liste. Sans seulementNonVotants, refusé si un
// étudiant a déjà voté.
export async function retirerListe(sql, adminId, lotId, { seulementNonVotants = false } = {}) {
  return sql.begin(async (tx) => {
    await tx`lock table etudiant in share row exclusive mode`;
    if (await voteOuvert(tx)) {
      throw new ErreurMetier('Un vote est ouvert : la liste ne peut pas changer avant sa fermeture.', 409);
    }
    const [lot] = await tx`select id, nom_fichier from import_liste where id = ${lotId}`;
    if (!lot) throw new ErreurMetier('Cette liste n’existe pas.', 404);

    const etudiants = await tx`
      select e.id, e.nom, e.postnom, e.prenom, e.promotion_id, e.matricule,
        exists (
          select 1 from code_vote v join participation p on p.code_id = v.id
          where v.etudiant_id = e.id
        ) as a_vote
      from etudiant e
      where e.import_id = ${lotId}
      order by e.id
      for update`;
    if (etudiants.length === 0) throw new ErreurMetier('Cette liste n’a plus d’étudiants.', 404);

    const votants = etudiants.filter((e) => e.a_vote);
    if (votants.length > 0 && !seulementNonVotants) {
      throw new ErreurMetier(
        `${votants.length} étudiant(s) ont déjà voté : retirez seulement ceux qui n’ont pas voté.`, 409);
    }
    const aRetirer = etudiants.filter((e) => !e.a_vote);

    for (const e of aRetirer) {
      const codes = (await tx`select id from code_vote where etudiant_id = ${e.id}`).map((c) => c.id);
      if (codes.length > 0) {
        await tx`delete from session where type = 'etudiant' and reference_id in ${tx(codes)}`;
        await tx`delete from code_vote where id in ${tx(codes)}`;
      }
      await tx`delete from etudiant where id = ${e.id}`;
      await noterAuJournal(tx, adminId, 'etudiant_retire', {
        etudiantId: e.id, nom: nomComplet(e), matricule: e.matricule, promotionId: e.promotion_id,
        motif: `Liste « ${lot.nom_fichier} » retirée`,
      });
    }
    await noterAuJournal(tx, adminId, 'liste_retiree', {
      lotId, fichier: lot.nom_fichier,
      retires: aRetirer.length, gardes: votants.length,
    });
    return { retires: aRetirer.length, gardes: votants.length };
  });
}
