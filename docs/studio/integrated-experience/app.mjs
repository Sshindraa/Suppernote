// L'écran du restaurateur. Tout vient de la mémoire commune ; chaque geste est ajouté au journal et
// les règles sont réévaluées à l'affichage. Rien n'est envoyé ni publié.
import {
  savePhoto,
  loadPhotos,
  photoUrl,
  deletePhoto,
} from '../photography/prototypes/parcours/store.js';
import { analyse, ADVICE } from '../photography/prototypes/parcours/photo.js';
import { SUPPORTS } from './noyau/maisons.mjs';
import { remember } from './noyau/memoire.mjs';
import {
  today,
  follow,
  arbitrate,
  assessPhoto,
  blockers,
  audience,
  sendAt,
  sendLabel,
  serviceName,
  condition,
  reason,
  openDates,
  photoFits,
  when,
  Cap,
} from './noyau/decisions.mjs';
import { compose, changes, snapshot, occasion, longDay, clock } from './noyau/textes.mjs';
import { creation } from './creations.mjs';
import { read, write, append, momentNow, reglagesNow, recognition } from './session.mjs';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.flat().filter(Boolean));
  return n;
};
const button = (label, onclick, className = '') =>
  el('button', { type: 'button', textContent: label, onclick, className });
const sheet = $('#sheet');
const RIGHTS = { email: 'cet e-mail', instagram_post: 'cette publication', story: 'cette story' };

let clockNow; // { house, at }
let journal;
let reglages;
let m;
let route = { screen: 'home' };

const recall = () => {
  m = remember(clockNow.house, clockNow.at, journal, reglages);
};
const log = (event) => {
  journal = append({ house: clockNow.house, at: clockNow.at, ...event });
  recall();
};
const go = (next) => {
  route = next;
  write('open', { ...next, clock: clockNow });
  render(true);
};
const home = (message, undo) => go({ screen: 'home', message, undo });

function screen(title, body, dock = [], focusTitle = false, action = null) {
  const date = `${Cap(longDay(clockNow.at.slice(0, 10)))}, ${clock(clockNow.at.slice(11))}`;
  const top = el(
    'div',
    { className: 'top' },
    route.screen === 'home'
      ? el('p', { textContent: m.house.name })
      : button('‹ Aujourd’hui', () => home(), 'quiet'),
    route.screen === 'home'
      ? m.photos.length > 0 &&
          button(`Photos (${m.photos.length})`, () => go({ screen: 'photos' }), 'quiet')
      : (action ?? el('p', { textContent: date })),
  );
  $('#app').replaceChildren(
    top,
    ...[
      route.screen === 'home' && el('p', { textContent: date }),
      title && el('h1', { textContent: title, tabIndex: -1 }),
      ...body.flat(Infinity),
      dock.length && el('div', { className: 'dock' }, dock.flat(Infinity).filter(Boolean)),
    ].filter(Boolean),
  );
  if (focusTitle) $('#app h1')?.focus({ preventScroll: true });
}

function render(moved = false) {
  const draw = () => {
    ({
      home: drawHome,
      review: drawReview,
      photos: drawPhotos,
      photo: drawPhoto,
      question: drawQuestion,
      nothing: drawNothing,
      plan: drawPlan,
      retake: drawRetake,
      history: drawHistory,
    })[route.screen]();
    if (moved) scrollTo(0, 0);
  };
  if (
    !moved ||
    !document.startViewTransition ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  )
    return draw();
  document.startViewTransition(draw);
}

const camera = (label, className) => button(label, () => $('#camera').click(), className);

