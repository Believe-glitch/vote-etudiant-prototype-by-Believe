// Modifie le nom ou le mot de passe d'un compte officiel existant.
//
// Utilisation, dans le terminal de VS Code :
//   npm run modifier-admin -- jean.kabeya --nom "Jean Kabeya Mbuyi"
//   npm run modifier-admin -- jean.kabeya --mot-de-passe
// Avec --mot-de-passe, le nouveau mot de passe est demandé au clavier
// (au moins 10 caractères). Le rôle ne change jamais avec ce script.
//
// La modification se fait dans la base indiquée par DATABASE_URL (fichier .env).

import { createInterface } from 'node:readline/promises';
import argon2 from 'argon2';
import { connecterBase } from '../src/base/connexion.js';

const [identifiantBrut, ...options] = process.argv.slice(2);
const nomIndex = options.indexOf('--nom');
const nouveauNom = nomIndex >= 0 ? options[nomIndex + 1]?.trim() : undefined;
const changerMotDePasse = options.includes('--mot-de-passe');

if (!identifiantBrut || (!nouveauNom && !changerMotDePasse)) {
  console.log('Utilisation : npm run modifier-admin -- <identifiant> [--nom "<Nom complet>"] [--mot-de-passe]');
  process.exit(1);
}
if (nomIndex >= 0 && !nouveauNom) {
  console.log('Indiquez le nouveau nom après --nom.');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.log('DATABASE_URL est absente du fichier .env.');
  process.exit(1);
}

const identifiant = identifiantBrut.trim().toLowerCase();
let empreinte;
if (changerMotDePasse) {
  const clavier = createInterface({ input: process.stdin, output: process.stdout });
  const motDePasse = await clavier.question('Nouveau mot de passe (au moins 10 caractères) : ');
  clavier.close();
  if (motDePasse.length < 10) {
    console.log('Mot de passe trop court. Rien n’a été modifié.');
    process.exit(1);
  }
  empreinte = await argon2.hash(motDePasse, { type: argon2.argon2id });
}

const sql = connecterBase(process.env.DATABASE_URL);
try {
  const [compte] = await sql`
    update compte_admin set
      nom_complet = coalesce(${nouveauNom ?? null}, nom_complet),
      mot_de_passe_hache = coalesce(${empreinte ?? null}, mot_de_passe_hache)
    where identifiant = ${identifiant}
    returning identifiant, role`;
  if (compte) console.log(`Compte « ${identifiant} » (${compte.role}) modifié.`);
  else console.log(`Aucun compte « ${identifiant} ». Rien n’a été modifié.`);
} finally {
  await sql.end();
}
