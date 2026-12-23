// État local de l'essai. Tout reste dans ce navigateur : aucune requête n'emporte de photo.
const KEY = 'e8-parcours-2'; // les photos sont passées dans IndexedDB
export const HOUSE_ID = 'maison-essai-tilleuls';
export const HOUSE_NAME = 'Les Tilleuls';

export const today = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-JJ, heure locale

export const freshScenario = () => ({
  dishName: 'Blanquette de volaille',
  dishId: 'blanquette',
  dishVersion: 1,
  when: 'Jeudi midi',
  hours: 'de 12 h à 14 h',
  note: '',
  serviceRush: false,
  availableBeforeSend: true,
  daysSinceLastAsk: null,
  cameraUnavailable: false,
});

const empty = () => ({
  scenario: freshScenario(),
  assets: [],
  draft: null,
  declined: false,
  log: [],
  spontaneous: null,
  compare: {},
});

let memory = null; // repli si le stockage est refusé (navigation privée)
export function read() {
  try {
    return { ...empty(), ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return memory ?? empty();
  }
}
export function write(state) {
  memory = state;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
export function reset(scenario) {
  const state = { ...empty(), scenario };
  write(state);
  return state;
}
export function track(state, type) {
  state.log.push({ t: Date.now(), type });
}

export const readFile = (file) =>
  new Promise((res, rej) => {
    const url = URL.createObjectURL(file),
      img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      res(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      rej(new Error('illisible'));
    };
    img.src = url;
  });

/** Copie redimensionnée (et sans métadonnées). Le prototype ne conserve pas le fichier d'origine. */
export function workingCopy(img, maxSide = 1600) {
  const w = img.naturalWidth || img.width,
    h = img.naturalHeight || img.height,
    s = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}

// Les images dépassent vite le quota de localStorage : elles vont dans IndexedDB, sur ce téléphone.
let database;
const db = () =>
  (database ??= new Promise((res, rej) => {
    const r = indexedDB.open('e8-photos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('photos');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
const run = async (mode, action) => {
  const tx = (await db()).transaction('photos', mode);
  const request = action(tx.objectStore('photos'));
  return new Promise((res, rej) => {
    tx.oncomplete = () => res(request.result);
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
};
const urls = new Map();
const hold = (id, { original, corrected }) =>
  urls.set(id, {
    original: URL.createObjectURL(original),
    corrected: corrected && URL.createObjectURL(corrected),
  });

/** false si le navigateur refuse de stocker : la photo ne vit alors que jusqu'au rechargement. */
export async function savePhoto(id, { original, corrected }) {
  hold(id, { original, corrected });
  try {
    await run('readwrite', (s) => s.put({ original, corrected }, id));
    return true;
  } catch {
    return false;
  }
}
export async function loadPhotos(ids) {
  for (const id of ids) {
    if (urls.has(id)) continue;
    try {
      const found = await run('readonly', (s) => s.get(id));
      if (found) hold(id, found);
    } catch {
      /* stockage refusé */
    }
  }
}
export const photoUrl = (id, version) =>
  (version === 'corrigee' && urls.get(id)?.corrected) || urls.get(id)?.original;
export async function deletePhoto(id) {
  Object.values(urls.get(id) ?? {}).forEach((u) => u && URL.revokeObjectURL(u));
  urls.delete(id);
  try {
    await run('readwrite', (s) => s.delete(id));
  } catch {
    /* rien à effacer */
  }
}
