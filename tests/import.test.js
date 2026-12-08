// Tests de l'import de la liste officielle (appariteur) : lecture des fichiers
// Excel et CSV, aperçu, comparaison avec la liste actuelle, enregistrement.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  demarrerTest, officiel, etudiantDe, scrutinDe, campusId, candidatsDe, etudiantConnecte,
} from './aide.js';
import { lireCsv, ressemblance } from '../src/services/import-liste.js';

let app, sql, fermer, appariteur, distributeur, superviseur, lin;

before(async () => {
  ({ app, sql, fermer } = await demarrerTest());
  appariteur = await officiel(app, 'appariteur');
  distributeur = await officiel(app, 'distributeur');
  superviseur = await officiel(app, 'superviseur');
  lin = await campusId(sql, 'LIN');
});
after(() => fermer());

// Envoi d'un fichier brut, comme la page.
async function envoyerFichier(contenu, identifiant = 'appariteur') {
  const connexion = await app.inject({
    method: 'POST', url: '/api/admin/connexion',
    payload: { identifiant, motDePasse: 'mot-de-passe-de-test' },
  });
  const cookies = Object.fromEntries(connexion.cookies.map((c) => [c.name, c.value]));
  const r = await app.inject({
    method: 'POST', url: '/api/admin/import/lire', cookies,
    headers: { 'content-type': 'application/octet-stream' }, payload: Buffer.from(contenu),
  });
  return { statut: r.statusCode, json: r.json() };
}

async function etudiantsDe(promotion) {
  return sql`
    select e.id, e.nom, e.postnom, e.prenom, e.matricule from etudiant e
    join promotion pr on pr.id = e.promotion_id
    join campus c on c.id = pr.campus_id
    join faculte f on f.id = pr.faculte_id
    where c.sigle = ${promotion.campus} and pr.niveau = ${promotion.niveau} and pr.filiere = '' and f.sigle = 'INF'
    order by e.id`;
}

test('seul l’appariteur importe ; les autres officiels n’y ont pas accès', async () => {
  assert.equal((await envoyerFichier('Nom;Prénom\nA;B', 'distributeur')).statut, 403);
  assert.equal((await superviseur.post('/api/admin/import/apercu', { lignes: [] })).statut, 403);
  assert.equal((await distributeur.get('/api/admin/import/historique')).statut, 403);
  assert.equal((await appariteur.get('/api/admin/import/historique')).statut, 200);
  // L'appariteur voit la liste des inscrits (lecture seule), mais ne remet pas de code.
  const etudiant = await etudiantDe(sql, { campus: 'LIN', niveau: 'L2' });
  assert.equal((await appariteur.post(`/api/admin/etudiants/${etudiant}/code`)).statut, 403);
});

test('lecture d’un CSV : séparateur, guillemets, titres reconnus, colonnes manquantes', async () => {
  assert.deepEqual(lireCsv('a;"b;c";"d ""e"""\r\n1;2;3'), [['a', 'b;c', 'd "e"'], ['1', '2', '3']]);
  const r = await envoyerFichier('﻿Liste des étudiants L2\n\nNOM,Post-nom,Prénom(s)\nKabeya,Mutombo,Grâce\n,,\nIlunga,,Patrick\n');
  assert.equal(r.statut, 200);
  assert.deepEqual(r.json.colonnes, ['nom', 'postnom', 'prenom']);
  assert.deepEqual(r.json.manquants, ['site', 'faculte', 'niveau']);
  assert.equal(r.json.lignes.length, 2);
  assert.deepEqual({ ...r.json.lignes[1], numero: undefined },
    { numero: undefined, nom: 'Ilunga', postnom: '', prenom: 'Patrick', matricule: '', niveau: '', faculte: '', filiere: '', site: '' });
  // Pas de colonne « Nom » : refusé, avec une explication.
  const sansNom = await envoyerFichier('Prénom;Site\nGrâce;Lingwala');
  assert.equal(sansNom.statut, 400);
  assert.match(sansNom.json.erreur, /colonne « Nom »/);
});

