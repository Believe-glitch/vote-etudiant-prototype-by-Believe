// L'import de la liste officielle des étudiants (réservé à l'appariteur).
//
// Comment ça se passe :
//   1. l'appariteur dépose un fichier Excel (.xlsx) ou CSV : lireFichier()
//      trouve la ligne des titres de colonnes et lit les étudiants ;
//   2. s'il manque le site, la faculté ou le niveau (colonne absente ou cases
//      vides), la page les demande, pour tous les étudiants du fichier ;
//   3. preparerImport() range chaque ligne dans sa promotion et compare avec
//      la liste actuelle : nouveaux, corrections, changements de promotion,
//      absents du fichier. RIEN n'est enregistré à cette étape (aperçu) ;
//   4. appliquerImport() refait la même comparaison et l'enregistre, dans
//      une seule transaction, avec une ligne au journal.
//
// Règles :
//   - pendant un vote ouvert, la liste ne change pas : l'import est bloqué ;
//   - un étudiant qui a déjà voté n'est jamais retiré ni changé de promotion
//     (son vote compte dans sa promotion) ;
//   - le matricule est facultatif. S'il est là, il reconnaît l'étudiant même
//     si son nom a été corrigé. Sinon, on compare les noms ; un nom presque
//     identique est proposé comme « correction probable », que l'appariteur
//     confirme ou refuse ;
//   - seules les promotions présentes dans le fichier sont comparées : une
//     liste de L2 ne touche jamais aux autres promotions ;
//   - les étudiants importés n'ont pas encore de code : le distributeur les
//     remettra.

import { readSheet } from 'read-excel-file/node';
import { ErreurMetier } from './erreurs.js';
import { noterAuJournal } from './journal.js';
import { nettoyerNom, nomPourComparer, nomComplet } from './distribution.js';
import { libellePromotion } from './scrutins.js';
import { ajouterFaculteDans, ajouterPromotionDans, proposerSigle, normaliserSigle } from './structure.js';
import { creerScrutinsManquantsDans } from '../base/installation.js';

export const TAILLE_MAXIMALE_FICHIER = 5 * 1024 * 1024;   // 5 Mo
export const LIGNES_MAXIMUM = 5000;
const SEUIL_RESSEMBLANCE = 0.85;      // « Ester » et « Esther » : 0,96
const EXEMPLES_MAXIMUM = 200;         // dans l'aperçu, par catégorie

// --- 1. Lire le fichier -------------------------------------------------------

// Les titres de colonnes reconnus (comparés sans accents ni majuscules, et sans
// ce qui est entre parenthèses : « Matricule (facultatif) » = « matricule »).
const TITRES = {
  nom: ['nom', 'noms', 'nom de famille'],
  postnom: ['postnom', 'post nom', 'postnoms', 'post noms'],
  prenom: ['prenom', 'prenoms'],
  nomComplet: ['nom complet', 'noms complets', 'nom postnom et prenom', 'noms postnoms et prenoms',
    'nom postnom prenom', 'noms et postnoms', 'nom et postnom', 'noms postnoms prenoms', 'identite', 'etudiant'],
  matricule: ['matricule', 'n matricule', 'no matricule', 'numero matricule', 'numero de matricule', 'mat'],
  niveau: ['niveau', 'promotion', 'promo', 'classe', 'annee'],
  faculte: ['faculte', 'fac'],
  filiere: ['filiere', 'option', 'orientation', 'departement'],
  site: ['site', 'campus'],
};
export const CHAMPS_LIEU = ['site', 'faculte', 'niveau'];

function titrePourComparer(texte) {
  return nomPourComparer(String(texte ?? '').replace(/\([^)]*\)/g, ' '));
}

function champDuTitre(texte) {
  const t = titrePourComparer(texte);
  if (!t) return null;
  for (const [champ, titres] of Object.entries(TITRES)) {
    if (titres.includes(t)) return champ;
  }
  return null;
}

function texteCase(valeur) {
  if (valeur === null || valeur === undefined) return '';
  if (valeur instanceof Date) return valeur.toISOString().slice(0, 10);
  return nettoyerNom(String(valeur));
}

// Un fichier .xlsx est une archive ZIP : il commence par « PK ».
function estExcel(contenu) {
  return contenu.length > 4 && contenu[0] === 0x50 && contenu[1] === 0x4b;
}

function decoderTexte(contenu) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(contenu);
  } catch {
    return new TextDecoder('windows-1252').decode(contenu);   // CSV enregistré par un vieil Excel
  }
}

