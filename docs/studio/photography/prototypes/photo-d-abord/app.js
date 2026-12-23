// Parcours « photo d'abord » : la photo d'abord, la proposition ensuite. Rien n'est envoyé.
import { resolveDraft } from '../../experiments/decision/decide.mjs';
import {
  HOUSE_ID,
  HOUSE_NAME,
  today,
  savePhoto,
  loadPhotos,
  photoUrl,
  deletePhoto,
} from '../parcours/store.js';
import { SUPPORTS, ADVICE, analyse } from '../parcours/photo.js';
import { card, extraLine } from '../parcours/invitation.js';
import { CARTE, CASES, REASONS, dishById, suggest } from './maison.js';

const KEY = 'e8-photo-d-abord';
const RIGHTS = { email: 'cet e-mail', instagram_post: 'cette publication', story: 'cette story' };
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter(Boolean));
  return n;
};
const button = (label, onclick, className = '') =>
  el('button', { type: 'button', textContent: label, onclick, className });

const params = new URLSearchParams(location.search);
const moment = () => CASES[params.get('cas')] ?? CASES.sur;

const empty = () => ({ photos: [], draft: null });
let state;
const read = () => {
  try {
    return { ...empty(), ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return empty();
  }
};
const write = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
};
const photoOf = (id) => state.photos.find((p) => p.id === id);

/** Une transition courte entre deux écrans : la photo glisse à sa nouvelle place. */
function swap(update) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches)
    return update();
  document.startViewTransition(update);
}
function screen(title, body, dock = []) {
  swap(() => {
    $('#app').replaceChildren(
      el(
        'div',
        { className: 'top' },
        el('p', { className: 'small', textContent: HOUSE_NAME }),
        state.photos.length > 0 &&
          button(`Photos de la maison (${state.photos.length})`, memory, 'quiet'),
      ),
      el('h1', { textContent: title }),
      ...body.filter(Boolean),
      el('div', { className: 'dock' }, ...dock.filter(Boolean)),
    );
    scrollTo(0, 0);
  });
}

const takePhoto = (label = 'Prendre une photo') =>
  button(label, () => $('#camera').click(), 'primary big');
const fromLibrary = () => button('Choisir dans mes photos', () => $('#library').click(), 'quiet');
const preview = (photo, small) =>
  el('img', {
    className: `photo${small ? ' small-shot' : ''}`,
    src: photoUrl(photo.id, photo.version),
    alt: 'Votre photo',
  });

/* 1. L'appareil d'abord */
function home(message = '') {
  state.draft = null;
  write();
  screen(
    'Qu’avez-vous à montrer ?',
    [
      message && el('p', { className: 'note', textContent: message, role: 'status' }),
      el(
        'div',
        { className: 'lens' },
        el('p', { textContent: 'Un plat, la salle, un geste en cuisine. La photo suffit.' }),
      ),
    ],
    [takePhoto(), fromLibrary()],
  );
}

async function handle(file, provenance) {
  if (!file) return;
  screen('Un instant', [
    el('p', { textContent: 'La photo reste sur ce téléphone.', role: 'status' }),
  ]);
  let result;
  try {
    result = await analyse(file);
  } catch {
    return screen(
      'Cette photo ne s’ouvre pas',
      [el('p', { textContent: 'Reprenez-la, ou choisissez-en une autre.' })],
      [takePhoto('Reprendre'), fromLibrary()],
    );
  }
  if (result.block) {
    const url = URL.createObjectURL(result.original);
    return screen(
      'Il vaut mieux la reprendre',
      [
        el('img', { className: 'photo', src: url, alt: 'Votre photo' }),
        el('p', { className: 'note', textContent: ADVICE[result.block] }),
      ],
      [
        takePhoto('Reprendre'),
        fromLibrary(),
        button('Abandonner cette photo', () => home(), 'quiet'),
      ],
    );
  }
  // La photo entre dans la mémoire de la maison avant toute question.
  const photo = {
    id: `b${Date.now().toString(36)}`,
    houseId: HOUSE_ID,
    provenance,
    takenOn: today(),
    version: result.corrected ? 'corrigee' : 'originale',
    hasCorrected: Boolean(result.corrected),
    quality: result.quality,
    rights: {},
    dishId: null,
    hint: result.hint ?? null,
  };
  photo.kept = await savePhoto(photo.id, result);
  state.photos.push(photo);
  state.photos.splice(0, Math.max(0, state.photos.length - 12)).forEach((p) => deletePhoto(p.id));
  write();
  recognise(photo);
}