/* ───────── Aujourd'hui ───────── */
function drawHome() {
  const t = today(clockNow.house, clockNow.at, journal, reglages);
  const { primary, later, handled } = t;
  const act = (item) => {
    if (item.type === 'lien') {
      log({ type: 'link_check' });
      return home(
        m.facts.link.state === 'panne'
          ? 'La réservation en ligne ne répond toujours pas.'
          : 'La réservation en ligne fonctionne à nouveau.',
      );
    }
    if (item.type === 'revoir')
      return go({ screen: 'review', key: item.key, support: item.support, from: item.id });
    // Le but vient de la porte empruntée : une proposition pour combler un retard, ou un brouillon qui garde le sien.
    return go({
      screen: 'review',
      key: item.key,
      intent: item.type === 'inviter' ? 'rythme' : undefined,
    });
  };
  const focus = primary
    ? el(
        'section',
        { className: 'focus' },
        el('h1', { textContent: primary.title, tabIndex: -1 }),
        el('p', { textContent: primary.why }),
        button(primary.action, () => act(primary), 'primary'),
        primary.facts &&
          el(
            'details',
            {},
            el('summary', { textContent: 'Pourquoi cette proposition' }),
            primary.facts.map((f) => el('p', { textContent: f })),
          ),
        primary.type === 'inviter' &&
          button(
            `Pas pour ${when(t.m, primary.date)}`,
            () => {
              log({ type: 'refusal', key: primary.key });
              home('Écarté. Rien d’autre ne sera proposé pour ce jour.', journal.at(-1).id);
            },
            'quiet',
          ),
        primary.type === 'fermeture' &&
          button(
            'Ne rien annoncer',
            () => {
              log({ type: 'refusal', key: primary.key });
              home('Aucune annonce ne sera préparée.', journal.at(-1).id);
            },
            'quiet',
          ),
      )
    : el(
        'section',
        { className: 'focus' },
        el('h1', { textContent: 'Rien à décider', tabIndex: -1 }),
      );

  screen(
    null,
    [
      route.message &&
        el(
          'div',
          { className: 'note', role: 'status' },
          route.message,
          route.undo &&
            button('Annuler', () => {
              journal = read('journal', []).filter((e) => e.id !== route.undo);
              write('journal', journal);
              recall();
              home('Décision annulée.');
            }),
        ),
      focus,
      later.length > 0 && [
        el('h2', { textContent: 'Peut attendre' }),
        later.map((item) => button(item.text, () => act(item), 'row')),
      ],
      handled.length > 0 && [
        el('h2', { textContent: 'Pris en charge' }),
        handled.map((item) => {
          if (item.type === 'envoye') return el('p', { className: 'line', textContent: item.text });
          if (item.type === 'retenu')
            return button(item.text, () => go({ screen: 'history', id: item.id }), 'row');
          return button(
            item.text,
            () =>
              go({
                screen: 'review',
                key: item.key,
                support: item.support ?? 'email',
                from: item.id,
              }),
            'row',
          );
        }),
      ],
    ],
    [
      camera('Photographier', primary ? '' : 'primary'),
      button('Préparer une annonce', () => go({ screen: 'plan' }), 'quiet'),
    ],
  );
}

/* ───────── A : préparer à l'avance ───────── */
function drawPlan() {
  const rows = openDates(m, 6)
    .filter((d) => !m.facts.full[d])
    .map((date) => {
      const closed = m.facts.closed[date];
      const dish = m.house.dishes[m.facts.dish[date]?.dishId]?.name;
      if (!closed && !dish) return null;
      return button(
        `${Cap(when(m, date))} : ${closed ? 'fermeture' : dish}`,
        () =>
          go({
            screen: 'review',
            key: `${closed ? 'fermeture' : 'service'}:${date}`,
            intent: 'annonce',
          }),
        'row',
      );
    })
    .filter(Boolean);
  for (const [date] of Object.entries(m.facts.closed)) {
    if (date > clockNow.at.slice(0, 10) && !openDates(m, 6).includes(date))
      rows.push(
        button(
          `${Cap(when(m, date))} : fermeture`,
          () => go({ screen: 'review', key: `fermeture:${date}` }),
          'row',
        ),
      );
  }
  screen(
    'Annoncer quoi ?',
    rows.length ? rows : [el('p', { textContent: 'Aucun plat n’est encore inscrit à la carte.' })],
  );
}

