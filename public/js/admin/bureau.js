// Onglet « Bureau de vote ».
//   Distributeur et superviseur : l'agent du bureau. Il installe les isoloirs,
//     vérifie l'identité de l'étudiant (carte d'étudiant, ou à défaut son nom
//     complet) et l'autorise à voter dans un isoloir libre.
//   Observateur : suit l'état des isoloirs et le nombre de passages, sans agir
//     et sans voir de noms.
// L'écran se met à jour tout seul toutes les quelques secondes.

import { api, e, afficherMessage } from '../commun.js';
import { confirmer } from './dialogue.js';

const MEMOIRE = 'bureau-site';
const RAFRAICHIR_MS = 4000;

export async function afficherBureau(conteneur, moi) {
  const estAgent = ['distributeur', 'superviseur'].includes(moi.role);
  const structure = await api('/api/structure');

  conteneur.innerHTML = `
    <section class="carte carte-simple">
      <div class="ligne-flex">
        <h2>Bureau de vote</h2>
        <div class="champ champ-court"><label for="bureau-site">Site</label>
          <select id="bureau-site">${structure.campus.map((c) => `<option value="${c.id}">${e(c.nom)}</option>`).join('')}</select></div>
      </div>
      <div id="bureau-votes"></div>
      ${estAgent ? '' : '<p class="texte-doux petit section">Mode observateur : vous suivez le bureau, sans pouvoir agir.</p>'}
    </section>

    ${estAgent ? `
    <section class="carte section">
      <h2>Vérifier l’identité et autoriser</h2>
      <p class="texte-doux petit">Demandez la carte d’étudiant. Sans carte, demandez le nom complet
        (nom, postnom et prénom) et vérifiez-le sur place. Cherchez ensuite l’étudiant dans la liste.</p>
      <div class="filtres-bureau">
        <div class="champ"><label for="bureau-faculte">Faculté</label><select id="bureau-faculte"></select></div>
        <div class="champ"><label for="bureau-promotion">Promotion</label><select id="bureau-promotion"></select></div>
      </div>
      <p id="bureau-choix-auto" class="petit texte-doux" hidden>Promotion choisie automatiquement : c’est la seule qui vote au bureau en ce moment.</p>
      <div class="champ"><label for="bureau-recherche">Nom complet ou matricule</label>
        <input id="bureau-recherche" type="search" placeholder="ex. Lokwa Mbuyi Plamédie" autocomplete="off"></div>
      <div id="message-bureau"></div>
      <div id="bureau-resultats"></div>
      ${moi.role === 'distributeur' ? `<p class="petit texte-doux">Il n’est pas dans la liste ? Ajoutez-le hors liste dans
        l’onglet <a href="#codes">Inscription et codes</a>, puis revenez ici.</p>` : ''}
    </section>` : '<div id="message-bureau"></div>'}

    <section class="carte section">
      <div class="ligne-flex">
        <div>
          <h2>Isoloirs</h2>
          <p id="bureau-passages" class="texte-doux petit"></p>
        </div>
        ${estAgent ? '<button id="installer" class="bouton bouton-contour bouton-petit" type="button">Installer un isoloir sur cet appareil</button>' : ''}
      </div>
      <div id="bureau-isoloirs" class="isoloirs"></div>
    </section>`;

  const selectSite = conteneur.querySelector('#bureau-site');
  const zoneVotes = conteneur.querySelector('#bureau-votes');
  const zoneIsoloirs = conteneur.querySelector('#bureau-isoloirs');
  const zonePassages = conteneur.querySelector('#bureau-passages');
  const zoneMessage = conteneur.querySelector('#message-bureau');
  const champRecherche = conteneur.querySelector('#bureau-recherche');
  const zoneResultats = conteneur.querySelector('#bureau-resultats');
  const selectFaculte = conteneur.querySelector('#bureau-faculte');
  const selectPromotion = conteneur.querySelector('#bureau-promotion');
  const noteChoixAuto = conteneur.querySelector('#bureau-choix-auto');

  const memoire = sessionStorage.getItem(MEMOIRE);
  if (memoire && [...selectSite.options].some((o) => o.value === memoire)) selectSite.value = memoire;

  let etat = null;
  let resultats = [];
  let rechercheFaite = '';
  let choixManuel = false;   // l'agent a choisi lui-même la faculté ou la promotion

  // --- Faculté et promotion (facultatives) -------------------------------------

  const options = (liste, texte) => liste.map((x) => `<option value="${x.id}">${e(texte(x))}</option>`).join('');

  function remplirFacultes() {
    if (!selectFaculte) return;
    const campusId = Number(selectSite.value);
    const facultes = structure.facultes.filter((f) =>
      structure.promotions.some((p) => p.campusId === campusId && p.faculteId === f.id));
    selectFaculte.innerHTML = `<option value="">Toutes</option>${options(facultes, (f) => f.nom)}`;
    remplirPromotions();
  }

  function remplirPromotions() {
    if (!selectPromotion) return;
    const campusId = Number(selectSite.value);
    const faculteId = Number(selectFaculte.value) || null;
    const promotions = structure.promotions.filter((p) =>
      p.campusId === campusId && (!faculteId || p.faculteId === faculteId));
    selectPromotion.innerHTML = `<option value="">Toutes</option>${options(promotions,
      (p) => (faculteId ? p.niveau + (p.filiere ? ` · ${p.filiere}` : '') : p.libelle.replace(/ · [^·]+$/, '')))}`;
  }

  // Si une seule promotion vote au bureau (et pas la présidence, qui concerne
  // tout le site), on la choisit pour l'agent, tant qu'il n'a rien choisi lui-même.
  function choisirPromotionAuto() {
    if (!selectPromotion || choixManuel || !etat) return false;
    const ids = new Set(etat.votes.map((v) => v.promotionId));
    const seule = ids.size === 1 && !ids.has(null) ? [...ids][0] : null;
    const promotion = seule ? structure.promotions.find((p) => p.id === seule) : null;
    const voulue = promotion ? String(promotion.id) : '';
    noteChoixAuto.hidden = !promotion;
    if (selectPromotion.value === voulue) return false;
    selectFaculte.value = promotion ? String(promotion.faculteId) : '';
    remplirPromotions();
    selectPromotion.value = voulue;
    return true;
  }

  // --- État du bureau ----------------------------------------------------------

  async function chargerEtat() {
    try {
      etat = await api(`/api/admin/bureau?campus=${Number(selectSite.value)}`);
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
      return;
    }
    afficherEtat();
    if (estAgent) {
      if (choisirPromotionAuto() && rechercheFaite) await chercher();
      else afficherResultats();
    }
  }

  function afficherEtat() {
    zoneVotes.innerHTML = etat.votes.length === 0
      ? '<p class="texte-doux">Aucun vote ne se fait au bureau sur ce site en ce moment.</p>'
      : `<p class="petit texte-doux">Votes ouverts au bureau :</p>
        <div class="rangee-pastilles">${etat.votes.map((v) => `
          <span class="pastille pastille-ouvert">${e(v.nomPoste)}${v.tour > 1 ? ` (${v.tour}e tour)` : ''} · ${e(v.promotion)}${v.appoint ? ' · appoint' : ''}</span>`).join('')}</div>`;

    zonePassages.textContent = etat.servis === 0
      ? 'Aucun étudiant n’a encore voté au bureau sur ce site.'
      : `${etat.servis} étudiant${etat.servis > 1 ? 's ont' : ' a'} voté au bureau sur ce site.`;
    zoneIsoloirs.innerHTML = etat.isoloirs.length === 0
      ? `<p class="texte-doux">Aucun isoloir installé.${estAgent ? ' Sur la tablette ou le téléphone qui servira d’isoloir, connectez-vous et touchez « Installer un isoloir sur cet appareil ».' : ''}</p>`
      : etat.isoloirs.map((i) => `
        <div class="isoloir-etat ${i.occupe ? 'isoloir-occupe' : 'isoloir-libre'}">
          <strong>Isoloir ${i.numero}</strong>
          <span>${i.occupe ? 'Occupé' : 'Libre'}</span>
          ${estAgent ? `<button class="bouton-lien petit" type="button" data-retirer="${i.id}" data-numero="${i.numero}">Retirer</button>` : ''}
        </div>`).join('');
  }

  // --- Recherche et autorisation -------------------------------------------------

  const premierLibre = () => etat?.isoloirs.find((i) => !i.occupe) ?? null;

  function afficherResultats() {
    if (!zoneResultats || !rechercheFaite) return;
    if (resultats.length === 0) {
      zoneResultats.innerHTML = `<p class="texte-doux">Personne ne correspond${selectPromotion.value ? ' dans cette promotion' : ' sur ce site'}.
        Vérifiez l’orthographe, essayez le matricule${selectPromotion.value || selectFaculte.value ? ', ou choisissez « Toutes »' : ''}.</p>`;
      return;
    }
    const libre = premierLibre();
    zoneResultats.innerHTML = `<ul class="resultats-bureau">${resultats.map((r) => {
      let etatEtudiant;
      if (r.isoloirEnCours) {
        etatEtudiant = `<span class="pastille pastille-ouvert">Dans l’isoloir ${r.isoloirEnCours}</span>`;
      } else if (r.aVoter.length > 0) {
        etatEtudiant = libre
          ? `<button class="bouton bouton-accent bouton-petit" type="button" data-autoriser="${r.id}">Autoriser à voter · Isoloir ${libre.numero}</button>`
          : `<span class="texte-doux petit">${etat.isoloirs.length === 0 ? 'Aucun isoloir installé sur ce site' : 'Aucun isoloir libre : patientez'}</span>`;
      } else if (r.dejaVote.length > 0) {
        etatEtudiant = '<span class="pastille pastille-vote">✓ A déjà voté</span>';
      } else {
        etatEtudiant = '<span class="texte-doux petit">Rien à voter au bureau</span>';
      }
      const postes = [
        r.aVoter.length ? `À voter : ${r.aVoter.map(e).join(', ')}` : '',
        r.dejaVote.length ? `Déjà voté : ${r.dejaVote.map(e).join(', ')}` : '',
      ].filter(Boolean).join(' · ');
      return `
        <li class="resultat-bureau">
          <div>
            <div class="candidat-nom">${e(r.nomComplet)} ${r.horsListe ? '<span class="pastille pastille-hors-liste">Hors liste</span>' : ''}</div>
            <div class="petit texte-doux">${e(r.promotion)}${r.matricule ? ` · ${e(r.matricule)}` : ''}</div>
            ${postes ? `<div class="petit">${postes}</div>` : ''}
          </div>
          <div>${etatEtudiant}</div>
        </li>`;
    }).join('')}</ul>`;
  }

  async function chercher() {
    if (!champRecherche) return;
    const texte = champRecherche.value.trim();
    if (texte.length < 2) {
      rechercheFaite = '';
      resultats = [];
      zoneResultats.innerHTML = '';
      return;
    }
    try {
      const filtres = new URLSearchParams({ campus: selectSite.value, recherche: texte });
      if (selectFaculte.value) filtres.set('faculte', selectFaculte.value);
      if (selectPromotion.value) filtres.set('promotion', selectPromotion.value);
      resultats = await api(`/api/admin/bureau/etudiants?${filtres}`);
      rechercheFaite = texte;
      afficherMessage(zoneMessage, '');
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
      return;
    }
    afficherResultats();
  }

  let attente = null;
  champRecherche?.addEventListener('input', () => {
    clearTimeout(attente);
    attente = setTimeout(chercher, 300);
  });

  zoneResultats?.addEventListener('click', async (evenement) => {
    const bouton = evenement.target.closest('[data-autoriser]');
    if (!bouton) return;
    const etudiant = resultats.find((r) => r.id === Number(bouton.dataset.autoriser));
    const libre = premierLibre();
    if (!etudiant || !libre) return;
    const ok = await confirmer({
      titre: 'Autoriser à voter',
      texte: `<strong>${e(etudiant.nomComplet)}</strong> va voter à l’<strong>isoloir ${libre.numero}</strong>
        (${etudiant.aVoter.map(e).join(', ')}).<br>Son identité est vérifiée : carte d’étudiant, ou nom complet ?`,
      bouton: 'Oui, autoriser',
    });
    if (!ok) return;
    try {
      const r = await api('/api/admin/bureau/autoriser', { methode: 'POST', corps: { etudiantId: etudiant.id, isoloirId: libre.id } });
      afficherMessage(zoneMessage, `${etudiant.nomComplet} peut aller à l’isoloir ${r.isoloir}.`, 'ok');
      champRecherche.value = '';
      rechercheFaite = '';
      resultats = [];
      zoneResultats.innerHTML = '';
      champRecherche.focus();
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
    }
    await chargerEtat();
  });

  // --- Installer et retirer un isoloir -------------------------------------------

  conteneur.querySelector('#installer')?.addEventListener('click', async () => {
    const site = selectSite.selectedOptions[0].textContent;
    const ok = await confirmer({
      titre: 'Faire de cet appareil un isoloir ?',
      texte: `Cet appareil devient un isoloir du bureau de <strong>${e(site)}</strong> et ne servira plus qu’à voter.
        Votre compte sera <strong>déconnecté de cet appareil</strong> : autorisez les étudiants depuis un autre appareil.`,
      bouton: 'Installer l’isoloir',
    });
    if (!ok) return;
    try {
      await api('/api/admin/bureau/isoloirs', { methode: 'POST', corps: { campusId: Number(selectSite.value) } });
      location.href = '/isoloir';
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
    }
  });

  zoneIsoloirs.addEventListener('click', async (evenement) => {
    const bouton = evenement.target.closest('[data-retirer]');
    if (!bouton) return;
    const ok = await confirmer({
      titre: `Retirer l’isoloir ${bouton.dataset.numero} ?`,
      texte: 'La tablette ne pourra plus servir à voter. Si un étudiant est dedans, son passage s’arrête (ses votes déjà faits comptent).',
      bouton: 'Retirer',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/admin/bureau/isoloirs/${bouton.dataset.retirer}`, { methode: 'DELETE' });
      afficherMessage(zoneMessage, `Isoloir ${bouton.dataset.numero} retiré.`, 'ok');
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
    }
    await chargerEtat();
  });

  selectFaculte?.addEventListener('change', () => {
    choixManuel = true;
    noteChoixAuto.hidden = true;
    remplirPromotions();
    chercher();
  });
  selectPromotion?.addEventListener('change', () => {
    choixManuel = true;
    noteChoixAuto.hidden = true;
    chercher();
  });

  selectSite.addEventListener('change', async () => {
    sessionStorage.setItem(MEMOIRE, selectSite.value);
    afficherMessage(zoneMessage, '');
    choixManuel = false;
    remplirFacultes();
    await chargerEtat();
    await chercher();
  });

  // Mise à jour régulière : isoloirs qui se libèrent, étudiants qui ont voté.
  const minuterie = setInterval(async () => {
    await chargerEtat();
    if (rechercheFaite && champRecherche && champRecherche.value.trim() === rechercheFaite) await chercher();
  }, RAFRAICHIR_MS);

  remplirFacultes();
  await chargerEtat();
  return () => clearInterval(minuterie);
}
