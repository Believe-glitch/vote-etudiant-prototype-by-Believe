// Assemblage du serveur web : on crée l'application Fastify, on branche les
// protections, les fichiers des pages et toutes les routes de l'API.
//
// Cette fonction ne démarre pas le serveur : c'est serveur.js qui le fait.
// Les tests utilisent aussi cette fonction, sans ouvrir de port réseau.

import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import fichiersStatiques from '@fastify/static';

import { ErreurMetier } from './services/erreurs.js';
import { Direct } from './services/direct.js';
import { LimiteurEchecs } from './services/limiteur.js';
import { lireSession, COOKIE_ETUDIANT, COOKIE_ADMIN, COOKIE_ISOLOIR, supprimerSessionsExpirees } from './services/sessions.js';
import { routesPubliques } from './routes/public.js';
import { routesEtudiant } from './routes/etudiant.js';
import { routesAdmin } from './routes/admin.js';
import { routesAdminCodes } from './routes/admin-codes.js';
import { routesAdminScrutins } from './routes/admin-scrutins.js';
import { routesAdminNettoyage } from './routes/admin-nettoyage.js';
import { routesAdminImport } from './routes/admin-import.js';
import { routesAdminCoupons } from './routes/admin-coupons.js';
import { routesMurPublic, routesMurAdmin } from './routes/mur.js';
import { routesAdminBureau, routesIsoloir } from './routes/bureau.js';
import { routesAdminStructure } from './routes/admin-structure.js';
import { preparerPages } from './services/pages.js';

const DOSSIER_PAGES = fileURLToPath(new URL('../public', import.meta.url));

