// Espace de vote de l'étudiant connecté.
//
// La page affiche un bloc par poste (CP, CPA, secrétaire, présidence) et
// s'adapte à l'état de chaque vote : pas encore ouvert, ouvert, déjà voté,
// fermé, résultats dévoilés. Le direct la tient à jour sans recharger.

import {
  api, e, photoCandidat, afficherMessage, ecouterDirect, blocSeance, appliquerLargeurs,
  lancerDecomptes, caleHorloge, secondesRestantes, marquerPageCourante,
} from './commun.js';
import { brancherLiensResultats } from './resultat-anime.js';

marquerPageCourante();
lancerDecomptes();

const ORDRE_POSTES = ['CP', 'CPA', 'SECRETAIRE', 'PRESIDENCE'];

const zoneIdentite = document.querySelector('#identite');
const zoneListe = document.querySelector('#liste-scrutins');
const zoneMessage = document.querySelector('#message-general');
const dialogue = document.querySelector('#confirmation');
brancherLiensResultats(zoneListe);   // « Voir le résultat » s'ouvre en plein écran

let moi = null;                 // ce que renvoie /api/etudiant/moi
let signatureDirect = '';       // pour savoir si l'état des séances a changé
const selections = new Map();   // candidat choisi (pas encore validé), par scrutin
let voteEnAttente = null;       // { scrutinId, candidatId } pendant la confirmation
let resultats = new Map();      // résultats des postes dévoilés (pour nommer les élus)

// Pour chaque poste, on ne garde que le dernier tour (un second tour remplace le premier).
function derniersTours(scrutins) {
  const parPoste = new Map();
  for (const s of scrutins) {
    const actuel = parPoste.get(s.poste);
    if (!actuel || s.tour > actuel.tour) parPoste.set(s.poste, s);
  }
  return ORDRE_POSTES.filter((p) => parPoste.has(p)).map((p) => parPoste.get(p));
}

async function charger() {
  try {
    moi = await api('/api/etudiant/moi');
  } catch (erreur) {
    if (erreur.statut === 401) {
      location.href = '/';
      return;
    }
    afficherMessage(zoneMessage, erreur.message);
    return;
  }
  caleHorloge(moi.maintenant);
  // Pour les postes dévoilés, on va chercher le nom des élus (résultats publics).
  resultats = new Map();
  await Promise.all(derniersTours(moi.scrutins)
    .filter((s) => s.statut === 'devoile' && !s.eluDOffice)
    .map(async (s) => {
      const r = await api(`/api/resultats/${s.id}`).catch(() => null);
      if (r) resultats.set(s.id, r);
    }));
  // On n'affiche que le début du code : la partie secrète ne revient jamais du serveur.
  zoneIdentite.textContent = `Code ${moi.prefixe}-•••••• · ${moi.promotion}`;
  afficher();
}

function afficher() {
  const scrutins = derniersTours(moi.scrutins);
  zoneListe.innerHTML = scrutins.map(blocScrutin).join('');
  appliquerLargeurs(zoneListe);

  // On remet les choix déjà cochés (si la page s'est mise à jour entre-temps).
  for (const [scrutinId, candidatId] of selections) {
    const caseACocher = zoneListe.querySelector(`input[name="choix-${scrutinId}"][value="${candidatId}"]`);
    if (caseACocher) caseACocher.checked = true;
  }
}

