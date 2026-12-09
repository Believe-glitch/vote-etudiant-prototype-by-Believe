// Tests du bureau de vote : mode « bureau » d'un scrutin, bureau d'appoint,
// isoloirs, autorisation par l'agent, une seule voix par étudiant.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  demarrerTest, officiel, visiteur, etudiantDe, campusId, candidatsDe, etudiantConnecte,
} from './aide.js';

let app, sql, fermer, superviseur, agent, observateur, lin, ndji;
let scrutinCP, scrutinCPA, isoloir, isoloirId;

before(async () => {
  ({ app, sql, fermer } = await demarrerTest());
  superviseur = await officiel(app, 'superviseur');
  agent = await officiel(app, 'distributeur');
  observateur = await officiel(app, 'observateur');
  lin = await campusId(sql, 'LIN');
  ndji = await campusId(sql, 'NDJI');
  const [inf] = await sql`select id from faculte where sigle = 'INF'`;
  scrutinCP = (await sql`
    select s.id from scrutin s join promotion pr on pr.id = s.promotion_id
    where pr.campus_id = ${lin} and pr.faculte_id = ${inf.id} and pr.niveau = 'L2' and pr.filiere = '' and s.poste = 'CP'`)[0].id;
  scrutinCPA = (await sql`
    select s.id from scrutin s join promotion pr on pr.id = s.promotion_id
    where pr.campus_id = ${lin} and pr.faculte_id = ${inf.id} and pr.niveau = 'L2' and pr.filiere = '' and s.poste = 'CPA'`)[0].id;
});
after(() => fermer());

// Les premiers étudiants de la liste sont aussi candidats : on prend les suivants.
async function etudiantL2Info(rang) {
  const [e] = await sql`
    select e.id, e.nom, e.postnom, e.prenom from etudiant e
    join promotion pr on pr.id = e.promotion_id
    join faculte f on f.id = pr.faculte_id
    where pr.campus_id = ${lin} and f.sigle = 'INF' and pr.niveau = 'L2' and pr.filiere = ''
    order by e.id offset ${rang + 6} limit 1`;
  return e;
}

test('le mode de vote se choisit avant l’ouverture, puis se verrouille', async () => {
  const r = await superviseur.put(`/api/admin/scrutins/${scrutinCP}/mode-vote`, { mode: 'bureau' });
  assert.equal(r.statut, 200);
  const [s] = await sql`select mode_vote from scrutin where id = ${scrutinCP}`;
  assert.equal(s.mode_vote, 'bureau');
  // Seul le superviseur décide.
  assert.equal((await agent.put(`/api/admin/scrutins/${scrutinCP}/mode-vote`, { mode: 'en_ligne' })).statut, 403);

  assert.equal((await superviseur.post(`/api/admin/scrutins/${scrutinCP}/seances/${lin}/ouvrir`, { dureeMinutes: 30 })).statut, 200);
  const verrou = await superviseur.put(`/api/admin/scrutins/${scrutinCP}/mode-vote`, { mode: 'en_ligne' });
  assert.equal(verrou.statut, 409);
  assert.match(verrou.json.erreur, /ne peut plus changer/);
});

test('en mode bureau, un code tapé en ligne est refusé', async () => {
  const e = await etudiantL2Info(0);
  const { v } = await etudiantConnecte(app, agent, e.id);
  const [candidat] = await candidatsDe(sql, scrutinCP);
  const r = await v.post('/api/etudiant/voter', { scrutinId: scrutinCP, candidatId: candidat });
  assert.equal(r.statut, 409);
  assert.match(r.json.erreur, /bureau de vote/);
  const moi = await v.get('/api/etudiant/moi');
  assert.equal(moi.json.scrutins.find((s) => s.id === scrutinCP).modeVote, 'bureau');
  assert.equal((await v.get('/api/etudiant/session')).json.votesAFaire, 0);
});