export async function construireApplication({ config, sql, journalisation = true }) {
  const app = Fastify({
    // Les logs notent chaque demande (adresse, durée, résultat), jamais son contenu :
    // ni code, ni mot de passe, ni choix de vote n'y apparaissent.
    logger: journalisation ? { level: 'info' } : false,
    // Sur Render, les demandes passent par un relais : on lui fait confiance
    // pour connaître la vraie adresse de l'internaute (utile au limiteur).
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  });

  // Ce dont toutes les routes ont besoin, accessible via app.sql, app.config…
  app.decorate('sql', sql);
  app.decorate('config', config);
  app.decorate('direct', new Direct(sql, app.log));
  app.decorate('limiteurEtudiants', new LimiteurEchecs({ maximum: 100, fenetreMinutes: 10 }));
  app.decorate('limiteurAdmins', new LimiteurEchecs({ maximum: 10, fenetreMinutes: 15 }));

  await app.register(cookie);

  // En-têtes de sécurité. La "Content Security Policy" n'autorise que les
  // scripts, styles et images venant de notre propre site : un script
  // injecté par un pirate ne s'exécuterait pas.
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.enProduction ? [] : null,
      },
    },
    // En local (http://localhost), on ne force pas le HTTPS.
    strictTransportSecurity: config.enProduction,
  });

  // Les photos arrivent en binaire (déjà compressées par la page admin).
  app.addContentTypeParser(
    ['image/jpeg', 'image/png', 'image/webp'],
    { parseAs: 'buffer', bodyLimit: 600 * 1024 },
    (requete, corps, termine) => termine(null, corps)
  );

  // La liste officielle des étudiants arrive aussi en binaire (Excel ou CSV).
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: 5 * 1024 * 1024 },
    (requete, corps, termine) => termine(null, corps)
  );

  // Les pages du site (HTML, CSS, JavaScript, images).
  await app.register(fichiersStatiques, {
    root: DOSSIER_PAGES,
    extensions: ['html'],        // /candidats ouvre candidats.html
    // maxAge 0 : le navigateur redemande toujours au serveur si le fichier a changé
    // (réponse « 304 » très légère s'il n'a pas changé). Ainsi, après une mise à jour,
    // personne ne garde une vieille feuille de style avec une nouvelle page.
    maxAge: 0,
  });

  // Les pages HTML passent par ici : leurs liens vers la feuille de style et les
  // icônes reçoivent un numéro de version automatique (voir services/pages.js).
  // En développement, les pages sont relues à chaque demande : une modification
  // du CSS se voit sans redémarrer le serveur.
  let pages = await preparerPages(DOSSIER_PAGES);
  const pagesAJour = async () => (config.enProduction ? pages : (pages = await preparerPages(DOSSIER_PAGES)));
  for (const adresse of pages.pages.keys()) {
    app.get(adresse, async (requete, reponse) => {
      const { pages: html } = await pagesAJour();
      return reponse.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache').send(html.get(adresse));
    });
    // « /admin » sans barre finale : on renvoie vers « /admin/ ».
    if (adresse.length > 1 && adresse.endsWith('/')) {
      app.get(adresse.slice(0, -1), async (requete, reponse) => reponse.redirect(adresse));
    }
  }
  // Un fichier demandé avec SA version actuelle (?v=…) ne changera jamais :
  // le navigateur peut le garder un an sans rien redemander.
  app.addHook('onSend', async (requete, reponse) => {
    const [adresse, recherche] = requete.url.split('?');
    if (!recherche || adresse.startsWith('/api/')) return;
    const version = new URLSearchParams(recherche).get('v');
    if (reponse.statusCode === 200 && pages.estVersionActuelle(adresse, version)) {
      reponse.header('Cache-Control', 'public, max-age=31536000, immutable');
    }
  });

  // --- Contrôle des connexions -------------------------------------------

  // Avant une route réservée aux étudiants connectés.
  app.decorate('exigerEtudiant', async (requete) => {
    const codeId = await lireSession(sql, 'etudiant', requete.cookies[COOKIE_ETUDIANT]);
    if (!codeId) throw new ErreurMetier('Vous n’êtes pas connecté. Entrez votre code.', 401);
    requete.codeId = codeId;
  });

  // Avant une route réservée à un isoloir du bureau de vote.
  app.decorate('exigerIsoloir', async (requete) => {
    const isoloirId = await lireSession(sql, 'isoloir', requete.cookies[COOKIE_ISOLOIR]);
    if (!isoloirId) throw new ErreurMetier('Cet appareil n’est pas un isoloir.', 401);
    requete.isoloirId = isoloirId;
  });

  // Avant une route réservée à certains rôles d'officiels.
  app.decorate('exigerRole', (...rolesAutorises) => async (requete) => {
    const adminId = await lireSession(sql, 'admin', requete.cookies[COOKIE_ADMIN]);
    if (!adminId) throw new ErreurMetier('Connectez-vous à l’espace officiels.', 401);
    const [compte] = await sql`
      select id, identifiant, nom_complet, role from compte_admin
      where id = ${adminId} and actif`;
    if (!compte) throw new ErreurMetier('Ce compte n’est plus actif.', 401);
    if (rolesAutorises.length > 0 && !rolesAutorises.includes(compte.role)) {
      throw new ErreurMetier('Votre rôle ne permet pas cette action.', 403);
    }
    requete.admin = compte;
  });

  // Les réponses de l'API ne doivent jamais être gardées en mémoire par le
  // navigateur ou un relais (un code de vote affiché une seule fois, par exemple).
  app.addHook('onSend', async (requete, reponse) => {
    if (requete.url.startsWith('/api/') && !reponse.hasHeader('Cache-Control')) {
      reponse.header('Cache-Control', 'no-store');
    }
  });

  // --- Erreurs -------------------------------------------------------------

  app.setErrorHandler((erreur, requete, reponse) => {
    if (erreur instanceof ErreurMetier) {
      return reponse.code(erreur.statutHttp).send({ erreur: erreur.message, ...erreur.donnees });
    }
    if (erreur.validation) {
      return reponse.code(400).send({ erreur: 'Les informations envoyées sont incomplètes ou incorrectes.' });
    }
    if (erreur.statusCode === 413) {
      return reponse.code(413).send({ erreur: 'Fichier trop lourd.' });
    }
    if (erreur.statusCode && erreur.statusCode < 500) {
      return reponse.code(erreur.statusCode).send({ erreur: 'Demande incorrecte.' });
    }
    requete.log.error(erreur);
    return reponse.code(500).send({ erreur: 'Erreur du serveur. Réessayez dans un instant.' });
  });

  app.setNotFoundHandler((requete, reponse) => {
    if (requete.url.startsWith('/api/')) {
      return reponse.code(404).send({ erreur: 'Adresse inconnue.' });
    }
    return reponse.code(404).type('text/html; charset=utf-8').send(pages.page404);
  });

  // --- Routes ----------------------------------------------------------------

  await app.register(routesPubliques, { prefix: '/api' });
  await app.register(routesEtudiant, { prefix: '/api/etudiant' });
  await app.register(routesAdmin, { prefix: '/api/admin' });
  await app.register(routesAdminCodes, { prefix: '/api/admin' });
  await app.register(routesAdminScrutins, { prefix: '/api/admin' });
  await app.register(routesAdminNettoyage, { prefix: '/api/admin' });
  await app.register(routesAdminImport, { prefix: '/api/admin' });
  await app.register(routesAdminCoupons, { prefix: '/api/admin' });
  await app.register(routesMurPublic, { prefix: '/api' });
  await app.register(routesMurAdmin, { prefix: '/api/admin' });
  await app.register(routesAdminBureau, { prefix: '/api/admin' });
  await app.register(routesAdminStructure, { prefix: '/api/admin' });
  await app.register(routesIsoloir, { prefix: '/api/isoloir' });

  // --- Tâches régulières --------------------------------------------------

  let menage;
  app.addHook('onReady', async () => {
    app.direct.demarrer();
    menage = setInterval(() => {
      app.limiteurEtudiants.nettoyer();
      app.limiteurAdmins.nettoyer();
      supprimerSessionsExpirees(sql).catch((erreur) => app.log.error(erreur));
    }, 10 * 60 * 1000);
  });
  app.addHook('onClose', async () => {
    clearInterval(menage);
    app.direct.arreter();
  });

  return app;
}
