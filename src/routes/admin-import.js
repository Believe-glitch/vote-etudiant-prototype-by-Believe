// Routes de l'import de la liste officielle (réservées à l'appariteur) :
//   POST /import/lire       le fichier brut (Excel ou CSV) → colonnes trouvées et lignes lues ;
//   POST /import/apercu     les lignes (+ site, faculté, niveau choisis) → ce qui changerait ;
//   POST /import/appliquer  la même chose, enregistrée pour de bon ;
//   GET  /import/historique les derniers imports, et si un vote est ouvert.
//
// Le fichier n'est gardé nulle part : la page renvoie les lignes lues à chaque étape,
// et le serveur refait toujours lui-même la comparaison.

import { ErreurMetier } from '../services/erreurs.js';
import { listesImportees, retirerListe } from '../services/listes.js';
import {
  lireFichier, preparerImport, appliquerImport, historiqueImports, LIGNES_MAXIMUM, TAILLE_MAXIMALE_FICHIER,
} from '../services/import-liste.js';

const texte = (max) => ({ type: 'string', maxLength: max });

const corpsLignes = {
  type: 'object',
  required: ['lignes'],
  properties: {
    nomFichier: texte(200),
    lignes: {
      type: 'array',
      maxItems: LIGNES_MAXIMUM,
      items: {
        type: 'object',
        required: ['numero'],
        properties: {
          numero: { type: 'integer', minimum: 1 },
          nom: texte(200), postnom: texte(200), prenom: texte(200), matricule: texte(100),
          niveau: texte(100), faculte: texte(200), filiere: texte(200), site: texte(100),
        },
      },
    },
    choix: {
      type: 'object',
      properties: {
        campusId: { type: 'integer', minimum: 1 },
        faculteId: { type: 'integer', minimum: 1 },
        niveau: texte(5),
      },
    },
    retirerAbsents: { type: 'boolean' },
    creerStructure: { type: 'boolean' },
    refusRapprochements: { type: 'array', maxItems: LIGNES_MAXIMUM, items: { type: 'string', pattern: '^[0-9]+:[0-9]+$' } },
  },
};

export async function routesAdminImport(app) {
  const { sql } = app;
  const appariteur = app.exigerRole('appariteur');

  app.post('/import/lire', { preHandler: appariteur, bodyLimit: TAILLE_MAXIMALE_FICHIER }, async (requete) => {
    if (!Buffer.isBuffer(requete.body)) throw new ErreurMetier('Envoyez le fichier lui-même (Excel ou CSV).', 415);
    return lireFichier(requete.body);
  });

  app.post('/import/apercu', {
    preHandler: appariteur, bodyLimit: TAILLE_MAXIMALE_FICHIER, schema: { body: corpsLignes },
  }, async (requete) => preparerImport(sql, requete.body));

  app.post('/import/appliquer', {
    preHandler: appariteur, bodyLimit: TAILLE_MAXIMALE_FICHIER, schema: { body: corpsLignes },
  }, async (requete) => appliquerImport(sql, requete.admin.id, requete.body));

  app.get('/import/historique', { preHandler: appariteur }, async () => historiqueImports(sql));

  // Les listes encore présentes, et leur retrait (liste erronée).
  app.get('/import/listes', { preHandler: appariteur }, async () => ({ listes: await listesImportees(sql) }));
  app.post('/import/listes/:id/retirer', {
    preHandler: appariteur,
    schema: { body: { type: 'object', properties: { seulementNonVotants: { type: 'boolean' } } } },
  }, async (requete) => retirerListe(sql, requete.admin.id, Number(requete.params.id), {
    seulementNonVotants: requete.body?.seulementNonVotants === true,
  }));
}
