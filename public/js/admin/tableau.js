// Tableau de bord des officiels. Les onglets affichés dépendent du rôle :
//   appariteur   : Listes officielles (import), Liste des inscrits au vote (lecture seule), Structure de l'université
//   distributeur : Inscription et codes, Coupons, Bureau de vote, Statistiques
//   superviseur  : Candidats et séances, Bureau de vote, Liste des inscrits au vote, Statistiques, Journal, Mur des élus, Nettoyage
//   observateur  : les mêmes, en lecture seule
// Distributeur et superviseur peuvent corriger la liste des inscrits.
// Le serveur vérifie de toute façon le rôle à chaque action.

import { api, e, afficherMessage, lancerDecomptes } from '../commun.js';
import { afficherListes } from './codes.js';
import { afficherVotes } from './votes.js';
import { afficherStatistiques } from './statistiques.js';
import { afficherJournal } from './journal.js';
import { afficherNettoyage } from './nettoyage.js';
import { afficherImport } from './import.js';
import { afficherCoupons } from './coupons.js';
import { afficherMur } from './mur.js';
import { afficherBureau } from './bureau.js';
import { afficherStructure } from './structure.js';

const ONGLETS = {
  import: { titre: 'Listes officielles', roles: ['appariteur'], afficher: afficherImport },
  codes: { titre: 'Inscription et codes', roles: ['distributeur'], afficher: afficherListes },
  coupons: { titre: 'Coupons', roles: ['distributeur'], afficher: afficherCoupons },
  votes: { titre: 'Candidats et séances', roles: ['superviseur', 'observateur'], afficher: afficherVotes },
  bureau: { titre: 'Bureau de vote', roles: ['distributeur', 'superviseur', 'observateur'], afficher: afficherBureau },
  listes: { titre: 'Liste des inscrits au vote', roles: ['appariteur', 'superviseur', 'observateur'], afficher: afficherListes },
  structure: { titre: 'Structure de l’université', roles: ['appariteur', 'superviseur', 'observateur'], afficher: afficherStructure },
  statistiques: { titre: 'Statistiques', roles: ['distributeur', 'superviseur', 'observateur'], afficher: afficherStatistiques },
  journal: { titre: 'Journal', roles: ['superviseur', 'observateur'], afficher: afficherJournal },
  mur: { titre: 'Mur des élus', roles: ['superviseur', 'observateur'], afficher: afficherMur },
  nettoyage: { titre: 'Nettoyage', roles: ['superviseur'], afficher: afficherNettoyage },
};
const NOMS_ROLES = { appariteur: 'Appariteur', superviseur: 'Superviseur', distributeur: 'Distributeur', observateur: 'Observateur' };

const zoneOnglets = document.querySelector('#onglets');
const zoneContenu = document.querySelector('#contenu');
const zoneMessage = document.querySelector('#message-general');

let moi;
let arreterOngletCourant = null;   // certains onglets écoutent le direct : on l'arrête en changeant d'onglet

async function demarrer() {
  try {
    moi = await api('/api/admin/moi');
  } catch {
    location.href = '/admin/';
    return;
  }
  // « Superviseur · Superviseur » ne sert à rien : le rôle n'est ajouté que s'il diffère du nom.
  const role = NOMS_ROLES[moi.role];
  document.querySelector('#qui').textContent = moi.nomComplet === role ? role : `${moi.nomComplet} · ${role}`;
  lancerDecomptes();

  const mesOnglets = Object.entries(ONGLETS).filter(([, o]) => o.roles.includes(moi.role));
  zoneOnglets.innerHTML = mesOnglets
    .map(([cle, o]) => `<button class="onglet" role="tab" type="button" data-onglet="${cle}">${e(o.titre)}</button>`)
    .join('');
  zoneOnglets.addEventListener('click', (evenement) => {
    const bouton = evenement.target.closest('[data-onglet]');
    if (bouton) location.hash = bouton.dataset.onglet;
  });

  // Téléphone : les onglets défilent sur une ligne. Le bord droit s'estompe
  // tant qu'il reste des onglets cachés à droite.
  const suivreDefilement = () => {
    const deborde = zoneOnglets.scrollWidth > zoneOnglets.clientWidth + 1;
    zoneOnglets.classList.toggle('deborde', deborde);
    zoneOnglets.classList.toggle('au-bout', zoneOnglets.scrollLeft + zoneOnglets.clientWidth >= zoneOnglets.scrollWidth - 2);
  };
  zoneOnglets.addEventListener('scroll', suivreDefilement, { passive: true });
  window.addEventListener('resize', suivreDefilement);

  window.addEventListener('hashchange', () => ouvrirOnglet(mesOnglets));
  ouvrirOnglet(mesOnglets);
  suivreDefilement();
}

// Amène l'onglet choisi dans la partie visible de la ligne (sans faire défiler la page).
function montrerOnglet(bouton) {
  if (zoneOnglets.scrollWidth <= zoneOnglets.clientWidth) return;
  const gauche = bouton.offsetLeft - zoneOnglets.offsetLeft;
  const cible = gauche - (zoneOnglets.clientWidth - bouton.offsetWidth) / 2;
  zoneOnglets.scrollTo({ left: Math.max(0, cible), behavior: 'smooth' });
}

async function ouvrirOnglet(mesOnglets) {
  const demande = location.hash.slice(1);
  const [cle, onglet] = mesOnglets.find(([c]) => c === demande) ?? mesOnglets[0];
  for (const bouton of zoneOnglets.querySelectorAll('[data-onglet]')) {
    bouton.setAttribute('aria-selected', String(bouton.dataset.onglet === cle));
    if (bouton.dataset.onglet === cle) montrerOnglet(bouton);
  }
  if (arreterOngletCourant) arreterOngletCourant();
  arreterOngletCourant = null;
  afficherMessage(zoneMessage, '');
  zoneContenu.innerHTML = '<p class="texte-doux">Chargement…</p>';
  try {
    arreterOngletCourant = (await onglet.afficher(zoneContenu, moi)) ?? null;
  } catch (erreur) {
    if (erreur.statut === 401) {
      location.href = '/admin/';
      return;
    }
    afficherMessage(zoneMessage, erreur.message);
  }
}

document.querySelector('#deconnexion').addEventListener('click', async () => {
  await api('/api/admin/deconnexion', { methode: 'POST' }).catch(() => {});
  location.href = '/admin/';
});

demarrer();
