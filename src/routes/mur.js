// Le Mur des élus :
//   GET  /api/elus                         la page publique (élus de l'année, anciens élus) ;
//   GET  /api/admin/mur                    l'état (année en cours, démonstration) ;
//   PUT  /api/admin/mur/demo               activer / désactiver la démonstration (superviseur) ;
//   POST /api/admin/mur/nouvelle-annee     archiver les élus et commencer l'année suivante (superviseur).

import { murDesElus, etatMur, changerDemo, commencerNouvelleAnnee } from '../services/mur-des-elus.js';

export async function routesMurPublic(app) {
  app.get('/elus', async () => murDesElus(app.sql));
}

export async function routesMurAdmin(app) {
  const { sql } = app;
  const superviseur = app.exigerRole('superviseur');

  app.get('/mur', { preHandler: app.exigerRole('superviseur', 'observateur') }, async () => ({
    ...(await etatMur(sql)),
    modeDemo: app.config.donneesDemo,
  }));

  app.put('/mur/demo', {
    preHandler: superviseur,
    schema: { body: { type: 'object', required: ['active'], properties: { active: { type: 'boolean' } } } },
  }, async (requete) => changerDemo(sql, requete.admin.id, requete.body.active));

  app.post('/mur/nouvelle-annee', {
    preHandler: superviseur,
    schema: { body: { type: 'object', properties: { anneeAttendue: { type: 'string', maxLength: 20 } } } },
  }, async (requete) => commencerNouvelleAnnee(sql, requete.admin.id, { anneeAttendue: requete.body?.anneeAttendue }));
}
