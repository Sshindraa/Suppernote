/** Toutes les données sont fictives. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  adaptComposition,
  approveIdentity,
  changeIdentity,
  changeLogo,
  changeMenu,
  composeAnnouncement,
  composeDraft,
  composeFreeMessage,
  composeHouseMail,
  createHouseProfile,
  DIRECTION_IDS,
  nextDirection,
  followFreeMessage,
  forget,
  hasMailVersion,
  parseDraftSnapshot,
  parseHouseSnapshot,
  parsePreferences,
  pickPhoto,
  remember,
  reviseSnapshot,
  reviewSnapshot,
  sendProblems,
  suggestCorrections,
  whenLabel,
  withPhoto,
  type Announcement,
  type Communication,
  type HouseProfile,
  type HouseSnapshot,
  type Photo,
} from './index';

const at = '2027-01-11T08:00:00.000Z'; // un lundi
const sendAt = new Date(at);
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQ';
const site = { source: 'site' as const, observedAt: at };
const account = { source: 'account' as const, observedAt: at };
const links = {
  reservationUrl: 'https://reservation.exemple.invalid/r/essai',
  unsubscribeUrl: 'https://exemple.invalid/stop',
};

const fictive = (houseId: string, name: string, accent: string, serif = true): HouseProfile =>
  createHouseProfile({
    houseId,
    timezone: 'Europe/Paris',
    info: {
      name: { value: name, ...account },
      address: { value: '1 rue de l’Essai, Ville', ...account },
      cuisine: { value: 'Cuisine de saison', ...account },
      bookingUrl: { value: links.reservationUrl, ...account },
      hours: { value: [{ label: 'Lundi', value: 'fermé' }], ...site },
    },
    look: {
      accent: { value: accent, ...site },
      paper: { value: '#fdf6e8', ...site },
      headingFont: { value: { name: 'Une Police', kind: serif ? 'serif' : 'sans' }, ...site },
      logo: { dataUrl: PNG, source: 'site', rights: 'unknown' },
    },
  });

const photo = (profile: HouseProfile, subject: string): Photo => ({
  id: `photo-${profile.houseId}`,
  houseId: profile.houseId,
  kind: 'dish',
  subjects: [subject],
  rights: 'approved',
  width: 1200,
  menuVersion: profile.menuVersion,
});

const dish: Communication = {
  occasion: 'plat',
  subjectKey: 'risotto',
  facts: { subject: 'Risotto aux cèpes', date: '2027-01-14', meal: 'soir', price: 19.5 },
};
const draft = (profile: HouseProfile, communication: Communication = dish) => {
  const made = composeDraft(profile, communication, { sendAt });
  if (!made.ok) throw new Error(made.problems.join());
  return made;
};
const mail = (
  snapshot: HouseSnapshot,
  body = `Bonjour,\n\n${links.reservationUrl}\n\n${links.unsubscribeUrl}`,
) =>
  composeHouseMail({
    house: snapshot,
    body,
    photoDataUrl: JPEG,
    restaurant: { name: snapshot.name, formattedAddress: '1 rue de l’Essai' },
    ...links,
    purpose: 'preview',
  });
/** Ce que ferait un enregistrement puis un rechargement. */
const reload = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const uses = (snapshot: HouseSnapshot, type: string) =>
  JSON.stringify(snapshot.recipe).includes(`"t":"${type}"`);