test('installer un isoloir déconnecte l’officiel de cet appareil', async () => {
  const tablette = await officiel(app, 'distributeur');
  const r = await tablette.post('/api/admin/bureau/isoloirs', { campusId: lin });
  assert.equal(r.statut, 200);
  assert.equal(r.json.numero, 1);
  isoloirId = r.json.id;
  assert.equal((await tablette.get('/api/admin/moi')).statut, 401);
  const etat = await tablette.get('/api/isoloir/etat');
  assert.equal(etat.statut, 200);
  assert.equal(etat.json.bulletin, null);
  isoloir = tablette;
  // Un visiteur quelconque n'est pas un isoloir.
  assert.equal((await visiteur(app).get('/api/isoloir/etat')).statut, 401);
});

test('l’agent retrouve l’étudiant par son nom complet, dans n’importe quel ordre', async () => {
  const e = await etudiantL2Info(1);
  const r = await agent.get(`/api/admin/bureau/etudiants?campus=${lin}&recherche=${encodeURIComponent(`${e.prenom} ${e.nom}`)}`);
  assert.equal(r.statut, 200);
  const ligne = r.json.find((x) => x.id === e.id);
  assert.ok(ligne);
  assert.equal(ligne.aVoter.length, 1);   // le CP, qui se vote au bureau
  assert.equal(ligne.dejaVote.length, 0);
});

test('vote au bureau : l’isoloir montre la promotion sans le nom, puis se libère', async () => {
  const e = await etudiantL2Info(1);     // il n'a pas de code : un code interne est créé
  const a = await agent.post('/api/admin/bureau/autoriser', { etudiantId: e.id, isoloirId });
  assert.equal(a.statut, 200);
  assert.equal(a.json.isoloir, 1);

  const occupe = await agent.post('/api/admin/bureau/autoriser', { etudiantId: (await etudiantL2Info(2)).id, isoloirId });
  assert.equal(occupe.statut, 409);
  assert.match(occupe.json.erreur, /occupé/);

  const etat = await isoloir.get('/api/isoloir/etat');
  assert.equal(etat.json.bulletin.scrutins.length, 1);
  assert.equal(etat.json.bulletin.scrutins[0].id, scrutinCP);
  assert.ok(!JSON.stringify(etat.json).includes(e.nom), 'le nom de l’étudiant ne doit pas apparaître dans l’isoloir');

  const [candidat] = await candidatsDe(sql, scrutinCP);
  const v = await isoloir.post('/api/isoloir/voter', { scrutinId: scrutinCP, candidatId: candidat });
  assert.equal(v.statut, 200);
  assert.equal(v.json.restants, 0);
  assert.equal((await isoloir.get('/api/isoloir/etat')).json.bulletin, null);

  // Le code interne est annulé, sans compter comme un remplacement.
  const codes = await sql`select statut, par_nettoyage from code_vote where etudiant_id = ${e.id}`;
  assert.deepEqual(codes.map((c) => [c.statut, c.par_nettoyage]), [['annule', true]]);

  const bureau = await agent.get(`/api/admin/bureau?campus=${lin}`);
  assert.equal(bureau.json.servis, 1);
  assert.equal(bureau.json.isoloirs[0].occupe, false);

  // Il ne peut pas revenir voter.
  const encore = await agent.post('/api/admin/bureau/autoriser', { etudiantId: e.id, isoloirId });
  assert.equal(encore.statut, 409);
  assert.match(encore.json.erreur, /rien à voter/);
  const recherche = await agent.get(`/api/admin/bureau/etudiants?campus=${lin}&recherche=${encodeURIComponent(e.nom)}`);
  assert.equal(recherche.json.find((x) => x.id === e.id).dejaVote.length, 1);
});

test('un étudiant qui a son code vote au bureau avec ce code : il ne peut plus s’en servir pour ce poste', async () => {
  const e = await etudiantL2Info(0);     // il a reçu un code plus haut
  assert.equal((await agent.post('/api/admin/bureau/autoriser', { etudiantId: e.id, isoloirId })).statut, 200);
  const [, candidat] = await candidatsDe(sql, scrutinCP);
  assert.equal((await isoloir.post('/api/isoloir/voter', { scrutinId: scrutinCP, candidatId: candidat })).statut, 200);
  // Son code reste valable (pour d'autres postes) : il n'est pas annulé.
  const [code] = await sql`select statut from code_vote where etudiant_id = ${e.id} and statut = 'actif'`;
  assert.ok(code);
  const [{ votants }] = await sql`select count(*)::int as votants from participation where scrutin_id = ${scrutinCP}`;
  assert.equal(votants, 2);
});