// Lecture d'un CSV : séparateur « ; », « , » ou tabulation, guillemets gérés.
export function lireCsv(texte) {
  const propre = texte.replace(/^﻿/, '');
  // Le séparateur le plus fréquent dans les premières lignes (la première est parfois un titre).
  const debut = propre.split(/\r?\n/, 20).join('\n');
  const compter = (s) => debut.split(s).length;
  const separateur = [';', ',', '\t'].reduce((a, b) => (compter(b) > compter(a) ? b : a));
  const lignes = [];
  let ligne = [];
  let cellule = '';
  let entreGuillemets = false;
  for (let i = 0; i < propre.length; i += 1) {
    const c = propre[i];
    if (entreGuillemets) {
      if (c === '"' && propre[i + 1] === '"') { cellule += '"'; i += 1; }
      else if (c === '"') entreGuillemets = false;
      else cellule += c;
    } else if (c === '"') {
      entreGuillemets = true;
    } else if (c === separateur) {
      ligne.push(cellule); cellule = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && propre[i + 1] === '\n') i += 1;
      ligne.push(cellule); lignes.push(ligne); ligne = []; cellule = '';
    } else {
      cellule += c;
    }
  }
  if (cellule !== '' || ligne.length > 0) { ligne.push(cellule); lignes.push(ligne); }
  return lignes;
}

// Coupe un nom complet « MATONDO KABEYA Grâce » en nom, postnom et prénom
// (l'usage : NOM, POSTNOM, puis le prénom).
function couperNomComplet(texte) {
  const mots = nettoyerNom(texte).split(' ').filter(Boolean);
  if (mots.length <= 1) return { nom: mots[0] ?? '', postnom: '', prenom: '' };
  if (mots.length === 2) return { nom: mots[0], postnom: mots[1], prenom: '' };
  return { nom: mots[0], postnom: mots.slice(1, -1).join(' '), prenom: mots.at(-1) };
}

// Renvoie { colonnes, manquants, lignes } :
//   colonnes  : les champs trouvés (nom, postnom, prenom, matricule, niveau…) ;
//   manquants : parmi site, faculte et niveau, ceux qui sont absents ou vides
//               sur au moins une ligne (la page les demandera) ;
//   lignes    : [{ numero, nom, postnom, prenom, matricule, niveau, faculte, filiere, site }]
//               (numero = numéro de la ligne dans le fichier, pour les messages).
export async function lireFichier(contenu) {
  if (!contenu || contenu.length === 0) throw new ErreurMetier('Le fichier est vide.');
  let tableau;
  try {
    tableau = estExcel(contenu) ? await readSheet(contenu) : lireCsv(decoderTexte(contenu));
  } catch {
    throw new ErreurMetier('Ce fichier ne peut pas être lu. Envoyez un fichier Excel (.xlsx) ou CSV.');
  }

  // La ligne des titres : parmi les 15 premières, celle qui contient le plus de
  // titres reconnus (une vraie liste commence souvent par un titre ou un en-tête).
  let indexTitres = -1;
  let colonnes = {};
  for (let i = 0; i < Math.min(tableau.length, 15); i += 1) {
    const trouves = {};
    (tableau[i] ?? []).forEach((valeur, j) => {
      const champ = champDuTitre(valeur);
      if (champ && trouves[champ] === undefined) trouves[champ] = j;
    });
    if (Object.keys(trouves).length > Object.keys(colonnes).length) {
      colonnes = trouves;
      indexTitres = i;
    }
  }
  const aDesNoms = colonnes.nom !== undefined || colonnes.nomComplet !== undefined;
  if (indexTitres < 0 || !aDesNoms) {
    throw new ErreurMetier('Aucune colonne « Nom » trouvée. Utilisez le modèle Excel : la première ligne doit contenir les titres (Nom, Postnom, Prénom…).');
  }

  const lignes = [];
  for (let i = indexTitres + 1; i < tableau.length; i += 1) {
    const cases = tableau[i] ?? [];
    const lire = (champ) => (colonnes[champ] === undefined ? '' : texteCase(cases[colonnes[champ]]));
    let identite = { nom: lire('nom'), postnom: lire('postnom'), prenom: lire('prenom') };
    if (colonnes.nom === undefined) identite = couperNomComplet(lire('nomComplet'));
    const ligne = {
      numero: i + 1,
      ...identite,
      matricule: lire('matricule'),
      niveau: lire('niveau'),
      faculte: lire('faculte'),
      filiere: lire('filiere'),
      site: lire('site'),
    };
    const vide = ['nom', 'postnom', 'prenom', 'matricule'].every((c) => !ligne[c]);
    if (!vide) lignes.push(ligne);
  }
  if (lignes.length === 0) throw new ErreurMetier('Le fichier ne contient aucun étudiant sous la ligne des titres.');
  if (lignes.length > LIGNES_MAXIMUM) {
    throw new ErreurMetier(`Le fichier contient ${lignes.length} étudiants : c’est plus que le maximum (${LIGNES_MAXIMUM}). Découpez-le par faculté.`);
  }

  const manquants = CHAMPS_LIEU.filter((champ) => lignes.some((l) => !l[champ]));
  const trouvees = Object.keys(colonnes).filter((c) => c !== 'nomComplet');
  if (colonnes.nomComplet !== undefined && colonnes.nom === undefined) trouvees.unshift('nomComplet');
  return { colonnes: trouvees, manquants, lignes };
}

