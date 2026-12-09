// Routes de la structure de l'université (sites, facultés, promotions).
// L'appariteur modifie ; le superviseur et l'observateur consultent.

import {
  etatStructure, proposerSigle,
  ajouterSite, modifierSite,
  ajouterFaculte, modifierFaculte, supprimerFaculte,
  ajouterPromotion, modifierPromotion, supprimerPromotion,
} from '../services/structure.js';

const entier = { type: 'integer', minimum: 1 };
const parametresId = { type: 'object', required: ['id'], properties: { id: entier } };
const texte = (max) => ({ type: 'string', maxLength: max });

export async function routesAdminStructure(app) {
  const { sql } = app;
  const appariteur = app.exigerRole('appariteur');
  const lecture = app.exigerRole('appariteur', 'superviseur', 'observateur');

  // Après chaque changement, les pages ouvertes se mettent à jour.
  const action = (fonction) => async (requete) => {
    const resultat = await fonction(requete);
    app.direct.signalerChangement();
    return resultat ?? { fait: true };
  };

  app.get('/structure', { preHandler: lecture }, async () => etatStructure(sql));

  // Sigle proposé pour un nom de faculté (l'appariteur peut le changer).
  app.get('/structure/sigle', {
    preHandler: appariteur,
    schema: { querystring: { type: 'object', required: ['nom'], properties: { nom: texte(80) } } },
  }, async (requete) => {
    const pris = (await sql`select sigle from faculte`).map((f) => f.sigle);
    return { sigle: proposerSigle(requete.query.nom, pris) };
  });

  app.post('/structure/sites', {
    preHandler: appariteur,
    schema: { body: { type: 'object', required: ['sigle', 'nom'], properties: { sigle: texte(10), nom: texte(80) } } },
  }, action((requete) => ajouterSite(sql, requete.admin.id, requete.body)));

  app.put('/structure/sites/:id', {
    preHandler: appariteur,
    schema: { params: parametresId, body: { type: 'object', required: ['nom'], properties: { sigle: texte(10), nom: texte(80) } } },
  }, action((requete) => modifierSite(sql, requete.admin.id, requete.params.id, requete.body)));

  app.post('/structure/facultes', {
    preHandler: appariteur,
    schema: { body: { type: 'object', required: ['sigle', 'nom'], properties: { sigle: texte(10), nom: texte(80) } } },
  }, action((requete) => ajouterFaculte(sql, requete.admin.id, requete.body)));

  app.put('/structure/facultes/:id', {
    preHandler: appariteur,
    schema: { params: parametresId, body: { type: 'object', required: ['nom'], properties: { sigle: texte(10), nom: texte(80) } } },
  }, action((requete) => modifierFaculte(sql, requete.admin.id, requete.params.id, requete.body)));

  app.delete('/structure/facultes/:id', { preHandler: appariteur, schema: { params: parametresId } },
    action((requete) => supprimerFaculte(sql, requete.admin.id, requete.params.id)));

  app.post('/structure/promotions', {
    preHandler: appariteur,
    schema: {
      body: {
        type: 'object',
        required: ['campusId', 'faculteId', 'niveau'],
        properties: { campusId: entier, faculteId: entier, niveau: texte(10), filiere: texte(80) },
      },
    },
  }, action((requete) => ajouterPromotion(sql, requete.admin.id, requete.body)));

  app.put('/structure/promotions/:id', {
    preHandler: appariteur,
    schema: {
      params: parametresId,
      body: { type: 'object', properties: { niveau: texte(10), filiere: texte(80) } },
    },
  }, action((requete) => modifierPromotion(sql, requete.admin.id, requete.params.id, requete.body)));

  app.delete('/structure/promotions/:id', { preHandler: appariteur, schema: { params: parametresId } },
    action((requete) => supprimerPromotion(sql, requete.admin.id, requete.params.id)));
}