test('bureau d’appoint : un vote en ligne n’accepte l’isoloir que s’il est ouvert, et une seule voix', async () => {
  assert.equal((await superviseur.post(`/api/admin/scrutins/${scrutinCPA}/seances/${lin}/ouvrir`, { dureeMinutes: 30 })).statut, 200);
  const e = await etudiantL2Info(0);
  // Pas d'appoint : rien à voter au bureau.
  const sans = await agent.post('/api/admin/bureau/autoriser', { etudiantId: e.id, isoloirId });
  assert.equal(sans.statut, 409);

  assert.equal((await superviseur.put(`/api/admin/scrutins/${scrutinCPA}/seances/${lin}/bureau-appoint`, { actif: true })).statut, 200);
  // L'étudiant 3 vote en ligne avec son code…
  const e3 = await etudiantL2Info(3);
  const { v } = await etudiantConnecte(app, agent, e3.id);
  const [candidat] = await candidatsDe(sql, scrutinCPA);
  assert.equal((await v.post('/api/etudiant/voter', { scrutinId: scrutinCPA, candidatId: candidat })).statut, 200);
  // … il ne peut plus voter au bureau pour ce poste (il a encore le CP à voter au bureau).
  const a = await agent.post('/api/admin/bureau/autoriser', { etudiantId: e3.id, isoloirId });
  assert.equal(a.statut, 200);
  const etat = await isoloir.get('/api/isoloir/etat');
  assert.deepEqual(etat.json.bulletin.scrutins.map((s) => s.id), [scrutinCP]);
  const refus = await isoloir.post('/api/isoloir/voter', { scrutinId: scrutinCPA, candidatId: candidat });
  assert.equal(refus.statut, 409);
  assert.match(refus.json.erreur, /déjà voté/);
  await isoloir.post('/api/isoloir/terminer');

  // L'étudiant 0 vote le CPA au bureau ; son code en ligne est alors refusé pour ce poste.
  assert.equal((await agent.post('/api/admin/bureau/autoriser', { etudiantId: e.id, isoloirId })).statut, 200);
  assert.equal((await isoloir.post('/api/isoloir/voter', { scrutinId: scrutinCPA, candidatId: candidat })).json.restants, 0);
  const [{ id: codeId }] = await sql`select id from code_vote where etudiant_id = ${e.id} and statut = 'actif'`;
  assert.ok(codeId);
  const deja = await sql`select 1 from participation where scrutin_id = ${scrutinCPA} and code_id = ${codeId}`;
  assert.equal(deja.length, 1);

  // Appoint fermé : l'isoloir n'accepte plus ce vote.
  assert.equal((await superviseur.put(`/api/admin/scrutins/${scrutinCPA}/seances/${lin}/bureau-appoint`, { actif: false })).statut, 200);
  const e4 = await etudiantL2Info(4);
  const ferme = await agent.post('/api/admin/bureau/autoriser', { etudiantId: e4.id, isoloirId });
  assert.equal(ferme.statut, 200);   // il a encore le CP (mode bureau)
  const bulletin = (await isoloir.get('/api/isoloir/etat')).json.bulletin;
  assert.deepEqual(bulletin.scrutins.map((s) => s.id), [scrutinCP]);
  const horsAppoint = await isoloir.post('/api/isoloir/voter', { scrutinId: scrutinCPA, candidatId: candidat });
  assert.equal(horsAppoint.statut, 409);
  await isoloir.post('/api/isoloir/terminer');
});

test('l’autorisation tombe après quelques minutes sans activité', async () => {
  const e = await etudiantL2Info(5);
  assert.equal((await agent.post('/api/admin/bureau/autoriser', { etudiantId: e.id, isoloirId })).statut, 200);
  const avant = (await agent.get(`/api/admin/bureau?campus=${lin}`)).json.servis;
  await sql`update isoloir set expire_le = now() - interval '1 second' where id = ${isoloirId}`;
  const etat = await isoloir.get('/api/isoloir/etat');
  assert.equal(etat.json.bulletin, null);
  const [code] = await sql`select statut from code_vote where etudiant_id = ${e.id}`;
  assert.equal(code.statut, 'annule');
  assert.equal((await agent.get(`/api/admin/bureau?campus=${lin}`)).json.servis, avant);
  const [candidat] = await candidatsDe(sql, scrutinCP);
  assert.equal((await isoloir.post('/api/isoloir/voter', { scrutinId: scrutinCP, candidatId: candidat })).statut, 409);
});

