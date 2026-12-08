// Routes des coupons de code (réservées au distributeur) :
//   GET  /coupons                      les promotions et l'état de leurs coupons ;
//   POST /promotions/:id/coupons       préparer les coupons (codes EN CLAIR, une seule fois) ;
//   GET  /coupons/:id                  un lot : la liste de signature, sans les codes ;
//   POST /coupons/:id/cloturer         clôturer : les coupons non remis sont annulés.

import { etatCoupons, preparerCoupons, lireLot, cloturerLot } from '../services/coupons.js';

const parametreId = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1 } },
};

export async function routesAdminCoupons(app) {
  const { sql, config } = app;
  const distributeur = app.exigerRole('distributeur');

  app.get('/coupons', { preHandler: distributeur }, async () => etatCoupons(sql));

  app.post('/promotions/:id/coupons', {
    preHandler: distributeur,
    schema: {
      params: parametreId,
      body: { type: 'object', properties: { refaire: { type: 'boolean' } } },
    },
  }, async (requete) => preparerCoupons(sql, requete.admin.id, requete.params.id, {
    refaire: requete.body?.refaire === true,
    // L'adresse du site tel que le distributeur l'utilise (https://… sur Render).
    adresseSite: `${requete.protocol}://${requete.host}`,
    cleSecrete: config.cleSecreteCodes,
  }));

  app.get('/coupons/:id', { preHandler: distributeur, schema: { params: parametreId } },
    async (requete) => lireLot(sql, requete.params.id));

  app.post('/coupons/:id/cloturer', {
    preHandler: distributeur,
    schema: {
      params: parametreId,
      body: {
        type: 'object',
        required: ['nonRemis'],
        properties: { nonRemis: { type: 'array', maxItems: 5000, items: { type: 'integer', minimum: 1 } } },
      },
    },
  }, async (requete) => cloturerLot(sql, requete.admin.id, requete.params.id, requete.body.nonRemis));
}