/* ───────── La relecture, commune aux deux entrées ───────── */
function bestPhoto(key) {
  const { dishId } = occasion(m, key);
  return (
    m.photos.filter((p) => p.dishId === dishId && !p.withdrawn && key.startsWith('service')).at(-1)
      ?.id ?? null
  );
}

/** Le brouillon tel qu'il est, sinon la proposition : rien n'est écrit tant que rien n'est changé. */
function working(key, support, from) {
  const validated = m.validations.find((v) =>
    from ? v.id === from : v.key === key && v.support === (support ?? 'email'),
  );
  const saved = m.drafts.get(key);
  const base =
    saved ??
    (validated && {
      support: validated.support,
      photoId: validated.photoId,
      snapshot: validated.snapshot,
      intent: validated.intent,
      subject: validated.snapshot.manual.subject ? validated.snapshot.subject : undefined,
      mot: validated.snapshot.manual.mot ? validated.snapshot.mot : undefined,
    });
  const draft = { key, support: 'email', photoId: bestPhoto(key), ...base };
  if (support) draft.support = support;
  // Une porte explicite l'emporte ; sinon le but déjà enregistré ; une photo seule n'en dit rien.
  draft.intent = key.startsWith('fermeture')
    ? 'service'
    : (route.intent ?? draft.intent ?? 'annonce');
  return {
    draft,
    saved,
    validated: m.validations.find((v) => v.key === key && v.support === draft.support),
  };
}

function keep(draft, changes_ = {}) {
  const next = { ...draft, ...changes_ };
  next.snapshot ??= snapshot(compose(m, next));
  const { key, ...rest } = next;
  log({ type: 'draft', key, draft: rest });
  return next;
}