test('chaque site a son bureau ; l’observateur suit sans agir', async () => {
  const autreSite = await etudiantDe(sql, { campus: 'NDJI', niveau: 'L2' });
  const r = await agent.post('/api/admin/bureau/autoriser', { etudiantId: autreSite, isoloirId });
  assert.equal(r.statut, 409);
  assert.match(r.json.erreur, /autre site/);

  const etat = await observateur.get(`/api/admin/bureau?campus=${ndji}`);
  assert.equal(etat.statut, 200);
  assert.equal((await observateur.get(`/api/admin/bureau/etudiants?campus=${lin}&recherche=ab`)).statut, 403);
  assert.equal((await observateur.post('/api/admin/bureau/autoriser', { etudiantId: autreSite, isoloirId })).statut, 403);
});

test('retirer l’isoloir ferme sa session', async () => {
  assert.equal((await agent.delete(`/api/admin/bureau/isoloirs/${isoloirId}`)).statut, 200);
  assert.equal((await isoloir.get('/api/isoloir/etat')).statut, 401);
  const etat = await agent.get(`/api/admin/bureau?campus=${lin}`);
  assert.equal(etat.json.isoloirs.length, 0);
});

test('les voix du bureau s’ajoutent aux compteurs, sans trace de l’étudiant', async () => {
  const colonnes = await sql`
    select column_name from information_schema.columns where table_name = 'voix' order by column_name`;
  assert.deepEqual(colonnes.map((c) => c.column_name), ['campus_id', 'candidat_id', 'nombre', 'scrutin_id']);
  const [{ total }] = await sql`select coalesce(sum(nombre), 0)::int as total from voix where scrutin_id = ${scrutinCP}`;
  assert.equal(total, 2);
});

test('l’ouverture groupée peut fixer le mode de vote des postes cochés', async () => {
  const [{ promotion_id: promotionId }] = await sql`select promotion_id from scrutin where id = ${scrutinCP}`;
  const r = await superviseur.post(`/api/admin/promotions/${promotionId}/ouvrir-votes`, {
    postes: ['SECRETAIRE'], dureeMinutes: 10, modeVote: 'bureau',
  });
  assert.equal(r.statut, 200);
  assert.equal(r.json.ouverts.length, 1);
  const [s] = await sql`select mode_vote from scrutin where promotion_id = ${promotionId} and poste = 'SECRETAIRE'`;
  assert.equal(s.mode_vote, 'bureau');
});

test('la recherche de l’agent peut se limiter à une faculté ou une promotion', async () => {
  const e = await etudiantL2Info(1);
  const [fiche] = await sql`
    select e.promotion_id, pr.faculte_id from etudiant e join promotion pr on pr.id = e.promotion_id where e.id = ${e.id}`;
  const [autre] = await sql`
    select id from promotion where campus_id = ${lin} and id <> ${fiche.promotion_id} order by id limit 1`;
  const chercher = (filtres) => agent.get(`/api/admin/bureau/etudiants?campus=${lin}&recherche=${encodeURIComponent(e.nom)}${filtres}`);

  assert.ok((await chercher(`&promotion=${fiche.promotion_id}`)).json.some((x) => x.id === e.id));
  assert.ok((await chercher(`&faculte=${fiche.faculte_id}`)).json.some((x) => x.id === e.id));
  assert.ok(!(await chercher(`&promotion=${autre.id}`)).json.some((x) => x.id === e.id));

  // La promotion de chaque vote ouvert au bureau est donnée (pour la choisir à la place de l'agent).
  const etat = await agent.get(`/api/admin/bureau?campus=${lin}`);
  assert.ok(etat.json.votes.every((v) => v.promotionId === fiche.promotion_id));
});
