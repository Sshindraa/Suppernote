// Sert le prototype au téléphone, sur le même Wi-Fi. Lecture seule, aucun envoi accepté.
// Usage : node docs/studio/photography/prototypes/parcours/serveur.mjs   (arrêt : Ctrl+C)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, posix, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ALLOWED = [
  /^\/prototypes\/photo-core\.js$/,
  /^\/prototypes\/(parcours|photo-d-abord)\/[\w-]+\.(html|js|css)$/,
  /^\/prototypes\/comparaison\.html$/,
  /^\/experiments\/decision\/decide\.mjs$/,
  /^\/experiments\/galerie-v2\/[\w-]+\.(html|js)$/,
];
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
};
const PORT = Number(process.env.PORT) || 8080;

createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  const path = posix.normalize(new URL(req.url, 'http://x').pathname);
  if (path === '/')
    return res.writeHead(302, { location: '/prototypes/parcours/index.html' }).end();
  if (!ALLOWED.some((r) => r.test(path))) return res.writeHead(404).end('Introuvable');
  try {
    const body = await readFile(join(ROOT, path));
    res.writeHead(200, {
      'content-type': `${TYPES[extname(path)]}; charset=utf-8`,
      'cache-control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404).end('Introuvable');
  }
}).listen(PORT, '0.0.0.0', () => {
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter((i) => i.family === 'IPv4' && !i.internal);
  // eslint-disable-next-line no-console
  console.log('Sur le téléphone, connecté au même Wi-Fi que cet ordinateur :');
  // eslint-disable-next-line no-console
  for (const i of addresses)
    // eslint-disable-next-line no-console
    console.log(
      [
        `  A, l’invitation puis la photo  http://${i.address}:${PORT}/`,
        `  B, la photo d’abord            http://${i.address}:${PORT}/prototypes/photo-d-abord/index.html`,
        `  A et B côte à côte             http://${i.address}:${PORT}/prototypes/comparaison.html`,
        `  banc de test (parcours A)      http://${i.address}:${PORT}/prototypes/parcours/banc.html`,
      ].join('\n'),
    );
  // eslint-disable-next-line no-console
  if (!addresses.length) console.log('  aucune adresse réseau trouvée');
});