describe('parcours complet d’un restaurant fictif', () => {
  it('accueil, correction permanente, nouvelle carte, ancienne communication conservée', () => {
    let house = fictive('essai', 'La Table d’essai', '#7a2e1d');
    let other = fictive('voisin', 'Le Comptoir d’à côté', '#1d5a7a', false);

    // Premier accueil : la présentation ne dit que ce que la fiche établit.
    const hello = draft(house, { occasion: 'presentation', facts: {} });
    expect(hello.suggestedMessage).toBe('Vous pouvez réserver votre table en ligne.');
    expect(hello.snapshot.headline).toBe('La Table d’essai');
    // Les horaires lus sur le site, non confirmés, ne sont pas publiés.
    expect(hello.snapshot.facts.lines).toBeUndefined();
    expect(() => reviewSnapshot(house, hello.snapshot, { by: 'g', at, message: 'm' })).toThrow(
      /approuvée/,
    );

    // « C'est nous », puis une première communication avec une photo autorisée.
    house = approveIdentity(house, at);
    house = { ...house, photos: [photo(house, 'risotto')] };
    const first = draft(house);
    expect(first.photo?.id).toBe('photo-essai');
    const message = `Bonjour,\n\n${links.reservationUrl}`;
    const approved = reviewSnapshot(house, first.snapshot, { by: 'g', at, message });
    const sent = mail(approved);
    expect(sent.html).toContain('cid:photo');
    expect(sent.html).toContain('Réserver une table');
    expect(sent.text).toContain('Risotto aux cèpes');
    expect(sent.text).toContain('19,5 €');
    expect(sent.text).toContain(`Réserver une table : ${links.reservationUrl}`);
    expect(sent.text).not.toContain('<');

    // « Sans photo », toujours : la suite en tient compte, après rechargement aussi.
    const plainOnce = draft(house, { ...dish, once: { plainer: true } });
    expect(plainOnce.snapshot.identity.fonts.title).toBe('neutre');
    expect(draft(house).snapshot.identity.fonts.title).toBe('classique');
    house = remember(house, { noPhoto: true }, { id: 'd1', at, by: 'g' });
    house = reload(house);
    const next = draft(house);
    expect(next.photo).toBeUndefined();
    expect(uses(next.snapshot, 'photo')).toBe(false);
    expect(next.snapshot.source.decisions).toEqual(['d1']);
    // L'autre restaurant n'a rien appris.
    expect(draft(other).snapshot.source.decisions).toEqual([]);

    // Retour sur la décision.
    house = forget(house, 'd1', at);
    expect(draft(house).photo?.id).toBe('photo-essai');

    // Nouvelle carte : la photo de l'ancien plat ne sort plus.
    house = changeMenu(house);
    const afterMenu = draft(house);
    expect(afterMenu.photo).toBeUndefined();
    expect(mail(afterMenu.snapshot).html).not.toContain('cid:photo');

    // Nouveau logo puis nouvelle identité : l'ancienne communication sort à l'identique.
    house = changeLogo(house, {
      dataUrl: `${PNG.slice(0, -1)}A`,
      source: 'restaurateur',
      rights: 'approved',
    });
    expect(house.identityApprovedAt).toBeUndefined();
    house = changeIdentity(house, { accent: { value: '#14532d', ...site } }, at);
    expect(draft(house).snapshot.identity.colors.accent).toBe('#14532d');
    expect(mail(reload(approved))).toEqual(sent);
    // Un brouillon fait avec l'ancienne identité ne peut plus être validé.
    expect(() =>
      reviewSnapshot(approveIdentity(house, at), first.snapshot, { by: 'g', at, message }),
    ).toThrow(/changé/);

    // Isolation : ni la photo ni la communication d'une maison ne passent chez l'autre.
    other = approveIdentity({ ...other, photos: [photo(house, 'risotto')] }, at);
    expect(pickPhoto(other, 'risotto')).toBeUndefined();
    expect(() => reviewSnapshot(other, approved, { by: 'g', at, message })).toThrow(/Autre/);
    expect(mail(draft(other).snapshot).html).not.toContain('#7a2e1d');
  });
});

describe('mémoire', () => {
  it('ne retient que des goûts', () => {
    for (const bad of [{ price: 19 }, { date: '2027-01-14' }, { lighter: 'oui' }, null])
      expect(() => parsePreferences(bad)).toThrow();
    const house = fictive('h', 'H', '#7a2e1d');
    expect(() => remember(house, { dish: 'risotto' }, { id: 'd', at, by: 'g' })).toThrow(/dish/);
    expect(() =>
      composeDraft(house, { ...dish, once: { places: 2 } as never }, { sendAt }),
    ).toThrow();
  });
});