/* 2. Reconnaître : une question seulement quand le doute change la proposition */
function recognise(photo) {
  const { seen } = moment();
  if (seen.length === 1) return decideFor(photo, seen[0], 'deduit');
  if (seen.length === 2) {
    return screen(
      'Quel plat est-ce ?',
      [
        preview(photo, true),
        el('p', { textContent: 'Reconnaissance simulée : deux plats du jour se ressemblent.' }),
      ],
      [
        ...seen.map((id) =>
          button(dishById(id).name, () => decideFor(photo, id, 'confirme'), 'big'),
        ),
        button('Autre chose', () => choose(photo), 'quiet'),
      ],
    );
  }
  choose(photo, 'Reconnaissance simulée : rien d’assez sûr.');
}

function choose(photo, why = '') {
  screen(
    'Qu’est-ce que c’est ?',
    [preview(photo, true), why && el('p', { textContent: why })],
    [
      ...CARTE.filter((d) => d.days.length).map((d) =>
        button(d.name, () => decideFor(photo, d.id, 'confirme')),
      ),
      button('La salle ou la cuisine', () => decideFor(photo, null, 'confirme')),
      button(
        'Garder la photo sans répondre',
        () => home('Photo gardée dans les photos de la maison.'),
        'quiet',
      ),
    ],
  );
}

/* 3. Proposer, ou dire qu'il n'y a rien à annoncer */
function decideFor(photo, dishId, source) {
  if (photo.dishId !== dishId) delete photo.draft; // un autre plat : l'ancien brouillon ne le concerne pas
  photo.dishId = dishId;
  photo.dishSource = source;
  write(); // « deduit » tant que personne ne l'a dit
  const s = suggest(dishId, moment());
  if (s.action === 'rien') return nothing(photo, s);
  openDraft(photo);
}

function nothing(photo, s) {
  const dish = dishById(photo.dishId);
  screen(
    'Rien à annoncer aujourd’hui',
    [
      preview(photo, true),
      el('p', { className: 'note', textContent: REASONS[s.reason] }),
      el('p', {
        textContent: dish
          ? `La photo est gardée avec «\u00a0${dish.name}\u00a0».`
          : 'La photo est gardée dans les photos de la maison.',
      }),
    ],
    [
      button('Terminé', () => home(), 'primary big'),
      s.override && button('Préparer quand même une invitation', () => openDraft(photo), 'quiet'),
      dish && button('Ce n’est pas ce plat', () => choose(photo), 'quiet'),
    ],
  );
}

/** Une photo gardée n'a pas de brouillon ; un brouillon ne garde que ce que le gérant a changé. */
function openDraft(photo) {
  state.draft = {
    photoId: photo.id,
    support: 'email',
    withPhoto: true,
    note: null,
    ...photo.draft,
  };
  write();
  proposal();
}

/** Les faits et les règles sont relus à chaque affichage, quelle que soit la porte d'entrée. */
function current() {
  const s = suggest(photoOf(state.draft.photoId).dishId, moment());
  return {
    facts: s.action === 'inviter' ? s : s.override,
    warning: s.reason === 'deja' ? REASONS.deja : null,
    blocked: s.action === 'rien' && !s.override ? s : null,
  };
}
const touched = (d) => d.note !== null || d.support !== 'email' || !d.withPhoto;

const facts = () => {
  const { facts: f } = current();
  return {
    dishName: dishById(photoOf(state.draft.photoId).dishId).name,
    when: f.when,
    hours: f.hours,
    note: state.draft.note ?? f.note,
  };
};

/** La photo est montrée au gérant avant sa confirmation ; l'envoi, lui, l'exige (case à cocher). */
function view() {
  const d = state.draft,
    photo = photoOf(d.photoId);
  const asset = {
    ...photo,
    subject: 'plat',
    dishVersion: 1,
    origin: photo.version === 'corrigee' ? 'corrigee' : 'original',
    rights: { [d.support]: 'allowed' },
  };
  const resolved = resolveDraft(
    {
      houseId: HOUSE_ID,
      assetId: d.withPhoto ? photo.id : null,
      support: d.support,
      aspect: SUPPORTS[d.support][1],
      subject: { kind: 'plat', dishId: photo.dishId, dishVersion: 1 },
    },
    { houseId: HOUSE_ID, assets: [asset], today: today() },
  );
  return {
    photo,
    src: resolved.render === 'photo' ? photoUrl(photo.id, photo.version) : null,
    signal: resolved.signals[0]?.message,
  };
}

