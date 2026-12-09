// Tests de la structure de l'université : sites, facultés, promotions,
// et leur création pendant l'import d'une liste.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { demarrerTest, officiel, campusId, etudiantDe } from './aide.js';
import { proposerSigle } from '../src/services/structure.js';

let app, sql, fermer, appariteur, superviseur, observateur, distributeur, lin;

before(async () => {
  ({ app, sql, fermer } = await demarrerTest());
  appariteur = await officiel(app, 'appariteur');
  superviseur = await officiel(app, 'superviseur');
  observateur = await officiel(app, 'observateur');
  distributeur = await officiel(app, 'distributeur');
  lin = await campusId(sql, 'LIN');
});
after(() => fermer());

const faculte = async (sigle) => (await sql`select id from faculte where sigle = ${sigle}`)[0]?.id;

test('sigle proposé d’après le nom de la faculté', () => {
  assert.equal(proposerSigle('Sciences économiques'), 'ECO');
  assert.equal(proposerSigle('Communication'), 'COM');
  assert.equal(proposerSigle('Théologie'), 'THE');
  assert.equal(proposerSigle('Faculté de Psychologie'), 'PSY');
  // Déjà pris : d'autres lettres du même mot.
  assert.equal(proposerSigle('Communication sociale', ['COM']), 'COU');
});

test('seul l’appariteur modifie ; superviseur et observateur consultent', async () => {
  assert.equal((await superviseur.get('/api/admin/structure')).statut, 200);
  assert.equal((await observateur.get('/api/admin/structure')).statut, 200);
  assert.equal((await distributeur.get('/api/admin/structure')).statut, 403);
  assert.equal((await superviseur.post('/api/admin/structure/facultes', { sigle: 'THE', nom: 'Théologie' })).statut, 403);
});

test('ajouter une faculté et une promotion : ses votes sont créés tout seuls', async () => {
  const sigle = await appariteur.get(`/api/admin/structure/sigle?nom=${encodeURIComponent('Théologie')}`);
  assert.equal(sigle.json.sigle, 'THE');
  const f = await appariteur.post('/api/admin/structure/facultes', { sigle: 'the', nom: '  Théologie ' });
  assert.equal(f.statut, 200);
  const doublon = await appariteur.post('/api/admin/structure/facultes', { sigle: 'THE', nom: 'Autre' });
  assert.equal(doublon.statut, 409);
  assert.equal((await appariteur.post('/api/admin/structure/facultes', { sigle: 'TH', nom: 'Trop court' })).statut, 400);

  const p = await appariteur.post('/api/admin/structure/promotions', {
    campusId: lin, faculteId: f.json.id, niveau: 'g 1', filiere: 'Pastorale',
  });
  assert.equal(p.statut, 200);
  const [promotion] = await sql`select niveau, filiere from promotion where id = ${p.json.id}`;
  assert.deepEqual({ ...promotion }, { niveau: 'G1', filiere: 'Pastorale' });
  const scrutins = await sql`
    select s.poste, se.campus_id from scrutin s join seance se on se.scrutin_id = s.id
    where s.promotion_id = ${p.json.id} order by s.poste`;
  assert.deepEqual(scrutins.map((s) => s.poste), ['CP', 'CPA', 'SECRETAIRE']);
  assert.ok(scrutins.every((s) => s.campus_id === lin));

  // La même promotion une deuxième fois : refusée (même en changeant la casse).
  const encore = await appariteur.post('/api/admin/structure/promotions', {
    campusId: lin, faculteId: f.json.id, niveau: 'G1', filiere: 'pastorale',
  });
  assert.equal(encore.statut, 409);
  // Elle apparaît dans la structure publique.
  const publique = await app.inject({ method: 'GET', url: '/api/structure' });
  assert.ok(publique.json().promotions.some((x) => x.id === p.json.id));
});

test('le sigle et le niveau ne changent plus une fois des codes créés', async () => {
  const inf = await faculte('INF');
  // Pas encore de code : le sigle peut changer (puis on le remet).
  assert.equal((await appariteur.put(`/api/admin/structure/facultes/${inf}`, { sigle: 'INX', nom: 'Sciences informatiques' })).statut, 200);
  assert.equal((await appariteur.put(`/api/admin/structure/facultes/${inf}`, { sigle: 'INF', nom: 'Sciences informatiques' })).statut, 200);

  const etudiant = await etudiantDe(sql, { campus: 'LIN', niveau: 'L2' });
  assert.equal((await distributeur.post(`/api/admin/etudiants/${etudiant}/code`)).statut, 200);
  const bloque = await appariteur.put(`/api/admin/structure/facultes/${inf}`, { sigle: 'INX', nom: 'Informatique' });
  assert.equal(bloque.statut, 409);
  assert.match(bloque.json.erreur, /codes/);
  // Le nom, lui, peut changer.
  assert.equal((await appariteur.put(`/api/admin/structure/facultes/${inf}`, { nom: 'Informatique' })).statut, 200);

  const [{ promotion_id: promotionId }] = await sql`select promotion_id from etudiant where id = ${etudiant}`;
  assert.equal((await appariteur.put(`/api/admin/structure/promotions/${promotionId}`, { niveau: 'L4' })).statut, 409);
  assert.equal((await appariteur.put(`/api/admin/structure/promotions/${promotionId}`, { filiere: 'Tronc commun' })).statut, 200);
  await appariteur.put(`/api/admin/structure/promotions/${promotionId}`, { filiere: '' });
  await appariteur.put(`/api/admin/structure/facultes/${inf}`, { nom: 'Sciences informatiques' });
});