// --- 2. Ranger chaque ligne dans sa promotion ----------------------------------

async function lireStructure(sql) {
  const campus = await sql`select id, sigle, nom from campus`;
  const facultes = await sql`select id, sigle, nom from faculte`;
  const promotions = await sql`
    select pr.id, pr.campus_id, pr.faculte_id, pr.niveau, pr.filiere,
      f.nom as faculte_nom, c.nom as campus_nom
    from promotion pr
    join faculte f on f.id = pr.faculte_id
    join campus c on c.id = pr.campus_id`;
  return { campus, facultes, promotions };
}

// « Lingwala », « LIN » ; « N'djili », « Ndjili », « NDJI ».
function trouverCampus(structure, texte) {
  const t = nomPourComparer(texte).replace(/ /g, '');
  if (!t) return null;
  return structure.campus.find((c) =>
    nomPourComparer(c.sigle) === t || nomPourComparer(c.nom).replace(/ /g, '') === t) ?? null;
}

// « Sciences informatiques », « INF », ou un morceau sans ambiguïté (« Informatique »).
function trouverFaculte(structure, texte) {
  const t = nomPourComparer(texte);
  if (!t) return null;
  const exacte = structure.facultes.find((f) => nomPourComparer(f.sigle) === t || nomPourComparer(f.nom) === t);
  if (exacte) return exacte;
  const proches = structure.facultes.filter((f) => {
    const nom = nomPourComparer(f.nom);
    return nom.includes(t) || t.includes(nom) || nom.includes(t.replace(/s$/, ''));
  });
  return proches.length === 1 ? proches[0] : null;
}

// « L2 », « l 2 », « L2 » → « L2 ».
function normaliserNiveau(texte) {
  const t = String(texte ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z][0-9]$/.test(t) ? t : null;
}

function libelleLieu(ligne) {
  return [ligne.niveau, ligne.filiere || ligne.faculte, ligne.site].filter(Boolean).join(' · ');
}

// Range chaque ligne : { promotionId } ou { erreur }. « choix » complète les cases
// vides (site, faculté, niveau) pour tout le fichier.
function rangerLignes(structure, lignes, choix = {}) {
  const campusChoisi = choix.campusId ? structure.campus.find((c) => c.id === choix.campusId) : null;
  const faculteChoisie = choix.faculteId ? structure.facultes.find((f) => f.id === choix.faculteId) : null;
  const niveauChoisi = normaliserNiveau(choix.niveau);

  return lignes.map((ligne) => {
    const nom = nettoyerNom(ligne.nom);
    const postnom = nettoyerNom(ligne.postnom);
    const prenom = nettoyerNom(ligne.prenom);
    const matricule = nettoyerNom(ligne.matricule) || null;
    const base = { numero: ligne.numero, nom, postnom, prenom, matricule };
    const nomAffiche = nomComplet(base) || '(sans nom)';
    const refuser = (raison) => ({ ...base, nomComplet: nomAffiche, erreur: raison });

    if (nom.length < 2) return refuser('nom manquant');
    if (!postnom && !prenom) return refuser('postnom et prénom manquants');
    if (nom.length > 60 || postnom.length > 60 || prenom.length > 60) return refuser('nom trop long');
    if (matricule && matricule.length > 40) return refuser('matricule trop long');

    const campus = ligne.site ? trouverCampus(structure, ligne.site) : campusChoisi;
    if (!campus) {
      return refuser(ligne.site
        ? `site « ${ligne.site} » inconnu (${structure.campus.map((c) => c.nom).join(' ou ')})`
        : 'site manquant');
    }
    const faculte = ligne.faculte ? trouverFaculte(structure, ligne.faculte) : faculteChoisie;
    if (!faculte) return refuser(ligne.faculte ? `faculté « ${ligne.faculte} » inconnue` : 'faculté manquante');
    const niveau = ligne.niveau ? normaliserNiveau(ligne.niveau) : niveauChoisi;
    if (!niveau) return refuser(ligne.niveau ? `niveau « ${ligne.niveau} » non reconnu (ex. L1, L2, M1)` : 'niveau manquant');

    const possibles = structure.promotions.filter((p) =>
      p.campus_id === campus.id && p.faculte_id === faculte.id && p.niveau === niveau);
    const filiere = nomPourComparer(ligne.filiere);
    let promotion;
    if (filiere) promotion = possibles.find((p) => nomPourComparer(p.filiere) === filiere);
    else promotion = possibles.length === 1 ? possibles[0] : possibles.find((p) => p.filiere === '');
    if (!promotion) {
      const lieu = libelleLieu({ niveau, filiere: ligne.filiere, faculte: faculte.nom, site: campus.nom });
      if (!filiere && possibles.length > 1) return refuser(`précisez la filière (${lieu})`);
      return refuser(`promotion inconnue : ${lieu}`);
    }
    return { ...base, nomComplet: nomAffiche, promotionId: promotion.id };
  });
}