function drawReview() {
  const { key } = route;
  const [kind, date] = key.split(':');
  const { draft, saved, validated } = working(key, route.support, route.from);
  if (kind === 'service' && !m.facts.dish[date])
    return home('Le plat de ce jour n’est pas encore inscrit à la carte.');
  const content = compose(m, draft);
  const { support } = draft;
  const email = support === 'email';
  const photo = m.photos.find((p) => p.id === draft.photoId);
  const usable = photo && !photo.withdrawn && photoFits(photo, support);
  const granted = usable && photo.rights[support]?.state === 'allowed';
  const at = email ? sendAt(m, date) : null;
  // Une information de service va à tous les contacts autorisés ; le plafond de 168 h ne vaut que pour les invitations.
  const reach = !email
    ? null
    : kind === 'service'
      ? audience(m, journal, date, at, validated?.id).ids
      : audienceAll();
  const stops = blockers(
    m,
    {
      key,
      support,
      photoId: usable ? photo.id : null,
      sendAt: at,
      audience: reach?.length === 0 ? ['—'] : null,
      id: validated?.id,
    },
    journal,
  ).filter((s) => s.code !== 'photo');
  const changed = changes(draft.snapshot, m, content);
  const followed = validated && !saved && follow(m, journal, validated);

  const notes = [
    photo?.withdrawn && 'La photo n’est plus autorisée. La composition sans photo la remplace.',
    photo &&
      !photo.withdrawn &&
      !usable &&
      `Cette photo est trop petite pour ${RIGHTS[support]} : la composition sans photo la remplace.`,
    ...changed.composed,
    ...changed.manual,
    ...stops.map((s) => s.text),
    followed?.history,
    followed?.state === 'programmee' && `Déjà programmée pour ${sendLabel(m, validated.sendAt)}.`,
    followed?.state === 'envoyee' && `Déjà envoyée ${sendLabel(m, validated.sendAt)} (simulation).`,
    followed?.state === 'prete' && 'Déjà marquée prête à publier.',
  ].filter(Boolean);

  const formats = el(
    'div',
    { className: 'formats', role: 'group', ariaLabel: 'Format' },
    Object.entries(SUPPORTS).map(([id, [label]]) => {
      const b = button(label, () => {
        if (saved) keep(draft, { support: id });
        go({ ...route, support: id, from: undefined });
      });
      b.setAttribute('aria-pressed', String(id === support));
      return b;
    }),
  );

  const blocked = stops.length > 0 || changed.manual.length > 0;
  const rights = el('input', { type: 'checkbox', id: 'rights', checked: granted });
  const warn = el('p', {
    className: 'note',
    hidden: true,
    role: 'alert',
    textContent: 'Cochez la case, ou retirez la photo dans « Modifier ».',
  });
  // Tout ce qui concerne la photo, au même endroit et avant la pièce : d'où vient le plat, l'originale, le droit.
  const about =
    photo &&
    !photo.withdrawn &&
    el(
      'section',
      { className: 'about-photo', ariaLabel: 'La photo' },
      el(
        'div',
        { className: 'source' },
        el('span', {
          textContent:
            photo.dishSource === 'confirme'
              ? 'Plat confirmé par vous'
              : 'Plat reconnu sur la photo, à vérifier',
        }),
        photo.hasCorrected &&
          button(
            photo.version === 'corrigee' ? 'Voir l’originale' : 'Voir la version ajustée',
            () => {
              log({
                type: 'photo_version',
                photoId: photo.id,
                version: photo.version === 'corrigee' ? 'originale' : 'corrigee',
              });
              render();
            },
          ),
      ),
      usable &&
        !blocked &&
        el(
          'label',
          { className: 'check' },
          rights,
          el('span', {
            textContent: `C’est le plat servi, et j’ai le droit d’utiliser la photo pour ${RIGHTS[support]}.`,
          }),
        ),
      warn,
    );

  const validate = () => {
    if (usable && !rights.checked) {
      warn.hidden = false;
      about.scrollIntoView({ block: 'center' });
      rights.focus({ preventScroll: true });
      return;
    }
    if (usable) {
      log({ type: 'photo_dish', photoId: photo.id, dishId: photo.dishId, certainty: 'confirme' });
      log({ type: 'photo_right', photoId: photo.id, support });
    }
    const motif =
      draft.intent === 'rythme'
        ? reason(m, journal, date, arbitrate(m, journal, date).reason)
        : draft.intent === 'service'
          ? 'Information de service.'
          : 'Annonce demandée par vous.';
    log({
      type: 'validation',
      key,
      support,
      validation: {
        sendAt: at,
        audience: reach,
        photoId: usable ? photo.id : null,
        snapshot: snapshot(compose(m, draft)),
        intent: draft.intent,
        motif,
      },
    });
    const done = journal.at(-1).id;
    const only = draft.intent === 'rythme' ? `, seulement si ${condition(m, date)}` : '';
    home(
      email
        ? `Programmée pour ${sendLabel(m, at)}${only}. Simulation : rien ne partira.`
        : 'Marquée prête à publier. Rien n’a été publié.',
      done,
    );
  };

  const primary = (() => {
    if (changed.manual.length) return button('Corriger mon texte', () => edit(draft), 'primary');
    if (stops.some((s) => ['complet', 'fermeture', 'passe'].includes(s.code)))
      return button('Revenir à aujourd’hui', () => home(), 'primary');
    if (stops.some((s) => s.code === 'lien' || s.code === 'recente'))
      return button(
        'Voir en publication',
        () => go({ ...route, support: 'instagram_post', from: undefined }),
        'primary',
      );
    return button(
      email ? `Programmer pour ${sendLabel(m, at)}` : 'Marquer prête à publier',
      validate,
      'primary',
    );
  })();

  // Avant le geste : pour qui, et à quelle condition. Le moment est écrit sur le bouton.
  const terms =
    email &&
    !blocked &&
    el(
      'div',
      { className: 'terms' },
      el('p', {
        textContent:
          reach.length === m.house.contacts
            ? `${reach.length} clients autorisés à la recevoir.`
            : `${reach.length} clients sur ${m.house.contacts} : les autres ont déjà eu une invitation cette semaine.`,
      }),
      draft.intent === 'rythme' &&
        el('p', {
          className: 'condition',
          textContent: `Envoi seulement si ${condition(m, date)}.`,
        }),
    );

  screen(
    kind === 'fermeture' ? `Fermé ${when(m, date)}` : `Votre invitation de ${when(m, date)}`,
    [
      formats,
      notes.map((text) => el('p', { className: 'note', textContent: text })),
      email &&
        el('p', { className: 'subject' }, el('span', { textContent: 'Objet ' }), content.subject),
      about,
      creation({
        house: m.house,
        content,
        support,
        photo: usable ? photoUrl(photo.id, photo.version) : null,
        demo: photo?.demo,
      }),
      el(
        'div',
        { className: 'pair after' },
        button('Plus tard', () => {
          keep(draft);
          home('Brouillon gardé.');
        }),
        button('Refuser', () => {
          if (validated) log({ type: 'cancel', validationId: validated.id });
          log({ type: 'refusal', key });
          home('Écarté. Rien d’autre ne sera proposé pour ce jour.', journal.at(-1).id);
        }),
      ),
    ],
    [terms, primary],
    true,
    button('Modifier', () => edit(draft), 'quiet'),
  );
}