describe('corrections', () => {
  const pork = {
    dish: 'Joue de porc au cidre',
    description: 'Cuite longuement, purée de céleri.',
    date: '2027-01-14',
    meal: 'soir' as const,
    price: 19,
  };
  const render = (made: ReturnType<typeof draft>) => mail(made.snapshot).html;
  const offered = (house: HouseProfile, input: Announcement) =>
    suggestCorrections(house, input, render);
  const html = (house: HouseProfile, input: Announcement) => {
    const made = composeAnnouncement(house, input);
    if (!made.ok) throw new Error(made.problems.join());
    return render(made);
  };

  it('chaque retouche proposée change l’e-mail, dans toutes les compositions', () => {
    for (const direction of DIRECTION_IDS)
      for (const withImage of [false, true]) {
        const base = approveIdentity(fictive('h', 'H', '#7a2e1d'), at);
        const house = remember(base, { direction }, { id: 'a', at, by: 'g' });
        const input = { ...pork, photo: withImage };
        const current = html(house, input);
        const found = offered(house, input);
        // Sans photo, toute composition a un décor à retirer.
        if (!withImage) expect(found.map((c) => c.key)).toContain('lighter');
        expect(found.map((c) => c.key).includes('noPhoto')).toBe(withImage);
        for (const correction of found)
          expect(html(house, { ...input, once: correction.once })).not.toBe(current);
      }
  });

  it('un choix se reprend, sans laisser de trace', () => {
    const house = fictive('h', 'H', '#7a2e1d');
    const input = { ...pork, photo: true };
    const [first] = offered(house, input);
    const back = offered(house, { ...input, once: first!.once }).find((c) => c.key === first!.key)!;
    expect(back.on).toBe(true);
    expect(back.once).toEqual({});
  });

  it('« Sans photo » tient quand le plat a une photo', () => {
    const house = fictive('h', 'H', '#7a2e1d');
    const made = composeAnnouncement(house, { ...pork, photo: true, once: { noPhoto: true } });
    if (!made.ok) throw new Error();
    expect(uses(made.snapshot, 'photo')).toBe(false);
    expect(uses(withPhoto(made.snapshot, true), 'photo')).toBe(false);
    expect(mail(withPhoto(made.snapshot, true)).html).not.toContain('cid:photo');
  });

  it('« Moins chargé » retenu s’applique, et s’oublie', () => {
    const busy = remember(
      fictive('h', 'H', '#7a2e1d'),
      { direction: 'affiche' },
      { id: 'a', at, by: 'g' },
    );
    const kept = reload(remember(busy, { lighter: true }, { id: 'd', at, by: 'g' }));
    expect(uses(draft(kept).snapshot, 'stripes')).toBe(false);
    expect(uses(draft(forget(kept, 'd', at)).snapshot, 'stripes')).toBe(true);
  });

  it('le message dit le plat avec les mots de la carte, sans phrase de remplissage', () => {
    const house = fictive('h', 'H', '#7a2e1d');
    const message = (input: Announcement) => {
      const made = composeAnnouncement(house, input);
      if (!made.ok) throw new Error();
      return made.suggestedMessage;
    };
    const closing = `${house.voice.closing}\n«Restaurant»`;
    expect(message({ ...pork, photo: false })).toBe(
      `${house.voice.greeting}\n\nCuite longuement, purée de céleri.\n\n«Lien de réservation»\n\n${closing}`,
    );
    expect(message({ ...pork, description: undefined, photo: false })).toBe(
      // Sans texte sur le plat, pas de salutation seule devant le bouton.
      `«Lien de réservation»\n\n${closing}`,
    );
  });
});

