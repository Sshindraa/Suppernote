// Lecture d'une photo sur l'appareil : mesures sur une petite copie, pixels gardés à la taille des supports.
// Utilise PhotoCore (chargé en script classique) ; aucun réseau.
import { framing, keptSize } from '../../experiments/decision/decide.mjs';
import { readFile, workingCopy } from './store.js';

export const SUPPORTS = {
  email: ['E-mail', '3:2'],
  instagram_post: ['Publication', '4:5'],
  story: ['Story', '9:16'],
};

export const ADVICE = {
  floue: 'Elle est floue. Essuyez l’objectif, touchez le plat à l’écran, puis reprenez.',
  reflet: 'Un reflet efface une partie de l’image. Tournez l’assiette d’un quart de tour.',
  petite:
    'Elle est trop petite. Prenez-la avec l’appareil photo plutôt qu’à partir d’une image reçue.',
  doute: 'Vérifiez que le plat est net. Sinon, reprenez en posant les coudes sur la table.',
  sombre: 'Pour la reprendre, approchez l’assiette de la fenêtre.',
  chaude: 'La lumière est orangée. Près de la fenêtre, les couleurs seront plus justes.',
  froide: 'La lumière est bleutée. Une table à l’abri de l’ombre donnera des couleurs plus justes.',
};

const blob = (canvas) =>
  new Promise((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error('encodage'))), 'image/jpeg', 0.86),
  );

export async function analyse(file) {
  const img = await readFile(file);
  const t0 = performance.now();
  const [width, height] = keptSize(img.naturalWidth, img.naturalHeight, Object.keys(SUPPORTS));
  const kept = workingCopy(img, Math.max(width, height));
  const small = workingCopy(img, 1600); // mesures et seuils inchangés
  const m = PhotoCore.measure(small);
  const quality = {
    sharpness: m.sharpness,
    clippedHigh: m.clippedHigh,
    meanLuma: m.meanLuma,
    warmCast: m.warmCast,
    width: kept.width,
    height: kept.height,
    longSide: Math.max(kept.width, kept.height),
  };
  const tooSmall = !framing({ quality }, { support: 'email', aspect: '3:2' });
  const block =
    m.sharpness < 25 ? 'floue' : m.clippedHigh > 0.06 ? 'reflet' : tooSmall ? 'petite' : null;
  const useful =
    !block &&
    PhotoCore.needsCorrection(m) &&
    PhotoCore.difference(small, PhotoCore.correct(small, m)) >= 4;
  return {
    quality,
    block,
    original: await blob(kept),
    corrected: useful ? await blob(PhotoCore.correct(kept, m, quality.longSide)) : null,
    hint:
      block ??
      PhotoCore.diagnose(m)
        .map((f) => f.code)
        .find((c) => ADVICE[c] && c !== 'petite'),
    ms: Math.round(performance.now() - t0),
  };
}