const audienceAll = () => Array.from({ length: m.house.contacts }, (_, i) => `c${i}`);

/** Ce qui ne part plus : la raison du moment, ce qu'il en est aujourd'hui, et ce qui était prêt. Rien à faire ici. */
function drawHistory() {
  const t = today(clockNow.house, clockNow.at, journal, reglages);
  const v = t.followed.find((x) => x.id === route.id);
  const line = t.handled.find((x) => x.id === route.id);
  if (!v || !line) return home();
  const [kind, date] = v.key.split(':');
  const content = { ...v.snapshot, kind, date };
  const photo = m.photos.find((p) => p.id === v.photoId && !p.withdrawn);
  screen(
    `${kind === 'fermeture' ? 'Annonce' : 'Invitation'} de ${serviceName(m, date).split(' ')[0]} : ${v.state === 'non_partie' ? 'non partie' : 'ne partira pas'}`,
    [
      el('p', { textContent: line.text }),
      v.history && el('p', { className: 'note', textContent: `${v.history} ${v.reasons[0].text}` }),
      v.sendAt &&
        el('p', {
          textContent: `Elle devait partir ${longDay(v.sendAt.slice(0, 10))} à ${clock(v.sendAt.slice(11))}.`,
        }),
      v.motif && el('p', { textContent: `Au moment de la programmer : ${v.motif}` }),
      el('h2', { textContent: 'Ce qui était prêt' }),
      creation({
        house: m.house,
        content,
        support: v.support,
        photo: photo ? photoUrl(photo.id, photo.version) : null,
        demo: photo?.demo,
      }),
    ],
    [],
    true,
  );
}

