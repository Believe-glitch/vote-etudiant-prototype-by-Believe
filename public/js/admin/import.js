// Onglet « Listes officielles » (appariteur) : importer la liste des étudiants
// envoyée par le secrétariat, en Excel (.xlsx) ou CSV.
//
// Étapes à l'écran :
//   1. déposer le fichier (ou télécharger le modèle Excel) ;
//   2. s'il manque le site, la faculté ou le niveau, les choisir pour tout le fichier ;
//   3. l'aperçu : ce qui changerait (nouveaux, corrections, changements de
//      promotion, absents), lignes ignorées. Rien n'est encore enregistré ;
//   4. « Importer » / « Appliquer les changements ».
// Le serveur refait toujours lui-même la comparaison au moment d'enregistrer.

import { api, e, afficherMessage, formaterDateHeure } from '../commun.js';
import { confirmer } from './dialogue.js';

const NOMS_CHAMPS = {
  nom: 'Nom', postnom: 'Postnom', prenom: 'Prénom', nomComplet: 'Nom complet', matricule: 'Matricule',
  niveau: 'Niveau', faculte: 'Faculté', filiere: 'Filière', site: 'Site',
};
const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;

export async function afficherImport(conteneur) {
  const structure = await api('/api/structure');
  const niveaux = [...new Set(structure.promotions.map((p) => p.niveau))].sort();

  conteneur.innerHTML = `
    <section class="carte carte-simple" id="etape-depot">
      <h2>Importer la liste officielle</h2>
      <p class="texte-doux">Déposez la liste des étudiants envoyée par le secrétariat. Rien n’est enregistré avant votre confirmation.</p>
      <div class="zone-depot" id="zone-depot">
        <strong>Glissez le fichier ici</strong>
        <p>Excel (.xlsx) ou CSV · une promotion ou toute la faculté</p>
        <div class="rangee-boutons rangee-centree">
          <label class="bouton" for="fichier-liste">Choisir un fichier</label>
          <input id="fichier-liste" class="invisible" type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
          <a class="bouton bouton-contour" href="/modeles/modele-liste-urkimevote.xlsx" download>Télécharger le modèle Excel</a>
        </div>
      </div>
      <div id="alerte-vote" class="alerte-or" hidden><strong>Un vote est ouvert : l’import est bloqué.</strong> La liste ne peut changer qu’entre deux votes.</div>
      <div id="message-import" role="status"></div>
    </section>
    <div id="etape-suite"></div>
    <section class="carte section">
      <h2>Imports précédents</h2>
      <div id="historique"><p class="texte-doux">Chargement…</p></div>
    </section>
    <section class="carte section">
      <h2>Listes à retirer</h2>
      <p class="texte-doux petit">Une liste erronée peut être retirée. Si des étudiants ont déjà voté, seuls les autres sont retirés.</p>
      <div id="listes"><p class="texte-doux">Chargement…</p></div>
    </section>`;

  const zoneSuite = conteneur.querySelector('#etape-suite');
  const zoneMessage = conteneur.querySelector('#message-import');
  const champFichier = conteneur.querySelector('#fichier-liste');
  const zoneDepot = conteneur.querySelector('#zone-depot');

  // Ce qui a été lu dans le fichier, gardé pendant les étapes suivantes.
  let lecture = null;          // { nomFichier, colonnes, manquants, lignes }
  let choix = {};
  let refus = [];
  let retirerAbsents = true;
  let creerStructure = false;  // créer les facultés et promotions qui manquent

  async function chargerListes() {
    const { listes } = await api('/api/admin/import/listes');
    const zone = conteneur.querySelector('#listes');
    zone.innerHTML = listes.length === 0
      ? '<p class="texte-doux">Aucune liste à retirer.</p>'
      : listes.map((l) => `
        <article class="carte">
          <p><strong>${e(l.fichier || 'Liste sans nom')}</strong> · ${e(formaterDateHeure(l.le))}</p>
          <p class="texte-doux petit">${l.etudiants} étudiant${l.etudiants > 1 ? 's' : ''}${l.ontVote > 0 ? ` · ${l.ontVote} ont déjà voté` : ' · aucun vote'}</p>
          <div class="rangee-boutons">
            <button class="bouton ${l.ontVote > 0 ? 'bouton-contour' : ''}" type="button" data-retirer="${l.id}" data-votants="${l.ontVote}">
              ${l.ontVote > 0 ? `Retirer les ${l.etudiants - l.ontVote} qui n’ont pas voté` : 'Supprimer la liste'}
            </button>
          </div>
        </article>`).join('');
    zone.querySelectorAll('[data-retirer]').forEach((bouton) => {
      bouton.onclick = () => retirerUneListe(Number(bouton.dataset.retirer), Number(bouton.dataset.votants) > 0);
    });
  }

  async function retirerUneListe(id, avecVotants) {
    const ok = await confirmer({
      titre: 'Retirer les étudiants de cette liste ?',
      texte: avecVotants
        ? 'Seuls les étudiants qui n’ont pas voté seront retirés. Ceux qui ont voté restent, à corriger un par un. Cette action est tracée dans le journal.'
        : 'Tous les étudiants de cette liste seront retirés, et leurs codes annulés. Cette action est tracée dans le journal.',
      bouton: 'Retirer',
    });
    if (!ok) return;
    try {
      const r = await api(`/api/admin/import/listes/${id}/retirer`, {
        methode: 'POST', corps: { seulementNonVotants: avecVotants },
      });
      afficherMessage(zoneMessage, `${r.retires} étudiant${r.retires > 1 ? 's' : ''} retiré${r.retires > 1 ? 's' : ''}. ${r.gardes} restent.`, 'ok');
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
    }
    await Promise.all([chargerListes(), chargerHistorique()]);
  }

  async function chargerHistorique() {
    const { voteOuvert, imports } = await api('/api/admin/import/historique');
    conteneur.querySelector('#alerte-vote').hidden = !voteOuvert;
    conteneur.querySelector('#historique').innerHTML = imports.length === 0
      ? '<p class="texte-doux">Aucun import pour l’instant.</p>'
      : `<div class="tableau-conteneur"><table class="tableau-liste">
          <thead><tr><th>Date</th><th>Fichier</th><th>Résultat</th><th>Par</th></tr></thead>
          <tbody>${imports.map((i) => `<tr>
            <td>${e(formaterDateHeure(i.le))}</td><td>${e(i.fichier)}</td>
            <td>${e(resumeImport(i))}</td><td>${e(i.par ?? '')}</td></tr>`).join('')}</tbody>
        </table></div>`;
  }

  async function lireLeFichier(fichier) {
    afficherMessage(zoneMessage, '');
    zoneSuite.innerHTML = '';
    if (!/\.(xlsx|csv)$/i.test(fichier.name)) {
      afficherMessage(zoneMessage, 'Ce type de fichier n’est pas accepté : envoyez un fichier Excel (.xlsx) ou CSV.');
      return;
    }
    if (fichier.size > 5 * 1024 * 1024) {
      afficherMessage(zoneMessage, 'Le fichier dépasse 5 Mo. Découpez-le par faculté.');
      return;
    }
    afficherMessage(zoneMessage, `Lecture de « ${fichier.name} »…`, 'info');
    try {
      const donnees = new Blob([await fichier.arrayBuffer()], { type: 'application/octet-stream' });
      const resultat = await api('/api/admin/import/lire', { methode: 'POST', corps: donnees });
      lecture = { nomFichier: fichier.name, ...resultat };
      choix = {};
      refus = [];
      retirerAbsents = true;
      creerStructure = false;
      afficherMessage(zoneMessage, '');
      if (lecture.manquants.length > 0) montrerChoix();
      else await montrerApercu();
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
    }
  }

  // --- Étape 2 : ce qui manque dans le fichier --------------------------------
  function montrerChoix() {
    const absentes = ['site', 'faculte', 'niveau'].filter((c) => lecture.manquants.includes(c));
    const options = (liste, texte, valeur) => liste.map((x) => `<option value="${valeur(x)}">${e(texte(x))}</option>`).join('');
    const champs = {
      site: `<div class="champ"><label for="choix-site-import">Site</label><select id="choix-site-import">${options(structure.campus, (c) => c.nom, (c) => c.id)}</select></div>`,
      faculte: `<div class="champ"><label for="choix-faculte-import">Faculté</label><select id="choix-faculte-import">${options(structure.facultes, (f) => f.nom, (f) => f.id)}</select></div>`,
      niveau: `<div class="champ"><label for="choix-niveau-import">Niveau</label><select id="choix-niveau-import">${options(niveaux, (n) => n, (n) => n)}</select></div>`,
    };
    zoneSuite.innerHTML = `
      <section class="carte carte-simple section">
        <div class="entete-carte"><h2>Pour quelle promotion est cette liste ?</h2><span class="etiquette-fichier">${e(lecture.nomFichier)}</span></div>
        <p class="petit">Colonnes trouvées : ${lecture.colonnes.map((c) => `<span class="pastille pastille-vote">${e(NOMS_CHAMPS[c] ?? c)}</span>`).join(' ')}</p>
        <p class="petit">À compléter : ${absentes.map((c) => `<span class="pastille pastille-ferme">${e(NOMS_CHAMPS[c])}</span>`).join(' ')}
          → choisissez-les ci-dessous. Ils s’appliquent aux étudiants dont la case est vide.</p>
        <div class="grille-3">${absentes.map((c) => champs[c]).join('')}</div>
        ${absentes.includes('site') ? '<div class="alerte-or"><strong>Vérifiez bien le site :</strong> L2 Informatique Lingwala et L2 Informatique N’djili sont deux listes différentes, avec des votes différents.</div>' : ''}
        <div class="rangee-boutons rangee-droite">
          <button class="bouton bouton-contour" type="button" data-action="annuler">Annuler</button>
          <button class="bouton" type="button" data-action="apercu">Voir l’aperçu (${pluriel(lecture.lignes.length, 'ligne', 'lignes')})</button>
        </div>
      </section>`;
    zoneSuite.querySelector('[data-action="annuler"]').onclick = recommencer;
    zoneSuite.querySelector('[data-action="apercu"]').onclick = async () => {
      const valeur = (id) => zoneSuite.querySelector(id)?.value;
      choix = {};
      if (absentes.includes('site')) choix.campusId = Number(valeur('#choix-site-import'));
      if (absentes.includes('faculte')) choix.faculteId = Number(valeur('#choix-faculte-import'));
      if (absentes.includes('niveau')) choix.niveau = valeur('#choix-niveau-import');
      await montrerApercu();
    };
  }

  function corps(extra = {}) {
    return { nomFichier: lecture.nomFichier, lignes: lecture.lignes, choix, refusRapprochements: refus, creerStructure, ...extra };
  }

  // --- Étape 3 : l'aperçu -------------------------------------------------------
  async function montrerApercu() {
    let a;
    try {
      a = await api('/api/admin/import/apercu', { methode: 'POST', corps: corps() });
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
      return;
    }
    const premierImport = a.promotions.every((p) => p.actuels === 0);
    const aAppliquer = a.nouveaux.total + a.corrections.total + a.changements.total + (retirerAbsents ? a.absents.exemples.filter((x) => !x.aVote).length : 0);
    const absentsRetirables = a.absents.exemples.filter((x) => !x.aVote).length;

    const suite = (liste) => (liste.total > liste.exemples.length ? `<li class="texte-doux">… et ${liste.total - liste.exemples.length} autres</li>` : '');
    const tableauPromotions = () => {
      let siteCourant = null;
      const lignes = a.promotions.map((p) => {
        const titre = p.site !== siteCourant
          ? `<tr class="ligne-site"><td colspan="3">${e(p.site)} · ${pluriel(a.promotions.filter((x) => x.site === p.site).reduce((s, x) => s + x.etudiants, 0), 'étudiant', 'étudiants')}</td></tr>`
          : '';
        siteCourant = p.site;
        return `${titre}<tr><td>${e(p.libelle.replace(/ · [^·]+$/, ''))}</td><td>${p.etudiants}</td><td>${p.actuels}</td></tr>`;
      }).join('');
      return `<div class="tableau-conteneur"><table class="tableau-liste">
        <thead><tr><th>Promotion</th><th>Dans le fichier</th><th>Actuellement</th></tr></thead><tbody>${lignes}</tbody></table></div>`;
    };

    const blocNouveaux = a.nouveaux.total === 0 ? '' : `
      <div class="bloc-diff diff-plus"><h3>${pluriel(a.nouveaux.total, 'nouvel étudiant', 'nouveaux étudiants')}</h3><ul>
        ${a.nouveaux.exemples.map((n) => `<li><strong>${e(n.nomComplet)}</strong> · ${e(n.promotion)}${n.matricule ? ` · ${e(n.matricule)}` : ''}</li>`).join('')}${suite(a.nouveaux)}</ul></div>`;

    const blocCorrections = a.corrections.total === 0 ? '' : `
      <div class="bloc-diff diff-modif"><h3>${pluriel(a.corrections.total, 'correction', 'corrections')}</h3><ul>
        ${a.corrections.exemples.map((k) => `<li>
          ${k.probable ? '<span class="pastille pastille-ferme">Correction probable</span> ' : ''}
          <span class="texte-barre">${e(k.avant)}</span> → <strong>${e(k.apres)}</strong>
          ${k.probable ? `<label class="petit case-inline"><input type="checkbox" data-probable="${e(k.probable)}" checked> C’est la même personne</label>` : ''}
        </li>`).join('')}${suite(a.corrections)}</ul></div>`;

    const blocChangements = a.changements.total === 0 ? '' : `
      <div class="bloc-diff diff-modif"><h3>${pluriel(a.changements.total, 'changement de promotion', 'changements de promotion')}</h3><ul>
        ${a.changements.exemples.map((k) => `<li><strong>${e(k.apres)}</strong> : <span class="texte-barre">${e(k.de)}</span> → <strong>${e(k.vers)}</strong>
          ${k.aUnCode ? '<span class="petit texte-doux">(son code sera supprimé ; le distributeur en remettra un nouveau)</span>' : ''}
          ${k.probable ? `<label class="petit case-inline"><input type="checkbox" data-probable="${e(k.probable)}" checked> C’est la même personne</label>` : ''}</li>`).join('')}${suite(a.changements)}</ul></div>`;

    const blocBloques = a.bloques.total === 0 ? '' : `
      <div class="alerte-or"><strong>${pluriel(a.bloques.total, 'étudiant reste', 'étudiants restent')} dans sa promotion</strong> (déjà voté) :
        ${a.bloques.exemples.map((k) => `${e(k.apres)} (${e(k.de)})`).join(', ')}</div>`;

    const blocAbsents = a.absents.total === 0 ? '' : `
      <div class="bloc-diff diff-retire"><h3>${pluriel(a.absents.total, 'étudiant n’est plus', 'étudiants ne sont plus')} dans la liste</h3>
        ${absentsRetirables > 0 ? `<label class="case-inline"><input type="checkbox" id="retirer-absents" ${retirerAbsents ? 'checked' : ''}>
          Retirer ${absentsRetirables > 1 ? 'ces étudiants' : 'cet étudiant'} de la liste des inscrits</label>` : ''}
        ${listeRepliable(a.absents, (x) => `<li><strong>${e(x.nomComplet)}</strong> · ${e(x.promotion)}${x.matricule ? ` · ${e(x.matricule)}` : ''}
          ${x.aVote ? ' <span class="pastille pastille-vote">A déjà voté</span> → <strong>gardé</strong> : il ne peut pas être retiré.'
            : `${x.aUnCode ? ' <span class="petit texte-doux">(a déjà un code, qui sera supprimé)</span>' : ''}`}</li>`)}</div>`;

    // Un fichier beaucoup plus court que la liste actuelle : peut-être une liste incomplète.
    const incompletes = a.promotions.filter((p) => p.actuels >= 4 && p.etudiants < p.actuels / 2);
    const blocIncomplet = incompletes.length === 0 ? '' : `
      <div class="alerte-or"><strong>Attention : ce fichier contient beaucoup moins d’étudiants que la liste actuelle</strong>
        (${incompletes.map((p) => `${e(p.libelle)} : ${p.etudiants} sur ${p.actuels}`).join(' · ')}).
        Est-ce bien la liste complète ? Sinon, décochez « Retirer » ci-dessous.</div>`;

    // Des lignes pour une faculté ou une promotion qui n'existe pas encore.
    const aCreer = a.aCreer ?? { facultes: [], promotions: [] };
    const lignesACreer = aCreer.promotions.reduce((total, p) => total + p.lignes, 0);
    const blocACreer = aCreer.promotions.length === 0 ? '' : `
      <div class="bloc-diff diff-plus bloc-a-creer"><h3>${pluriel(lignesACreer, 'ligne concerne', 'lignes concernent')} une promotion qui n’existe pas encore</h3><ul>
        ${aCreer.facultes.map((f) => `<li><strong>${e(f.nom)}</strong> <span class="sigle">${e(f.sigle)}</span> <span class="pastille pastille-nouveau">Nouvelle faculté</span></li>`).join('')}
        ${aCreer.promotions.map((p) => `<li>${e(p.libelle)} <span class="pastille pastille-nouveau">Nouvelle promotion</span> <span class="petit texte-doux">(${pluriel(p.lignes, 'étudiant', 'étudiants')})</span></li>`).join('')}
      </ul>
      <label class="case-inline"><input type="checkbox" id="creer-structure" ${creerStructure ? 'checked' : ''}>
        Créer ${aCreer.facultes.length + aCreer.promotions.length > 1 ? 'ces facultés et promotions' : 'cette promotion'} pendant l’import</label>
      <p class="petit texte-doux">Vérifiez l’orthographe : une faute dans le nom d’une faculté créerait une faculté en trop.
        ${aCreer.facultes.length ? 'Le sigle sert dans les codes (ex. L1' + e(aCreer.facultes[0].sigle) + '-LIN-…) ; vous pourrez le corriger dans l’onglet « Structure de l’université » tant qu’aucun code n’est remis.' : ''}</p>
      </div>`;

    const blocErreurs = a.erreurs.total === 0 ? '' : `
      <div class="message message-erreur"><strong>${pluriel(a.erreurs.total, 'ligne ignorée', 'lignes ignorées')} :</strong><br>
        ${a.erreurs.exemples.map((x) => `ligne ${x.numero} : ${e(x.raison)} (${e(x.nomComplet)})`).join(' · ')}${a.erreurs.total > a.erreurs.exemples.length ? ' …' : ''}</div>`;
    const blocDoublons = a.doublons.total === 0 ? '' : `
      <div class="alerte-or"><strong>${pluriel(a.doublons.total, 'doublon', 'doublons')} dans le fichier, une seule ligne gardée :</strong>
        ${a.doublons.exemples.map((d) => `ligne ${d.numero} = ligne ${d.premierNumero} (${e(d.raison)} : ${e(d.nomComplet)})`).join(' · ')}</div>`;

    const rien = aAppliquer === 0;
    zoneSuite.innerHTML = `
      <section class="carte carte-simple section" id="apercu-import">
        <div class="entete-carte"><h2>${premierImport ? 'Aperçu avant import' : 'Ce que change ce fichier'}</h2><span class="etiquette-fichier">${e(lecture.nomFichier)}</span></div>
        <p class="texte-doux">${premierImport ? 'Vérifiez avant de confirmer.' : 'Le site a comparé ce fichier avec la liste actuelle.'} Rien n’est encore enregistré.</p>
        <div class="tuiles">
          <div class="tuile tuile-ok"><b>${premierImport ? a.etudiantsLus : `+${a.nouveaux.total}`}</b><span>${premierImport ? 'étudiants prêts' : 'nouveaux'}</span></div>
          <div class="tuile tuile-bleu"><b>${premierImport ? a.promotions.length : a.corrections.total + a.changements.total}</b><span>${premierImport ? `promotion${a.promotions.length > 1 ? 's' : ''}` : `correction${a.corrections.total + a.changements.total > 1 ? 's' : ''}`}</span></div>
          <div class="tuile tuile-rouge"><b>${premierImport ? a.erreurs.total : a.absents.total}</b><span>${premierImport ? `ligne${a.erreurs.total > 1 ? 's' : ''} ignorée${a.erreurs.total > 1 ? 's' : ''}` : `absent${a.absents.total > 1 ? 's' : ''} du fichier`}</span></div>
          <div class="tuile tuile-gris"><b>${premierImport ? a.doublons.total : a.inchanges}</b><span>${premierImport ? `doublon${a.doublons.total > 1 ? 's' : ''}` : `inchangé${a.inchanges > 1 ? 's' : ''}`}</span></div>
        </div>
        ${tableauPromotions()}
        ${blocIncomplet}${blocACreer}${blocErreurs}${blocDoublons}
        ${premierImport ? '' : blocNouveaux}${blocCorrections}${blocChangements}${blocBloques}${blocAbsents}
        ${a.regularises ? `<p class="petit">${pluriel(a.regularises, 'étudiant ajouté hors liste est', 'étudiants ajoutés hors liste sont')} dans ce fichier : la mention « Hors liste » sera retirée.</p>` : ''}
        ${a.horsListeGardes ? `<p class="petit texte-doux">${pluriel(a.horsListeGardes, 'étudiant ajouté hors liste n’est', 'étudiants ajoutés hors liste ne sont')} pas dans ce fichier : ${a.horsListeGardes > 1 ? 'ils restent' : 'il reste'} inscrit${a.horsListeGardes > 1 ? 's' : ''}, avec la mention « Hors liste ».</p>` : ''}
        ${a.voteOuvert ? '<div class="alerte-or"><strong>Un vote est ouvert : l’import est bloqué</strong> jusqu’à sa fermeture.</div>' : ''}
        <div class="rangee-boutons rangee-droite">
          <button class="bouton bouton-contour" type="button" data-action="annuler">Annuler</button>
          <button class="bouton" type="button" data-action="appliquer" ${a.voteOuvert || rien ? 'disabled' : ''}>
            ${rien ? 'Rien à changer' : premierImport ? `Importer ${pluriel(a.nouveaux.total, 'étudiant', 'étudiants')}` : 'Appliquer les changements'}</button>
        </div>
      </section>`;

    zoneSuite.querySelector('[data-action="annuler"]').onclick = recommencer;
    zoneSuite.querySelector('#creer-structure')?.addEventListener('change', async (ev) => {
      creerStructure = ev.target.checked;
      await montrerApercu();
    });
    zoneSuite.querySelector('#retirer-absents')?.addEventListener('change', async (ev) => {
      retirerAbsents = ev.target.checked;
      await montrerApercu();
    });
    // Refuser une « correction probable » : la ligne devient un nouvel étudiant.
    for (const caseProbable of zoneSuite.querySelectorAll('[data-probable]')) {
      caseProbable.addEventListener('change', async () => {
        const cle = caseProbable.dataset.probable;
        refus = caseProbable.checked ? refus.filter((r) => r !== cle) : [...refus, cle];
        await montrerApercu();
      });
    }
    zoneSuite.querySelector('[data-action="appliquer"]').onclick = () => appliquer(a, premierImport);
    zoneSuite.querySelector('#apercu-import').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function appliquer(a, premierImport) {
    const retires = retirerAbsents ? a.absents.exemples.filter((x) => !x.aVote).length : 0;
    const creees = creerStructure && a.aCreer ? a.aCreer.promotions.length : 0;
    const ok = await confirmer({
      titre: premierImport ? 'Importer la liste ?' : 'Appliquer les changements ?',
      texte: [
        a.nouveaux.total ? pluriel(a.nouveaux.total, 'étudiant ajouté', 'étudiants ajoutés') : '',
        a.corrections.total ? pluriel(a.corrections.total, 'correction', 'corrections') : '',
        a.changements.total ? pluriel(a.changements.total, 'changement de promotion', 'changements de promotion') : '',
        retires ? pluriel(retires, 'étudiant retiré', 'étudiants retirés') : '',
        creees ? pluriel(creees, 'promotion créée', 'promotions créées') : '',
      ].filter(Boolean).join(' · ') + '. L’import sera noté au journal.',
      bouton: premierImport ? 'Importer' : 'Appliquer',
    });
    if (!ok) return;
    try {
      const r = await api('/api/admin/import/appliquer', { methode: 'POST', corps: corps({ retirerAbsents }) });
      recommencer();
      afficherMessage(zoneMessage, `Liste enregistrée : ${resumeImport(r)}.`, 'ok');
      await chargerHistorique();
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
    }
  }

  function recommencer() {
    lecture = null;
    zoneSuite.innerHTML = '';
    champFichier.value = '';
    afficherMessage(zoneMessage, '');
  }

  champFichier.addEventListener('change', () => {
    if (champFichier.files[0]) lireLeFichier(champFichier.files[0]);
  });
  zoneDepot.addEventListener('dragover', (ev) => { ev.preventDefault(); zoneDepot.classList.add('survol'); });
  zoneDepot.addEventListener('dragleave', () => zoneDepot.classList.remove('survol'));
  zoneDepot.addEventListener('drop', (ev) => {
    ev.preventDefault();
    zoneDepot.classList.remove('survol');
    const fichier = ev.dataTransfer.files[0];
    if (fichier) lireLeFichier(fichier);
  });

  await Promise.all([chargerHistorique(), chargerListes()]);
}

// Une liste longue : les 10 premiers, puis « Voir les N autres » (repliable).
function listeRepliable(liste, ligne) {
  const premiers = liste.exemples.slice(0, 10).map(ligne).join('');
  const autres = liste.exemples.slice(10).map(ligne).join('');
  const restePasMontre = liste.total - liste.exemples.length;
  const fin = restePasMontre > 0 ? `<li class="texte-doux">… et ${restePasMontre} autres</li>` : '';
  if (!autres) return `<ul>${premiers}${fin}</ul>`;
  return `<ul>${premiers}</ul><details class="details-liste"><summary>Voir les ${liste.total - 10} autres</summary><ul>${autres}${fin}</ul></details>`;
}

function resumeImport(i) {
  const morceaux = [];
  if (i.ajoutes) morceaux.push(pluriel(i.ajoutes, 'ajouté', 'ajoutés'));
  if (i.corriges) morceaux.push(pluriel(i.corriges, 'corrigé', 'corrigés'));
  if (i.changesDePromotion) morceaux.push(pluriel(i.changesDePromotion, 'changé de promotion', 'changés de promotion'));
  if (i.retires) morceaux.push(pluriel(i.retires, 'retiré', 'retirés'));
  if (i.gardes) morceaux.push(pluriel(i.gardes, 'gardé', 'gardés'));
  if (i.facultesCreees) morceaux.push(pluriel(i.facultesCreees, 'faculté créée', 'facultés créées'));
  if (i.promotionsCreees) morceaux.push(pluriel(i.promotionsCreees, 'promotion créée', 'promotions créées'));
  return morceaux.length ? morceaux.join(' · ') : 'aucun changement';
}
