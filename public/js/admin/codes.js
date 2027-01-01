// Onglets « Inscription et codes » (distributeur) et « Liste des inscrits au vote »
// (superviseur, observateur et appariteur).
//
// Le distributeur et le superviseur peuvent corriger la liste (bouton
// « Corriger… ») : nom, code, retrait, promotion. L'observateur ne fait que lire.
//
// Devant l'officiel, l'étudiant montre sa carte. Le distributeur le cherche
// dans la liste officielle de sa promotion et lui remet son code, affiché UNE
// seule fois. S'il n'est pas sur la liste, il peut l'ajouter « hors liste »,
// avec un motif obligatoire. La liste se consulte, se filtre (« Hors liste
// seulement ») et s'imprime (liste d'émargement, avec une colonne signature).

import { api, e, afficherMessage, formaterDateHeure } from '../commun.js';
import { confirmer, demanderTexte, montrer, choisir, demanderFormulaire } from './dialogue.js';

// Noms courts des postes, pour la colonne « A voté ».
const ORDRE_POSTES = ['CP', 'CPA', 'SECRETAIRE', 'PRESIDENCE'];
const NOMS_COURTS = { CP: 'CP', CPA: 'CPA', SECRETAIRE: 'Secrétaire', PRESIDENCE: 'Présidence' };

const MEMOIRE = 'promotion-listes';