// --- 2 bis. Les facultés et promotions qui n'existent pas encore ----------------
// Pour les lignes dont le site est connu, mais pas la faculté ou la promotion :
// ce qu'il faudrait créer. L'appariteur voit cette liste dans l'aperçu et peut
// demander de tout créer pendant l'import. Les sites, eux, ne se créent pas
// ici (onglet « Structure de l'université »).
function structureManquante(structure, lignes, choix = {}) {
  const campusChoisi = choix.campusId ? structure.campus.find((c) => c.id === choix.campusId) : null;
  const faculteChoisie = choix.faculteId ? structure.facultes.find((f) => f.id === choix.faculteId) : null;
  const niveauChoisi = normaliserNiveau(choix.niveau);
  const facultes = new Map();     // clé (nom simplifié) → { cle, nom, sigle, lignes }
  const promotions = new Map();   // clé → { campusId, campus, faculteId, faculteCle, faculte, niveau, filiere, lignes }

  for (const ligne of lignes) {
    if (nettoyerNom(ligne.nom).length < 2 || (!nettoyerNom(ligne.postnom) && !nettoyerNom(ligne.prenom))) continue;
    const campus = ligne.site ? trouverCampus(structure, ligne.site) : campusChoisi;
    const niveau = ligne.niveau ? normaliserNiveau(ligne.niveau) : niveauChoisi;
    if (!campus || !niveau) continue;

    const faculte = ligne.faculte ? trouverFaculte(structure, ligne.faculte) : faculteChoisie;
    let faculteCle = null;
    if (!faculte) {
      const nomFaculte = nettoyerNom(ligne.faculte);
      if (nomFaculte.length < 2 || nomFaculte.length > 80) continue;
      faculteCle = nomPourComparer(nomFaculte);
      if (!facultes.has(faculteCle)) facultes.set(faculteCle, { cle: faculteCle, nom: nomFaculte, sigle: null, lignes: 0 });
      facultes.get(faculteCle).lignes += 1;
    }

    const filiere = nettoyerNom(ligne.filiere);
    if (filiere.length > 80) continue;
    if (faculte) {
      const possibles = structure.promotions.filter((p) =>
        p.campus_id === campus.id && p.faculte_id === faculte.id && p.niveau === niveau);
      const f = nomPourComparer(filiere);
      const existe = f
        ? possibles.some((p) => nomPourComparer(p.filiere) === f)
        : possibles.length === 1 || possibles.some((p) => p.filiere === '');
      if (existe || (!f && possibles.length > 1)) continue;
    }
    const cle = `${campus.id}|${faculte ? faculte.id : `nouvelle:${faculteCle}`}|${niveau}|${nomPourComparer(filiere)}`;
    if (!promotions.has(cle)) {
      promotions.set(cle, {
        campusId: campus.id,
        campus: campus.nom,
        faculteId: faculte ? faculte.id : null,
        faculteCle,
        faculte: faculte ? faculte.nom : facultes.get(faculteCle).nom,
        niveau,
        filiere,
        lignes: 0,
      });
    }
    promotions.get(cle).lignes += 1;
  }

  // Le sigle de chaque nouvelle faculté : celui écrit dans le fichier s'il fait
  // 3 lettres (« ECO »), sinon un sigle proposé d'après le nom.
  const pris = structure.facultes.map((f) => f.sigle);
  for (const f of facultes.values()) {
    const ecrit = normaliserSigle(f.nom);
    f.sigle = /^[A-Za-z]{3}$/.test(f.nom.trim()) && !pris.includes(ecrit) ? ecrit : proposerSigle(f.nom, pris);
    pris.push(f.sigle);
  }
  return { facultes: [...facultes.values()], promotions: [...promotions.values()] };
}

const rienACreer = (aCreer) => aCreer.facultes.length === 0 && aCreer.promotions.length === 0;

