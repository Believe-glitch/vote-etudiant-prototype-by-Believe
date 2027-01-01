// Retrait d'une liste importée (liste erronée) : listes, retrait, refus.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { demarrerTest } from './aide.js';
import { listesImportees, retirerListe } from '../src/services/listes.js';

let sql, fermer, adminId, promotionId;

before(async () => {
  ({ sql, fermer } = await demarrerTest());
  const [admin] = await sql`insert into compte_admin (identifiant, nom_complet, mot_de_passe_hache, role)
    values ('test.listes', 'Test Listes', 'x', 'appariteur') returning id`;
  adminId = admin.id;
  [{ id: promotionId }] = await sql`select id from promotion order by id limit 1`;
});
after(() => fermer());

// Une liste de deux étudiants, comme le ferait un import.
async function listeDeTest(nom) {
  const [lot] = await sql`insert into import_liste (nom_fichier, par) values (${nom}, ${adminId}) returning id`;
  for (const [n, p] of [['Erreur', 'Liste'], ['Fausse', 'Personne']]) {
    await sql`insert into etudiant (promotion_id, nom, postnom, prenom, import_id)
      values (${promotionId}, ${n}, ${p}, 'Test', ${lot.id})`;
  }
  return lot.id;
}

test('une liste erronée apparaît avec ses étudiants', async () => {
  const lot = await listeDeTest('liste-erronee.xlsx');
  const trouvee = (await listesImportees(sql)).find((l) => l.id === lot);
  assert.equal(trouvee.etudiants, 2);
  assert.equal(trouvee.ontVote, 0);
});

test('retirer une liste sans vote supprime tous ses étudiants', async () => {
  const lot = await listeDeTest('a-retirer.xlsx');
  const r = await retirerListe(sql, adminId, lot);
  assert.deepEqual(r, { retires: 2, gardes: 0 });
  const [{ n }] = await sql`select count(*)::int as n from etudiant where import_id = ${lot}`;
  assert.equal(n, 0);
});

test('une liste sans étudiant restant ne peut plus être retirée', async () => {
  const lot = await listeDeTest('vide.xlsx');
  await retirerListe(sql, adminId, lot);
  await assert.rejects(() => retirerListe(sql, adminId, lot), /plus d’étudiants/);
});