test('lecture d’un Excel avec un en-tête, et aperçu : lignes ignorées et promotions inconnues', async () => {
  const r = await envoyerFichier(readFileSync(new URL('./fichiers/liste-essai.xlsx', import.meta.url)));
  assert.equal(r.statut, 200);
  assert.deepEqual(r.json.manquants, []);
  assert.equal(r.json.lignes.length, 5);
  assert.equal(r.json.lignes[1].matricule, '240588');   // un nombre dans Excel devient du texte

  const a = await appariteur.post('/api/admin/import/apercu', { nomFichier: 'liste-essai.xlsx', lignes: r.json.lignes });
  assert.equal(a.statut, 200);
  assert.equal(a.json.etudiantsLus, 2);
  assert.deepEqual(a.json.erreurs.exemples.map((x) => x.raison), [
    'postnom et prénom manquants',
    'site « Limete » inconnu (Lingwala ou N’djili)',
    'promotion inconnue : L1 · Sciences informatiques · N’djili',
  ]);
  // Rien n'est enregistré par l'aperçu.
  const [{ n }] = await sql`select count(*)::int as n from etudiant where matricule = '24/INF/9001'`;
  assert.equal(n, 0);
});

test('nouvelle version d’une liste : nouveaux, corrections (matricule et nom proche), absents, déjà votés gardés', async () => {
  const L2 = { campus: 'LIN', niveau: 'L2' };
  const actuels = await etudiantsDe(L2);
  assert.ok(actuels.length >= 6);

  // Un étudiant de L2 a voté : il ne pourra pas être retiré.
  const votant = actuels[5];
  const { v } = await etudiantConnecte(app, distributeur, votant.id);
  const cp = await scrutinDe(sql, { ...L2, poste: 'CP' });
  await superviseur.post(`/api/admin/scrutins/${cp}/seances/${lin}/ouvrir`, { dureeMinutes: 5 });
  assert.equal((await v.post('/api/etudiant/voter', { scrutinId: cp, candidatId: (await candidatsDe(sql, cp))[0] })).statut, 200);

  // Pendant le vote, l'import est bloqué.
  const lignes = [
    // 0 : inchangé
    { numero: 2, nom: actuels[0].nom, prenom: actuels[0].prenom, matricule: actuels[0].matricule },
    // 1 : reconnu par son matricule, nom corrigé
    { numero: 3, nom: 'Nzuzi', postnom: 'Lukau', prenom: actuels[1].prenom, matricule: actuels[1].matricule },
    // 2 : sans matricule, nom presque identique (une lettre ajoutée)
    { numero: 4, nom: actuels[2].nom, prenom: `${actuels[2].prenom}e` },
    // 3 : matricule ajouté (il n'en avait pas dans la liste du fichier précédent)
    { numero: 5, nom: actuels[3].nom, prenom: actuels[3].prenom },
    // nouveau
    { numero: 6, nom: 'Makiese', postnom: 'Ndongala', prenom: 'Sarah', matricule: '24/INF/9100' },
    // doublon du précédent
    { numero: 7, nom: 'Makiese', postnom: 'Ndongala', prenom: 'Sarah', matricule: '24/INF/9100' },
  ].map((l) => ({ ...l, niveau: 'L2', faculte: 'Informatique', site: 'Lingwala' }));
  // actuels[4] et le votant (actuels[5]) et les suivants ne sont plus dans le fichier.

  const bloque = await appariteur.post('/api/admin/import/appliquer', { nomFichier: 'L2.xlsx', lignes });
  assert.equal(bloque.statut, 409);
  assert.match(bloque.json.erreur, /vote est ouvert/);
  await superviseur.post(`/api/admin/scrutins/${cp}/seances/${lin}/fermer`);

  const a = await appariteur.post('/api/admin/import/apercu', { lignes });
  assert.equal(a.statut, 200);
  assert.equal(a.json.voteOuvert, false);
  assert.equal(a.json.nouveaux.total, 1);
  assert.equal(a.json.doublons.total, 1);
  assert.equal(a.json.inchanges, 2);   // actuels[0], et actuels[3] (rien à changer : pas de matricule dans le fichier)
  assert.equal(a.json.corrections.total, 2);
  const probable = a.json.corrections.exemples.find((k) => k.probable);
  assert.ok(probable, 'le nom presque identique est une correction probable');
  assert.equal(probable.etudiantId, actuels[2].id);
  assert.equal(a.json.absents.total, actuels.length - 4);
  assert.equal(a.json.absents.exemples.find((x) => x.etudiantId === votant.id).aVote, true);

  // Refuser la correction probable : la ligne devient un nouvel étudiant, et l'ancien un absent.
  const refus = await appariteur.post('/api/admin/import/apercu', { lignes, refusRapprochements: [probable.probable] });
  assert.equal(refus.json.nouveaux.total, 2);
  assert.equal(refus.json.corrections.total, 1);

  const r = await appariteur.post('/api/admin/import/appliquer', { nomFichier: 'L2.xlsx', lignes });
  assert.equal(r.statut, 200);
  assert.equal(r.json.ajoutes, 1);
  assert.equal(r.json.corriges, 2);
  assert.equal(r.json.gardes, 1);
  assert.equal(r.json.retires, actuels.length - 5);

  const apres = await etudiantsDe(L2);
  const noms = apres.map((e) => `${e.nom} ${e.postnom} ${e.prenom}`.replace(/\s+/g, ' '));
  assert.ok(noms.includes('Makiese Ndongala Sarah'));
  assert.ok(noms.includes(`Nzuzi Lukau ${actuels[1].prenom}`));
  assert.ok(apres.some((e) => e.id === votant.id), 'le votant est gardé');
  assert.ok(!apres.some((e) => e.id === actuels[4].id), 'l’absent qui n’a pas voté est retiré');
  assert.equal(apres.find((e) => e.id === actuels[1].id).matricule, actuels[1].matricule);
  // Les autres promotions ne bougent pas.
  assert.equal((await etudiantsDe({ campus: 'LIN', niveau: 'L1' })).length, 12);

  const journal = await superviseur.get('/api/admin/journal?action=liste_importee');
  assert.equal(journal.json.total, 1);
  assert.equal(journal.json.lignes[0].details.fichier, 'L2.xlsx');
  const historique = await appariteur.get('/api/admin/import/historique');
  assert.equal(historique.json.imports[0].ajoutes, 1);
});

