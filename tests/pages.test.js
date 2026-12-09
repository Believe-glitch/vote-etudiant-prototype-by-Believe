// Tests des pages HTML : numéros de version automatiques et mise en cache.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { demarrerTest } from './aide.js';

let app, fermer;
before(async () => ({ app, fermer } = await demarrerTest()));
after(() => fermer());

const ouvrir = (url) => app.inject({ method: 'GET', url });

test('les pages reçoivent la version de la feuille de style, sans « auto »', async () => {
  for (const url of ['/', '/candidats', '/candidats.html', '/resultats?scrutin=1', '/admin/', '/admin/tableau', '/isoloir']) {
    const r = await ouvrir(url);
    assert.equal(r.statusCode, 200, url);
    assert.match(r.headers['content-type'], /text\/html/);
    assert.match(r.body, /\/css\/style\.css\?v=[0-9a-f]{10}"/, url);
    assert.ok(!r.body.includes('?v=auto'), url);
    assert.equal(r.headers['cache-control'], 'no-cache');
  }
  const introuvable = await ouvrir('/nexiste-pas');
  assert.equal(introuvable.statusCode, 404);
  assert.match(introuvable.body, /\/css\/style\.css\?v=[0-9a-f]{10}"/);
  const admin = await ouvrir('/admin');
  assert.equal(admin.statusCode, 302);
  assert.equal(admin.headers.location, '/admin/');
});

test('la version actuelle se garde un an ; une autre version est redemandée', async () => {
  const page = await ouvrir('/');
  const version = page.body.match(/style\.css\?v=([0-9a-f]{10})/)[1];
  const actuelle = await ouvrir(`/css/style.css?v=${version}`);
  assert.equal(actuelle.statusCode, 200);
  assert.match(actuelle.headers['cache-control'], /max-age=31536000, immutable/);
  const ancienne = await ouvrir('/css/style.css?v=0123456789');
  assert.doesNotMatch(ancienne.headers['cache-control'], /immutable/);
  const sansVersion = await ouvrir('/js/commun.js');
  assert.doesNotMatch(sansVersion.headers['cache-control'], /immutable/);
});
