// Onglet « Coupons » (distributeur) : remettre les codes de toute une promotion
// d'un coup, sur des coupons imprimés distribués dans l'auditoire.
//
//   1. « Préparer les coupons » : les codes sont créés et affichés UNE seule
//      fois, pour l'impression (coupons à découper + liste de signature) ;
//   2. dans l'auditoire : carte d'étudiant vérifiée, coupon remis, signature ;
//   3. « Clôturer la distribution » : les coupons non remis sont annulés.
//
// L'impression utilise une zone à part (#zone-impression) : seule cette zone
// sort sur le papier.

import { api, e, afficherMessage, formaterDateHeure } from '../commun.js';
import { confirmer } from './dialogue.js';
import { brancherFiltrePromotion } from '../filtres.js';

const PAR_PAGE = 8;
const LOGO = '/images/logo-urkimevote-fond-clair.png';
const ECUSSON = '/images/ecusson-urkim-144.webp';
const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;
const deuxChiffres = (n, total) => String(n).padStart(Math.max(2, String(total).length), '0');

export async function afficherCoupons(conteneur) {
  const structure = await api('/api/structure');
  conteneur.innerHTML = `
    <section class="carte carte-simple">
      <h2>Coupons de code</h2>
      <p class="texte-doux">Pour chaque promotion : préparer les coupons, les imprimer, les remettre dans l’auditoire
        contre signature, puis clôturer la distribution. Un étudiant absent recevra plus tard son code au bureau
        (onglet « Inscription et codes »).</p>
      <div class="grille-3">
        <div class="champ"><label for="coupons-site">Site</label><select id="coupons-site"></select></div>
        <div class="champ"><label for="coupons-faculte">Faculté</label><select id="coupons-faculte"></select></div>
        <div class="champ"><label for="coupons-promotion">Promotion</label><select id="coupons-promotion"></select></div>
      </div>
      <div id="message-coupons"></div>
      <div id="liste-coupons"><p class="texte-doux">Chargement…</p></div>
    </section>
    <div id="suite-coupons"></div>`;

  const zoneListe = conteneur.querySelector('#liste-coupons');
  const zoneSuite = conteneur.querySelector('#suite-coupons');
  const zoneMessage = conteneur.querySelector('#message-coupons');
  let etat = [];
  let codesEnMemoire = false;

  const filtre = brancherFiltrePromotion({
    site: conteneur.querySelector('#coupons-site'),
    faculte: conteneur.querySelector('#coupons-faculte'),
    promotion: conteneur.querySelector('#coupons-promotion'),
  }, structure, () => dessinerListe());

  // Les codes ne s'affichent qu'une fois : on prévient avant de quitter la page.
  const prevenir = (ev) => { if (codesEnMemoire) { ev.preventDefault(); ev.returnValue = ''; } };
  window.addEventListener('beforeunload', prevenir);

  async function charger() {
    etat = await api('/api/admin/coupons');
    dessinerListe();
  }

  function dessinerListe() {
    const visibles = etat.filter((p) => filtre.correspond(p.promotionId));
    if (visibles.length === 0) {
      zoneListe.innerHTML = '<p class="texte-doux">Aucune promotion pour ce choix.</p>';
      return;
    }
    zoneListe.innerHTML = visibles.map((p) => {
      let pastille = '';
      let details = `${pluriel(p.inscrits, 'inscrit', 'inscrits')}`;
      let boutons = '';
      if (p.enCours) {
        pastille = '<span class="pastille pastille-devoile">En distribution</span>';
        details += ` · ${pluriel(p.enCours.coupons, 'coupon imprimé', 'coupons imprimés')} le ${e(formaterDateHeure(p.enCours.creeLe))}`;
        boutons = `
          <button class="bouton bouton-contour bouton-petit" type="button" data-action="signature" data-lot="${p.enCours.lotId}">Liste de signature</button>
          <button class="bouton bouton-petit" type="button" data-action="cloturer" data-lot="${p.enCours.lotId}">Clôturer la distribution</button>
          <button class="bouton bouton-contour bouton-petit" type="button" data-action="refaire" data-promotion="${p.promotionId}">Refaire les coupons</button>`;
      } else if (p.sansCode > 0) {
        details += ` · ${pluriel(p.sansCode, 'sans code', 'sans code')}`;
        boutons = `<button class="bouton bouton-petit" type="button" data-action="preparer" data-promotion="${p.promotionId}">Préparer ${p.sansCode > 1 ? `les ${p.sansCode} coupons` : 'le coupon'}</button>`;
      } else {
        details += ' · tous ont un code';
      }
      if (p.dernierLot && !p.enCours) {
        pastille = '<span class="pastille pastille-vote">Clôturé</span>';
        details += ` · dernière distribution : ${p.dernierLot.coupons - p.dernierLot.nonRemis} remis, ${p.dernierLot.nonRemis} non remis (annulés)`;
      }
      if (p.enCours && p.sansCode > 0) {
        details += ` · ${pluriel(p.sansCode, 'étudiant ajouté', 'étudiants ajoutés')} après l’impression : remettez-leur leur code au bureau`;
      }
      return `<div class="ligne-promotion">
        <div><div class="ligne-promotion-titre">${e(p.libelle)} ${pastille}</div><div class="petit texte-doux">${details}</div></div>
        <div class="rangee-boutons">${boutons}</div></div>`;
    }).join('');
  }

  zoneListe.addEventListener('click', async (ev) => {
    const bouton = ev.target.closest('[data-action]');
    if (!bouton || codesEnMemoire) {
      if (bouton && codesEnMemoire) afficherMessage(zoneMessage, 'Terminez d’abord l’impression des coupons en cours (bouton « J’ai imprimé »).');
      return;
    }
    afficherMessage(zoneMessage, '');
    const { action } = bouton.dataset;
    try {
      if (action === 'preparer') await preparer(Number(bouton.dataset.promotion), false);
      if (action === 'refaire') await preparer(Number(bouton.dataset.promotion), true);
      if (action === 'signature') await imprimerSignatureDuLot(Number(bouton.dataset.lot));
      if (action === 'cloturer') await montrerCloture(Number(bouton.dataset.lot));
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
    }
  });

  // --- 1. Préparer (ou refaire) les coupons -----------------------------------------
  async function preparer(promotionId, refaire) {
    const p = etat.find((x) => x.promotionId === promotionId);
    const ok = await confirmer(refaire ? {
      titre: 'Refaire les coupons ?',
      texte: `À utiliser seulement si l’impression a raté et qu’<strong>aucun coupon n’a été remis</strong>.
        Les ${p.enCours.coupons} codes déjà imprimés pour ${e(p.libelle)} seront annulés (sauf un code qui a déjà voté),
        et de nouveaux coupons seront créés.`,
      bouton: 'Refaire les coupons', danger: true,
    } : {
      titre: `Préparer les coupons de ${e(p.libelle)} ?`,
      texte: `${pluriel(p.sansCode, 'code sera créé', 'codes seront créés')}. <strong>Ils ne s’afficheront qu’une seule fois</strong> :
        imprimez les coupons tout de suite, avant de quitter cette page.`,
      bouton: 'Préparer',
    });
    if (!ok) return;
    const lot = await api(`/api/admin/promotions/${promotionId}/coupons`, { methode: 'POST', corps: { refaire } });
    codesEnMemoire = true;
    montrerCouponsPrets(lot);
  }

  function montrerCouponsPrets(lot) {
    zoneSuite.innerHTML = `
      <section class="carte carte-simple section" id="coupons-prets">
        <div class="entete-carte"><h2>${pluriel(lot.coupons.length, 'coupon prêt', 'coupons prêts')} · ${e(lot.promotion)}</h2></div>
        <div class="alerte-or"><strong>Les codes ne s’affichent qu’une fois.</strong> Imprimez les coupons maintenant.
          Si l’impression rate après avoir quitté cette page, utilisez « Refaire les coupons ».</div>
        ${lot.dejaAvecCode ? `<p class="petit texte-doux">${pluriel(lot.dejaAvecCode, 'étudiant avait', 'étudiants avaient')} déjà un code : pas de coupon pour ${lot.dejaAvecCode > 1 ? 'eux' : 'lui'}.</p>` : ''}
        ${lot.anciensAnnules ? `<p class="petit texte-doux">${pluriel(lot.anciensAnnules, 'ancien code annulé', 'anciens codes annulés')}.</p>` : ''}
        <div class="rangee-boutons">
          <button class="bouton" type="button" data-action="imprimer-coupons">Imprimer les coupons (${Math.ceil(lot.coupons.length / PAR_PAGE)} page${lot.coupons.length > PAR_PAGE ? 's' : ''})</button>
          <button class="bouton bouton-contour" type="button" data-action="imprimer-signature">Imprimer la liste de signature</button>
          <button class="bouton bouton-contour" type="button" data-action="termine">J’ai imprimé</button>
        </div>
        <p class="petit texte-doux">Aperçu de la première page :</p>
        <div class="apercu-coupons">${pageCoupons(lot, lot.coupons.slice(0, PAR_PAGE))}</div>
      </section>`;
    zoneSuite.querySelector('[data-action="imprimer-coupons"]').onclick = () => imprimer(feuillesCoupons(lot));
    zoneSuite.querySelector('[data-action="imprimer-signature"]').onclick = () => imprimer(feuilleSignature(lot.promotion, lot.coupons));
    zoneSuite.querySelector('[data-action="termine"]').onclick = async () => {
      const ok = await confirmer({
        titre: 'Les coupons sont-ils bien imprimés ?',
        texte: 'Après ça, les codes ne pourront plus être affichés.',
        bouton: 'Oui, c’est imprimé',
      });
      if (!ok) return;
      codesEnMemoire = false;
      zoneSuite.innerHTML = '';
      afficherMessage(zoneMessage, `Coupons de ${lot.promotion} imprimés. Après la distribution, cliquez sur « Clôturer la distribution ».`, 'ok');
      await charger();
    };
    zoneSuite.querySelector('#coupons-prets').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function imprimerSignatureDuLot(lotId) {
    const lot = await api(`/api/admin/coupons/${lotId}`);
    imprimer(feuilleSignature(lot.promotion, lot.coupons));
  }

  // --- 3. Clôturer la distribution ----------------------------------------------------
  async function montrerCloture(lotId) {
    const lot = await api(`/api/admin/coupons/${lotId}`);
    zoneSuite.innerHTML = `
      <section class="carte carte-simple section" id="cloture-coupons">
        <h2>Clôturer la distribution · ${e(lot.promotion)}</h2>
        <p class="texte-doux">Avec la liste de signature sous les yeux, cochez les coupons <strong>non remis</strong>
          (pas de signature). Leurs codes seront annulés.</p>
        <div class="tableau-conteneur"><table class="tableau-liste tableau-cloture">
          <thead><tr><th>Non remis</th><th>N°</th><th>Étudiant</th><th>Matricule</th><th>Coupon</th></tr></thead>
          <tbody>${lot.coupons.map((c) => `
            <tr data-ligne="${c.etudiantId}">
              <td><input type="checkbox" aria-label="Coupon de ${e(c.nomComplet)} non remis" data-etudiant="${c.etudiantId}" ${c.aVote || !c.actif ? 'disabled' : ''}></td>
              <td>${deuxChiffres(c.rang, lot.total)}</td><td>${e(c.nomComplet)}${c.horsListe ? ' <span class="pastille pastille-hors-liste">Hors liste</span>' : ''}</td><td>${e(c.matricule ?? '')}</td>
              <td data-etat>${c.aVote ? '<span class="pastille pastille-vote">A voté</span>' : c.actif ? 'Remis' : 'Code annulé'}</td>
            </tr>`).join('')}</tbody></table></div>
        <div class="tuiles tuiles-deux">
          <div class="tuile tuile-ok"><b id="compte-remis">0</b><span>coupons remis</span></div>
          <div class="tuile tuile-rouge"><b id="compte-non-remis">0</b><span>non remis → annulés</span></div>
        </div>
        <p class="petit texte-doux">Un étudiant absent aujourd’hui pourra recevoir un nouveau code au bureau, plus tard.</p>
        <div class="rangee-boutons rangee-droite">
          <button class="bouton bouton-contour" type="button" data-action="annuler">Annuler</button>
          <button class="bouton" type="button" data-action="cloturer"></button>
        </div>
      </section>`;
    const cases = [...zoneSuite.querySelectorAll('[data-etudiant]')];
    const bouton = zoneSuite.querySelector('[data-action="cloturer"]');
    const actifs = lot.coupons.filter((c) => c.actif).length;
    function compter() {
      const nonRemis = cases.filter((c) => c.checked);
      for (const c of cases) {
        const ligne = c.closest('tr');
        ligne.classList.toggle('ligne-non-remise', c.checked);
        if (!c.disabled) ligne.querySelector('[data-etat]').textContent = c.checked ? 'Non remis' : 'Remis';
      }
      zoneSuite.querySelector('#compte-remis').textContent = String(actifs - nonRemis.length);
      zoneSuite.querySelector('#compte-non-remis').textContent = String(nonRemis.length);
      bouton.textContent = nonRemis.length ? `Clôturer : annuler ${pluriel(nonRemis.length, 'coupon', 'coupons')}` : 'Clôturer : tous les coupons sont remis';
    }
    cases.forEach((c) => c.addEventListener('change', compter));
    compter();
    zoneSuite.querySelector('[data-action="annuler"]').onclick = () => { zoneSuite.innerHTML = ''; };
    bouton.onclick = async () => {
      const nonRemis = cases.filter((c) => c.checked).map((c) => Number(c.dataset.etudiant));
      const ok = await confirmer({
        titre: 'Clôturer la distribution ?',
        texte: nonRemis.length
          ? `${pluriel(nonRemis.length, 'code sera annulé', 'codes seront annulés')}. Cette action est notée au journal.`
          : 'Tous les coupons ont été remis. Cette action est notée au journal.',
        bouton: 'Clôturer',
      });
      if (!ok) return;
      try {
        const r = await api(`/api/admin/coupons/${lotId}/cloturer`, { methode: 'POST', corps: { nonRemis } });
        zoneSuite.innerHTML = '';
        afficherMessage(zoneMessage, `Distribution clôturée (${r.promotion}) : ${pluriel(r.remis, 'coupon remis', 'coupons remis')}, ${pluriel(r.nonRemis, 'non remis annulé', 'non remis annulés')}.`, 'ok');
        await charger();
      } catch (erreur) {
        afficherMessage(zoneMessage, erreur.message);
      }
    };
    zoneSuite.querySelector('#cloture-coupons').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  await charger();
  // Quand on change d'onglet : plus d'avertissement de départ.
  return () => window.removeEventListener('beforeunload', prevenir);
}

// --- Les feuilles imprimées ---------------------------------------------------------

function pageCoupons(lot, coupons) {
  const site = lot.adresseSite.replace(/^https?:\/\//, '');
  return `<div class="page-coupons">${coupons.map((c) => `
    <div class="coupon">
      <div class="coupon-haut"><img src="${LOGO}" alt="URKIMeVote"><span>N° ${deuxChiffres(c.rang, lot.coupons.length)} / ${lot.coupons.length}</span></div>
      <div class="coupon-nom">${e(c.nomComplet)}</div>
      <div class="coupon-promotion">${e(lot.promotion)}</div>
      <div class="coupon-code">${e(c.code)}</div>
      <div class="coupon-bas">
        <div class="coupon-qr">${lot.qrSvg}</div>
        <ol><li>Ouvrez <strong>${e(site)}</strong> (ou scannez)</li><li>Tapez votre code</li><li>Votez pour chaque poste</li></ol>
      </div>
      <div class="coupon-secret">Code personnel : ne le montrez à personne. Perdu ? Voyez un officiel.</div>
    </div>`).join('')}</div>`;
}

function feuillesCoupons(lot) {
  const pages = [];
  for (let i = 0; i < lot.coupons.length; i += PAR_PAGE) {
    const numero = i / PAR_PAGE + 1;
    const total = Math.ceil(lot.coupons.length / PAR_PAGE);
    pages.push(`<section class="feuille feuille-coupons">
      <div class="feuille-entete"><img src="${LOGO}" alt="URKIMeVote">
        <div><strong>Coupons de code · page ${numero} / ${total}</strong><br>${e(lot.promotion)}</div></div>
      ${pageCoupons(lot, lot.coupons.slice(i, i + PAR_PAGE))}
      <div class="feuille-pied">Découper le long des pointillés. Remettre chaque coupon en main propre, contre signature.
        · Imprimé le ${e(formaterDateHeure(lot.creeLe))}</div>
    </section>`);
  }
  return pages.join('');
}

function feuilleSignature(promotion, coupons) {
  return `<section class="feuille feuille-signature">
    <div class="feuille-entete"><img src="${ECUSSON}" alt="Écusson de l’Université Révérend Kim" class="feuille-ecusson">
      <div><strong>Université Révérend Kim</strong><br>Élections étudiantes · URKIMeVote</div></div>
    <h1>Liste de remise des codes</h1>
    <p>${e(promotion)} · ${pluriel(coupons.length, 'étudiant', 'étudiants')}</p>
    <div class="feuille-infos"><div>Auditoire :</div><div>Date :</div><div>Distributeur :</div></div>
    <table><thead><tr><th>N°</th><th>Nom et prénom</th><th>Matricule</th><th>Heure</th><th class="colonne-signature">Signature de l’étudiant</th></tr></thead>
      <tbody>${coupons.map((c) => `<tr><td>${deuxChiffres(c.rang, coupons.length)}</td><td>${e(c.nomComplet)}${c.horsListe ? ' <em>(hors liste)</em>' : ''}</td><td>${e(c.matricule ?? '')}</td><td></td><td></td></tr>`).join('')}</tbody></table>
    <p class="feuille-note"><strong>Cette liste ne contient aucun code.</strong> Elle peut être montrée aux témoins.
      À la fin de la distribution, les coupons non remis sont rendus et annulés dans le site.</p>
    <div class="feuille-signatures"><div>Signature du distributeur</div><div>Signature d’un témoin</div></div>
  </section>`;
}

// Imprime seulement le contenu donné (le reste de la page est caché sur le papier).
function imprimer(html) {
  let zone = document.querySelector('#zone-impression');
  if (!zone) {
    zone = document.createElement('div');
    zone.id = 'zone-impression';
    zone.className = 'zone-impression';
    document.body.append(zone);
  }
  zone.innerHTML = html;
  document.body.classList.add('impression-dediee');
  const fin = () => {
    document.body.classList.remove('impression-dediee');
    zone.innerHTML = '';   // les codes ne restent pas cachés dans la page
    window.removeEventListener('afterprint', fin);
  };
  window.addEventListener('afterprint', fin);
  // Les images (logo, écusson) doivent être chargées avant l'impression.
  const images = [...zone.querySelectorAll('img')];
  Promise.all(images.map((img) => (img.complete ? null : new Promise((ok) => { img.onload = ok; img.onerror = ok; }))))
    .then(() => window.print());
}
