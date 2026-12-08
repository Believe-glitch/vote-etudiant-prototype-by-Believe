// Tests du Mur des élus : élus des résultats dévoilés, démonstration, nouvelle année.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { demarrerTest, officiel, visiteur, etudiantDe, scrutinDe, campusId, candidatsDe, etudiantConnecte } from './aide.js';

let app, sql, fermer, distributeur, superviseur, observateur, lin, public_;

before(async () => {
  ({ app, sql, fermer } = await demarrerTest());
  distributeur = await officiel(app, 'distributeur');
  superviseur = await officiel(app, 'superviseur');
  observateur = await officiel(app, 'observateur');
  lin = await campusId(sql, 'LIN');
  public_ = visiteur(app);
});
after(() => fermer());

const L2 = { campus: 'LIN', niveau: 'L2' };

test('au départ, le mur est vide (aucun résultat dévoilé)', async () => {
  const r = await public_.get('/api/elus');
  assert.equal(r.statut, 200);
  assert.equal(r.json.demo, false);
  assert.deepEqual(r.json.presidence, []);
  assert.deepEqual(r.json.promotions, []);
  assert.deepEqual(r.json.anciens, []);
  assert.match(r.json.annee, /^20[0-9]{2}-20[0-9]{2}$/);
});

test('un élu apparaît dès que son résultat est dévoilé, pas avant', async () => {
  const cp = await scrutinDe(sql, { ...L2, poste: 'CP' });
  const [gagnant] = await candidatsDe(sql, cp);
  await superviseur.post(`/api/admin/scrutins/${cp}/seances/${lin}/ouvrir`, { dureeMinutes: 5 });
  for (const rang of [0, 1]) {
    const { v } = await etudiantConnecte(app, distributeur, await etudiantDe(sql, L2, rang));
    assert.equal((await v.post('/api/etudiant/voter', { scrutinId: cp, candidatId: gagnant })).statut, 200);
  }
  await superviseur.post(`/api/admin/scrutins/${cp}/seances/${lin}/fermer`);
  assert.deepEqual((await public_.get('/api/elus')).json.promotions, []);   // fermé mais pas dévoilé

  assert.equal((await superviseur.post(`/api/admin/scrutins/${cp}/devoiler`, {})).statut, 200);
  const mur = (await public_.get('/api/elus')).json;
  assert.equal(mur.promotions.length, 1);
  const [{ nom }] = await sql`select nom from candidat where id = ${gagnant}`;
  assert.equal(mur.promotions[0].elus.CP.nom, nom);
  assert.equal(mur.promotions[0].elus.CPA, null);
  assert.match(mur.promotions[0].libelle, /L2 .*Lingwala/);
});

test('la démonstration montre des élus fictifs, et seul le superviseur l’active', async () => {
  assert.equal((await observateur.put('/api/admin/mur/demo', { active: true })).statut, 403);
  assert.equal((await superviseur.put('/api/admin/mur/demo', { active: true })).statut, 200);
  const mur = (await public_.get('/api/elus')).json;
  assert.equal(mur.demo, true);
  assert.equal(mur.presidence.length, 2);
  assert.ok(mur.promotions.length >= 5);
  assert.equal(mur.anciens.length, 1);
  assert.notEqual(mur.anciens[0].presidence[0].nom, mur.presidence[0].nom);
  assert.equal((await observateur.get('/api/admin/mur')).json.demo, true);

  await superviseur.put('/api/admin/mur/demo', { active: false });
  assert.equal((await public_.get('/api/elus')).json.demo, false);
});

test('nouvelle année : les élus passent dans les anciens, et le mur repart de zéro', async () => {
  const avant = (await public_.get('/api/elus')).json;
  const r = await superviseur.post('/api/admin/mur/nouvelle-annee', { anneeAttendue: avant.annee });
  assert.equal(r.statut, 200);
  assert.equal(r.json.elusArchives, 1);
  const [debut] = avant.annee.split('-').map(Number);
  assert.equal(r.json.annee, `${debut + 1}-${debut + 2}`);

  const apres = (await public_.get('/api/elus')).json;
  assert.equal(apres.annee, r.json.annee);
  assert.deepEqual(apres.promotions, []);
  assert.equal(apres.anciens.length, 1);
  assert.equal(apres.anciens[0].annee, avant.annee);
  assert.equal(apres.anciens[0].promotions[0].elus.CP.nom, avant.promotions[0].elus.CP.nom);

  // Deux clics : le second est refusé (l'année a déjà changé).
  assert.equal((await superviseur.post('/api/admin/mur/nouvelle-annee', { anneeAttendue: avant.annee })).statut, 409);
  const journal = await superviseur.get('/api/admin/journal?action=nouvelle_annee');
  assert.equal(journal.json.total, 1);
});