describe('compositions', () => {
  const recipe = (snapshot: HouseSnapshot) => JSON.stringify(snapshot.recipe);

  it('chaque direction a sa composition, avec et sans photo', () => {
    for (const has of [true, false]) {
      const all = DIRECTION_IDS.map((id) =>
        JSON.stringify(adaptComposition(id, { photo: has, lines: false })),
      );
      expect(new Set(all).size).toBe(DIRECTION_IDS.length);
    }
  });

  it('« ça ne nous ressemble pas » propose une autre composition, retenue ou non', () => {
    const base = fictive('h', 'H', '#7a2e1d');
    const first = draft(base).snapshot;
    const direction = nextDirection(base, first.source.direction);
    const once = draft(base, { ...dish, once: { direction } }).snapshot;
    expect(once.source.taste).toEqual({ direction });
    expect(recipe(once)).not.toBe(recipe(first));
    expect(draft(base).snapshot.recipe).toEqual(first.recipe);
    const kept = remember(base, { direction }, { id: 'd', at, by: 'g' });
    expect(draft(kept).snapshot.source.direction).toBe(direction);
    expect(parseDraftSnapshot(reload(once))).toEqual(once);
    expect(() => parsePreferences({ direction: 'inconnue' })).toThrow();
  });

  it('retirer la photo recompose sans trou et redemande une relecture', () => {
    const base = fictive('h', 'H', '#7a2e1d');
    const made = draft({ ...base, photos: [photo(base, 'risotto')] }).snapshot;
    const bare = withPhoto(made, false);
    expect(uses(made, 'photo')).toBe(true);
    expect(uses(bare, 'photo')).toBe(false);
    expect(bare.source.photoId).toBeUndefined();
    expect(bare.source.direction).toBe(made.source.direction);
    expect(withPhoto(bare, true).recipe).toEqual(made.recipe);
  });

  it('propose un message sans répéter le titre, la date ni le prix', () => {
    const made = draft(fictive('h', 'H', '#7a2e1d'), { ...dish, description: 'Riz {arborio}' });
    expect(made.suggestedMessage).toContain('Riz arborio');
    expect(made.suggestedMessage).not.toMatch(/Risotto|janvier|19/);
    expect(made.suggestedMessage).toContain('«Lien de réservation»');
  });
});

describe('textes', () => {
  const house = fictive('h', 'H', '#7a2e1d');

  it('sans réservation en ligne : ni bouton, ni promesse de table', () => {
    const info = { ...house.info, bookingUrl: undefined, hours: undefined };
    const made = draft({ ...house, info }, { occasion: 'presentation', facts: {} });
    expect(made.suggestedMessage).toBe('');
    expect(made.snapshot.booking).toBe(false);
    const sent = mail(made.snapshot);
    expect(sent.html + sent.text).not.toContain(links.reservationUrl);
    expect(sent.html + sent.text).not.toMatch(/table vous attend/i);
  });

  it('refuse des faits incomplets ou passés, sans lire le texte libre', () => {
    for (const [occasion, facts] of [
      ['conges', {}],
      ['horaires', {}],
      ['formule', { price: 16 }],
      ['plat', {}],
      ['plat', { subject: 'X', date: '2027-02-30' }],
      ['conges', { period: { from: '2027-02-21', to: '2027-02-15' } }],
      ['plat', { subject: 'X', date: '2027-01-10' }],
    ] as const)
      expect(composeDraft(house, { occasion, facts }, { sendAt }).ok).toBe(false);
  });

  it('un mot de la maison suit sa condition déclarée', () => {
    const words = [{ text: 'Ce soir', occasion: 'plat', when: 'same-day-evening' as const }];
    const facts = { subject: 'X', date: '2027-01-14', time: '19:30' };
    const kicker = (when: Date) => {
      const made = composeDraft({ ...house, words }, { occasion: 'plat', facts }, { sendAt: when });
      return made.ok ? made.snapshot.kicker : undefined;
    };
    expect(kicker(sendAt)).toBe('À la carte');
    expect(kicker(new Date('2027-01-14T09:00:00Z'))).toBe('Ce soir');
  });

  it('un « Ce soir » figé ne part ni un autre jour ni après un report', () => {
    const words = [{ text: 'Ce soir', occasion: 'plat', when: 'same-day-evening' as const }];
    const profile = approveIdentity({ ...house, words }, at);
    const sameDay = new Date('2027-01-14T09:00:00Z');
    const facts = { subject: 'X', date: '2027-01-14', time: '19:30' };
    const made = composeDraft(profile, { occasion: 'plat', facts }, { sendAt: sameDay });
    if (!made.ok) throw new Error(made.problems.join());
    const reviewed = reviewSnapshot(profile, made.snapshot, { by: 'g', at, message: 'm' });
    expect(sendProblems(reviewed, { message: 'm', sendAt: sameDay })).toEqual([]);
    expect(sendProblems(reviewed, { message: 'm', sendAt })).toHaveLength(1);
    expect(reviseSnapshot(reviewed, { date: '2027-01-21' }).kicker).toBe('À la carte');
  });

  it('des horaires « à partir du » restent vrais après leur début', () => {
    const facts = { date: '2027-01-04', lines: [{ label: 'Lundi', value: 'fermé' }] };
    expect(composeDraft(house, { occasion: 'horaires', facts }, { sendAt }).ok).toBe(true);
  });

  it('calcule la date affichée', () => {
    expect(whenLabel({ date: '2027-01-14', time: '19:30' }, 'plat')).toBe(
      'Jeudi 14 janvier · 19 h 30',
    );
    expect(whenLabel({ date: '2027-02-01' }, 'horaires')).toBe('À partir du lundi 1er février');
  });

  it('un engagement commercial n’apparaît que confirmé par le restaurateur', () => {
    const commitments = [{ text: 'Café offert', confirmedBy: '', confirmedAt: at }];
    const bad = { ...dish, facts: { ...dish.facts, commitments } };
    expect(composeDraft(house, bad, { sendAt }).ok).toBe(false);
    commitments[0]!.confirmedBy = 'g';
    expect(mail(draft(house, bad).snapshot).text).toContain('Café offert');
  });
});