function invitationBlock(withToggle) {
  const { photo, src, signal } = view();
  const toggle =
    withToggle &&
    src &&
    photo.hasCorrected &&
    button(photo.version === 'corrigee' ? 'Voir l’originale' : 'Voir la version ajustée', () => {
      photo.version = photo.version === 'corrigee' ? 'originale' : 'corrigee';
      write();
      proposal();
    });
  return [
    signal && el('p', { className: 'note', textContent: signal }),
    el(
      'div',
      { className: `framed ${state.draft.support}` },
      card(state.draft.support, facts(), HOUSE_NAME, src),
      toggle,
    ),
  ];
}

function proposal() {
  const d = state.draft,
    now = current();
  if (now.blocked) return nothing(photoOf(d.photoId), now.blocked);
  if (touched(d)) keepDraft(); // un changement du gérant n'attend aucun bouton pour être gardé
  const { photo, src } = view();
  const name = dishById(photo.dishId).name;
  const rights = el('input', {
    type: 'checkbox',
    id: 'rights',
    checked: photo.rights[d.support] === 'allowed',
  });
  const warn = el('p', {
    className: 'note',
    hidden: true,
    role: 'alert',
    textContent: 'Cochez la case pour utiliser la photo, ou retirez-la dans « Modifier ».',
  });
  const confirm = () => {
    if (src) {
      if (!rights.checked) {
        warn.hidden = false;
        rights.focus();
        return;
      }
      photo.rights[d.support] = 'allowed';
      photo.dishSource = 'confirme'; // « C'est bien le plat servi » a été coché
      write();
    }
    ready();
  };
  const { when } = facts();
  screen(
    when === 'Ce midi' ? 'À annoncer ce midi' : `À annoncer pour ${when.toLowerCase()}`,
    [
      now.warning && el('p', { className: 'note', textContent: now.warning, role: 'status' }),
      el(
        'div',
        { className: 'known' },
        el(
          'p',
          {},
          name,
          el('small', {
            textContent:
              photo.dishSource === 'confirme' ? 'Confirmé par vous' : 'Reconnu (simulation)',
          }),
        ),
        button('Ce n’est pas ça', () => choose(photo)),
      ),
      ...invitationBlock(true),
      moment().beforeService &&
        photo.hint &&
        ADVICE[photo.hint] &&
        el('p', { className: 'small', textContent: ADVICE[photo.hint] }),
    ],
    [
      src &&
        el(
          'label',
          { className: 'check' },
          rights,
          el('span', {
            textContent: `C’est bien le plat servi et j’ai le droit d’utiliser cette photo pour ${RIGHTS[d.support]}.`,
          }),
        ),
      warn,
      button('C’est prêt', confirm, 'primary'),
      el(
        'div',
        { className: 'pair' },
        touched(d)
          ? button('Garder le brouillon', () => {
              keepDraft();
              home(`Brouillon gardé avec «\u00a0${name}\u00a0».`);
            })
          : button('Garder pour plus tard', () => home(`Photo gardée avec «\u00a0${name}\u00a0».`)),
        button('Modifier', edit),
      ),
    ],
  );
}