// Une carte par poste, qui suit l'élection du début à la fin :
// pas encore ouvert → ouvert (il vote ici) → voté → résultats dévoilés.
function blocScrutin(s) {
  const titre = `${e(s.nomPoste)}${s.tour > 1 ? ` <span class="pastille">${s.tour}e tour</span>` : ''}`;
  const sousTitre = s.poste === 'PRESIDENCE' ? 'Toute l’université' : e(moi.promotion);
  const seance = s.seance;
  const voteOuvert = seance && seance.statut === 'ouverte' && secondesRestantes(seance.fin) > 0;
  let etat = '';       // la pastille à droite du titre
  let contenu;

  if (s.candidats.length === 0) {
    etat = '<span class="pastille">Poste vacant</span>';
    contenu = '<p class="texte-doux">Aucun candidat pour ce poste.</p>';
  } else if (s.eluDOffice) {
    etat = '<span class="pastille pastille-devoile">Élu(e) d’office</span>';
    contenu = `<p>${e(s.candidats[0].nom)} est élu(e) d’office (candidat unique).</p>`;
  } else if (s.statut === 'devoile') {
    etat = '<span class="pastille pastille-devoile">Résultats dévoilés</span>';
    contenu = `${nomsDesElus(s)}
      <a class="bouton bouton-contour" href="/resultats?scrutin=${s.id}" data-resultat="${s.id}">Voir le résultat</a>`;
  } else if (s.aVote) {
    // On ne rappelle jamais pour qui il a voté.
    etat = '<span class="pastille pastille-vote">✓ Vous avez voté</span>';
    contenu = '<p class="texte-doux">Merci ! Les résultats seront visibles ici quand le superviseur les dévoilera.</p>';
  } else if (voteOuvert && s.modeVote === 'bureau') {
    // Ce poste se vote sur place : le code ne sert pas ici.
    etat = '<span class="pastille pastille-ouvert">Au bureau de vote</span>';
    contenu = `
      <div data-seance="${s.id}">${blocSeance(seance)}</div>
      <p class="section">Ce vote se fait <strong>sur place, au bureau de vote</strong> de votre site.
        Présentez-vous avec votre carte d’étudiant : l’agent vérifie votre identité, puis vous votez seul dans l’isoloir.</p>`;
  } else if (voteOuvert) {
    contenu = `
      <div data-seance="${s.id}">${blocSeance(seance)}</div>
      <form class="formulaire-vote section" data-scrutin="${s.id}">
        <fieldset class="liste-candidats fieldset-nu">
          <legend class="cache">Choisissez votre candidat</legend>
          ${s.candidats.map((c) => `
            <label class="candidat choix">
              <input type="radio" name="choix-${s.id}" value="${c.id}" required>
              ${photoCandidat(c)}
              <span>
                <span class="candidat-nom">${e(c.nom)}</span>
                ${c.slogan ? `<span class="candidat-slogan">${e(c.slogan)}</span>` : ''}
              </span>
            </label>`).join('')}
        </fieldset>
        <div class="message-vote"></div>
        <button class="bouton bouton-accent section" type="submit">Valider mon vote</button>
      </form>`;
  } else if (seance && seance.statut === 'fermee') {
    etat = '<span class="pastille pastille-ferme">Vote fermé</span>';
    contenu = '<p class="texte-doux">Vous n’avez pas voté pour ce poste. Les résultats seront dévoilés par le superviseur.</p>';
  } else {
    // Pas encore ouvert : les candidats sont repliés, pour garder la page courte.
    etat = '<span class="pastille">Pas encore ouvert</span>';
    contenu = `
      ${s.modeVote === 'bureau' ? '<p class="petit">Ce vote se fera au bureau de vote, avec votre carte d’étudiant.</p>' : ''}
      <details class="candidats-replies">
        <summary>
          <span class="mini-photos">${s.candidats.slice(0, 4).map((c) => photoCandidat(c, 'mini')).join('')}</span>
          Voir les ${s.candidats.length} candidat${s.candidats.length > 1 ? 's' : ''}
        </summary>
        <div class="liste-candidats section">
          ${s.candidats.map((c) => `
            <div class="candidat">${photoCandidat(c)}
              <div><div class="candidat-nom">${e(c.nom)}</div>
              ${c.slogan ? `<p class="candidat-slogan">${e(c.slogan)}</p>` : ''}</div>
            </div>`).join('')}
        </div>
      </details>`;
  }

  return `
    <article class="carte section" id="scrutin-${s.id}">
      <div class="ligne-flex"><h2>${titre}</h2>${etat}</div>
      <p class="texte-doux petit">${sousTitre}</p>
      ${contenu}
    </article>`;
}

