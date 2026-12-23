// Sert la démonstration sur ce réseau. Lecture seule, liste fermée, aucun envoi accepté.
// Usage : node docs/studio/integrated-experience/serveur.mjs   (arrêt : Ctrl+C)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, posix, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'); // docs/studio
const ALLOWED = [
  /^\/integrated-experience\/(index|banc)\.html$/,
  /^\/integrated-experience\/[\w-]+\.(mjs|css)$/,
  /^\/integrated-experience\/(noyau|moteurs)\/[\w.-]+\.mjs$/,
  /^\/integrated-experience\/identites\/[\w-]+\.css$/,
  /^\/integrated-experience\/photos-demo\/[\w-]+\.jpg$/,
  /^\/photography\/prototypes\/photo-core\.js$/,
  /^\/photography\/prototypes\/parcours\/(photo|store)\.js$/,
  /^\/photography\/experiments\/decision\/decide\.mjs$/,
];
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.jpg': 'image/jpeg',
};
const PORT = Number(process.env.PORT) || 8090;

createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  const path = posix.normalize(new URL(req.url, 'http://x').pathname);
  if (path === '/')
    return res.writeHead(302, { location: '/integrated-experience/index.html' }).end();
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
  console.log(
    `Sur cet ordinateur :\n  banc (démonstration)  http://localhost:${PORT}/integrated-experience/banc.html\n  restaurateur          http://localhost:${PORT}/`,
  );
  // eslint-disable-next-line no-console
  if (addresses.length) console.log('Sur un téléphone du même Wi-Fi :');
  // eslint-disable-next-line no-console
  for (const i of addresses)
    // eslint-disable-next-line no-console
    console.log(
      `  restaurateur          http://${i.address}:${PORT}/\n  banc                  http://${i.address}:${PORT}/integrated-experience/banc.html`,
    );
});