/* Modifier : tout ce qui se change, dans une seule feuille, sans quitter la proposition */
function edit() {
  const sheet = $('#sheet'),
    d = state.draft;
  const close = () => {
    sheet.close();
    proposal();
  };
  const formats = el(
    'div',
    { className: 'formats', role: 'group', ariaLabel: 'Format' },
    ...Object.entries(SUPPORTS).map(([key, [label]]) => {
      const b = button(label, () => {
        const text = line.value.trim();
        if (text !== (facts().note ?? '') && (!text || extraLine(text, facts()))) d.note = text;
        d.support = key;
        write();
        close();
      });
      b.setAttribute('aria-pressed', String(key === d.support));
      return b;
    }),
  );
  const line = el('input', { type: 'text', id: 'line', value: facts().note ?? '', maxLength: 80 });
  const warn = el('p', {
    className: 'small',
    hidden: true,
    role: 'alert',
    textContent: 'Cette phrase répète l’invitation : elle ne sera pas ajoutée.',
  });
  const apply = () => {
    const text = line.value.trim();
    if (text && !extraLine(text, facts())) {
      warn.hidden = false;
      return;
    }
    if (text !== (facts().note ?? '')) d.note = text;
    write();
    close();
  };
  sheet.replaceChildren(
    el('h2', { id: 'sheet-title', textContent: 'Modifier' }),
    formats,
    el('label', {
      className: 'field',
      htmlFor: 'line',
      textContent: 'Une précision, si elle apporte quelque chose',
    }),
    line,
    warn,
    el(
      'div',
      { className: 'stack' },
      button('Revenir à l’invitation', apply, 'primary'),
      button(d.withPhoto ? 'Annoncer sans la photo' : 'Remettre la photo', () => {
        d.withPhoto = !d.withPhoto;
        write();
        close();
      }),
      button('Reprendre la photo', () => {
        sheet.close();
        $('#camera').click();
      }),
    ),
  );
  sheet.showModal();
}

/* 4. Une invitation complète, prête à valider. Rien ne part. */
function keepDraft() {
  const { photoId, ...edits } = state.draft;
  photoOf(photoId).draft = edits;
  write();
}

function ready() {
  keepDraft();
  screen(
    'Invitation prête',
    [
      el('p', { className: 'note', textContent: 'Rien n’a été envoyé.', role: 'status' }),
      ...invitationBlock(false),
    ],
    [takePhoto('Prendre une autre photo'), button('Modifier', proposal, 'quiet')],
  );
}

/* La mémoire de la maison */
function memory() {
  const items = [...state.photos].reverse().map((p) => {
    const label = dishById(p.dishId)?.name ?? 'La maison';
    return el(
      'button',
      { type: 'button', onclick: () => detail(p) },
      el('img', { src: photoUrl(p.id, p.version) ?? '', alt: label }),
      label,
    );
  });
  screen(
    'Photos de la maison',
    [
      items.length
        ? el('div', { className: 'grid' }, ...items)
        : el('p', { textContent: 'Aucune photo gardée.' }),
    ],
    [takePhoto(), button('Revenir', () => home(), 'quiet')],
  );
}

function detail(photo) {
  const dish = dishById(photo.dishId),
    s = suggest(photo.dishId, moment());
  const next = s.action === 'inviter' || Boolean(s.override);
  let sure = false;
  const remove = button(
    'Supprimer cette photo',
    () => {
      if (!sure) {
        sure = true;
        remove.textContent = 'Confirmer la suppression';
        return;
      }
      state.photos = state.photos.filter((p) => p !== photo);
      deletePhoto(photo.id);
      write();
      memory();
    },
    'quiet',
  );
  screen(
    dish?.name ?? 'La maison',
    [
      preview(photo, true),
      el('p', {
        textContent: `Gardée le ${new Date(photo.takenOn).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}.`,
      }),
      !next && el('p', { className: 'note', textContent: REASONS[s.reason] }),
    ],
    [
      next &&
        button(
          photo.draft ? 'Reprendre le brouillon' : 'Préparer une invitation',
          () => openDraft(photo),
          'primary',
        ),
      photo.hasCorrected &&
        button(
          photo.version === 'corrigee' ? 'Voir l’originale' : 'Voir la version ajustée',
          () => {
            photo.version = photo.version === 'corrigee' ? 'originale' : 'corrigee';
            write();
            detail(photo);
          },
        ),
      remove,
      button('Revenir aux photos', memory, 'quiet'),
    ],
  );
}

for (const [id, provenance] of [
  ['#camera', 'prise_dans_la_maison'],
  ['#library', 'importee_par_la_maison'],
]) {
  $(id).addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    handle(file, provenance);
  });
}

async function start() {
  state = read();
  if (params.has('neuf')) {
    state.photos.forEach((p) => deletePhoto(p.id));
    state = empty();
    write();
    params.delete('neuf');
    history.replaceState(null, '', `?${params}`);
  }
  await loadPhotos(state.photos.map((p) => p.id));
  state.photos = state.photos.filter((p) => photoUrl(p.id, 'originale'));
  if (state.draft && photoOf(state.draft.photoId)?.dishId) return proposal();
  home();
}
addEventListener('pageshow', (e) => {
  if (e.persisted) start();
});
start();