test('liste d’une seule promotion sans colonnes de lieu : le choix complète, et changement de promotion par matricule', async () => {
  const L1 = { campus: 'LIN', niveau: 'L1' };
  const [unDeL2] = await etudiantsDe({ campus: 'LIN', niveau: 'L2' });
  const [{ faculte_id: inf }] = await sql`select id as faculte_id from faculte where sigle = 'INF'`;
  const actuels = await etudiantsDe(L1);
  const lignes = [
    ...actuels.map((e, i) => ({ numero: i + 2, nom: e.nom, prenom: e.prenom, matricule: e.matricule })),
    { numero: 99, nom: unDeL2.nom, postnom: unDeL2.postnom, prenom: unDeL2.prenom, matricule: unDeL2.matricule },
  ];
  // Sans le choix du site, de la faculté et du niveau : toutes les lignes sont ignorées.
  const sansChoix = await appariteur.post('/api/admin/import/apercu', { lignes });
  assert.equal(sansChoix.json.etudiantsLus, 0);
  assert.equal(sansChoix.json.erreurs.exemples[0].raison, 'site manquant');

  const choix = { campusId: lin, faculteId: inf, niveau: 'L1' };
  const a = await appariteur.post('/api/admin/import/apercu', { lignes, choix });
  assert.equal(a.json.inchanges, actuels.length);
  assert.equal(a.json.changements.total, 1);
  assert.equal(a.json.changements.exemples[0].etudiantId, unDeL2.id);
  assert.equal(a.json.absents.total, 0);

  const r = await appariteur.post('/api/admin/import/appliquer', { nomFichier: 'L1.csv', lignes, choix });
  assert.equal(r.json.changesDePromotion, 1);
  const [deplace] = await sql`select pr.niveau from etudiant e join promotion pr on pr.id = e.promotion_id where e.id = ${unDeL2.id}`;
  assert.equal(deplace.niveau, 'L1');
});

test('ressemblance des noms', () => {
  assert.equal(ressemblance('kapinga tshibanda ester', 'kapinga tshibanda ester'), 1);
  assert.ok(ressemblance('kapinga tshibanda ester', 'kapinga tshibanda esther') > 0.9);
  assert.ok(ressemblance('kapinga tshibanda esther', 'ilunga mbuyi patrick') < 0.5);
});