/* Tout ce qui se corrige, dans une seule feuille */
function edit(draft) {
  const content = compose(m, draft);
  const [kind, date] = draft.key.split(':');
  const email = draft.support === 'email';
  const field = (id, label, value, props = {}) => {
    const input = el('input', { type: 'text', id, value: value ?? '', ...props });
    return {
      input,
      nodes: [el('label', { className: 'field', htmlFor: id, textContent: label }), input],
    };
  };
  const subject = field('subject', 'Objet de l’e-mail', content.subject, { maxLength: 90 });
  const mot = field(
    'mot',
    kind === 'fermeture'
      ? 'Un mot sur la fermeture'
      : 'Votre phrase, si elle apporte quelque chose',
    content.mot,
    { maxLength: 120 },
  );
  const remember_ = el('input', { type: 'checkbox', id: 'memorise' });
  const price =
    m.house.priceLabel &&
    kind === 'service' &&
    field(
      'price',
      'Prix de la formule, en euros',
      content.priceCents === null ? '' : String(content.priceCents / 100),
      { type: 'number', min: 0, step: '0.5', inputMode: 'decimal' },
    );
  const dish =
    kind === 'service' &&
    el(
      'select',
      { id: 'dish' },
      Object.values(m.house.dishes).map((d) =>
        el('option', { value: d.id, textContent: d.name, selected: d.id === content.dishId }),
      ),
    );

  const apply = () => {
    const next = {};
    if (email && subject.input.value.trim() !== content.subject)
      next.subject = subject.input.value.trim();
    if (mot.input.value.trim() !== content.mot) next.mot = mot.input.value.trim();
    if (remember_.checked) log({ type: 'preference', name: 'mot', value: mot.input.value.trim() });
    if (dish && dish.value !== content.dishId) {
      log({ type: 'fact', name: 'plat', date, dishId: dish.value });
      next.photoId = undefined;
    }
    const cents = price && Math.round(Number(price.input.value) * 100);
    if (price && price.input.value && cents !== content.priceCents)
      log({ type: 'fact', name: 'prix', value: cents });
    const merged = { ...draft, ...next };
    if (next.photoId === undefined && 'photoId' in next) merged.photoId = bestPhoto(draft.key);
    // Un texte corrigé par le gérant repart des faits d'aujourd'hui.
    merged.snapshot = undefined;
    keep(merged);
    sheet.close();
    go({ ...route, support: draft.support, from: undefined });
  };

  const photos = m.photos.filter((p) => !p.withdrawn);
  sheet.replaceChildren(
    el('h2', { id: 'sheet-title', textContent: 'Modifier' }),
    ...(email ? subject.nodes : []),
    ...mot.nodes,
    kind === 'service'
      ? el(
          'label',
          { className: 'check' },
          remember_,
          el('span', { textContent: 'Retenir cette phrase pour les prochaines' }),
        )
      : '',
    ...(price ? price.nodes : []),
    ...(dish
      ? [el('label', { className: 'field', htmlFor: 'dish', textContent: 'Plat de ce jour' }), dish]
      : []),
    el(
      'div',
      { className: 'stack' },
      button('Enregistrer', apply, 'primary'),
      el(
        'div',
        { className: 'pair' },
        camera('Prendre une photo'),
        button('Mes photos', () => $('#library').click()),
      ),
      draft.photoId
        ? button('Retirer la photo de ce message', () => {
            keep(draft, { photoId: null });
            sheet.close();
            render();
          })
        : '',
      !draft.photoId && photos.length
        ? button('Utiliser une photo gardée', () => {
            keep(draft, { photoId: photos.at(-1).id });
            sheet.close();
            render();
          })
        : '',
      m.drafts.has(draft.key)
        ? button(
            'Abandonner le brouillon',
            () => {
              log({ type: 'draft_deleted', key: draft.key });
              sheet.close();
              home('Brouillon abandonné.', journal.at(-1).id);
            },
            'quiet',
          )
        : '',
      button('Fermer', () => sheet.close(), 'quiet'),
    ),
  );
  sheet.showModal();
}

/* ───────── B : la photo d'abord ───────── */
export async function takeIn(file, provenance, demo = false) {
  if (!file) return;
  const forKey = sheet.open && route.screen === 'review' ? route.key : null;
  sheet.close();
  const here = clockNow;
  screen('Un instant', [
    el('p', { textContent: 'La photo reste sur ce téléphone.', role: 'status' }),
  ]);
  let result;
  try {
    result = await analyse(file);
  } catch {
    return go({ screen: 'retake', text: 'Cette photo ne s’ouvre pas.' });
  }
  if (here !== clockNow) return;
  if (result.block) return go({ screen: 'retake', text: ADVICE[result.block] });
  const photoId = `f${Date.now().toString(36)}`;
  const kept = await savePhoto(photoId, result);
  log({
    type: 'photo',
    photoId,
    provenance,
    demo,
    quality: result.quality,
    hasCorrected: Boolean(result.corrected),
    version: result.corrected ? 'corrigee' : 'originale',
  });
  if (forKey) {
    keep(working(forKey).draft, { photoId });
    return go({ ...route, screen: 'review', key: forKey });
  }
  const seen = recognition(here);
  if (seen.length === 1) {
    log({ type: 'photo_dish', photoId, dishId: seen[0], certainty: 'deduit' });
    return propose(photoId);
  }
  go({ screen: 'question', photoId, seen, lost: !kept });
}

