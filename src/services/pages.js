// Les pages HTML, avec des numéros de version AUTOMATIQUES pour la feuille de
// style, le script du thème et les icônes.
//
// Dans les pages, ces fichiers sont écrits avec « ?v=auto » :
//   <link rel="stylesheet" href="/css/style.css?v=auto">
// Au démarrage, le serveur remplace « auto » par une empreinte du contenu du
// fichier (ex. ?v=3f9a1c07b2). Quand le fichier change, l'empreinte change :
// les navigateurs prennent la nouvelle version tout seuls. Tant qu'il ne
// change pas, ils peuvent le garder en mémoire un an, sans rien redemander
// (pages plus rapides, surtout avec une connexion lente).
//
// Plus besoin de changer les numéros à la main.

import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const LIEN_VERSIONNE = /((?:href|src)=")(\/[^"?#]+)\?v=[^"]*"/g;

async function fichiersHtml(dossier) {
  const trouves = [];
  for (const entree of await readdir(dossier, { withFileTypes: true })) {
    const chemin = join(dossier, entree.name);
    if (entree.isDirectory()) trouves.push(...await fichiersHtml(chemin));
    else if (entree.name.endsWith('.html')) trouves.push(chemin);
  }
  return trouves;
}

// Les adresses qui ouvrent un fichier : candidats.html → /candidats et
// /candidats.html ; index.html → / ; admin/index.html → /admin/.
function adressesDe(fichierRelatif) {
  const chemin = '/' + fichierRelatif.split(sep).join('/');
  if (chemin.endsWith('/index.html')) return [chemin.slice(0, -'index.html'.length), chemin];
  return [chemin.slice(0, -'.html'.length), chemin];
}

export async function preparerPages(dossier) {
  const versions = new Map();   // '/css/style.css' → '3f9a1c07b2'
  const empreinte = async (adresse) => {
    if (!versions.has(adresse)) {
      try {
        const contenu = await readFile(join(dossier, ...adresse.split('/').filter(Boolean)));
        versions.set(adresse, createHash('sha256').update(contenu).digest('hex').slice(0, 10));
      } catch {
        versions.set(adresse, null);   // fichier absent : le lien reste tel quel
      }
    }
    return versions.get(adresse);
  };

  const pages = new Map();      // '/candidats' → HTML prêt
  let page404 = null;
  for (const fichier of await fichiersHtml(dossier)) {
    const brut = await readFile(fichier, 'utf8');
    // Deux passes : on calcule d'abord les empreintes, puis on remplace.
    for (const [, , adresse] of brut.matchAll(LIEN_VERSIONNE)) await empreinte(adresse);
    const html = brut.replace(LIEN_VERSIONNE, (tout, debut, adresse) => {
      const version = versions.get(adresse);
      return version ? `${debut}${adresse}?v=${version}"` : tout;
    });
    const relatif = relative(dossier, fichier);
    if (relatif === '404.html') page404 = html;
    else for (const adresse of adressesDe(relatif)) pages.set(adresse, html);
  }

  return {
    pages,
    page404,
    // Vrai si l'adresse demandée porte la version actuelle du fichier : on peut
    // alors dire au navigateur de le garder longtemps.
    estVersionActuelle: (adresse, version) => Boolean(version) && versions.get(adresse) === version,
  };
}