// Même règle que le serveur : minuscules, sans accents.
function pourComparer(texte) {
  return String(texte ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function afficherListes(conteneur, moi) {
  const estDistributeur = moi.role === 'distributeur';
  const peutCorriger = ['distributeur', 'superviseur'].includes(moi.role);
  const structure = await api('/api/structure');

  conteneur.innerHTML = `
    ${estDistributeur ? `<p class="petit texte-doux sans-impression">
      Ici, on remet les codes un par un, au bureau (retardataires, codes perdus, étudiants absents le jour
      de la distribution). Pour toute une promotion à la fois, utilisez l’onglet <a href="#coupons">Coupons</a>.
    </p>` : ''}
    <section class="carte carte-simple sans-impression">
      <h2>${estDistributeur ? '1. Choisir la promotion de l’étudiant' : 'Choisir une promotion'}</h2>
      <div class="grille-3">
        <div class="champ"><label for="choix-site">Site</label><select id="choix-site"></select></div>
        <div class="champ"><label for="choix-faculte">Faculté</label><select id="choix-faculte"></select></div>
        <div class="champ"><label for="choix-promo">Promotion</label><select id="choix-promo"></select></div>
      </div>
    </section>

    ${estDistributeur ? `
    <section class="carte section sans-impression">
      <h2>2. Chercher l’étudiant dans la liste officielle</h2>
      <p class="texte-doux petit">L’étudiant montre sa carte. Cherchez son nom ou son matricule, puis remettez-lui son code dans la liste ci-dessous.</p>
      <div class="champ"><label for="recherche-etudiant">Nom ou matricule</label>
        <input id="recherche-etudiant" type="search" placeholder="ex. Matondo ou 23/INF/0412" autocomplete="off"></div>
      <div id="message-inscription"></div>
      <p class="petit texte-doux">Il n’est vraiment pas dans la liste ?
        <button class="bouton-lien" type="button" data-action="hors-liste">Ajouter hors liste…</button></p>
    </section>` : ''}

    <section class="carte section" id="zone-liste">
      <div class="seulement-impression titre-impression">
        <p class="logo-mot sur-clair">URKIM<span class="logo-accent">eV</span>ote</p>
        <h1>Liste d’émargement</h1>
      </div>
      <div class="ligne-flex">
        <div>
          <h2 id="titre-liste">Liste de la promotion</h2>
          <p id="resume-liste" class="texte-doux petit"></p>
        </div>
        <button id="imprimer" class="bouton bouton-contour sans-impression" type="button">Imprimer la liste</button>
      </div>
      <div class="rangee-boutons sans-impression filtres-liste">
        ${estDistributeur ? '' : `<div class="champ"><label for="filtre-liste">Rechercher un nom dans la liste</label>
          <input id="filtre-liste" type="search" placeholder="ex. Matondo" autocomplete="off"></div>`}
        <label class="filtre-hors-liste" hidden><input type="checkbox" id="seulement-hors-liste"> <span></span></label>
        <span class="petit texte-doux" id="hors-liste-universite"></span>
        ${peutCorriger ? '<button id="retirer-ajouts" class="bouton bouton-contour bouton-petit" type="button" hidden>Retirer les ajouts hors liste de cette promotion</button>' : ''}
      </div>
      <div id="message-liste"></div>
      <div id="tableau-liste"></div>
      <p class="seulement-impression petit" id="date-impression"></p>
    </section>`;

  const selectSite = conteneur.querySelector('#choix-site');
  const selectFaculte = conteneur.querySelector('#choix-faculte');
  const selectPromo = conteneur.querySelector('#choix-promo');
  const zoneTableau = conteneur.querySelector('#tableau-liste');
  const zoneMessageListe = conteneur.querySelector('#message-liste');
  const champFiltre = conteneur.querySelector(estDistributeur ? '#recherche-etudiant' : '#filtre-liste');
  const caseHorsListe = conteneur.querySelector('#seulement-hors-liste');
  let liste = null;
  let dernierInscrit = null;

  // --- Choix de la promotion (site → faculté → promotion) -------------------

  const options = (elements, texte) => elements.map((x) => `<option value="${x.id}">${e(texte(x))}</option>`).join('');

  function remplirFacultes() {
    const campusId = Number(selectSite.value);
    const facultes = structure.facultes.filter((f) =>
      structure.promotions.some((p) => p.campusId === campusId && p.faculteId === f.id));
    selectFaculte.innerHTML = options(facultes, (f) => f.nom);
    remplirPromotions();
  }
  function remplirPromotions() {
    const campusId = Number(selectSite.value);
    const faculteId = Number(selectFaculte.value);
    const promotions = structure.promotions.filter((p) => p.campusId === campusId && p.faculteId === faculteId);
    selectPromo.innerHTML = options(promotions, (p) => p.niveau + (p.filiere ? ` · ${p.filiere}` : ''));
    charger();
  }

  selectSite.innerHTML = options(structure.campus, (c) => c.nom);
  selectSite.addEventListener('change', remplirFacultes);
  selectFaculte.addEventListener('change', remplirPromotions);
  selectPromo.addEventListener('change', () => charger());

  // --- La liste ----------------------------------------------------------------

  // Les postes pour lesquels l'étudiant a déjà voté (jamais pour qui).
  function pastillesVotes(postes) {
    if (!postes || postes.length === 0) return '<span class="texte-doux petit">Pas encore</span>';
    return ORDRE_POSTES.filter((p) => postes.includes(p))
      .map((p) => `<span class="pastille pastille-vote">✓ ${e(NOMS_COURTS[p])}</span>`).join(' ');
  }
  const dejaVote = (etudiant) => (etudiant.postesVotes?.length
    ? ORDRE_POSTES.filter((p) => etudiant.postesVotes.includes(p)).map((p) => NOMS_COURTS[p]).join(', ')
    : '');

  async function charger() {
    const promotionId = Number(selectPromo.value);
    if (!promotionId) {
      zoneTableau.innerHTML = '<p class="texte-doux">Aucune promotion pour ce choix.</p>';
      return;
    }
    sessionStorage.setItem(MEMOIRE, String(promotionId));
    try {
      liste = await api(`/api/admin/promotions/${promotionId}/etudiants`);
      afficherMessage(zoneMessageListe, '');
    } catch (erreur) {
      afficherMessage(zoneMessageListe, erreur.message);
      return;
    }
    conteneur.querySelector('#titre-liste').textContent = liste.promotion.libelle;
    conteneur.querySelector('#resume-liste').textContent =
      `${liste.inscrits} étudiant${liste.inscrits > 1 ? 's' : ''} inscrit${liste.inscrits > 1 ? 's' : ''}`
      + (liste.horsListe ? ` dont ${liste.horsListe} hors liste` : '')
      + ` · ${liste.codesRemis} code${liste.codesRemis > 1 ? 's' : ''} remis · ${liste.votants} ${liste.votants > 1 ? 'ont' : 'a'} déjà voté`;
    // Le filtre « Hors liste seulement », et le total pour toute l'université (contrôle).
    const etiquette = conteneur.querySelector('.filtre-hors-liste');
    etiquette.hidden = liste.horsListe === 0;
    etiquette.querySelector('span').textContent = `Hors liste seulement (${liste.horsListe})`;
    if (liste.horsListe === 0) caseHorsListe.checked = false;
    const boutonAjouts = conteneur.querySelector('#retirer-ajouts');
    if (boutonAjouts) boutonAjouts.hidden = !liste.horsListe;
    conteneur.querySelector('#hors-liste-universite').textContent = !estDistributeur && liste.horsListeUniversite
      ? `Dans toute l’université : ${liste.horsListeUniversite} ajout${liste.horsListeUniversite > 1 ? 's' : ''} hors liste à contrôler.` : '';
    afficherTableau();
  }

  function afficherTableau() {
    const filtre = pourComparer(champFiltre.value);
    const visibles = liste.etudiants.filter((et) =>
      (!filtre || pourComparer(`${et.nomComplet} ${et.matricule ?? ''}`).includes(filtre))
      && (!caseHorsListe.checked || et.horsListe));
    if (liste.etudiants.length === 0) {
      zoneTableau.innerHTML = `<p class="texte-doux">Personne n’est encore inscrit dans cette promotion.</p>
        ${estDistributeur ? '<p class="petit texte-doux">La liste officielle est importée par l’appariteur.</p>' : ''}`;
      return;
    }
    if (visibles.length === 0) {
      zoneTableau.innerHTML = estDistributeur && filtre
        ? `<div class="aucun-resultat"><p><strong>Aucun « ${e(champFiltre.value.trim())} » dans la liste officielle de ${e(liste.promotion.libelle)}.</strong></p>
            <p class="texte-doux">Vérifiez l’orthographe, ou cherchez par matricule. S’il n’y est vraiment pas, et seulement avec une preuve :</p>
            <button class="bouton bouton-contour" type="button" data-action="hors-liste">Ajouter hors liste…</button></div>`
        : '<p class="texte-doux">Aucun nom ne correspond à la recherche.</p>';
      return;
    }
    zoneTableau.innerHTML = `
      <div class="tableau-conteneur"><table class="tableau-liste">
        <thead><tr>
          <th class="nombre">N°</th><th>Nom, postnom, prénom</th><th>Matricule</th><th>Code</th><th class="sans-impression">A voté</th>
          ${peutCorriger ? '<th class="sans-impression">Actions</th>' : ''}
          <th class="seulement-impression colonne-signature">Signature</th>
        </tr></thead>
        <tbody>${visibles.map((et) => `
          <tr${et.id === dernierInscrit ? ' class="ligne-nouvelle"' : ''}>
            <td class="nombre">${et.numero}</td>
            <td><strong>${e(et.nomComplet)}</strong>${et.horsListe
              ? ` <span class="pastille pastille-hors-liste sans-impression">Hors liste</span><span class="seulement-impression"> (hors liste)</span>
                 <br><span class="petit texte-doux sans-impression">Motif : ${e(et.motifHorsListe ?? '')}${et.inscritPar ? ` · ajouté par ${e(et.inscritPar)}` : ''}${et.inscritLe ? ` le ${e(formaterDateHeure(et.inscritLe))}` : ''}</span>`
              : et.inscritPar ? `<br><span class="petit texte-doux sans-impression">Inscrit par ${e(et.inscritPar)}</span>` : ''}</td>
            <td>${e(et.matricule ?? '—')}</td>
            <td>${et.codeRemisLe
              ? `Remis le ${e(formaterDateHeure(et.codeRemisLe))}${et.remplacements ? ` <span class="pastille">${et.remplacements} remplacement${et.remplacements > 1 ? 's' : ''}</span>` : ''}`
              : '<span class="texte-doux">Pas encore remis</span>'}</td>
            <td class="sans-impression">${pastillesVotes(et.postesVotes)}</td>
            ${peutCorriger ? `<td class="sans-impression"><div class="rangee-boutons">${!estDistributeur ? '' : et.codeRemisLe
              ? `<button class="bouton bouton-contour bouton-petit" data-action="remplacer" data-id="${et.id}" type="button">Remplacer (perdu)</button>`
              : `<button class="bouton bouton-accent bouton-petit" data-action="generer" data-id="${et.id}" type="button">Remettre le code</button>`}
              <button class="bouton bouton-contour bouton-petit" data-action="corriger" data-id="${et.id}" type="button">Corriger…</button></div></td>` : ''}
            <td class="seulement-impression colonne-signature"></td>
          </tr>`).join('')}</tbody>
      </table></div>`;
    const nouvelle = zoneTableau.querySelector('.ligne-nouvelle');
    if (nouvelle) nouvelle.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  champFiltre.addEventListener('input', () => { if (liste) afficherTableau(); });
  caseHorsListe.addEventListener('change', () => { if (liste) afficherTableau(); });

  conteneur.querySelector('#imprimer').addEventListener('click', () => {
    champFiltre.value = '';
    afficherTableau();
    conteneur.querySelector('#date-impression').textContent =
      `Imprimée le ${new Date().toLocaleString('fr-FR')} · ${liste.inscrits} inscrits · ${liste.codesRemis} codes remis. Les codes eux-mêmes ne figurent sur aucune liste.`;
    window.print();
  });

  // --- Affichage du code (une seule fois) ------------------------------------------

  async function montrerCode(nomComplet, code) {
    await montrer(`
      <h2>Code de ${e(nomComplet)}</h2>
      <p class="code-affiche">${e(code)}</p>
      <p>Montrez ou dictez ce code à l’étudiant, qui le recopie. <strong>Il ne sera plus jamais affiché</strong>, ni ici ni sur la liste imprimée.</p>`, 'Le code est remis');
  }

  // --- Ajout « hors liste » (distributeur) ------------------------------------------
  // Seulement pour un étudiant absent de la liste officielle, avec un motif obligatoire.
  // Il sera marqué « Hors liste » : visible des témoins, contrôlé par le superviseur.

  const MOTIFS = [
    'Inscrit en retard : attestation d’inscription montrée',
    'Oublié dans la liste du secrétariat',
  ];

  async function ajouterHorsListe() {
    const zoneMessage = conteneur.querySelector('#message-inscription');
    const promotion = liste?.promotion.libelle ?? '';
    const saisie = champFiltre.value.trim();
    const valeurs = await demanderFormulaire({
      titre: 'Ajouter un étudiant hors liste',
      texte: e(promotion),
      bouton: 'Ajouter et remettre le code',
      html: `
        <div class="grille-2">
          <div class="champ"><label for="hl-nom">Nom *</label><input id="hl-nom" type="text" maxlength="60" autocomplete="off" value="${/[0-9]/.test(saisie) ? '' : e(saisie)}"></div>
          <div class="champ"><label for="hl-postnom">Postnom</label><input id="hl-postnom" type="text" maxlength="60" autocomplete="off"></div>
          <div class="champ"><label for="hl-prenom">Prénom</label><input id="hl-prenom" type="text" maxlength="60" autocomplete="off"></div>
          <div class="champ"><label for="hl-matricule">Matricule (facultatif)</label><input id="hl-matricule" type="text" maxlength="40" autocomplete="off" value="${/[0-9]/.test(saisie) ? e(saisie) : ''}"></div>
        </div>
        <fieldset class="champ choix-motif"><legend>Motif (obligatoire)</legend>
          ${MOTIFS.map((m, i) => `<label><input type="radio" name="hl-motif" value="${i}"> ${e(m)}</label>`).join('')}
          <label><input type="radio" name="hl-motif" value="autre"> Autre :
            <input id="hl-motif-autre" type="text" maxlength="160" placeholder="précisez" autocomplete="off"></label>
        </fieldset>
        <div class="alerte-or">Il sera marqué <strong>« Hors liste »</strong> : visible par les témoins, sur la liste imprimée, et contrôlé par le superviseur.</div>`,
      preparer: (form) => {
        form.querySelector('#hl-motif-autre').addEventListener('focus', () => {
          form.querySelector('input[name="hl-motif"][value="autre"]').checked = true;
        });
      },
      lire: (form) => {
        const v = (id) => form.querySelector(id).value.trim();
        const identite = { nom: v('#hl-nom'), postnom: v('#hl-postnom'), prenom: v('#hl-prenom'), matricule: v('#hl-matricule') };
        if (identite.nom.length < 2) return 'Indiquez le nom de l’étudiant.';
        if (!identite.postnom && !identite.prenom) return 'Indiquez aussi le postnom ou le prénom.';
        const choix = form.querySelector('input[name="hl-motif"]:checked')?.value;
        if (choix === undefined) return 'Choisissez le motif : pourquoi n’est-il pas sur la liste officielle ?';
        const motif = choix === 'autre' ? v('#hl-motif-autre') : MOTIFS[Number(choix)];
        if (motif.length < 3) return 'Précisez le motif.';
        return { ...identite, motif };
      },
    });
    if (!valeurs) return;

    const adresse = `/api/admin/promotions/${Number(selectPromo.value)}/inscrire`;
    let reponse;
    try {
      reponse = await api(adresse, { methode: 'POST', corps: valeurs });
    } catch (erreur) {
      if (erreur.statut !== 409 || !/déjà inscrit/.test(erreur.message)) {
        afficherMessage(zoneMessage, erreur.message);
        return;
      }
      // Même nom déjà dans la liste : on demande confirmation.
      const autrePersonne = await confirmer({
        titre: 'Nom déjà dans la liste',
        texte: e(erreur.message),
        bouton: 'C’est une autre personne, ajouter',
        danger: true,
      });
      if (!autrePersonne) return;
      try {
        reponse = await api(adresse, { methode: 'POST', corps: { ...valeurs, confirmerHomonyme: true } });
      } catch (erreur2) {
        afficherMessage(zoneMessage, erreur2.message);
        return;
      }
    }
    await montrerCode(reponse.nomComplet, reponse.code);
    champFiltre.value = '';
    dernierInscrit = reponse.etudiantId;
    afficherMessage(zoneMessage, `${reponse.nomComplet} a été ajouté hors liste et a reçu son code.`, 'ok');
    await charger();
  }

  if (estDistributeur) {
    conteneur.addEventListener('click', (evenement) => {
      if (evenement.target.closest('[data-action="hors-liste"]')) ajouterHorsListe();
    });
  }

  // --- Les boutons de la liste ---------------------------------------------------

  // Retrait groupé des ajouts « hors liste » de la promotion affichée.
  conteneur.querySelector('#retirer-ajouts')?.addEventListener('click', async () => {
    const promotionId = Number(selectPromo.value);
    const motif = await demanderTexte({
      titre: 'Retirer les ajouts hors liste',
      texte: `Tous les étudiants ajoutés à la main dans ${liste.promotion.libelle} seront retirés, avec leurs codes. Ceux qui ont déjà voté restent. La liste officielle n’est pas touchée.`,
      etiquette: 'Motif (ex. « ajouts faits par erreur »)',
      bouton: 'Retirer les ajouts',
    });
    if (!motif) return;
    let r;
    try {
      r = await api(`/api/admin/promotions/${promotionId}/retirer-ajouts-manuels`, { methode: 'POST', corps: { motif } });
    } catch (erreur) {
      afficherMessage(zoneMessageListe, erreur.message);
      return;
    }
    await charger();
    const detail = r.gardes ? ` ${r.gardes} ${r.gardes > 1 ? 'ont' : 'a'} déjà voté et ${r.gardes > 1 ? 'restent' : 'reste'} dans la liste.` : '';
    afficherMessage(zoneMessageListe,
      r.retires ? `${r.retires} ajout${r.retires > 1 ? 's' : ''} hors liste retiré${r.retires > 1 ? 's' : ''}.${detail}` : `Aucun ajout à retirer.${detail}`,
      'ok');
  });

  zoneTableau.addEventListener('click', async (evenement) => {
    const bouton = evenement.target.closest('[data-action]');
    if (!bouton || bouton.dataset.action === 'hors-liste') return;
    const etudiant = liste.etudiants.find((et) => et.id === Number(bouton.dataset.id));
    if (bouton.dataset.action === 'corriger') {
      await corriger(etudiant);
      return;
    }
    const identite = `<strong>${e(etudiant.nomComplet)}</strong> (${e(liste.promotion.libelle)})`;
    let code;
    try {
      if (bouton.dataset.action === 'generer') {
        const ok = await confirmer({
          titre: 'Remettre le code',
          texte: `${identite} est-il bien présent ?`,
          bouton: 'Oui, créer son code',
        });
        if (!ok) return;
        ({ code } = await api(`/api/admin/etudiants/${etudiant.id}/code`, { methode: 'POST' }));
      } else {
        const motif = await demanderTexte({
          titre: 'Remplacer un code perdu',
          texte: `L’ancien code de ${identite} sera annulé et ne marchera plus.`
            + (dejaVote(etudiant)
              ? `<br><strong>Il a déjà voté pour : ${e(dejaVote(etudiant))}.</strong> Le nouveau code ne pourra pas revoter pour ces postes.`
              : ' Il n’a encore voté pour aucun poste.'),
          etiquette: 'Motif (ex. « code perdu »)',
          bouton: 'Annuler l’ancien et créer le nouveau',
        });
        if (!motif) return;
        ({ code } = await api(`/api/admin/etudiants/${etudiant.id}/remplacer-code`, { methode: 'POST', corps: { motif } }));
      }
    } catch (erreur) {
      afficherMessage(zoneMessageListe, erreur.message);
      return;
    }
    await montrerCode(etudiant.nomComplet, code);
    dernierInscrit = etudiant.id;
    await charger();
  });

  // --- Corriger la liste (distributeur et superviseur) ----------------------------

  // Envoie une correction ; si le serveur signale un homonyme, demande
  // confirmation et renvoie avec confirmerHomonyme.
  async function envoyerAvecHomonyme(adresse, methode, corps) {
    try {
      return await api(adresse, { methode, corps });
    } catch (erreur) {
      if (erreur.statut !== 409 || !/déjà inscrit/.test(erreur.message)) throw erreur;
      const autrePersonne = await confirmer({
        titre: 'Nom déjà dans la liste',
        texte: e(erreur.message),
        bouton: 'C’est une autre personne, continuer',
        danger: true,
      });
      if (!autrePersonne) return null;
      return api(adresse, { methode, corps: { ...corps, confirmerHomonyme: true } });
    }
  }

  async function corriger(etudiant) {
    const qui = `<strong>${e(etudiant.nomComplet)}</strong> · ${e(liste.promotion.libelle)}`;
    const choix = await choisir({
      titre: 'Corriger la liste',
      texte: qui,
      choix: [
        { valeur: 'nom', libelle: 'Corriger le nom ou le matricule', aide: 'Une faute de frappe à l’inscription.' },
        { valeur: 'promotion', libelle: 'Changer de promotion', aide: 'Inscrit dans la mauvaise promotion. Pas possible s’il a déjà voté.' },
        ...(etudiant.codeRemisLe ? [{ valeur: 'annuler', libelle: 'Annuler son code', aide: 'Le code ne marche plus. Le distributeur pourra en remettre un nouveau.', danger: true }] : []),
        { valeur: 'retirer', libelle: 'Retirer de la liste', aide: 'Inscrit par erreur. Pas possible s’il a déjà voté.', danger: true },
      ],
    });
    if (!choix) return;

    const adresse = `/api/admin/etudiants/${etudiant.id}`;
    let message = '';
    try {
      if (choix === 'nom') {
        const champ = (id, etiquette, valeur, max = 60) => `
          <div class="champ"><label for="${id}">${etiquette}</label>
          <input id="${id}" type="text" maxlength="${max}" autocomplete="off" value="${e(valeur ?? '')}"></div>`;
        const valeurs = await demanderFormulaire({
          titre: 'Corriger le nom',
          texte: qui,
          html: `<div class="grille-2">${champ('c-nom', 'Nom *', etudiant.nom)}${champ('c-postnom', 'Postnom', etudiant.postnom)}
            ${champ('c-prenom', 'Prénom', etudiant.prenom)}${champ('c-matricule', 'Matricule (facultatif)', etudiant.matricule, 40)}</div>`,
          lire: (f) => {
            const v = {
              nom: f.querySelector('#c-nom').value.trim(),
              postnom: f.querySelector('#c-postnom').value.trim(),
              prenom: f.querySelector('#c-prenom').value.trim(),
              matricule: f.querySelector('#c-matricule').value.trim(),
            };
            if (v.nom.length < 2) return 'Indiquez le nom de l’étudiant.';
            if (!v.postnom && !v.prenom) return 'Indiquez aussi le postnom ou le prénom.';
            return v;
          },
        });
        if (!valeurs) return;
        const r = await envoyerAvecHomonyme(adresse, 'PUT', valeurs);
        if (!r) return;
        message = `Nom corrigé : ${r.nomComplet}.`;
      }

      if (choix === 'promotion') {
        const valeurs = await demanderFormulaire({
          titre: 'Changer de promotion',
          texte: `${qui}<br><span class="petit">Son code actuel sera supprimé : le distributeur lui en remettra un nouveau pour sa nouvelle promotion.</span>`,
          html: `<div class="grille-3">
              <div class="champ"><label for="p-site">Site</label><select id="p-site"></select></div>
              <div class="champ"><label for="p-faculte">Faculté</label><select id="p-faculte"></select></div>
              <div class="champ"><label for="p-promo">Promotion</label><select id="p-promo"></select></div>
            </div>
            <div class="champ"><label for="p-motif">Motif</label><input id="p-motif" type="text" maxlength="200" placeholder="ex. inscrit en L1 au lieu de L2"></div>`,
          bouton: 'Changer de promotion',
          preparer: (f) => {
            const site = f.querySelector('#p-site');
            const faculte = f.querySelector('#p-faculte');
            const promo = f.querySelector('#p-promo');
            const remplirPromos = () => {
              const liste2 = structure.promotions.filter((p) => p.campusId === Number(site.value) && p.faculteId === Number(faculte.value));
              promo.innerHTML = options(liste2, (p) => p.niveau + (p.filiere ? ` · ${p.filiere}` : ''));
            };
            const remplirFacs = () => {
              const facs = structure.facultes.filter((fa) => structure.promotions.some((p) => p.campusId === Number(site.value) && p.faculteId === fa.id));
              faculte.innerHTML = options(facs, (fa) => fa.nom);
              remplirPromos();
            };
            site.innerHTML = options(structure.campus, (c) => c.nom);
            // On part de la promotion actuelle.
            const actuelle = structure.promotions.find((p) => p.id === liste.promotion.id);
            if (actuelle) site.value = actuelle.campusId;
            remplirFacs();
            if (actuelle) { faculte.value = actuelle.faculteId; remplirPromos(); }
            site.addEventListener('change', remplirFacs);
            faculte.addEventListener('change', remplirPromos);
          },
          lire: (f) => {
            const promotionId = Number(f.querySelector('#p-promo').value);
            const motif = f.querySelector('#p-motif').value.trim();
            if (!promotionId) return 'Choisissez la nouvelle promotion.';
            if (promotionId === liste.promotion.id) return 'Choisissez une autre promotion que l’actuelle.';
            if (motif.length < 3) return 'Indiquez le motif.';
            return { promotionId, motif };
          },
        });
        if (!valeurs) return;
        const r = await envoyerAvecHomonyme(`${adresse}/changer-promotion`, 'POST', valeurs);
        if (!r) return;
        message = `${etudiant.nomComplet} est maintenant en ${r.promotion}.${r.codeSupprime ? ' Son ancien code est supprimé : remettez-lui un nouveau code dans sa nouvelle promotion.' : ''}`;
      }

      if (choix === 'annuler' || choix === 'retirer') {
        const motif = await demanderTexte({
          titre: choix === 'annuler' ? 'Annuler le code' : 'Retirer de la liste',
          texte: choix === 'annuler'
            ? `Le code de ${qui} ne marchera plus, tout de suite. Ses votes déjà faits restent comptés. Le distributeur pourra lui remettre un nouveau code.`
            : `${qui} sera retiré de la liste, avec son code. Ce n’est possible que s’il n’a pas encore voté.`,
          etiquette: choix === 'annuler' ? 'Motif (ex. « code remis à la mauvaise personne »)' : 'Motif (ex. « inscrit deux fois »)',
          bouton: choix === 'annuler' ? 'Annuler le code' : 'Retirer de la liste',
        });
        if (!motif) return;
        await api(`${adresse}/${choix === 'annuler' ? 'annuler-code' : 'retirer'}`, { methode: 'POST', corps: { motif } });
        message = choix === 'annuler'
          ? `Le code de ${etudiant.nomComplet} est annulé.`
          : `${etudiant.nomComplet} est retiré de la liste.`;
      }
    } catch (erreur) {
      afficherMessage(zoneMessageListe, erreur.message);
      return;
    }
    if (choix === 'nom') dernierInscrit = etudiant.id;
    await charger();
    afficherMessage(zoneMessageListe, message, 'ok');
  }

  // Au démarrage : la dernière promotion choisie, sinon la première.
  const memoire = structure.promotions.find((p) => p.id === Number(sessionStorage.getItem(MEMOIRE)));
  if (memoire) {
    selectSite.value = memoire.campusId;
    remplirFacultes();
    selectFaculte.value = memoire.faculteId;
    remplirPromotions();
    selectPromo.value = memoire.id;
    await charger();
  } else {
    remplirFacultes();
  }
}