function propose(photoId) {
  const photo = m.photos.find((p) => p.id === photoId);
  const verdict = assessPhoto(m, journal, photo);
  if (verdict.outcome !== 'inviter') return go({ screen: 'nothing', photoId, verdict });
  const current = m.drafts.get(verdict.key);
  if (current) keep({ ...current, key: verdict.key }, { photoId });
  // Studio propose ici parce que le service est en retard, pas parce qu'une photo a été prise.
  go({ screen: 'review', key: verdict.key, intent: current ? undefined : 'rythme' });
}

const shot = (photo) =>
  el('img', {
    className: 'photo',
    src: photoUrl(photo.id, photo.version) ?? '',
    alt: 'Votre photo',
  });

function drawRetake() {
  screen(
    'Il vaut mieux la reprendre',
    [el('p', { className: 'note', textContent: route.text })],
    [camera('Reprendre', 'primary'), button('Revenir à aujourd’hui', () => home(), 'quiet')],
  );
}

function drawQuestion() {
  const photo = m.photos.find((p) => p.id === route.photoId);
  if (!photo) return home();
  const answer = (dishId) => {
    log({ type: 'photo_dish', photoId: photo.id, dishId, certainty: 'confirme' });
    propose(photo.id);
  };
  const choices = route.seen?.length
    ? route.seen
    : [
        ...new Set(
          openDates(m, 5)
            .map((d) => m.facts.dish[d]?.dishId)
            .filter(Boolean),
        ),
      ].slice(0, 3);
  screen(
    'Quel plat est-ce ?',
    [shot(photo)],
    [
      choices.map((id) => button(m.house.dishes[id].name, () => answer(id))),
      route.seen?.length
        ? button('Un autre plat', () => go({ ...route, seen: [] }), 'quiet')
        : button('La salle ou la cuisine', () => answer(null), 'quiet'),
      button('Garder la photo sans répondre', () => home('Photo gardée.'), 'quiet'),
    ],
    true,
  );
}

function drawNothing() {
  const photo = m.photos.find((p) => p.id === route.photoId);
  if (!photo) return home();
  const v = assessPhoto(m, journal, photo); // réévalué : les faits ont pu changer
  const name = m.house.dishes[photo.dishId]?.name;
  const invite = v.outcome === 'inviter';
  const text = invite
    ? reason(m, journal, v.date, v.reason)
    : reason(m, journal, v.date ?? clockNow.at.slice(0, 10), v.reason);
  const showable = v.key && !['SERVICE_COMPLET', 'SERVICE_FERME'].includes(v.reason);
  const announce = (extra = {}) =>
    go({ screen: 'review', key: v.key, intent: 'annonce', ...extra });
  screen(
    invite ? 'Une invitation est possible' : 'Photo gardée',
    [
      shot(photo),
      text && el('p', { className: 'note', textContent: text }),
      name && el('p', { textContent: `Avec « ${name} ».` }),
    ],
    [
      invite
        ? button(
            'Préparer l’invitation',
            () => go({ screen: 'review', key: v.key, intent: 'rythme' }),
            'primary',
          )
        : button('Terminé', () => home(), 'primary'),
      v.override &&
        button(v.reason === 'prevu' ? 'Voir l’invitation prévue' : 'Préparer une annonce', () =>
          v.reason === 'prevu' ? go({ screen: 'review', key: v.key }) : announce(),
        ),
      showable &&
        !v.override &&
        !invite &&
        button('Montrer ce plat en story', () => announce({ support: 'story' }), 'quiet'),
      button(
        'Ce n’est pas ce plat',
        () => go({ screen: 'question', photoId: photo.id, seen: [] }),
        'quiet',
      ),
    ],
    true,
  );
}