async function creerStructureManquante(tx, adminId, aCreer) {
  const nouvellesFacultes = new Map();
  for (const f of aCreer.facultes) {
    const creee = await ajouterFaculteDans(tx, adminId, { sigle: f.sigle, nom: f.nom });
    nouvellesFacultes.set(f.cle, creee.id);
  }
  for (const p of aCreer.promotions) {
    await ajouterPromotionDans(tx, adminId, {
      campusId: p.campusId,
      faculteId: p.faculteId ?? nouvellesFacultes.get(p.faculteCle),
      niveau: p.niveau,
      filiere: p.filiere,
    });
  }
  if (aCreer.promotions.length > 0) await creerScrutinsManquantsDans(tx);
}

// Pour l'écran : ce qui serait créé, sans les clés internes.
function resumerACreer(aCreer) {
  return {
    facultes: aCreer.facultes.map((f) => ({ nom: f.nom, sigle: f.sigle, lignes: f.lignes })),
    promotions: aCreer.promotions.map((p) => ({
      libelle: `${p.niveau}${p.filiere ? ` ${p.filiere}` : ''} · ${p.faculte} · ${p.campus}`,
      nouvelleFaculte: p.faculteId === null,
      lignes: p.lignes,
    })),
  };
}

// --- 3. Comparer avec la liste actuelle ----------------------------------------

