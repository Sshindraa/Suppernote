// Ce que garde le téléphone : l'heure simulée, le journal des gestes, l'écran en cours.
import { MOMENTS } from './noyau/semaine.mjs';
import { REGLAGES } from './noyau/memoire.mjs';

const KEY = (name) => `lotf:${name}`;
export const read = (name, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(KEY(name))) ?? fallback;
  } catch {
    return fallback;
  }
};
export const write = (name, value) => {
  try {
    localStorage.setItem(KEY(name), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};

export function append(event) {
  // Décider à nouveau en revenant en arrière remplace ce qui avait été décidé ensuite sur la même occasion.
  const replaced = (e) =>
    e.house === event.house &&
    e.at > event.at &&
    ((event.key && e.key === event.key) ||
      (event.type === 'preference' && e.type === 'preference' && e.name === event.name));
  const journal = read('journal', []).filter((e) => !replaced(e));
  journal.push({
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ...event,
  });
  write('journal', journal);
  return journal;
}

// Sans réglage du banc, on ouvre sur mardi matin : le premier moment où il y a quelque chose à décider.
export const momentNow = () => read('clock', { house: 'cantine', at: MOMENTS.cantine[2].at });

export const reglagesNow = () => ({ ...REGLAGES, ...read('reglages', {}) });

/** La reconnaissance est simulée : chaque moment de la semaine dit ce qu'elle « voit ». */
export const recognition = ({ house, at }) =>
  (MOMENTS[house].filter((x) => x.at <= at).at(-1) ?? MOMENTS[house][0]).seen;
