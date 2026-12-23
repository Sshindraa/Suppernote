// Réunit les modules en un seul script classique (window.Studio), pour la page et les essais navigateur.
import fs from 'node:fs';
const ici = new URL('./', import.meta.url);
export function assembler(noms, global = 'Studio') {
  const corps = noms
    .map((n) =>
      fs
        .readFileSync(new URL(n, ici), 'utf8')
        .replace(/^import .*$/gm, '')
        .replace(/^export \{[^}]*\};?$/gms, '')
        .replace(/^export /gm, ''),
    )
    .join('\n');
  const publics = noms.flatMap((n) =>
    [
      ...fs
        .readFileSync(new URL(n, ici), 'utf8')
        .matchAll(/^export (?:async )?(?:function|const|let) ([A-Za-z_]\w*)/gm),
    ].map((m) => m[1]),
  );
  return `window.${global}=(()=>{\n${corps}\nreturn{${[...new Set(publics)].join(',')}};})();`;
}
