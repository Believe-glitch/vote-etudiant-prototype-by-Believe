// Routes du bureau de vote.
//   /api/admin/bureau…  : l'agent (distributeur ou superviseur) installe les
//                         isoloirs et autorise les étudiants ; l'observateur suit.
//   /api/isoloir…       : la tablette de l'isoloir (bulletins, vote).

import {
  etatBureau, installerIsoloir, retirerIsoloir, chercherAuBureau, autoriserAVoter,
  etatIsoloir, voterDansIsoloir, terminerIsoloir,
} from '../services/bureau.js';
import {
  ouvrirSession, fermerSession, optionsCookie, COOKIE_ADMIN, COOKIE_ISOLOIR,
} from '../services/sessions.js';

const entier = { type: 'integer', minimum: 1 };

export async function routesAdminBureau(app) {
  const { sql, config } = app;
  const agent = app.exigerRole('distributeur', 'superviseur');
  const lecture = app.exigerRole('distributeur', 'superviseur', 'observateur');

  // État du bureau d'un site : isoloirs (libre / occupé), votes qui se font au bureau.
  app.get('/bureau', {
    preHandler: lecture,
    schema: { querystring: { type: 'object', required: ['campus'], properties: { campus: entier } } },
  }, async (requete) => etatBureau(sql, requete.query.campus));

  // Installer un isoloir sur CET appareil : il quitte le compte de l'officiel
  // et ne sert plus qu'à voter.
  app.post('/bureau/isoloirs', {
    preHandler: agent,
    schema: { body: { type: 'object', required: ['campusId'], properties: { campusId: entier } } },
  }, async (requete, reponse) => {
    const isoloir = await installerIsoloir(sql, requete.admin.id, requete.body.campusId);
    await fermerSession(sql, requete.cookies[COOKIE_ADMIN]);
    reponse.clearCookie(COOKIE_ADMIN, { path: '/' });
    const { jeton, dureeSecondes } = await ouvrirSession(sql, 'isoloir', isoloir.id);
    reponse.setCookie(COOKIE_ISOLOIR, jeton, optionsCookie(config, dureeSecondes));
    return isoloir;
  });

  app.delete('/bureau/isoloirs/:id', {
    preHandler: agent,
    schema: { params: { type: 'object', required: ['id'], properties: { id: entier } } },
  }, async (requete) => {
    await retirerIsoloir(sql, requete.admin.id, requete.params.id);
    return { fait: true };
  });

  app.get('/bureau/etudiants', {
    preHandler: agent,
    schema: {
      querystring: {
        type: 'object',
        required: ['campus', 'recherche'],
        properties: {
          campus: entier,
          recherche: { type: 'string', maxLength: 80 },
          faculte: entier,
          promotion: entier,
        },
      },
    },
  }, async (requete) => chercherAuBureau(sql, requete.query.campus, requete.query.recherche, {
    faculteId: requete.query.faculte ?? null,
    promotionId: requete.query.promotion ?? null,
  }));

  app.post('/bureau/autoriser', {
    preHandler: agent,
    schema: {
      body: {
        type: 'object',
        required: ['etudiantId', 'isoloirId'],
        properties: { etudiantId: entier, isoloirId: entier },
      },
    },
  }, async (requete) => autoriserAVoter(
    sql, requete.admin.id, requete.body.etudiantId, requete.body.isoloirId, config.cleSecreteCodes
  ));
}

export async function routesIsoloir(app) {
  const { sql } = app;

  app.get('/etat', { preHandler: app.exigerIsoloir }, async (requete) => etatIsoloir(sql, requete.isoloirId));

  app.post('/voter', {
    preHandler: app.exigerIsoloir,
    schema: {
      body: {
        type: 'object',
        required: ['scrutinId', 'candidatId'],
        properties: { scrutinId: entier, candidatId: entier },
      },
    },
  }, async (requete) => {
    const resultat = await voterDansIsoloir(sql, requete.isoloirId, requete.body.scrutinId, requete.body.candidatId);
    app.direct.signalerChangement();
    return resultat;
  });

  app.post('/terminer', { preHandler: app.exigerIsoloir }, async (requete) => {
    await terminerIsoloir(sql, requete.isoloirId);
    return { fait: true };
  });
}