// Ressemblance de deux noms, entre 0 et 1 (distance de Levenshtein).
export function ressemblance(a, b) {
  if (a === b) return 1;
  if (!a || !b) return 0;
  let precedente = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const courante = [i];
    for (let j = 1; j <= b.length; j += 1) {
      courante[j] = Math.min(
        precedente[j] + 1,
        courante[j - 1] + 1,
        precedente[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    precedente = courante;
  }
  return 1 - precedente[b.length] / Math.max(a.length, b.length);
}

const cleNom = (e) => nomPourComparer(nomComplet(e));
const cleNomPrenom = (e) => (e.prenom ? nomPourComparer(`${e.nom} ${e.prenom}`) : null);

// Le cœur de l'import : compare les lignes rangées avec la liste actuelle.
// Ne modifie rien. « refus » : les rapprochements que l'appariteur a refusés
// (clés « numero:etudiantId »).
async function comparer(tx, structure, lignesRangees, { refus = [] } = {}) {
  const refuses = new Set(refus);
  const promotionsParId = new Map(structure.promotions.map((p) => [p.id, p]));
  const valides = lignesRangees.filter((l) => !l.erreur);
  const erreurs = lignesRangees.filter((l) => l.erreur);

  // Doublons DANS le fichier : même matricule, ou même nom dans la même promotion.
  const doublons = [];
  const gardees = [];
  const vusMatricule = new Map();
  const vusNom = new Map();
  for (const ligne of valides) {
    const cle = `${ligne.promotionId}|${cleNom(ligne)}`;
    const premier = (ligne.matricule && vusMatricule.get(ligne.matricule)) || vusNom.get(cle);
    if (premier) {
      doublons.push({ numero: ligne.numero, premierNumero: premier.numero, nomComplet: ligne.nomComplet,
        raison: ligne.matricule && vusMatricule.get(ligne.matricule) ? `matricule ${ligne.matricule}` : 'même nom, même promotion' });
      continue;
    }
    if (ligne.matricule) vusMatricule.set(ligne.matricule, ligne);
    vusNom.set(cle, ligne);
    gardees.push(ligne);
  }

  // Les étudiants actuels des promotions du fichier, et ceux dont le matricule
  // apparaît dans le fichier (même s'ils sont ailleurs : changement de promotion).
  const promotionsDuFichier = [...new Set(gardees.map((l) => l.promotionId))];
  const matriculesDuFichier = gardees.map((l) => l.matricule).filter(Boolean);
  const existants = promotionsDuFichier.length === 0 ? [] : await tx`
    select e.id, e.promotion_id, e.matricule, e.nom, e.postnom, e.prenom, e.inscrit_le, e.hors_liste,
      exists (select 1 from code_vote co where co.etudiant_id = e.id) as a_un_code,
      exists (select 1 from participation pa join code_vote co on co.id = pa.code_id
              where co.etudiant_id = e.id) as a_vote
    from etudiant e
    where e.promotion_id in ${tx(promotionsDuFichier)}
       ${matriculesDuFichier.length ? tx`or e.matricule in ${tx(matriculesDuFichier)}` : tx``}
    order by e.id`;

  const restants = new Map(existants.map((e) => [e.id, e]));
  const paires = [];   // { ligne, etudiant, probable }
  const sansPaire = [];

  // a) Par matricule.
  const parMatricule = new Map(existants.filter((e) => e.matricule).map((e) => [e.matricule, e]));
  for (const ligne of gardees) {
    const etudiant = ligne.matricule ? parMatricule.get(ligne.matricule) : null;
    if (etudiant && restants.has(etudiant.id)) {
      paires.push({ ligne, etudiant });
      restants.delete(etudiant.id);
    } else {
      sansPaire.push(ligne);
    }
  }
  // Deux matricules différents = deux personnes différentes, même avec le même nom.
  const compatibles = (ligne, etudiant) =>
    etudiant.promotion_id === ligne.promotionId &&
    !(ligne.matricule && etudiant.matricule && ligne.matricule !== etudiant.matricule);

  // b) Par nom exact (nom complet, ou nom + prénom), dans la même promotion.
  const encoreSansPaire = [];
  for (const ligne of sansPaire) {
    const etudiant = [...restants.values()].find((e) => compatibles(ligne, e) && cleNom(e) === cleNom(ligne))
      ?? [...restants.values()].find((e) => compatibles(ligne, e) && cleNomPrenom(ligne) && cleNomPrenom(e) === cleNomPrenom(ligne));
    if (etudiant) {
      paires.push({ ligne, etudiant });
      restants.delete(etudiant.id);
    } else {
      encoreSansPaire.push(ligne);
    }
  }

  // c) Par nom presque identique : « correction probable », à confirmer.
  const nouveaux = [];
  const probables = [];
  for (const ligne of encoreSansPaire) {
    let meilleur = null;
    for (const e of restants.values()) {
      if (!compatibles(ligne, e)) continue;
      const score = ressemblance(cleNom(e), cleNom(ligne));
      if (score >= SEUIL_RESSEMBLANCE && (!meilleur || score > meilleur.score)) meilleur = { etudiant: e, score };
    }
    const cle = meilleur ? `${ligne.numero}:${meilleur.etudiant.id}` : null;
    if (meilleur && !refuses.has(cle)) {
      paires.push({ ligne, etudiant: meilleur.etudiant, probable: cle });
      restants.delete(meilleur.etudiant.id);
      probables.push(cle);
    } else {
      if (meilleur) probables.push(cle);   // refusé : la ligne devient « nouvel étudiant »
      nouveaux.push(ligne);
    }
  }

  const libelle = (promotionId) => libellePromotion(promotionsParId.get(promotionId));
  const corrections = [];
  const changements = [];
  const bloques = [];
  let inchanges = 0;
  for (const { ligne, etudiant, probable } of paires) {
    // Un matricule vide dans le fichier n'efface pas celui qui est connu.
    const apres = {
      nom: ligne.nom, postnom: ligne.postnom, prenom: ligne.prenom,
      matricule: ligne.matricule ?? etudiant.matricule,
    };
    const nomChange = nomComplet(apres) !== nomComplet(etudiant) || apres.matricule !== etudiant.matricule;
    const promotionChange = etudiant.promotion_id !== ligne.promotionId;
    const commun = {
      etudiantId: etudiant.id, numero: ligne.numero,
      avant: nomComplet(etudiant) + (etudiant.matricule ? ` (${etudiant.matricule})` : ''),
      apres: nomComplet(apres) + (apres.matricule ? ` (${apres.matricule})` : ''),
      identite: apres, probable: probable ?? null,
    };
    if (promotionChange && etudiant.a_vote) {
      bloques.push({ ...commun, de: libelle(etudiant.promotion_id), vers: libelle(ligne.promotionId),
        raison: 'a déjà voté : il reste dans sa promotion' });
      if (nomChange) corrections.push(commun);
    } else if (promotionChange) {
      changements.push({ ...commun, promotionId: ligne.promotionId, aUnCode: etudiant.a_un_code,
        de: libelle(etudiant.promotion_id), vers: libelle(ligne.promotionId) });
    } else if (nomChange) {
      corrections.push(commun);
    } else {
      inchanges += 1;
    }
  }

  // Les étudiants des promotions du fichier qui n'y sont plus. Ceux ajoutés
  // « hors liste » ne sont, par définition, pas dans la liste officielle : on les garde.
  const horsListeGardes = [...restants.values()]
    .filter((e) => promotionsDuFichier.includes(e.promotion_id) && e.hors_liste).length;
  const absents = [...restants.values()]
    .filter((e) => promotionsDuFichier.includes(e.promotion_id) && !e.hors_liste)
    .map((e) => ({
      etudiantId: e.id, nomComplet: nomComplet(e), matricule: e.matricule,
      promotion: libelle(e.promotion_id), aVote: e.a_vote, aUnCode: e.a_un_code,
      inscritALaMain: e.inscrit_le !== null,
    }));

  // Par promotion (et par site), pour le tableau de l'aperçu.
  const parPromotion = new Map();
  for (const ligne of gardees) {
    const p = promotionsParId.get(ligne.promotionId);
    const entree = parPromotion.get(p.id) ?? { promotionId: p.id, campusId: p.campus_id, site: p.campus_nom,
      libelle: libellePromotion(p), etudiants: 0, actuels: 0 };
    entree.etudiants += 1;
    parPromotion.set(p.id, entree);
  }
  for (const e of existants) {
    const entree = parPromotion.get(e.promotion_id);
    if (entree) entree.actuels += 1;
  }

  // Des étudiants ajoutés hors liste sont dans la liste officielle : la mention disparaît.
  const regularises = paires.filter((p) => p.etudiant.hors_liste).map((p) => p.etudiant.id);

  return {
    regularises, horsListeGardes,
    nouveaux: nouveaux.map((l) => ({ numero: l.numero, identite: { nom: l.nom, postnom: l.postnom, prenom: l.prenom, matricule: l.matricule },
      nomComplet: l.nomComplet, matricule: l.matricule, promotionId: l.promotionId, promotion: libelle(l.promotionId) })),
    corrections, changements, bloques, absents, inchanges,
    probables, erreurs: erreurs.map((l) => ({ numero: l.numero, nomComplet: l.nomComplet, raison: l.erreur })),
    doublons,
    promotions: [...parPromotion.values()].sort((a, b) => a.campusId - b.campusId || a.libelle.localeCompare(b.libelle, 'fr')),
    etudiantsLus: gardees.length,
  };
}

export async function voteOuvert(sql) {
  const [ouverte] = await sql`select 1 from seance where statut = 'ouverte' limit 1`;
  return Boolean(ouverte);
}

// Un exemple de chaque catégorie suffit pour l'écran : on coupe les longues listes.
function resumer(comparaison) {
  const couper = (liste) => ({ total: liste.length, exemples: liste.slice(0, EXEMPLES_MAXIMUM) });
  return {
    etudiantsLus: comparaison.etudiantsLus,
    promotions: comparaison.promotions,
    nouveaux: couper(comparaison.nouveaux),
    corrections: couper(comparaison.corrections),
    changements: couper(comparaison.changements),
    bloques: couper(comparaison.bloques),
    absents: couper(comparaison.absents),
    inchanges: comparaison.inchanges,
    regularises: comparaison.regularises.length,
    horsListeGardes: comparaison.horsListeGardes,
    erreurs: couper(comparaison.erreurs),
    doublons: couper(comparaison.doublons),
  };
}

// L'aperçu : rien n'est enregistré. Avec creerStructure, les facultés et
// promotions manquantes sont créées dans une transaction qu'on annule à la
// fin : l'aperçu montre exactement ce que donnera l'import.
const ANNULER_APERCU = Symbol('annuler l’aperçu');

export async function preparerImport(sql, { lignes, choix, refusRapprochements = [], creerStructure = false }) {
  const structure = await lireStructure(sql);
  const aCreer = structureManquante(structure, lignes, choix);
  if (!creerStructure || rienACreer(aCreer)) {
    const comparaison = await comparer(sql, structure, rangerLignes(structure, lignes, choix), { refus: refusRapprochements });
    return { voteOuvert: await voteOuvert(sql), ...resumer(comparaison), aCreer: resumerACreer(aCreer) };
  }
  let apercu;
  try {
    await sql.begin(async (tx) => {
      await creerStructureManquante(tx, null, aCreer);
      const complete = await lireStructure(tx);
      const comparaison = await comparer(tx, complete, rangerLignes(complete, lignes, choix), { refus: refusRapprochements });
      apercu = { voteOuvert: await voteOuvert(tx), ...resumer(comparaison), aCreer: resumerACreer(aCreer) };
      throw ANNULER_APERCU;
    });
  } catch (erreur) {
    if (erreur !== ANNULER_APERCU) throw erreur;
  }
  return apercu;
}

// L'enregistrement. On refait la comparaison (la liste a pu changer depuis
// l'aperçu), puis on applique tout dans une seule transaction.
//   retirerAbsents   : retirer les étudiants qui ne sont plus dans le fichier ;
//   refusRapprochements : les « corrections probables » refusées par l'appariteur.
//   creerStructure   : créer d'abord les facultés et promotions qui manquent.
export async function appliquerImport(sql, adminId, {
  nomFichier, lignes, choix, retirerAbsents = true, refusRapprochements = [], creerStructure = false,
}) {
  return sql.begin(async (tx) => {
    // Personne d'autre ne modifie la liste pendant l'import.
    await tx`lock table etudiant in share row exclusive mode`;
    if (await voteOuvert(tx)) {
      throw new ErreurMetier('Un vote est ouvert : la liste ne peut pas changer avant sa fermeture.', 409);
    }
    let structure = await lireStructure(tx);
    const aCreer = creerStructure ? structureManquante(structure, lignes, choix) : { facultes: [], promotions: [] };
    if (!rienACreer(aCreer)) {
      await creerStructureManquante(tx, adminId, aCreer);
      structure = await lireStructure(tx);
    }
    const c = await comparer(tx, structure, rangerLignes(structure, lignes, choix), { refus: refusRapprochements });
    if (c.etudiantsLus === 0) throw new ErreurMetier('Aucun étudiant valable dans ce fichier : rien n’a été importé.');

    // Le lot garde la trace de cet import, pour pouvoir le retirer s'il est erroné.
    const [lot] = c.nouveaux.length > 0
      ? await tx`insert into import_liste (nom_fichier, par) values (${nomFichier ?? ''}, ${adminId}) returning id`
      : [];
    for (const n of c.nouveaux) {
      await tx`
        insert into etudiant (promotion_id, matricule, nom, postnom, prenom, import_id)
        values (${n.promotionId}, ${n.identite.matricule}, ${n.identite.nom}, ${n.identite.postnom}, ${n.identite.prenom}, ${lot?.id ?? null})`;
    }
    for (const k of c.corrections) {
      await tx`
        update etudiant set nom = ${k.identite.nom}, postnom = ${k.identite.postnom},
          prenom = ${k.identite.prenom}, matricule = ${k.identite.matricule}
        where id = ${k.etudiantId}`;
    }
    // Changement de promotion : l'ancien code (ex. L1INF-LIN-…) ne convient plus.
    for (const k of c.changements) {
      await supprimerCodes(tx, k.etudiantId);
      await tx`
        update etudiant set promotion_id = ${k.promotionId}, nom = ${k.identite.nom}, postnom = ${k.identite.postnom},
          prenom = ${k.identite.prenom}, matricule = ${k.identite.matricule}
        where id = ${k.etudiantId}`;
    }
    if (c.regularises.length > 0) {
      await tx`update etudiant set hors_liste = false, motif_hors_liste = null where id in ${tx(c.regularises)}`;
    }
    const retires = [];
    const gardes = [];
    for (const a of c.absents) {
      if (!retirerAbsents || a.aVote) { gardes.push(a); continue; }
      await supprimerCodes(tx, a.etudiantId);
      await tx`delete from etudiant where id = ${a.etudiantId}`;
      retires.push(a);
    }

    const noms = (liste, texte) => liste.slice(0, EXEMPLES_MAXIMUM).map(texte);
    const resultat = {
      fichier: String(nomFichier ?? '').slice(0, 120),
      ajoutes: c.nouveaux.length,
      corriges: c.corrections.length,
      changesDePromotion: c.changements.length,
      retires: retires.length,
      gardes: gardes.length,
      inchanges: c.inchanges,
      regularises: c.regularises.length,
      ignores: c.erreurs.length + c.doublons.length,
      facultesCreees: aCreer.facultes.length,
      promotionsCreees: aCreer.promotions.length,
      promotions: c.promotions.map((p) => `${p.libelle} : ${p.etudiants}`),
    };
    await noterAuJournal(tx, adminId, 'liste_importee', {
      ...resultat,
      campusId: new Set(c.promotions.map((p) => p.campusId)).size === 1 ? c.promotions[0].campusId : undefined,
      nomsAjoutes: noms(c.nouveaux, (n) => `${n.nomComplet} (${n.promotion})`),
      nomsCorriges: noms(c.corrections, (k) => `${k.avant} → ${k.apres}`),
      nomsChanges: noms(c.changements, (k) => `${k.apres} : ${k.de} → ${k.vers}`),
      nomsRetires: noms(retires, (a) => `${a.nomComplet} (${a.promotion})`),
    });
    return resultat;
  });
}

// Supprime les codes d'un étudiant qui n'a pas voté (et ses connexions).
async function supprimerCodes(tx, etudiantId) {
  const codes = (await tx`select id from code_vote where etudiant_id = ${etudiantId}`).map((x) => x.id);
  if (codes.length === 0) return;
  await tx`delete from session where type = 'etudiant' and reference_id in ${tx(codes)}`;
  await tx`delete from code_vote where id in ${tx(codes)}`;
}

// Les derniers imports (pour l'écran de l'appariteur).
export async function historiqueImports(sql) {
  const lignes = await sql`
    select j.le, j.details, a.nom_complet
    from journal j
    left join compte_admin a on a.id = j.admin_id
    where j.action = 'liste_importee'
    order by j.id desc
    limit 20`;
  return {
    voteOuvert: await voteOuvert(sql),
    imports: lignes.map((l) => ({
      le: l.le,
      fichier: l.details.fichier,
      par: l.nom_complet,
      ajoutes: l.details.ajoutes, corriges: l.details.corriges, changesDePromotion: l.details.changesDePromotion,
      retires: l.details.retires, gardes: l.details.gardes,
    })),
  };
}
