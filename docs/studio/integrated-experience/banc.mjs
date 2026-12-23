import { MOMENTS } from './noyau/semaine.mjs';
import { remember, inventory } from './noyau/memoire.mjs';
import { today } from './noyau/decisions.mjs';
import { longDay, clock } from './noyau/textes.mjs';
import { deletePhoto } from '../photography/prototypes/parcours/store.js';
import { read, write, momentNow, reglagesNow } from './session.mjs';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};
const stamp = (at) => `${longDay(at.slice(0, 10))}, ${clock(at.slice(11))}`;
const LABELS = {
  photo: 'Photo ajoutée',
  photo_dish: 'Plat de la photo',
  photo_right: 'Droit donné',
  photo_version: 'Version choisie',
  photo_withdrawn: 'Photo retirée',
  photo_deleted: 'Photo supprimée',
  draft: 'Brouillon enregistré',
  draft_deleted: 'Brouillon abandonné',
  validation: 'Communication validée',
  cancel: 'Validation annulée',
  refusal: 'Occasion écartée',
  preference: 'Phrase retenue',
  fact: 'Information corrigée',
  link_check: 'Lien vérifié',
};

function go(at, house = momentNow().house) {
  write('clock', { house, at });
  show();
}

function show() {
  const now = momentNow();
  document
    .querySelectorAll('[data-house]')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.house === now.house)));
  $('#moments').replaceChildren(
    ...MOMENTS[now.house].map((mo) => {
      const b = el(
        'button',
        { type: 'button', onclick: () => go(mo.at) },
        mo.label,
        el('small', { textContent: mo.cue }),
      );
      b.setAttribute('aria-current', String(mo.at === now.at));
      return b;
    }),
  );
  const journal = read('journal', []);
  const mine = journal.filter((e) => e.house === now.house);
  $('#journal').replaceChildren(
    ...(mine.length
      ? mine.map((e) =>
          el(
            'li',
            {},
            el('span', {
              textContent: `${stamp(e.at)} · ${LABELS[e.type] ?? e.type}${e.key ? ` · ${e.key}` : ''}${e.at > now.at ? ' (plus tard que l’heure affichée)' : ''}`,
            }),
            el('button', {
              type: 'button',
              textContent: 'Annuler',
              onclick: () => {
                write(
                  'journal',
                  read('journal', []).filter((x) => x.id !== e.id),
                );
                show();
              },
            }),
          ),
        )
      : [el('li', { textContent: 'Aucune pour le moment.' })]),
  );
  const reglages = reglagesNow();
  $('#mode').value = reglages.mode;
  $('#releve').value = reglages.releve;
  const t = today(now.house, now.at, journal, reglages);
  const list = (id, texts) =>
    $(id).replaceChildren(
      ...(texts.length ? texts : ['Rien.']).map((text) =>
        el('li', {}, el('span', { textContent: text })),
      ),
    );
  list('#unseen', [
    ...t.observed.map((o) => `Proposition en observation, non montrée : ${o.text}`),
    ...t.silent.filter((x) => x.code !== 'RELEVE_ABSENT').map((x) => `Silence : ${x.text}`),
  ]);
  const STATES = {
    programmee: 'programmé',
    envoyee: 'parti (simulé)',
    non_partie: 'retenu',
    a_revoir: 'suspendu',
    prete: 'prêt à publier',
  };
  const INTENTS = {
    rythme: 'pour combler un retard',
    annonce: 'annonce demandée',
    service: 'information de service',
  };
  list(
    '#sends',
    t.followed.map(
      (v) =>
        `${v.key} · ${INTENTS[v.intent] ?? v.intent} · ${STATES[v.state]}${v.motif ? ` · motif : ${v.motif}` : ''}${v.history ? ` · ${v.reasons[0].text}` : ''}`,
    ),
  );
  const rows = inventory(remember(now.house, now.at, journal, reglages));
  $('#memory').replaceChildren(
    el(
      'tr',
      {},
      ...['Nature', 'Information', 'Provenance', 'Portée', 'Validité'].map((t) =>
        el('th', { textContent: t }),
      ),
    ),
    ...rows.map((r) =>
      el(
        'tr',
        {},
        ...[r.kind, r.what, r.source, r.scope, r.until].map((t) => el('td', { textContent: t })),
      ),
    ),
  );
}

document
  .querySelectorAll('[data-house]')
  .forEach((b) => (b.onclick = () => go(MOMENTS[b.dataset.house][0].at, b.dataset.house)));
const step = (n) => {
  const { house, at } = momentNow();
  const list = MOMENTS[house];
  const i = list.findIndex((x) => x.at === at);
  go(list[Math.max(0, Math.min(list.length - 1, i + n))].at);
};
for (const name of ['mode', 'releve'])
  $(`#${name}`).onchange = (e) => {
    write('reglages', { ...reglagesNow(), [name]: e.target.value });
    show();
  };
$('#prev').onclick = () => step(-1);
$('#next').onclick = () => step(1);
$('#demo').onclick = () => write('demo', { id: Date.now() });
$('#reset').onclick = async () => {
  for (const e of read('journal', [])) if (e.type === 'photo') await deletePhoto(e.photoId);
  for (const name of ['journal', 'open', 'demo', 'reglages'])
    localStorage.removeItem(`lotf:${name}`);
  go(MOMENTS.cantine[0].at, 'cantine');
  $('#app').contentWindow.location.reload();
};
addEventListener('storage', (e) => {
  if (['lotf:journal', 'lotf:clock'].includes(e.key)) show();
});
if (!read('clock', null)) write('clock', momentNow());
show();