describe('contrat', () => {
  const house = approveIdentity(fictive('h', 'H', '#7a2e1d'), at);
  const message = 'Venez le goûter.';
  const reviewed = reviewSnapshot(house, draft(house).snapshot, { by: 'g', at, message });
  const send = (snapshot: HouseSnapshot, template = message, when = sendAt) =>
    sendProblems(snapshot, { message: template, sendAt: when });

  it('un brouillon dont la photo n’est plus autorisée n’est pas validé', () => {
    const withPhoto = { ...house, photos: [photo(house, 'risotto')] };
    const made = draft(withPhoto);
    const review = { by: 'g', at, message };
    const refused = { ...withPhoto.photos[0]!, rights: 'refused' as const };
    for (const changed of [changeMenu(withPhoto), { ...withPhoto, photos: [refused] }])
      expect(() => reviewSnapshot(changed, made.snapshot, review)).toThrow(/photo/);
  });

  it('rien ne part sans relecture, modifié après elle, ou périmé', () => {
    expect(send(reviewed)).toEqual([]);
    expect(send(draft(house).snapshot)).toEqual(['message non relu']);
    expect(send(reviewed, 'Autre texte')).toEqual(['message modifié depuis la relecture']);
    expect(send(reviewed, message, new Date('2027-01-15T08:00:00Z'))).toHaveLength(1);
    expect(send(reviseSnapshot(reviewed, { date: '2027-01-21' }))).toEqual(['message non relu']);
    expect(() =>
      composeHouseMail({
        house: draft(house).snapshot,
        body: message,
        template: message,
        sendAt,
        purpose: 'send',
        restaurant: { name: 'H' },
        ...links,
      }),
    ).toThrow(/Envoi refusé/);
  });

  it('un prix ou une date corrigés changent l’e-mail et demandent une relecture', () => {
    const revised = reviseSnapshot(reviewed, { price: 22, date: '2027-01-21' });
    expect(mail(revised).text).toContain('22 €');
    expect(mail(revised).text).toContain('Jeudi 21 janvier');
    expect(revised.day).toBe('jeudi');
    expect(revised.review).toBeUndefined();
  });

  it('accepte ce qu’il produit, y compris avec le champ `day` de la version actuelle', () => {
    expect(parseHouseSnapshot(reload({ ...reviewed, day: '' }))).toBeTruthy();
    expect(hasMailVersion(reviewed)).toBe(true);
    // Un navigateur ne peut pas se déclarer relu.
    expect(() => parseDraftSnapshot(reviewed)).toThrow(/serveur/);
    expect(hasMailVersion({ shape: 'feuille', headline: 'X' })).toBe(false);
  });

  it('refuse version inconnue, clé inconnue, style injecté, couleur libre et composition géante', () => {
    const cases: [string, unknown][] = [
      ['v', { ...reviewed, v: 3 }],
      ['extra', { ...reviewed, extra: 1 }],
      ['pad', { ...reviewed, recipe: [{ t: 'message', pad: '0;background:url(x)' }] }],
      ['bloc', { ...reviewed, recipe: [{ t: 'script' }] }],
      ['champ de bloc', { ...reviewed, recipe: [{ t: 'message', onclick: 'x' }] }],
      ['couleur', { ...reviewed, identity: { ...reviewed.identity, colors: { paper: 'red' } } }],
      ['logo', { ...reviewed, logo: 'https://ailleurs.invalid/x.png' }],
      ['géante', { ...reviewed, recipe: Array.from({ length: 41 }, () => ({ t: 'message' })) }],
      ['prototype', { ...reviewed, recipe: [{ t: 'constructor' }] }],
    ];
    for (const [name, value] of cases) expect(() => parseHouseSnapshot(value), name).toThrow();
  });

  it('échappe le texte libre et les faits', () => {
    const made = draft(house, { ...dish, facts: { ...dish.facts, subject: '<img src=x>' } });
    expect(mail(made.snapshot, '<script>a()</script>').html).not.toMatch(/<script|<img src=x/);
  });

  it('rendu figé : le modifier demande une nouvelle version du contrat', () => {
    const { html, text } = mail(reviewed);
    const print = createHash('sha256')
      .update(html + text)
      .digest('hex')
      .slice(0, 16);
    expect(print).toMatchInlineSnapshot(`"26aff2c5dbd91861"`);
  });
});

