/**
 * Chargé avant tout code du produit. Refuse une base ou un Redis qui ne seraient pas jetables, pose
 * des secrets fictifs, bloque toute connexion hors de cette machine et démarre un faux Resend.
 */
import { execFileSync } from 'node:child_process';
import net from 'node:net';
import { basename } from 'node:path';
import { expect } from 'vitest';
import { demarrerFauxResend } from './faux-resend';

const LOCALE = /^(127\.0\.0\.1|::1|localhost)$/;

const base = new URL(process.env.RECETTE_DATABASE_URL ?? 'postgresql://absente/absente');
const redis = new URL(process.env.RECETTE_REDIS_URL ?? 'redis://absent');
if (
  base.hostname !== '127.0.0.1' ||
  !base.pathname.startsWith('/recette_pilote_') ||
  redis.hostname !== '127.0.0.1' ||
  ['5432', '5433', ''].includes(base.port) ||
  ['6379', ''].includes(redis.port)
) {
  throw new Error('Recette refusée : lancez `bash docs/studio/recette-pilote/rejouer.sh`.');
}

// Chaque fichier a sa base neuve, copiée du modèle migré, et son Redis : ils tournent en parallèle, et
// le budget d'e-mails du jour, commun à tous les restaurants, repart de zéro à chaque passage.
const fichier = basename(expect.getState().testPath ?? 'recette', '.test.ts').replace(/\W/g, '_');
const modele = base.pathname.slice(1);
const copie = `recette_pilote_copie_${fichier}`;
const psql = (sql: string) =>
  execFileSync('psql', [
    '-qX',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    sql,
    new URL('/postgres', base).href,
  ]);
psql(`DROP DATABASE IF EXISTS "${copie}" WITH (FORCE)`);
psql(`CREATE DATABASE "${copie}" TEMPLATE "${modele}"`);
base.pathname = `/${copie}`;
// Trois bases Redis par application (session, cache, file).
redis.pathname = `/${(Number(process.env.VITEST_POOL_ID ?? 1) - 1) * 3}`;

/** Connexions refusées parce qu'elles visaient l'extérieur : la recette exige zéro. */
export const sortiesBloquees: string[] = [];
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const [first] = (Array.isArray(args[0]) ? args[0] : args) as [unknown, unknown];
  const options = (typeof first === 'object' && first ? first : { port: first, host: args[1] }) as {
    host?: string;
    path?: string;
  };
  if (!options.path && options.host && !LOCALE.test(options.host)) {
    sortiesBloquees.push(options.host);
    throw new Error(`Connexion extérieure bloquée par la recette : ${options.host}`);
  }
  return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
} as typeof connect;

export const fauxResend = await demarrerFauxResend();

Object.assign(process.env, {
  NODE_ENV: 'test',
  TZ: 'Europe/Paris',
  LOG_LEVEL: 'silent',
  DATABASE_URL: base.href,
  DATABASE_DIRECT_URL: base.href,
  REDIS_URL: redis.href,
  PUBLIC_URL: 'http://localhost:4000',
  API_URL: 'http://localhost:4000',
  SITE_URL: 'http://localhost:4002',
  DASHBOARD_URL: 'http://localhost:3000',
  RESEND_BASE_URL: fauxResend.url,
  RESEND_API_KEY: 'fictive',
  RESEND_WEBHOOK_SECRET: `whsec_${Buffer.from('recette-webhook-fictif').toString('base64')}`,
  MARKETING_EMAIL_FROM: 'invitations@recette.localhost',
  MARKETING_OPTOUT_HASH_SECRET: 'o'.repeat(40),
  MARKETING_UNSUBSCRIBE_SECRET: 'u'.repeat(40),
  MARKETING_ATTRIBUTION_SECRET: 'a'.repeat(40),
  MARKETING_SENDS_ENABLED: 'true',
  // Parcours général : ouvert à tous. Les cas d'essai retirent cette ligne.
  MARKETING_SENDS_ALL_RESTAURANTS: 'true',
});
