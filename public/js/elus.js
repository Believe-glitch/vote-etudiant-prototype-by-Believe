// Page « Mur des élus » : les élus de l'année en cours (présidence, puis les
// délégués de chaque promotion), et les anciens élus par année académique.
// Les données viennent de /api/elus. En démonstration, un bandeau prévient que
// les élus sont fictifs.

import { api, e, initiales, marquerPageCourante, formaterDateHeure, ecouterDirect } from './commun.js';
import { brancherFiltrePromotion } from './filtres.js';

const POSTES = [['CP', 'CP'], ['CPA', 'CPA'], ['SECRETAIRE', 'Secrétaire']];
const MESSAGE_ANCIENS = 'Ici seront présentés tous les candidats élus à partir de l’année académique 2026-2027.';

marquerPageCourante();

const zoneContenu = document.querySelector('#mur-contenu');
const zoneAnciens = document.querySelector('#mur-anciens');
const zoneAnnees = document.querySelector('#mur-annees');
let structure;
let mur;
let vue = 'actuelle';    // 'actuelle' ou une année passée (ex. '2025-2026')

function photo(elu, classe) {
  return elu.photoId
    ? `<img class="${classe}" src="/api/photos/${elu.photoId}" alt="Photo de ${e(elu.nom)}" loading="lazy">`
    : `<div class="${classe} photo-initiales" aria-hidden="true">${e(initiales(elu.nom))}</div>`;
}

function libelleRole(x) {
  if (x.poste !== 'PRESIDENCE') return x.nomPlace;
  return x.rang === 1 ? 'Président(e) de l’université' : 'Vice-président(e) de l’université';
}

function blocPresidence(presidence) {
  if (presidence.length === 0) {
    return '<p class="texte-doux">Pas encore d’élus : le résultat de la présidence n’a pas été dévoilé.</p>';
  }
  return `<div class="mur-presidence">${presidence.map((x) => `
    <article class="mur-carte-pres">
      ${photo(x, 'mur-photo-grande')}
      <div class="mur-role">${e(libelleRole(x))}</div>
      <div class="mur-nom">${e(x.nom)}</div>
      ${x.slogan ? `<p class="mur-slogan">« ${e(x.slogan)} »</p>` : ''}
      ${x.eluLe ? `<div class="mur-detail">Élu(e) le ${e(formaterDateHeure(x.eluLe).split(' ')[0])}</div>` : ''}
    </article>`).join('')}</div>`;
}

function cartePromotion(p) {
  return `<article class="mur-promo"><h3>${e(p.libelle)}</h3>${POSTES.map(([cle, nom]) => {
    const x = p.elus[cle];
    return x
      ? `<div class="mur-elu">${photo(x, 'mur-photo')}<div><div class="mur-elu-role">${e(nom)}</div><div class="mur-elu-nom">${e(x.nom)}</div></div></div>`
      : `<div class="mur-elu"><div class="mur-photo photo-initiales" aria-hidden="true">?</div><div><div class="mur-elu-role">${e(nom)}</div><div class="mur-elu-attente">Vote pas encore dévoilé</div></div></div>`;
  }).join('')}</article>`;
}

// Les cartes des promotions, avec le filtre site → faculté → promotion.
function blocPromotions(promotions, idFiltre) {
  if (promotions.length === 0) {
    return '<p class="texte-doux">Pas encore d’élus de promotion : aucun résultat n’a été dévoilé.</p>';
  }
  return `
    <div class="mur-filtres grille-3">
      <div class="champ"><label for="${idFiltre}-site">Site</label><select id="${idFiltre}-site"></select></div>
      <div class="champ"><label for="${idFiltre}-faculte">Faculté</label><select id="${idFiltre}-faculte"></select></div>
      <div class="champ"><label for="${idFiltre}-promotion">Promotion</label><select id="${idFiltre}-promotion"></select></div>
    </div>
    <div class="mur-promos" id="${idFiltre}-cartes"></div>`;
}

