// Tests des coupons : préparer les codes d'une promotion, refaire une
// impression ratée, clôturer la distribution (coupons non remis annulés).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { demarrerTest, officiel, visiteur, etudiantDe, scrutinDe, campusId, candidatsDe, etudiantConnecte } from './aide.js';

let app, sql, fermer, distributeur, superviseur, lin, promotionL2;

before(async () => {
  ({ app, sql, fermer } = await demarrerTest());
  distributeur = await officiel(app, 'distributeur');
  superviseur = await officiel(app, 'superviseur');
  lin = await campusId(sql, 'LIN');
  const [p] = await sql`
    select pr.id from promotion pr join campus c on c.id = pr.campus_id join faculte f on f.id = pr.faculte_id
    where c.sigle = 'LIN' and f.sigle = 'INF' and pr.niveau = 'L2' and pr.filiere = ''`;
  promotionL2 = p.id;
});
after(() => fermer());

async function connexion(code) {
  return (await visiteur(app).post('/api/etudiant/connexion', { code })).statut;
}

test('seul le distributeur prépare et clôture des coupons', async () => {
  assert.equal((await superviseur.get('/api/admin/coupons')).statut, 403);
  assert.equal((await superviseur.post(`/api/admin/promotions/${promotionL2}/coupons`)).statut, 403);
  assert.equal((await distributeur.get('/api/admin/coupons')).statut, 200);
});

test('préparer, refaire puis clôturer les coupons d’une promotion', async () => {
  // Un étudiant a déjà reçu son code au bureau : pas de coupon pour lui.
  const auBureau = await etudiantDe(sql, { campus: 'LIN', niveau: 'L2' }, 0);
  await etudiantConnecte(app, distributeur, auBureau);
  const [{ n: inscrits }] = await sql`select count(*)::int as n from etudiant where promotion_id = ${promotionL2}`;

  const r = await distributeur.post(`/api/admin/promotions/${promotionL2}/coupons`);
  assert.equal(r.statut, 200);
  assert.equal(r.json.coupons.length, inscrits - 1);
  assert.equal(r.json.dejaAvecCode, 1);
  assert.match(r.json.qrSvg, /^<svg/);
  assert.deepEqual(r.json.coupons.map((c) => c.rang), r.json.coupons.map((_, i) => i + 1));
  assert.ok(!r.json.coupons.some((c) => c.etudiantId === auBureau));
  assert.match(r.json.coupons[0].code, /^L2INF-LIN-[A-Z0-9]{6}$/);
  assert.equal(await connexion(r.json.coupons[0].code), 200);

  // Une seule distribution en cours par promotion.
  const encore = await distributeur.post(`/api/admin/promotions/${promotionL2}/coupons`);
  assert.equal(encore.statut, 409);
  assert.equal(encore.json.enCours, true);

  // Un étudiant vote avec son coupon avant que l'impression soit refaite.
  const votant = r.json.coupons[1];
  const v = visiteur(app);
  await v.post('/api/etudiant/connexion', { code: votant.code });
  const cp = await scrutinDe(sql, { campus: 'LIN', niveau: 'L2', poste: 'CP' });
  await superviseur.post(`/api/admin/scrutins/${cp}/seances/${lin}/ouvrir`, { dureeMinutes: 5 });
  assert.equal((await v.post('/api/etudiant/voter', { scrutinId: cp, candidatId: (await candidatsDe(sql, cp))[0] })).statut, 200);

  // Impression ratée : on refait. Les anciens codes ne marchent plus, sauf celui qui a voté.
  const refait = await distributeur.post(`/api/admin/promotions/${promotionL2}/coupons`, { refaire: true });
  assert.equal(refait.statut, 200);
  assert.equal(refait.json.anciensAnnules, inscrits - 2);
  assert.equal(refait.json.coupons.length, inscrits - 2);
  assert.equal(await connexion(r.json.coupons[0].code), 401);
  assert.equal(await connexion(votant.code), 200);

  const etat = (await distributeur.get('/api/admin/coupons')).json.find((p) => p.promotionId === promotionL2);
  assert.equal(etat.enCours.lotId, refait.json.lotId);
  assert.equal(etat.sansCode, 0);

  // La liste du lot (pour la signature) ne contient aucun code.
  const lot = await distributeur.get(`/api/admin/coupons/${refait.json.lotId}`);
  assert.equal(lot.json.coupons.length, inscrits - 2);
  assert.ok(!JSON.stringify(lot.json).includes(refait.json.coupons[0].code));

  // Clôture : deux coupons non remis.
  const nonRemis = refait.json.coupons.slice(0, 2);
  const c = await distributeur.post(`/api/admin/coupons/${refait.json.lotId}/cloturer`, { nonRemis: nonRemis.map((x) => x.etudiantId) });
  assert.equal(c.statut, 200);
  assert.deepEqual({ ...c.json, promotion: undefined }, { promotion: undefined, remis: inscrits - 4, nonRemis: 2 });
  assert.equal(await connexion(nonRemis[0].code), 401);
  assert.equal(await connexion(refait.json.coupons[2].code), 200);
  assert.equal((await distributeur.post(`/api/admin/coupons/${refait.json.lotId}/cloturer`, { nonRemis: [] })).statut, 409);

  // Les absents reçoivent plus tard un nouveau code au bureau, comme d'habitude.
  assert.equal((await distributeur.post(`/api/admin/etudiants/${nonRemis[0].etudiantId}/code`)).statut, 200);

  // Les coupons annulés ne comptent pas comme des « codes remplacés ».
  const stats = await distributeur.get('/api/admin/statistiques');
  assert.equal(JSON.stringify(stats.json).includes('"codesRemplaces":1'), false);

  const journal = await superviseur.get('/api/admin/journal?action=coupons_clotures');
  assert.equal(journal.json.total, 1);
  assert.equal(journal.json.lignes[0].details.nonRemis, 2);
});

test('un coupon qui a déjà servi à voter ne peut pas être déclaré « non remis »', async () => {
  const [p] = await sql`
    select pr.id from promotion pr join campus c on c.id = pr.campus_id join faculte f on f.id = pr.faculte_id
    where c.sigle = 'LIN' and f.sigle = 'INF' and pr.niveau = 'L1'`;
  const r = await distributeur.post(`/api/admin/promotions/${p.id}/coupons`);
  const [premier] = r.json.coupons;
  const v = visiteur(app);
  await v.post('/api/etudiant/connexion', { code: premier.code });
  const cp = await scrutinDe(sql, { campus: 'LIN', niveau: 'L1', poste: 'CP' });
  await superviseur.post(`/api/admin/scrutins/${cp}/seances/${lin}/ouvrir`, { dureeMinutes: 5 });
  assert.equal((await v.post('/api/etudiant/voter', { scrutinId: cp, candidatId: (await candidatsDe(sql, cp))[0] })).statut, 200);
  const c = await distributeur.post(`/api/admin/coupons/${r.json.lotId}/cloturer`, { nonRemis: [premier.etudiantId] });
  assert.equal(c.statut, 409);
  assert.match(c.json.erreur, /déjà servi à voter/);
});
