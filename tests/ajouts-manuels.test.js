// Retrait groupé des ajouts « hors liste » d'une promotion.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { demarrerTest } from './aide.js';
import { retirerAjoutsManuels } from '../src/services/corrections.js';

let sql, fermer, adminId, promotionId;

before(async () => {
  ({ sql, fermer } = await demarrerTest());
  const [admin] = await sql`insert into compte_admin (identifiant, nom_complet, mot_de_passe_hache, role)
    values ('test.ajouts', 'Test Ajouts', 'x', 'distributeur') returning id`;
  adminId = admin.id;
  [{ id: promotionId }] = await sql`select id from promotion order by id limit 1`;
});
after(() => fermer());

test('retirer les ajouts manuels ne touche pas la liste officielle', async () => {
  await sql`insert into etudiant (promotion_id, nom, postnom, prenom, hors_liste, motif_hors_liste)
    values (${promotionId}, 'Ajout', 'Un', 'Test', true, 'oubli'),
           (${promotionId}, 'Ajout', 'Deux', 'Test', true, 'oubli')`;
  await sql`insert into etudiant (promotion_id, nom, postnom, prenom)
    values (${promotionId}, 'Officiel', 'Reste', 'Test')`;

  const r = await retirerAjoutsManuels(sql, adminId, promotionId, 'test');
  assert.equal(r.retires >= 2, true);

  const [{ hors }] = await sql`select count(*)::int as hors from etudiant
    where promotion_id = ${promotionId} and hors_liste = true`;
  assert.equal(hors, 0);
  const [{ officiel }] = await sql`select count(*)::int as officiel from etudiant
    where promotion_id = ${promotionId} and nom = 'Officiel'`;
  assert.equal(officiel, 1);
});

test('sans ajout manuel, le retrait ne fait rien', async () => {
  const r = await retirerAjoutsManuels(sql, adminId, promotionId, 'rien à retirer');
  assert.deepEqual(r, { retires: 0, gardes: 0 });
});