function brancherFiltre(racine, idFiltre, promotions) {
  const cartes = racine.querySelector(`#${idFiltre}-cartes`);
  if (!cartes) return;
  const site = racine.querySelector(`#${idFiltre}-site`);
  const faculte = racine.querySelector(`#${idFiltre}-faculte`);
  const promotion = racine.querySelector(`#${idFiltre}-promotion`);
  // Les anciens élus n'ont pas d'identifiant de promotion : on filtre alors par site et faculté.
  const filtre = brancherFiltrePromotion({ site, faculte, promotion }, structure, dessiner);
  function correspond(p) {
    if (typeof p.promotionId === 'number') return filtre.correspond(p.promotionId);
    if (site.value && p.campusId !== Number(site.value)) return false;
    if (faculte.value && p.faculteId !== Number(faculte.value)) return false;
    return !promotion.value;
  }
  function dessiner() {
    const visibles = promotions.filter(correspond);
    cartes.innerHTML = visibles.length
      ? visibles.map(cartePromotion).join('')
      : '<p class="texte-doux">Aucun élu pour ce choix.</p>';
  }
  dessiner();
}

function afficherAnnee(donnees, racine, idFiltre) {
  racine.innerHTML = `
    <h2>Présidence de l’université</h2>
    ${blocPresidence(donnees.presidence)}
    <h2 class="section">Délégués de promotion</h2>
    ${blocPromotions(donnees.promotions, idFiltre)}`;
  brancherFiltre(racine, idFiltre, donnees.promotions);
}

function afficher() {
  document.querySelector('#bandeau-demo').classList.toggle('cache', !mur.demo);
  const annees = mur.anciens.map((a) => a.annee);
  if (vue !== 'actuelle' && !annees.includes(vue)) vue = 'actuelle';

  zoneAnnees.innerHTML = `
    <button type="button" class="mur-annee" data-annee="actuelle" aria-pressed="${vue === 'actuelle'}">${e(mur.annee)} · en fonction</button>
    ${annees.length ? `<label class="mur-annee mur-annee-choix">Anciens élus
      <select id="choix-annee"><option value="">Choisir l’année</option>${annees.map((a) => `<option value="${e(a)}" ${vue === a ? 'selected' : ''}>${e(a)}</option>`).join('')}</select></label>` : ''}`;

  const choisie = mur.anciens.find((a) => a.annee === vue);
  afficherAnnee(choisie ?? mur, zoneContenu, 'filtre-mur');
  if (choisie) zoneContenu.insertAdjacentHTML('afterbegin', `<p class="mur-annee-titre">Élus de l’année ${e(choisie.annee)}</p>`);

  zoneAnciens.innerHTML = annees.length === 0
    ? `<div class="mur-vide"><strong>${e(MESSAGE_ANCIENS)}</strong>
        Chaque année, les élus de l’année précédente rejoindront cette partie, classés par année académique.</div>`
    : `<p class="texte-doux mur-anciens-liens">Choisissez une année : ${annees.map((a) => `<button type="button" class="bouton-lien" data-annee="${e(a)}">${e(a)}</button>`).join(' · ')}</p>`;
}

document.addEventListener('click', (ev) => {
  const bouton = ev.target.closest('[data-annee]');
  if (!bouton) return;
  vue = bouton.dataset.annee;
  afficher();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
document.addEventListener('change', (ev) => {
  if (ev.target.id === 'choix-annee' && ev.target.value) {
    vue = ev.target.value;
    afficher();
  }
});

async function charger() {
  try {
    mur = await api('/api/elus');
    afficher();
  } catch (erreur) {
    zoneContenu.innerHTML = `<p class="message message-erreur">${e(erreur.message)}</p>`;
  }
}

structure = await api('/api/structure');
await charger();
// Un résultat dévoilé pendant qu'on regarde : le mur se met à jour tout seul
// (seulement quand le nombre de résultats dévoilés change).
let versionVue = null;
ecouterDirect((etat) => {
  if (versionVue !== null && etat.versionResultats !== versionVue) charger();
  versionVue = etat.versionResultats;
});