test('on ne supprime qu’une promotion vide, et une faculté sans promotion', async () => {
  const promotionPleine = (await sql`select promotion_id from etudiant limit 1`)[0].promotion_id;
  const refus = await appariteur.delete(`/api/admin/structure/promotions/${promotionPleine}`);
  assert.equal(refus.statut, 409);

  const the = await faculte('THE');
  assert.equal((await appariteur.delete(`/api/admin/structure/facultes/${the}`)).statut, 409);
  const [{ id: g1 }] = await sql`select id from promotion where faculte_id = ${the}`;
  assert.equal((await appariteur.delete(`/api/admin/structure/promotions/${g1}`)).statut, 200);
  const [{ n }] = await sql`select count(*)::int as n from scrutin where promotion_id = ${g1}`;
  assert.equal(n, 0);
  assert.equal((await appariteur.delete(`/api/admin/structure/facultes/${the}`)).statut, 200);
});

test('un nouveau site reçoit sa séance pour la présidence', async () => {
  const r = await appariteur.post('/api/admin/structure/sites', { sigle: 'kin', nom: 'Kintambo' });
  assert.equal(r.statut, 200);
  const [seance] = await sql`
    select se.id from seance se join scrutin s on s.id = se.scrutin_id
    where s.poste = 'PRESIDENCE' and se.campus_id = ${r.json.id}`;
  assert.ok(seance);
  assert.equal((await appariteur.post('/api/admin/structure/sites', { sigle: 'KIN', nom: 'Autre' })).statut, 409);
});

test('l’import propose de créer les facultés et promotions manquantes', async () => {
  const lignes = [
    { numero: 2, nom: 'Kabongo', prenom: 'Aline', niveau: 'L1', faculte: 'Sciences politiques', site: 'Lingwala' },
    { numero: 3, nom: 'Mutombo', prenom: 'Eric', niveau: 'L1', faculte: 'Sciences politiques', site: 'Lingwala' },
    { numero: 4, nom: 'Ilunga', prenom: 'Grâce', niveau: 'L4', faculte: 'Informatique', filiere: 'Réseaux', site: 'Lingwala' },
    { numero: 5, nom: 'Tshala', prenom: 'Ruth', niveau: 'L1', faculte: 'Sciences politiques', site: 'Limete' },
  ];
  const facultesAvant = (await sql`select count(*)::int as n from faculte`)[0].n;

  const sans = await appariteur.post('/api/admin/import/apercu', { lignes });
  assert.equal(sans.statut, 200);
  assert.equal(sans.json.etudiantsLus, 0);
  assert.deepEqual(sans.json.aCreer.facultes, [{ nom: 'Sciences politiques', sigle: 'POL', lignes: 2 }]);
  assert.deepEqual(sans.json.aCreer.promotions.map((p) => p.libelle).sort(), [
    'L1 · Sciences politiques · Lingwala',
    'L4 Réseaux · Sciences informatiques · Lingwala',
  ]);

  const avec = await appariteur.post('/api/admin/import/apercu', { lignes, creerStructure: true });
  assert.equal(avec.statut, 200);
  assert.equal(avec.json.nouveaux.total, 3);
  assert.equal(avec.json.erreurs.total, 1);    // le site Limete n'existe pas : il ne se crée pas ici
  // L'aperçu n'a rien gardé.
  assert.equal((await sql`select count(*)::int as n from faculte`)[0].n, facultesAvant);

  const r = await appariteur.post('/api/admin/import/appliquer', { nomFichier: 'nouvelles.xlsx', lignes, creerStructure: true });
  assert.equal(r.statut, 200);
  assert.equal(r.json.ajoutes, 3);
  assert.equal(r.json.facultesCreees, 1);
  assert.equal(r.json.promotionsCreees, 2);
  const pol = await faculte('POL');
  const [{ n }] = await sql`
    select count(*)::int as n from scrutin s join promotion pr on pr.id = s.promotion_id where pr.faculte_id = ${pol}`;
  assert.equal(n, 3);
  const journal = await superviseur.get('/api/admin/journal?action=promotion_ajoutee');
  assert.equal(journal.json.total, 3);   // la G1 ajoutée plus haut, et les 2 de l'import
});
