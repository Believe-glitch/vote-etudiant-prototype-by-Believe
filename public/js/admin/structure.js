// Onglet « Structure de l'université » : sites, facultés et promotions.
// L'appariteur ajoute, corrige et supprime ; le superviseur et l'observateur
// consultent. Le serveur vérifie les règles (sigles figés une fois des codes
// créés, suppression d'une promotion vide seulement…).

import { api, e, afficherMessage } from '../commun.js';
import { confirmer, demanderFormulaire, choisir } from './dialogue.js';

const MEMOIRE = 'structure-site';
const NIVEAUX_COURANTS = ['G1', 'G2', 'G3', 'L1', 'L2', 'L3', 'L4', 'B1', 'B2', 'B3', 'M1', 'M2', 'D1'];

export async function afficherStructure(conteneur, moi) {
  const peutModifier = moi.role === 'appariteur';

  conteneur.innerHTML = `
    <section class="carte carte-simple">
      <h2>Structure de l’université</h2>
      <p class="texte-doux petit">Les sites, les facultés et leurs promotions. Chaque promotion a ses votes
        (CP, CPA, secrétaire), créés automatiquement.${peutModifier ? '' : ' Seul l’appariteur peut modifier cette structure.'}</p>
      <div id="structure-sites" class="rangee-pastilles section"></div>
    </section>
    <div id="message-structure"></div>
    <section class="carte section">
      <div id="structure-facultes"></div>
      ${peutModifier ? '<button id="ajouter-faculte" class="bouton bouton-contour bouton-large section" type="button">+ Ajouter une faculté</button>' : ''}
    </section>
    <datalist id="niveaux-courants">${NIVEAUX_COURANTS.map((n) => `<option value="${n}">`).join('')}</datalist>`;

  const zoneSites = conteneur.querySelector('#structure-sites');
  const zoneFacultes = conteneur.querySelector('#structure-facultes');
  const zoneMessage = conteneur.querySelector('#message-structure');

  let structure = null;
  let siteId = Number(sessionStorage.getItem(MEMOIRE)) || null;

  async function charger() {
    try {
      structure = await api('/api/admin/structure');
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
      return;
    }
    if (!structure.campus.some((c) => c.id === siteId)) siteId = structure.campus[0]?.id ?? null;
    afficher();
  }

  function afficher() {
    zoneSites.innerHTML = structure.campus.map((c) => `
      <button class="bouton-puce ${c.id === siteId ? 'bouton-puce-actif' : ''}" type="button" data-site="${c.id}"
        aria-pressed="${c.id === siteId}">${e(c.nom)} <span class="sigle">${e(c.sigle)}</span></button>`).join('')
      + (peutModifier ? `
        ${siteId ? '<button class="bouton-lien petit" type="button" data-action="modifier-site">Modifier ce site</button>' : ''}
        <button class="bouton-puce" type="button" data-action="ajouter-site">+ Site</button>` : '');

    const site = structure.campus.find((c) => c.id === siteId);
    if (!site) {
      zoneFacultes.innerHTML = '<p class="texte-doux">Aucun site. Commencez par ajouter un site.</p>';
      return;
    }
    const promotionsDuSite = structure.promotions.filter((p) => p.campusId === siteId);
    // D'abord les facultés présentes sur ce site, puis les autres (repliées).
    const presentes = structure.facultes.filter((f) => promotionsDuSite.some((p) => p.faculteId === f.id));
    const absentes = structure.facultes.filter((f) => !presentes.includes(f));

    const carteFaculte = (f) => {
      const promotions = promotionsDuSite.filter((p) => p.faculteId === f.id);
      return `
        <div class="faculte-structure">
          <div class="ligne-flex">
            <span class="candidat-nom">${e(f.nom)} <span class="sigle">${e(f.sigle)}</span></span>
            ${peutModifier ? `<button class="bouton-lien petit" type="button" data-action="modifier-faculte" data-faculte="${f.id}">Modifier</button>` : ''}
          </div>
          <div class="rangee-pastilles section-petite">
            ${promotions.map((p) => `
              <button class="puce-promotion" type="button" ${peutModifier ? `data-action="modifier-promotion" data-promotion="${p.id}"` : 'disabled'}>
                ${e(p.niveau)}${p.filiere ? ` · ${e(p.filiere)}` : ''} <span class="texte-doux">${p.etudiants}</span>
              </button>`).join('')}
            ${promotions.length === 0 ? '<span class="texte-doux petit">Aucune promotion sur ce site.</span>' : ''}
            ${peutModifier ? `<button class="puce-promotion puce-ajout" type="button" data-action="ajouter-promotion" data-faculte="${f.id}">+ Promotion</button>` : ''}
          </div>
        </div>`;
    };

    zoneFacultes.innerHTML = `
      <h2>Facultés à ${e(site.nom)}</h2>
      <p class="texte-doux petit">Le chiffre à côté de chaque promotion est son nombre d’étudiants inscrits.</p>
      ${presentes.length === 0 ? '<p class="texte-doux">Aucune promotion sur ce site pour l’instant.</p>' : presentes.map(carteFaculte).join('')}
      ${absentes.length === 0 ? '' : `
        <details class="details-liste section">
          <summary>${absentes.length} autre${absentes.length > 1 ? 's' : ''} facult${absentes.length > 1 ? 'és' : 'é'}, sans promotion à ${e(site.nom)}</summary>
          ${absentes.map(carteFaculte).join('')}
        </details>`}`;
  }

  // --- Actions -------------------------------------------------------------------

  async function agir(appel, reussite) {
    try {
      await appel();
      afficherMessage(zoneMessage, reussite, 'ok');
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
    }
    await charger();
  }

  const lireTexte = (form, id) => form.querySelector(id).value.trim();

  async function formulaireSite(site) {
    return demanderFormulaire({
      titre: site ? `Modifier ${site.nom}` : 'Ajouter un site',
      texte: 'Le sigle (2 à 5 lettres) apparaît dans les codes, ex. L2INF-<strong>LIN</strong>-…',
      bouton: site ? 'Enregistrer' : 'Ajouter le site',
      html: `
        <div class="grille-2">
          <div class="champ"><label for="st-nom">Nom du site</label><input id="st-nom" type="text" maxlength="80" value="${e(site?.nom ?? '')}" placeholder="Kintambo" autocomplete="off"></div>
          <div class="champ"><label for="st-sigle">Sigle</label><input id="st-sigle" type="text" maxlength="5" value="${e(site?.sigle ?? '')}" placeholder="KIN" autocomplete="off" ${site?.aDesCodes ? 'readonly' : ''}></div>
        </div>
        ${site?.aDesCodes ? '<p class="petit texte-doux">Des codes contiennent déjà ce sigle : seul le nom peut changer.</p>' : ''}`,
      lire: (form) => {
        const nom = lireTexte(form, '#st-nom');
        const sigle = lireTexte(form, '#st-sigle').toUpperCase();
        if (nom.length < 2) return 'Indiquez le nom du site.';
        if (!/^[A-Z]{2,5}$/.test(sigle)) return 'Le sigle fait de 2 à 5 lettres, sans accent ni chiffre.';
        return { nom, sigle };
      },
    });
  }

  async function formulaireFaculte(faculte) {
    return demanderFormulaire({
      titre: faculte ? `Modifier ${faculte.nom}` : 'Ajouter une faculté',
      texte: 'Le sigle (3 lettres) apparaît dans les codes, ex. L2<strong>INF</strong>-LIN-…',
      bouton: faculte ? 'Enregistrer' : 'Ajouter la faculté',
      html: `
        <div class="grille-2">
          <div class="champ"><label for="fa-nom">Nom de la faculté</label><input id="fa-nom" type="text" maxlength="80" value="${e(faculte?.nom ?? '')}" placeholder="Sciences économiques" autocomplete="off"></div>
          <div class="champ"><label for="fa-sigle">Sigle</label><input id="fa-sigle" type="text" maxlength="3" value="${e(faculte?.sigle ?? '')}" placeholder="ECO" autocomplete="off" ${faculte?.aDesCodes ? 'readonly' : ''}></div>
        </div>
        ${faculte?.aDesCodes ? '<p class="petit texte-doux">Des codes contiennent déjà ce sigle : seul le nom peut changer.</p>' : ''}`,
      preparer: (form) => {
        if (faculte) return;
        // Le sigle est proposé d'après le nom, tant que l'appariteur ne l'a pas tapé lui-même.
        const champSigle = form.querySelector('#fa-sigle');
        let tapeALaMain = false;
        champSigle.addEventListener('input', () => { tapeALaMain = true; });
        let attente = null;
        form.querySelector('#fa-nom').addEventListener('input', (ev) => {
          clearTimeout(attente);
          attente = setTimeout(async () => {
            if (tapeALaMain || ev.target.value.trim().length < 3) return;
            try {
              const { sigle } = await api(`/api/admin/structure/sigle?nom=${encodeURIComponent(ev.target.value.trim())}`);
              if (!tapeALaMain && sigle) champSigle.value = sigle;
            } catch { /* le sigle reste à taper */ }
          }, 300);
        });
      },
      lire: (form) => {
        const nom = lireTexte(form, '#fa-nom');
        const sigle = lireTexte(form, '#fa-sigle').toUpperCase();
        if (nom.length < 2) return 'Indiquez le nom de la faculté.';
        if (!/^[A-Z]{3}$/.test(sigle)) return 'Le sigle fait exactement 3 lettres, sans accent (ex. ECO).';
        return { nom, sigle };
      },
    });
  }

  async function formulairePromotion({ faculte, site, promotion }) {
    return demanderFormulaire({
      titre: promotion ? 'Modifier la promotion' : 'Nouvelle promotion',
      texte: `${e(faculte.nom)} · ${e(site.nom)}`,
      bouton: promotion ? 'Enregistrer' : 'Ajouter la promotion',
      html: `
        <div class="grille-2">
          <div class="champ"><label for="pr-niveau">Niveau</label>
            <input id="pr-niveau" type="text" maxlength="2" list="niveaux-courants" value="${e(promotion?.niveau ?? '')}" placeholder="L1" autocomplete="off" ${promotion?.aDesCodes ? 'readonly' : ''}></div>
          <div class="champ"><label for="pr-filiere">Filière (facultatif)</label>
            <input id="pr-filiere" type="text" maxlength="80" value="${e(promotion?.filiere ?? '')}" placeholder="Génie logiciel" autocomplete="off"></div>
        </div>
        <p class="petit texte-doux">${promotion?.aDesCodes
          ? 'Des codes contiennent déjà ce niveau : seule la filière peut changer.'
          : 'Le niveau : une lettre et un chiffre (G1, L2, M1…). La filière sert quand une même année a plusieurs parcours.'}
          ${promotion ? '' : ' Ses votes CP, CPA et secrétaire sont créés tout seuls.'}</p>`,
      lire: (form) => {
        const niveau = lireTexte(form, '#pr-niveau').toUpperCase().replace(/\s+/g, '');
        const filiere = lireTexte(form, '#pr-filiere');
        if (!/^[A-Z][0-9]$/.test(niveau)) return 'Le niveau s’écrit avec une lettre et un chiffre (ex. L1, G2, M1).';
        return { niveau, filiere };
      },
    });
  }

  zoneSites.addEventListener('click', async (evenement) => {
    const bouton = evenement.target.closest('button');
    if (!bouton) return;
    if (bouton.dataset.site) {
      siteId = Number(bouton.dataset.site);
      sessionStorage.setItem(MEMOIRE, String(siteId));
      afficherMessage(zoneMessage, '');
      afficher();
      return;
    }
    if (bouton.dataset.action === 'ajouter-site') {
      const valeurs = await formulaireSite(null);
      if (valeurs) {
        await agir(async () => {
          const r = await api('/api/admin/structure/sites', { methode: 'POST', corps: valeurs });
          siteId = r.id;
          sessionStorage.setItem(MEMOIRE, String(siteId));
        }, `Site « ${valeurs.nom} » ajouté.`);
      }
    }
    if (bouton.dataset.action === 'modifier-site') {
      const site = structure.campus.find((c) => c.id === siteId);
      const valeurs = await formulaireSite(site);
      if (valeurs) await agir(() => api(`/api/admin/structure/sites/${site.id}`, { methode: 'PUT', corps: valeurs }), 'Site enregistré.');
    }
  });

  conteneur.querySelector('#ajouter-faculte')?.addEventListener('click', async () => {
    const valeurs = await formulaireFaculte(null);
    if (!valeurs) return;
    await agir(() => api('/api/admin/structure/facultes', { methode: 'POST', corps: valeurs }),
      `Faculté « ${valeurs.nom} » ajoutée. Ajoutez-lui maintenant ses promotions.`);
  });

  zoneFacultes.addEventListener('click', async (evenement) => {
    const bouton = evenement.target.closest('button[data-action]');
    if (!bouton) return;
    const site = structure.campus.find((c) => c.id === siteId);

    if (bouton.dataset.action === 'modifier-faculte') {
      const faculte = structure.facultes.find((f) => f.id === Number(bouton.dataset.faculte));
      const action = faculte.promotions === 0
        ? await choisir({
          titre: faculte.nom,
          choix: [
            { valeur: 'modifier', libelle: 'Modifier le nom ou le sigle' },
            { valeur: 'supprimer', libelle: 'Supprimer cette faculté', aide: 'Elle n’a aucune promotion.', danger: true },
          ],
        })
        : 'modifier';
      if (action === 'supprimer') {
        const ok = await confirmer({ titre: `Supprimer ${faculte.nom} ?`, texte: 'Elle disparaîtra de la structure.', bouton: 'Supprimer', danger: true });
        if (ok) await agir(() => api(`/api/admin/structure/facultes/${faculte.id}`, { methode: 'DELETE' }), 'Faculté supprimée.');
      } else if (action === 'modifier') {
        const valeurs = await formulaireFaculte(faculte);
        if (valeurs) await agir(() => api(`/api/admin/structure/facultes/${faculte.id}`, { methode: 'PUT', corps: valeurs }), 'Faculté enregistrée.');
      }
    }

    if (bouton.dataset.action === 'ajouter-promotion') {
      const faculte = structure.facultes.find((f) => f.id === Number(bouton.dataset.faculte));
      const valeurs = await formulairePromotion({ faculte, site });
      if (valeurs) {
        await agir(() => api('/api/admin/structure/promotions', {
          methode: 'POST', corps: { campusId: site.id, faculteId: faculte.id, ...valeurs },
        }), `Promotion ${valeurs.niveau}${valeurs.filiere ? ` ${valeurs.filiere}` : ''} ajoutée, avec ses votes.`);
      }
    }

    if (bouton.dataset.action === 'modifier-promotion') {
      const promotion = structure.promotions.find((p) => p.id === Number(bouton.dataset.promotion));
      const faculte = structure.facultes.find((f) => f.id === promotion.faculteId);
      const nom = `${promotion.niveau}${promotion.filiere ? ` ${promotion.filiere}` : ''}`;
      const action = promotion.supprimable
        ? await choisir({
          titre: `${nom} · ${faculte.nom}`,
          choix: [
            { valeur: 'modifier', libelle: 'Modifier le niveau ou la filière' },
            { valeur: 'supprimer', libelle: 'Supprimer cette promotion', aide: 'Elle n’a ni étudiant, ni candidat, ni vote.', danger: true },
          ],
        })
        : 'modifier';
      if (action === 'supprimer') {
        const ok = await confirmer({ titre: `Supprimer ${nom} ?`, texte: 'La promotion et ses votes (vides) disparaîtront.', bouton: 'Supprimer', danger: true });
        if (ok) await agir(() => api(`/api/admin/structure/promotions/${promotion.id}`, { methode: 'DELETE' }), 'Promotion supprimée.');
      } else if (action === 'modifier') {
        const valeurs = await formulairePromotion({ faculte, site, promotion });
        if (valeurs) await agir(() => api(`/api/admin/structure/promotions/${promotion.id}`, { methode: 'PUT', corps: valeurs }), 'Promotion enregistrée.');
      }
    }
  });

  await charger();
}