/* ───────── La mémoire des photos ───────── */
function drawPhotos() {
  const items = [...m.photos].reverse().map((p) => {
    const label = m.house.dishes[p.dishId]?.name ?? 'La maison';
    return el(
      'button',
      { type: 'button', onclick: () => go({ screen: 'photo', photoId: p.id }) },
      el('img', { src: photoUrl(p.id, p.version) ?? '', alt: '' }),
      label,
    );
  });
  screen(
    'Vos photos',
    [
      items.length
        ? el('div', { className: 'grid' }, items)
        : el('p', { textContent: 'Aucune photo gardée.' }),
    ],
    [camera('Photographier', 'primary')],
  );
}

function drawPhoto() {
  const photo = m.photos.find((p) => p.id === route.photoId);
  if (!photo) return go({ screen: 'photos' });
  const verdict = assessPhoto(m, journal, photo);
  // Demander une annonce est une demande explicite : on ouvre la relecture, qui dit ce qui s'y oppose.
  const nothingToSell = ['SERVICE_COMPLET', 'SERVICE_FERME'].includes(verdict.reason);
  const announce = () => {
    if (m.drafts.has(verdict.key) || bestPhoto(verdict.key) !== photo.id)
      keep(working(verdict.key).draft, { photoId: photo.id });
    go({ screen: 'review', key: verdict.key, intent: 'annonce' });
  };
  const source = photo.dishId
    ? photo.dishSource === 'confirme'
      ? 'Confirmé par vous.'
      : 'Reconnu, à vérifier.'
    : '';
  let sure = false;
  const remove = button(
    'Supprimer la photo',
    () => {
      if (!sure) {
        sure = true;
        remove.textContent = 'Confirmer la suppression';
        return;
      }
      log({ type: 'photo_deleted', photoId: photo.id });
      deletePhoto(photo.id);
      go({ screen: 'photos' });
    },
    'quiet',
  );
  screen(
    m.house.dishes[photo.dishId]?.name ?? 'La maison',
    [
      shot(photo),
      el('p', {
        textContent: `Prise ${when(m, photo.takenAt.slice(0, 10)) === `ce ${m.house.period}` ? 'aujourd’hui' : longDay(photo.takenAt.slice(0, 10))}. ${source}`,
      }),
      photo.withdrawn &&
        el('p', {
          className: 'note',
          textContent:
            'L’autorisation est retirée : la photo n’apparaît plus dans aucune création.',
        }),
      !photo.withdrawn &&
        nothingToSell &&
        el('p', {
          className: 'note',
          textContent: reason(m, journal, verdict.date, verdict.reason),
        }),
    ],
    [
      !photo.withdrawn &&
        verdict.key &&
        !nothingToSell &&
        button('Préparer une annonce', announce, 'primary'),
      button('Changer le plat', () => go({ screen: 'question', photoId: photo.id, seen: [] })),
      !photo.withdrawn &&
        button(
          'Ne plus l’utiliser',
          () => {
            log({ type: 'photo_withdrawn', photoId: photo.id });
            render();
          },
          'quiet',
        ),
      remove,
    ],
    true,
  );
}

/* ───────── Démarrage, retour, horloge ───────── */
for (const [id, provenance] of [
  ['#camera', 'prise_dans_la_maison'],
  ['#library', 'importee_par_la_maison'],
]) {
  $(id).addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    takeIn(file, provenance);
  });
}

async function start() {
  clockNow = momentNow();
  journal = read('journal', []);
  reglages = reglagesNow();
  recall();
  await loadPhotos(m.photos.map((p) => p.id));
  const open = read('open', null);
  const same = open && open.clock.house === clockNow.house && open.clock.at === clockNow.at;
  route = same ? open : { screen: 'home' };
  render();
}

addEventListener('storage', async (e) => {
  if (e.key === 'lotf:demo' && e.newValue) {
    const { demoPhoto } = await import('./demo.mjs');
    return takeIn(await demoPhoto(JSON.parse(e.newValue)), 'prise_dans_la_maison', true);
  }
  if (['lotf:clock', 'lotf:journal', 'lotf:reglages'].includes(e.key)) {
    sheet.close();
    start();
  }
});
addEventListener('pageshow', (e) => {
  if (e.persisted) start();
});
start();
