// Onglet « Mur des élus » (superviseur ; l'observateur voit l'état sans rien changer) :
//   - l'année académique en cours, et le bouton pour commencer l'année suivante
//     (les élus de l'année passent dans « Anciens élus ») ;
//   - la démonstration : montrer des élus fictifs sur la page publique.

import { api, e, afficherMessage } from '../commun.js';
import { confirmer } from './dialogue.js';

export async function afficherMur(conteneur, moi) {
  const peutModifier = moi.role === 'superviseur';
  conteneur.innerHTML = '<div id="message-mur"></div><div id="cartes-mur"></div>';
  const zoneMessage = conteneur.querySelector('#message-mur');
  const zone = conteneur.querySelector('#cartes-mur');

  async function dessiner() {
    const etat = await api('/api/admin/mur');
    const [debut] = etat.annee.split('-').map(Number);
    const suivante = `${debut + 1}-${debut + 2}`;
    zone.innerHTML = `
      <section class="carte carte-simple">
        <div class="entete-carte"><h2>Mur des élus</h2>
          <a class="bouton bouton-contour bouton-petit" href="/elus" target="_blank" rel="noopener">Voir la page publique</a></div>
        <p class="texte-doux">Les élus apparaissent tout seuls sur le mur dès que leur résultat est dévoilé.</p>
      </section>

      <section class="carte section${etat.modeDemo ? '' : ' cache'}">
        <h2>Démonstration ${etat.demo ? '<span class="pastille pastille-devoile">Activée</span>' : '<span class="pastille pastille-ferme">Désactivée</span>'}</h2>
        <p>Montre sur la page publique des <strong>élus fictifs</strong> (tirés des candidats de démonstration),
          avec une année passée fictive, pour présenter le Mur des élus avant les élections.
          Un bandeau « Démonstration » prévient les visiteurs.</p>
        ${etat.demo ? '<p class="alerte-or">Tant que la démonstration est activée, les <strong>vrais</strong> élus ne sont pas affichés.</p>' : ''}
        ${peutModifier ? `<div class="rangee-boutons"><button class="bouton ${etat.demo ? 'bouton-contour' : ''}" type="button" data-action="demo">
          ${etat.demo ? 'Désactiver la démonstration' : 'Activer la démonstration'}</button></div>` : ''}
      </section>

      <section class="carte section">
        <h2>Année académique en cours : ${e(etat.annee)}</h2>
        <p>À la fin de l’année, les élus de <strong>${e(etat.annee)}</strong> passent dans « Anciens élus », et le mur
          repart de zéro pour <strong>${e(suivante)}</strong>. Seuls les résultats dévoilés ensuite compteront.
          ${etat.archives ? `<br><span class="petit texte-doux">Déjà ${etat.archives} élu${etat.archives > 1 ? 's' : ''} dans les archives.</span>` : ''}</p>
        ${peutModifier ? `<div class="rangee-boutons"><button class="bouton bouton-contour" type="button" data-action="annee" data-annee="${e(etat.annee)}" data-suivante="${e(suivante)}">
          Clôturer ${e(etat.annee)} et commencer ${e(suivante)}</button></div>` : ''}
      </section>`;
  }

  zone.addEventListener('click', async (ev) => {
    const bouton = ev.target.closest('[data-action]');
    if (!bouton) return;
    afficherMessage(zoneMessage, '');
    try {
      if (bouton.dataset.action === 'demo') {
        const active = !bouton.textContent.includes('Désactiver');
        await api('/api/admin/mur/demo', { methode: 'PUT', corps: { active } });
        afficherMessage(zoneMessage, active ? 'Démonstration activée : des élus fictifs sont sur la page publique.' : 'Démonstration désactivée.', 'ok');
      } else {
        const { annee, suivante } = bouton.dataset;
        const ok = await confirmer({
          titre: `Commencer l’année ${e(suivante)} ?`,
          texte: `Les élus de ${e(annee)} seront copiés dans « Anciens élus », et le mur repartira de zéro.
            Les candidats et les votes ne sont pas effacés. <strong>Ce changement ne peut pas être annulé.</strong>`,
          bouton: `Commencer ${suivante}`, danger: true,
        });
        if (!ok) return;
        const r = await api('/api/admin/mur/nouvelle-annee', { methode: 'POST', corps: { anneeAttendue: annee } });
        afficherMessage(zoneMessage, `Année ${r.annee} commencée : ${r.elusArchives} élu${r.elusArchives > 1 ? 's' : ''} de ${annee} dans les archives.`, 'ok');
      }
      await dessiner();
    } catch (erreur) {
      afficherMessage(zoneMessage, erreur.message);
    }
  });

  await dessiner();
}
