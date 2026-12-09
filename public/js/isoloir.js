// L'isoloir : la tablette du bureau de vote.
//
// En attente, elle demande au serveur toutes les 2 secondes si l'agent a
// autorisé un étudiant. Si oui, elle affiche les bulletins de SA promotion
// (jamais son nom). L'étudiant vote seul ; quand il a fini, ou après quelques
// minutes sans rien toucher, l'isoloir revient en attente.

import {
  api, e, photoCandidat, afficherMessage, caleHorloge, secondesRestantes, formaterDuree,
} from './commun.js';

const ATTENTE_MS = 2000;           // en attente : on regarde souvent
const PENDANT_LE_VOTE_MS = 5000;   // pendant le vote : pour voir si le temps est écoulé
const MERCI_MS = 6000;             // durée du message « Votre vote est enregistré »

const zone = document.querySelector('#isoloir');
const zoneMessage = document.querySelector('#message-isoloir');
const nomIsoloir = document.querySelector('#nom-isoloir');
const dialogue = document.querySelector('#confirmation');

let etat = null;
let signature = '';               // les bulletins affichés (pour ne pas tout redessiner)
let selections = new Map();       // candidat coché, par scrutin
let voteEnAttente = null;
let merciJusqua = 0;
let minuterie = null;

function planifier(ms) {
  clearTimeout(minuterie);
  minuterie = setTimeout(charger, ms);
}

async function charger() {
  try {
    etat = await api('/api/isoloir/etat');
  } catch (erreur) {
    if (erreur.statut === 401) {
      afficherHorsService();
      return;
    }
    afficherMessage(zoneMessage, erreur.message);
    planifier(ATTENTE_MS);
    return;
  }
  afficherMessage(zoneMessage, '');
  caleHorloge(etat.maintenant);
  nomIsoloir.textContent = `Isoloir ${etat.numero} · ${etat.campus}`;

  if (Date.now() < merciJusqua && !etat.bulletin) {
    planifier(ATTENTE_MS);
    return;   // on laisse le message de remerciement affiché
  }
  afficher();
  planifier(etat.bulletin ? PENDANT_LE_VOTE_MS : ATTENTE_MS);
}

function afficher() {
  if (!etat.bulletin || etat.bulletin.scrutins.length === 0) {
    signature = '';
    selections = new Map();
    zone.innerHTML = `
      <section class="carte isoloir-ecran">
        <svg class="isoloir-icone" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
        <h1>Isoloir ${etat.numero}</h1>
        <p>En attente du prochain électeur.</p>
        <p class="texte-doux">Présentez-vous à l’agent du bureau de vote avec votre carte d’étudiant.</p>
      </section>`;
    return;
  }

  const nouvelle = etat.bulletin.scrutins.map((s) => s.id).join(',');
  if (nouvelle === signature) {
    mettreAJourDecompte();
    return;
  }
  signature = nouvelle;
  const plusieurs = etat.bulletin.scrutins.length > 1;
  zone.innerHTML = `
    <section class="bandeau bandeau-isoloir">
      <h1>À vous de voter</h1>
      <p>${e(etat.bulletin.promotion)}${plusieurs ? ` · ${etat.bulletin.scrutins.length} postes` : ''}</p>
      <p class="petit">Sans activité, le bulletin se ferme dans <strong id="decompte-isoloir"></strong>.</p>
    </section>
    ${etat.bulletin.scrutins.map(bulletin).join('')}
    <div class="section">
      <button id="terminer" class="bouton bouton-contour" type="button">Terminer et sortir</button>
      <p class="petit texte-doux">Un poste que vous n’avez pas voté reste ouvert pour vous : vous pourrez revenir voir l’agent.</p>
    </div>`;
  mettreAJourDecompte();
  for (const [scrutinId, candidatId] of selections) {
    const caseACocher = zone.querySelector(`input[name="choix-${scrutinId}"][value="${candidatId}"]`);
    if (caseACocher) caseACocher.checked = true;
  }
}

function bulletin(s) {
  return `
    <article class="carte section">
      <h2>${e(s.nomPoste)}${s.tour > 1 ? ` <span class="pastille">${s.tour}e tour</span>` : ''}</h2>
      <p class="texte-doux petit">${s.presidence ? 'Toute l’université' : e(etat.bulletin.promotion)}</p>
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
      </form>
    </article>`;
}

function mettreAJourDecompte() {
  const element = document.querySelector('#decompte-isoloir');
  if (element && etat?.bulletin) element.textContent = formaterDuree(secondesRestantes(etat.bulletin.expireLe));
}
setInterval(mettreAJourDecompte, 1000);

function afficherMerci() {
  afficherMessage(zoneMessage, '');
  signature = '';
  selections = new Map();
  merciJusqua = Date.now() + MERCI_MS;
  zone.innerHTML = `
    <section class="carte isoloir-ecran isoloir-merci">
      <svg class="isoloir-icone" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
      <h1>Votre vote est enregistré</h1>
      <p>Merci ! Vous pouvez sortir de l’isoloir.</p>
    </section>`;
  planifier(MERCI_MS);
}

function afficherHorsService() {
  clearTimeout(minuterie);
  nomIsoloir.textContent = '';
  zone.innerHTML = `
    <section class="carte isoloir-ecran">
      <h1>Cet appareil n’est plus un isoloir</h1>
      <p class="texte-doux">Il a été retiré du bureau de vote, ou l’installation a expiré.</p>
      <a class="bouton bouton-contour section" href="/admin/">Espace officiels</a>
    </section>`;
}

// --- Vote ------------------------------------------------------------------------

zone.addEventListener('change', (evenement) => {
  const caseACocher = evenement.target;
  if (caseACocher.type !== 'radio') return;
  selections.set(Number(caseACocher.closest('form').dataset.scrutin), Number(caseACocher.value));
});

zone.addEventListener('submit', (evenement) => {
  evenement.preventDefault();
  const formulaire = evenement.target;
  const scrutinId = Number(formulaire.dataset.scrutin);
  const coche = formulaire.querySelector('input[type="radio"]:checked');
  if (!coche) {
    afficherMessage(formulaire.querySelector('.message-vote'), 'Choisissez d’abord un candidat.');
    return;
  }
  const scrutin = etat.bulletin.scrutins.find((s) => s.id === scrutinId);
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
    const r = await api('/api/isoloir/voter', { methode: 'POST', corps: { scrutinId, candidatId } });
    selections.delete(scrutinId);
    dialogue.close();
    if (r.restants === 0) {
      afficherMerci();
    } else {
      await charger();
      afficherMessage(zoneMessage, 'Vote enregistré. Continuez avec le poste suivant.', 'ok');
    }
  } catch (erreur) {
    dialogue.close();
    await charger();
    afficherMessage(zoneMessage, erreur.message);
  } finally {
    bouton.disabled = false;
    voteEnAttente = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
});

zone.addEventListener('click', async (evenement) => {
  if (!evenement.target.closest('#terminer')) return;
  let probleme = '';
  try {
    await api('/api/isoloir/terminer', { methode: 'POST' });
  } catch (erreur) {
    probleme = erreur.message;
  }
  signature = '';
  await charger();
  if (probleme) afficherMessage(zoneMessage, probleme);
});

charger();