// « Président : … · Vice-président : … », « Élu(e) : … », ou l'égalité.
function nomsDesElus(s) {
  const r = resultats.get(s.id);
  if (!r) return '';
  const nomDe = (id) => r.candidats.find((c) => c.id === id)?.nom ?? '';
  if (r.egalite && r.places.length === 0) {
    return '<p>Égalité : un second tour départagera les candidats.</p>';
  }
  return `<p>${r.places.map((p) => `${e(p.nomPlace)} : <strong>${e(nomDe(p.candidatId))}</strong>`).join(' · ')}</p>`;
}

// --- Choix et confirmation du vote -------------------------------------------

zoneListe.addEventListener('change', (evenement) => {
  const caseACocher = evenement.target;
  if (caseACocher.type !== 'radio') return;
  const scrutinId = Number(caseACocher.closest('form').dataset.scrutin);
  selections.set(scrutinId, Number(caseACocher.value));
});

zoneListe.addEventListener('submit', (evenement) => {
  evenement.preventDefault();
  const formulaire = evenement.target;
  const scrutinId = Number(formulaire.dataset.scrutin);
  const coche = formulaire.querySelector('input[type="radio"]:checked');
  const zoneErreur = formulaire.querySelector('.message-vote');
  if (!coche) {
    afficherMessage(zoneErreur, 'Choisissez d’abord un candidat.');
    return;
  }
  const scrutin = moi.scrutins.find((s) => s.id === scrutinId);
  const candidat = scrutin.candidats.find((c) => c.id === Number(coche.value));
  voteEnAttente = { scrutinId, candidatId: candidat.id };
  document.querySelector('#texte-confirmation').innerHTML =
    `Vous votez pour <strong>${e(candidat.nom)}</strong>, au poste de ${e(scrutin.nomPoste)}.`;
  dialogue.showModal();
});

document.querySelector('#annuler').addEventListener('click', () => {
  voteEnAttente = null;
  dialogue.close();
});

document.querySelector('#confirmer').addEventListener('click', async () => {
  if (!voteEnAttente) return;
  const { scrutinId, candidatId } = voteEnAttente;
  const bouton = document.querySelector('#confirmer');
  bouton.disabled = true;
  try {
    await api('/api/etudiant/voter', { methode: 'POST', corps: { scrutinId, candidatId } });
    selections.delete(scrutinId);
    afficherMessage(zoneMessage, 'Votre vote est enregistré. Merci !', 'ok');
  } catch (erreur) {
    if (erreur.statut === 401) {
      location.href = '/';
      return;
    }
    afficherMessage(zoneMessage, erreur.message);
  } finally {
    bouton.disabled = false;
    voteEnAttente = null;
    dialogue.close();
    await charger();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
});

document.querySelector('#deconnexion').addEventListener('click', async () => {
  await api('/api/etudiant/deconnexion', { methode: 'POST' }).catch(() => {});
  location.href = '/';
});

// --- Direct -----------------------------------------------------------------

ecouterDirect((etat) => {
  if (!moi) return;
  const mesScrutins = new Set(moi.scrutins.map((s) => s.id));
  const miennes = etat.seances.filter((s) => mesScrutins.has(s.scrutinId) && s.campusId === moi.campusId);

  // Une séance s'ouvre, se ferme ou se prolonge, ou un résultat est dévoilé :
  // on recharge tout. Sinon, on met seulement à jour la participation.
  const signature = `${etat.versionResultats}|` +
    miennes.map((s) => `${s.scrutinId}:${s.statut}:${s.fin}`).sort().join(',');
  if (signature !== signatureDirect) {
    const premiereFois = signatureDirect === '';
    signatureDirect = signature;
    if (!premiereFois) charger();
    return;
  }
  for (const s of miennes) {
    const zone = zoneListe.querySelector(`[data-seance="${s.scrutinId}"]`);
    if (zone) {
      zone.innerHTML = blocSeance(s);
      appliquerLargeurs(zone);
    }
  }
});

charger();
