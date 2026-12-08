// Tests des étudiants « hors liste » : ajoutés par le distributeur avec un motif,
// visibles et contrôlables, régularisés par un import de la liste officielle.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { demarrerTest, officiel } from './aide.js';

let app, sql, fermer, distributeur, superviseur, appariteur, promotionId, adresse;

before(async () => {
  ({ app, sql, fermer } = await demarrerTest());
  distributeur = await officiel(app, 'distributeur');
  superviseur = await officiel(app, 'superviseur');
  appariteur = await officiel(app, 'appariteur');
  const [p] = await sql`
    select pr.id from promotion pr join campus c on c.id = pr.campus_id join faculte f on f.id = pr.faculte_id
    where c.sigle = 'LIN' and f.sigle = 'INF' and pr.niveau = 'L2' and pr.filiere = ''`;
  promotionId = p.id;
  adresse = `/api/admin/promotions/${promotionId}/inscrire`;
});
after(() => fermer());

test('le motif est obligatoire pour ajouter un étudiant hors liste', async () => {
  assert.equal((await distributeur.post(adresse, { nom: 'Mavungu', prenom: 'Gédéon' })).statut, 400);
  const court = await distributeur.post(adresse, { nom: 'Mavungu', prenom: 'Gédéon', motif: ' x ' });
  assert.equal(court.statut, 400);
  assert.match(court.json.erreur, /motif obligatoire/);
});

test('l’étudiant ajouté est marqué hors liste, avec son motif, et compté pour le contrôle', async () => {
  const r = await distributeur.post(adresse, { nom: 'Mavungu', postnom: 'Nsona', prenom: 'Gédéon', motif: 'Inscrit en retard : attestation montrée' });
  assert.equal(r.statut, 200);
  await distributeur.post(adresse, { nom: 'Lutete', prenom: 'Sarah', motif: 'Oublié dans la liste du secrétariat' });

  const liste = await superviseur.get(`/api/admin/promotions/${promotionId}/etudiants`);
  assert.equal(liste.json.horsListe, 2);
  assert.equal(liste.json.horsListeUniversite, 2);
  const ligne = liste.json.etudiants.find((e) => e.nomComplet === 'Mavungu Nsona Gédéon');
  assert.equal(ligne.horsListe, true);
  assert.equal(ligne.motifHorsListe, 'Inscrit en retard : attestation montrée');
  assert.equal(ligne.inscritPar, 'Distributeur');
  // Les étudiants de la liste ne sont pas hors liste.
  assert.equal(liste.json.etudiants.filter((e) => !e.horsListe).length, liste.json.inscrits - 2);

  const journal = await superviseur.get('/api/admin/journal?action=etudiant_inscrit_code_remis');
  assert.equal(journal.json.lignes[0].details.horsListe, true);
  assert.ok(journal.json.lignes.some((l) => l.details.motif === 'Oublié dans la liste du secrétariat'));
});

test('un import de la liste officielle garde les hors liste, et régularise ceux qui y figurent', async () => {
  const actuels = await sql`select nom, postnom, prenom, matricule, hors_liste from etudiant where promotion_id = ${promotionId} order by id`;
  // La nouvelle liste officielle contient les étudiants de la liste, plus Mavungu (inscrit entre-temps).
  const lignes = actuels
    .filter((e) => !e.hors_liste || e.nom === 'Mavungu')
    .map((e, i) => ({ numero: i + 2, nom: e.nom, postnom: e.postnom, prenom: e.prenom, matricule: e.matricule ?? '',
      niveau: 'L2', faculte: 'INF', site: 'Lingwala' }));
  const a = await appariteur.post('/api/admin/import/apercu', { lignes });
  assert.equal(a.json.regularises, 1);
  assert.equal(a.json.horsListeGardes, 1);          // Lutete n'est pas dans le fichier, mais il reste
  assert.equal(a.json.absents.total, 0);

  const r = await appariteur.post('/api/admin/import/appliquer', { nomFichier: 'L2.csv', lignes });
  assert.equal(r.statut, 200);
  assert.equal(r.json.regularises, 1);
  const apres = await sql`select nom, hors_liste from etudiant where promotion_id = ${promotionId} and nom in ('Mavungu', 'Lutete') order by nom`;
  assert.deepEqual(apres.map((e) => [e.nom, e.hors_liste]), [['Lutete', true], ['Mavungu', false]]);
});