describe('message libre', () => {
  const house = approveIdentity(fictive('h', 'H', '#7a2e1d'), at);
  const body = 'Bonjour {{customer.firstName}},\n\nNous fermons.\n\n{{unsubscribeUrl}}';
  const made = (subject: string, over: Partial<HouseProfile> = {}, message = body) =>
    composeFreeMessage({ ...house, ...over }, { subject, body: message, logo: PNG });
  const rendered = (snapshot: HouseSnapshot, text: string) =>
    composeHouseMail({
      house: snapshot,
      body: text,
      restaurant: { name: 'H' },
      ...links,
      purpose: 'preview',
    });

  it('n’habille que l’identité approuvée, avec le logo reçu et aucune date', () => {
    expect(composeFreeMessage(fictive('h', 'H', '#7a2e1d'), { subject: 'x', body })).toBeNull();
    const snapshot = made('Fermeture du 15 au 21 février')!;
    expect(snapshot).toMatchObject({ logo: PNG, headline: 'Fermeture du 15 au 21 février' });
    expect(snapshot.booking).toBe(false);
    expect(whenLabel(snapshot.facts, snapshot.occasion)).toBe('');
  });

  it('un objet long ou à personnaliser garde la présentation, sans grand titre', () => {
    const long = 'a'.repeat(121);
    for (const subject of [long, 'Pour {{customer.firstName}}', '']) {
      const snapshot = made(subject)!;
      expect(snapshot.headline).toBe('');
      expect(snapshot.logo).toBe(PNG);
      expect(() => parseHouseSnapshot(snapshot)).not.toThrow();
    }
    expect(made('a'.repeat(120))!.headline).toHaveLength(120);
    expect(followFreeMessage(made(long)!, { subject: 'Fermeture', body }, true).headline).toBe(
      'Fermeture',
    );
  });

  it('le bouton de réservation suit le lien posé, même page hors ligne', () => {
    const asked = `${body}\n{{ reservationLink }}`;
    expect(made('x', {}, asked)!.booking).toBe(true);
    // Une page coupée retient le départ ; elle ne retire pas le bouton relu.
    expect(made('x', { info: { ...house.info, bookingUrl: undefined } }, asked)!.booking).toBe(
      true,
    );
    expect(made('x')!.booking).toBe(false);
  });

  it('écrit le libellé de chaque lien une seule fois', () => {
    const snapshot = made('x', {}, '{{reservationLink}}')!;
    const { reservationUrl: book, unsubscribeUrl: stop } = links;
    for (const text of [
      `Réserver une table : ${book}\n\n${stop}`,
      `${book}\n\nSe désinscrire : ${stop}`,
    ]) {
      const { html, text: plain } = rendered(snapshot, text);
      expect(html).not.toMatch(/(Se désinscrire|Réserver une table)\s*:\s*<a/);
      expect(html).toContain(`href="${stop}"`);
      expect(plain.match(/Se désinscrire :/g)).toHaveLength(1);
      expect(plain.match(/Réserver une table :/g)).toHaveLength(1);
      expect(plain).toContain(`Se désinscrire : ${stop}`);
    }
  });
});
