import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHouseProfile } from '@suppernote/shared';
import { toApiError } from '@/lib/api-error';
import { nextSendSlot, previewHtml, publishedDishes } from './announce';
import { differences, rebase } from './rebase';
import AnnounceDishPage from './page';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  orgId: 'org_1',
}));
vi.mock('@/lib/api', () => ({ useApi: () => api }));
// Le navigateur de test ne sait pas décoder une image : seule la lecture de la photo est simulée.
const readShot = vi.hoisted(() => vi.fn());
const site = vi.hoisted(() => ({ role: 'OWNER' }));
vi.mock('./announce', async (original) => ({
  ...(await original<typeof import('./announce')>()),
  readShot,
}));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({ activeSite: { name: 'La Cantine', role: site.role } }),
}));

const dish = (name: string, price: string, description = '') => ({
  name,
  price,
  description,
  image: '',
});
const design = {
  font: 'Moderne',
  accent: '#be3d28',
  paper: '#fbf3e7',
  title: 'La Cantine',
  signature: '',
  logo: '',
  hidden: [] as string[],
  menu: [
    {
      name: 'Plats',
      image: '',
      dishes: [dish('Joue de porc', '17'), dish('Formule du midi', '21')],
    },
  ],
};

const account = { source: 'account', observedAt: '2027-01-01T00:00:00Z' } as const;
const house = {
  profile: createHouseProfile({
    houseId: 'house-1',
    timezone: 'Europe/Paris',
    info: {
      name: { value: 'La Cantine', ...account },
      bookingUrl: { value: 'https://suppernote.com/r/demo', ...account },
    },
    look: { accent: { value: '#be3d28', ...account } },
  }),
  knowledge: [],
  fingerprint: 'f1',
};

function mockApi(send: () => Promise<unknown> = async () => ({ data: {} })) {
  api.get.mockImplementation(async (path: string) =>
    path === 'marketing/house'
      ? { data: house }
      : path === 'marketing/segments'
        ? {
            data: [
              { id: 'segment-1', name: 'Habitués', systemKey: 'regulars_365d', isSystem: true },
            ], // gitleaks:allow (nom de segment)
          }
        : path === 'marketing/providers/readiness'
          ? { data: { sendsEnabled: true } }
          : { published: design },
  );
  api.post.mockImplementation(async (path: string) => {
    if (path === 'marketing/recipients/preview')
      return {
        data: {
          advice: { send: true, blocking: false, code: 'OK', message: '' },
          timeZone: 'Europe/Paris',
          groups: [
            {
              key: 'group',
              label: 'Groupe choisi',
              interest: 'INCONNU',
              recommended: true,
              ids: Array.from({ length: 12 }, (_, i) => `c${i}`),
            },
          ],
          excluded: [{ key: 'ALREADY_BOOKED', label: 'Déjà attendus', count: 2 }],
          limits: [],
          holdout: 0,
        },
      };
    if (path === 'marketing/fill-service/preview') return { data: { status: 'PLANNED' } };
    if (path === 'marketing/recipients/draft') return { data: { id: 'campaign-1' } };
    if (path.startsWith('marketing/photo-rights')) return { data: { granted: true } };
    if (path.startsWith('marketing/house')) return { data: house };
    if (path.endsWith('/send')) return send();
    return { data: {} };
  });
}

const calls = (path: string) => api.post.mock.calls.filter(([called]) => called === path);

/** Aucun service n'est supposé : le gérant le choisit. */
async function pickDish(date = '2027-01-07') {
  fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
  fireEvent.change(screen.getByLabelText('Date du service'), { target: { value: date } });
}

async function confirmSend() {
  await pickDish();
  await confirmReady();
}

async function confirmReady() {
  const open = await screen.findByRole('button', { name: /^Envoyer/ });
  await waitFor(() => expect(open).toBeEnabled());
  fireEvent.click(open);
  expect(await screen.findByText('Envoyer à 12 clients ?')).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: /^Envoyer/ }).at(-1)!);
}

describe('annoncer un plat', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    site.role = 'OWNER';
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
    // Midi à Paris : l'envoi immédiat est ouvert, quelle que soit l'heure de la machine.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-07T11:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('fait confirmer l’adresse de réponse quand l’envoi la réclame, sans perdre l’annonce', async () => {
    mockApi(async () => {
      throw toApiError(409, {
        error: 'REPLY_ADDRESS_UNVERIFIED',
        message: 'Confirmez l’adresse où vos clients vous répondront avant d’envoyer.',
      });
    });
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/reply-address'
        ? { data: { open: true, suggested: 'chef@maison-essai.fr', verified: null, pending: null } }
        : answer(path),
    );
    render(<AnnounceDishPage />);
    await confirmSend();
    expect(await screen.findByLabelText('Adresse de réponse')).toHaveValue('chef@maison-essai.fr');
    expect(screen.getByRole('button', { name: /^Envoyer/ })).toBeDisabled();
  });

  it('propose le prochain départ à 8 h hors des heures d’envoi', () => {
    expect(nextSendSlot(new Date('2027-01-07T11:00:00Z'))).toBeNull();
    expect(nextSendSlot(new Date('2027-01-07T19:30:00Z'))).toMatchObject({
      date: '2027-01-08',
      label: 'demain à 8 h',
      at: new Date('2027-01-08T07:00:00Z'),
    });
    expect(nextSendSlot(new Date('2027-01-07T05:00:00Z'))).toMatchObject({
      date: '2027-01-07',
      label: 'à 8 h',
    });
  });

  it('programme à 8 h une annonce composée le soir pour un service à venir', async () => {
    vi.setSystemTime(new Date('2027-01-07T20:30:00Z'));
    mockApi();
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
    // Aucune date n'est supposée tant que le gérant n'a pas choisi.
    expect(screen.getByLabelText('Date du service')).toHaveValue('');
    // Celui de ce soir sera passé au départ : c'est dit sous la date.
    fireEvent.change(screen.getByLabelText('Date du service'), {
      target: { value: '2027-01-07' },
    });
    expect(await screen.findByText(/ce service sera passé/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Date du service'), {
      target: { value: '2027-01-08' },
    });
    const open = await screen.findByRole('button', { name: /^Programmer demain à 8 h/ });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    expect(await screen.findByText('Programmer l’envoi à 12 clients ?')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /^Programmer demain à 8 h/ }).at(-1)!);

    expect(await screen.findByText('Envoi programmé')).toBeInTheDocument();
    expect(calls('marketing/campaigns/campaign-1/schedule')[0][1]).toEqual({
      scheduledAt: '2027-01-08T07:00:00.000Z',
    });
    expect(calls('marketing/campaigns/campaign-1/send')).toHaveLength(0);
  });

  it('montre dans l’aperçu le pied que l’e-mail portera', () => {
    const html = previewHtml(
      {
        shape: 'feuille',
        accent: '#623529',
        paper: '#fff8ee',
        name: 'La Cantine',
        signature: '',
        headline: 'Joue de porc',
        day: 'jeudi',
      },
      'Bonjour',
      { name: 'La Cantine', formattedAddress: '3 rue des Halles, 44000 Nantes' },
      {},
    );
    expect(html).toContain('La Cantine, 3 rue des Halles, 44000 Nantes');
    expect(html).toContain('Vous recevez ce message car');
  });

  it('dit que les réservations sont closes quand le service est passé', async () => {
    mockApi();
    const answer = api.post.getMockImplementation()!;
    api.post.mockImplementation(async (path: string) =>
      path === 'marketing/fill-service/preview'
        ? { data: { status: 'SERVICE_FULL', over: true } }
        : answer(path),
    );
    render(<AnnounceDishPage />);
    await pickDish();
    expect(
      await screen.findByText('Les réservations pour ce service sont closes.'),
    ).toBeInTheDocument();
  });

  it('garde le prix des plats rangés en entrées, desserts ou boissons', () => {
    const menu = ['Entrées', 'Desserts', 'Boissons', 'Formules'].map((name) => ({
      name,
      image: '',
      dishes: [dish('Tarte', '9')],
    }));
    expect(publishedDishes({ ...design, menu } as never).map((item) => item.price)).toEqual([
      '9\u00a0€',
      '9\u00a0€',
      '9\u00a0€',
      null,
    ]);
  });
  it('n’annonce pas un envoi qui serait retenu faute de plan de salle', async () => {
    mockApi();
    const answer = api.post.getMockImplementation()!;
    api.post.mockImplementation(async (path: string) =>
      path === 'marketing/fill-service/preview'
        ? { data: { status: 'CAPACITY_UNKNOWN' } }
        : answer(path),
    );
    render(<AnnounceDishPage />);
    await pickDish();
    expect(await screen.findByText(/Renseignez votre plan de salle/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Envoyer/ })).toBeNull();
  });
  it('ne reprend ni un prix ambigu ni une carte masquée', () => {
    expect(publishedDishes(design as never).map((item) => item.price)).toEqual(['17\u00a0€', null]);
    expect(publishedDishes({ ...design, hidden: ['carte'] } as never)).toEqual([]);
    expect(publishedDishes(null)).toEqual([]);
  });

  it('ne reprend de l’adresse de la page qu’un plat de la carte publiée', async () => {
    window.history.replaceState(null, '', '?plat=Caviar+offert&date=2027-01-09&service=midi');
    mockApi();
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
    expect(screen.queryByText(/Caviar offert/)).toBeNull();
    // La date demandée reste proposée.
    expect(screen.getByLabelText('Date du service')).toHaveValue('2027-01-09');
  });

  it('deux plats du même nom : demande lequel, et transmet sa rubrique', async () => {
    window.history.replaceState(null, '', '?plat=Saumon&date=2027-01-09&service=soir');
    mockApi();
    const answer = api.get.getMockImplementation()!;
    const menu = [
      { name: 'Entrées', image: '', dishes: [dish('Saumon', '14')] },
      { name: 'Plats', image: '', dishes: [dish('Saumon', '22')] },
    ];
    api.get.mockImplementation(async (path: string) =>
      path.endsWith('connect/site') ? { published: { ...design, menu } } : answer(path),
    );
    render(<AnnounceDishPage />);
    expect(await screen.findByText(/Plusieurs plats s’appellent « Saumon »/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Envoyer/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Saumon.*22/ }));
    const save = await screen.findByRole('button', { name: 'Enregistrer en brouillon' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await screen.findByText('Brouillon enregistré');
    expect(calls('marketing/recipients/draft')[0][1].houseDraft).toMatchObject({
      dish: 'Saumon',
      category: 'Plats',
      price: 22,
    });
  });

  /** Deux « Saumon » : une entrée à 14 €, un plat à 22 €. */
  function twinDishes(draft?: object) {
    mockApi();
    const answer = api.get.getMockImplementation()!;
    const menu = [
      { name: 'Entrées', image: '', dishes: [dish('Saumon', '14')] },
      { name: 'Plats', image: '', dishes: [dish('Saumon', '22')] },
    ];
    api.get.mockImplementation(async (path: string) =>
      path.endsWith('connect/site')
        ? { published: { ...design, menu } }
        : path === 'marketing/recipients/draft/campaign-9'
          ? { data: draft }
          : answer(path),
    );
  }
  const savedTwin = {
    id: 'campaign-9',
    status: 'DRAFT',
    subject: 'Mon objet',
    bodyTemplate: 'Avec des pommes de terre.\n\n{{unsubscribeUrl}}',
    targetServiceStart: '2027-01-09T19:00:00.000Z',
    updatedAt: '2027-01-07T08:00:00.000Z',
    photo: 'data:image/jpeg;base64,PLAT',
    house: { headline: 'Saumon', source: { dish: { name: 'Saumon', category: 'Plats' } } },
    segmentId: null,
    recipients: ['c1'],
  };
  const textbox = () =>
    screen.getByRole('textbox', { name: /Votre message/ }) as HTMLTextAreaElement;
  const switchTo = (price: number) => {
    fireEvent.click(screen.getByRole('button', { name: /Changer$/ }));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Saumon\\s*${price}`) }));
  };

  it('deux plats du même nom ne partagent ni texte ni précisions', async () => {
    twinDishes();
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /^Saumon\s*22/ }));
    fireEvent.change(screen.getByLabelText('Date du service'), {
      target: { value: '2027-01-09' },
    });
    fireEvent.change(textbox(), {
      target: { value: `Accompagné de pommes de terre.\n\n${textbox().value}` },
    });

    switchTo(14);
    expect(textbox().value).not.toContain('pommes de terre');
    // Ni même proposé : ces mots parlaient de l'autre plat.
    expect(screen.queryByRole('button', { name: 'Reprendre ces précisions' })).toBeNull();
    switchTo(22);
    expect(textbox().value).toContain('pommes de terre');

    switchTo(14);
    const save = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await screen.findByText('Brouillon enregistré');
    const [, sent] = calls('marketing/recipients/draft')[0];
    expect(sent.bodyTemplate).not.toContain('pommes de terre');
    expect(sent.houseDraft).toMatchObject({ category: 'Entrées', price: 14 });
  });

  it('brouillon repris : son texte et sa photo restent au plat de sa rubrique', async () => {
    twinDishes(savedTwin);
    // Sur cet appareil, le gérant était passé à l'entrée sans toucher au message.
    window.localStorage.setItem(
      'suppernote.annonce.org_1',
      JSON.stringify({
        dish: 'Saumon',
        category: 'Entrées',
        date: '2027-01-09',
        meal: 'soir',
        groupId: '',
        changed: ['dish'],
        draft: { id: 'campaign-9', updatedAt: savedTwin.updatedAt },
      }),
    );
    window.history.replaceState(null, '', '?id=campaign-9');
    render(<AnnounceDishPage />);
    await screen.findByRole('textbox', { name: /Votre message/ });
    expect(textbox().value).not.toContain('pommes de terre');
    expect(screen.queryByRole('button', { name: 'Reprendre ces précisions' })).toBeNull();
    expect(screen.queryByRole('img', { name: 'Photo de l’annonce' })).toBeNull();
    // Le prix enregistré était celui de l'autre plat : rien à signaler sur celui-ci.
    expect(screen.queryByText(/Votre carte indique maintenant/)).toBeNull();

    switchTo(22);
    expect(textbox().value).toContain('pommes de terre');
  });

  it('brouillon repris après un changement de service : son texte est proposé, pas réappliqué', async () => {
    twinDishes(savedTwin);
    window.localStorage.setItem(
      'suppernote.annonce.org_1',
      JSON.stringify({
        dish: 'Saumon',
        category: 'Plats',
        date: '2027-01-09',
        meal: 'midi',
        groupId: '',
        changed: ['service'],
        draft: { id: 'campaign-9', updatedAt: savedTwin.updatedAt },
      }),
    );
    window.history.replaceState(null, '', '?id=campaign-9');
    render(<AnnounceDishPage />);
    await screen.findByRole('textbox', { name: /Votre message/ });
    expect(textbox().value).not.toContain('pommes de terre');
    fireEvent.click(screen.getByRole('button', { name: 'Reprendre ces précisions' }));
    expect(textbox().value).toContain('pommes de terre');
  });

  it('en conflit, mon texte reste au plat pour lequel il a été écrit', () => {
    const mine = {
      dish: 'Saumon',
      category: 'Plats',
      date: '2027-01-09',
      meal: 'soir' as const,
      groupId: '',
      body: 'Avec des pommes de terre.',
      changed: ['body' as const],
    };
    const theirs = {
      ...savedTwin,
      house: { headline: 'Saumon', source: { dish: { name: 'Saumon', category: 'Entrées' } } },
    };
    expect(rebase(mine, theirs as never)).toMatchObject({ category: 'Plats', body: mine.body });
    expect(differences(mine, theirs as never)).toContainEqual({
      label: 'Plat',
      mine: 'Saumon (Plats)',
      theirs: 'Saumon (Entrées)',
    });
    // Sans texte à moi, le sien reste à son plat et n'est pas recopié comme le mien.
    expect(rebase({ ...mine, body: undefined, changed: ['dish'] }, theirs as never).body).toBe(
      undefined,
    );
  });

  it('photo prise avant de départager deux homonymes : elle va au premier choisi, lui seul', async () => {
    window.history.replaceState(null, '', '?id=campaign-9');
    // Sans rubrique enregistrée, le brouillon ne dit pas lequel des deux il montre.
    twinDishes({ ...savedTwin, house: { headline: 'Saumon' } });
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /^Saumon\s*22/ }));
    expect(textbox().value).toContain('pommes de terre');
    expect(await screen.findByRole('img', { name: 'Photo de l’annonce' })).toHaveAttribute(
      'src',
      'data:image/jpeg;base64,PLAT',
    );
    switchTo(14);
    expect(textbox().value).not.toContain('pommes de terre');
    expect(screen.queryByRole('img', { name: 'Photo de l’annonce' })).toBeNull();
  });

  it('écart avec la carte à l’envoi : rien ne part sans que le gérant le maintienne', async () => {
    const card = 'a'.repeat(64);
    const fact =
      'Le message annonce 15 €, votre carte en ligne indique 17 € pour « Joue de porc ».';
    mockApi(async () => {
      if (calls('marketing/campaigns/campaign-1/send').length === 1)
        throw toApiError(409, { error: 'CARD_CHECK', message: fact, card });
      return { data: {} };
    });
    render(<AnnounceDishPage />);
    await confirmSend();
    expect(await screen.findByText(fact)).toBeInTheDocument();
    expect(screen.queryByText('Envoi lancé')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Maintenir et envoyer' }));
    expect(await screen.findByText('Envoi lancé')).toBeInTheDocument();
    expect(calls('marketing/campaigns/campaign-1/send').map(([, body]) => body)).toEqual([
      undefined,
      { keepCard: card },
    ]);
  });

  it('prix changé pendant la saisie : relit la carte et garde le texte', async () => {
    mockApi();
    let price = '17';
    const get = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path.endsWith('connect/site')
        ? {
            published: {
              ...design,
              menu: [{ name: 'Plats', image: '', dishes: [dish('Joue de porc', price)] }],
            },
          }
        : get(path),
    );
    const post = api.post.getMockImplementation()!;
    api.post.mockImplementation(async (path: string, body: unknown) => {
      if (path === 'marketing/recipients/draft') {
        price = '19';
        throw toApiError(409, { error: 'CARD_CHANGED', message: 'Votre carte a changé.' });
      }
      return post(path, body);
    });
    render(<AnnounceDishPage />);
    await pickDish();
    const message = document.querySelector('textarea')!;
    fireEvent.change(message, { target: { value: 'Joue de porc à 17 €, comme chez nous.' } });
    const save = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    expect(await screen.findByText(/Vérifiez le montant dans le message/)).toHaveTextContent(
      'Votre carte indique maintenant 19',
    );
    expect(message).toHaveValue('Joue de porc à 17 €, comme chez nous.');
  });

  it('prix écarté : le dit près du plat, et ajoute au message les mots du gérant', async () => {
    mockApi();
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Formule du midi/ }));
    fireEvent.change(screen.getByLabelText('Date du service'), {
      target: { value: '2027-01-07' },
    });

    expect(
      await screen.findByText(/Le prix de 21\s€ n’est pas dans l’annonce/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Préciser ce prix' }));
    fireEvent.change(screen.getByLabelText(/Ce que vous servez pour 21\s€/), {
      target: { value: 'entrée, plat et café.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter au message' }));

    expect(screen.queryByText(/n’est pas dans l’annonce/)).toBeNull();
    const message = screen.getByRole('textbox', { name: /Votre message/ }) as HTMLTextAreaElement;
    // Avant le lien de réservation, et sans mot que la carte n'a pas dit.
    expect(message.value).toMatch(/21\s€ : entrée, plat et café\.\n\n«Lien de réservation»/);
    expect(screen.getByText(/Ajouté au message/)).toBeInTheDocument();

    // Un autre montant écrit pour ce plat : on le fait vérifier, sans proposer d'en ajouter un second.
    fireEvent.change(message, { target: { value: '19 € ce midi.' } });
    expect(screen.getByText(/Vérifiez le montant dans le message/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Préciser ce prix' })).toBeNull();
  });

  it('un plat sans prix à la carte : rien à préciser', () => {
    const [plat] = publishedDishes({
      ...design,
      menu: [{ name: 'Plats', image: '', dishes: [dish('Menu du marché', '')] }],
    } as never);
    expect(plat.heldPrice).toBeUndefined();
  });

  it('le bouton d’envoi dit à combien de clients, sur téléphone seulement', async () => {
    mockApi();
    render(<AnnounceDishPage />);
    await pickDish();
    const send = await screen.findByRole('button', { name: /^Envoyer/ });
    const count = within(send).getByText(/à 12 clients/);
    expect(count).toHaveClass('lg:hidden');
    expect(within(send).getByText('l’annonce')).toHaveClass('hidden', 'lg:inline');
  });

  it('premier envoi : l’adresse se confirme à la relecture, le brouillon reste possible', async () => {
    mockApi();
    const preview = api.post.getMockImplementation()!;
    api.post.mockImplementation(async (path: string, body?: unknown) => {
      const answer = await preview(path, body);
      return path === 'marketing/recipients/preview'
        ? { data: { ...answer.data, replyAddressNeeded: true } }
        : answer;
    });
    let verified: string | null = null;
    const read = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/reply-address'
        ? { data: { open: true, suggested: 'chef@maison-essai.fr', verified, pending: null } }
        : read(path),
    );
    api.put.mockResolvedValue({
      data: {
        open: true,
        suggested: null,
        verified: null,
        pending: { email: 'chef@maison-essai.fr', expired: false },
      },
    });
    render(<AnnounceDishPage />);
    await pickDish();

    // Demandée avant tout clic sur « Envoyer », qui attend.
    expect(await screen.findByLabelText('Adresse de réponse')).toHaveValue('chef@maison-essai.fr');
    const send = screen.getByRole('button', { name: /^Envoyer/ });
    expect(send).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Enregistrer en brouillon' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Recevoir le lien de confirmation' }));
    expect(await screen.findByText('En attente')).toBeInTheDocument();
    // Retour depuis la messagerie.
    verified = 'chef@maison-essai.fr';
    fireEvent.focus(window);
    await waitFor(() => expect(send).toBeEnabled());
    expect(screen.queryByText('En attente')).toBeNull();
    expect(screen.getByText(/Joue de porc/, { selector: 'button span' })).toBeInTheDocument();
    expect(calls('marketing/campaigns/campaign-1/send')).toHaveLength(0);
  });

  it('après un changement de service, propose les précisions sans les remettre seules', async () => {
    mockApi();
    render(<AnnounceDishPage />);
    await pickDish();
    const message = () =>
      screen.getByRole('textbox', { name: /Votre message/ }) as HTMLTextAreaElement;
    fireEvent.change(message(), {
      target: { value: `Seulement à midi, au comptoir.\n\n${message().value}` },
    });
    fireEvent.change(screen.getByLabelText('Date du service'), {
      target: { value: '2027-01-08' },
    });

    expect(message().value).not.toContain('au comptoir');
    expect(screen.getByText('Seulement à midi, au comptoir.')).toBeInTheDocument();
    expect(screen.getByText(/Vos précisions pour jeudi 7 janvier, soir/)).toBeInTheDocument();
    // Gardé si la page se recharge, le temps d'aller confirmer son adresse par exemple.
    await waitFor(() =>
      expect(window.localStorage.getItem('suppernote.annonce.org_1')).toContain('"previous"'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reprendre ces précisions' }));
    expect(message().value).toContain('Seulement à midi, au comptoir.');
    expect(screen.queryByRole('button', { name: 'Reprendre ces précisions' })).toBeNull();
  });

  it('envoie l’annonce du plat choisi, liée à son service', async () => {
    mockApi();
    render(<AnnounceDishPage />);
    await confirmSend();

    expect(await screen.findByText('Envoi lancé')).toBeInTheDocument();
    const [, body] = calls('marketing/recipients/draft')[0];
    expect(screen.queryByText(/2 ont déjà réservé/)).toBeNull();
    expect(body.recipients).toHaveLength(12);
    expect(body.segmentId).toBeUndefined();
    expect(body).toMatchObject({
      channel: 'EMAIL',
      goal: 'occasion',
      target: { service: 'soir' },
    });
    // Le titre, la date et le prix sont déjà dans l'habillage : le message ne les répète pas.
    expect(body.bodyTemplate).not.toMatch(/Voici le plat|envie de vous le faire découvrir/);
    expect(body.bodyTemplate).not.toContain('17');
    expect(body.bodyTemplate).toContain('{{reservationLink}}');
    expect(body.bodyTemplate).toContain('{{unsubscribeUrl}}');
    // L'habillage est composé par le serveur : seuls les faits et la version vue partent.
    expect(body.house).toBeUndefined();
    expect(body.houseDraft).toMatchObject({
      fingerprint: 'f1',
      dish: 'Joue de porc',
      meal: 'soir',
      price: 17,
    });
    expect(calls('marketing/campaigns/campaign-1/prepare')).toHaveLength(1);
    expect(calls('marketing/campaigns/campaign-1/send')).toHaveLength(1);
  });

  it('dit qui est écarté et n’envoie qu’aux clients gardés', async () => {
    mockApi();
    const answer = api.post.getMockImplementation()!;
    api.post.mockImplementation(async (path: string, body: unknown) =>
      path === 'marketing/recipients/people'
        ? { data: { total: 1, people: [{ id: 'c3', name: 'Alice', fact: '' }] } }
        : answer(path, body),
    );
    render(<AnnounceDishPage />);
    await pickDish();
    expect(await screen.findByText('2 ont déjà réservé.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Voir la sélection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Voir les clients' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retirer Alice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer en brouillon' }));

    expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
    const { recipients } = calls('marketing/recipients/draft')[0][1];
    expect(recipients).toHaveLength(11);
    expect(recipients).not.toContain('c3');
  });

  it('ne laisse pas envoyer quand les envois sont désactivés', async () => {
    mockApi();
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/providers/readiness' ? { data: { sendsEnabled: false } } : answer(path),
    );
    render(<AnnounceDishPage />);
    await pickDish();
    expect(await screen.findByText(/Envois désactivés/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Envoyer/ })).toBeNull();
    expect(calls('marketing/recipients/draft')).toHaveLength(0);
  });
  it('ne promet aucun départ tant que les envois ne sont pas vérifiés', async () => {
    vi.setSystemTime(new Date('2027-01-07T20:30:00Z'));
    mockApi();
    const answer = api.get.getMockImplementation()!;
    let reply: (value: unknown) => void;
    let readiness = new Promise<unknown>((_, reject) => (reply = reject));
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/providers/readiness' ? readiness : answer(path),
    );
    render(<AnnounceDishPage />);
    await pickDish('2027-01-09');
    const save = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
    await waitFor(() => expect(save).toBeEnabled());
    const promise = () =>
      screen.queryByText(/partirait|partira/) ??
      screen.queryByRole('button', { name: /Programmer|Envoyer l’annonce/ });
    expect(screen.getByText('Vérification des envois…')).toBeInTheDocument();
    expect(promise()).toBeNull();

    reply!(new Error('offline'));
    expect(await screen.findByText(/n’ont pas pu être vérifiés/)).toBeInTheDocument();
    expect(promise()).toBeNull();
    expect(save).toBeEnabled();

    readiness = Promise.resolve({ data: { sendsEnabled: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(
      await screen.findByRole('button', { name: /^Programmer demain à 8 h/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Après votre confirmation/)).toBeInTheDocument();
    expect(screen.getByLabelText('Date du service')).toHaveValue('2027-01-09');
    expect(calls('marketing/recipients/draft')).toHaveLength(0);
  });
  it('enregistre un brouillon sans rien envoyer, même envois coupés', async () => {
    mockApi();
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/providers/readiness' ? { data: { sendsEnabled: false } } : answer(path),
    );
    render(<AnnounceDishPage />);
    await pickDish();
    const save = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
    expect(calls('marketing/recipients/draft')).toHaveLength(1);
    expect(calls('marketing/campaigns/campaign-1/prepare')).toHaveLength(0);
    expect(calls('marketing/campaigns/campaign-1/send')).toHaveLength(0);
  });

  it('ne crée pas de doublon quand l’envoi est refusé', async () => {
    mockApi(async () => {
      throw toApiError(503, { error: 'MARKETING_SENDS_DISABLED' });
    });
    render(<AnnounceDishPage />);
    await confirmSend();

    expect(
      await screen.findByText('L’envoi de messages n’est pas encore ouvert sur votre compte.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Envoi lancé')).not.toBeInTheDocument();
    expect(calls('marketing/recipients/draft')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /^Envoyer/ })).toBeNull();
  });

  it('part d’une photo et envoie exactement la version affichée', async () => {
    mockApi();
    vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    readShot.mockResolvedValue({
      original: 'data:image/jpeg;base64,AVANT',
      corrected: 'data:image/jpeg;base64,APRES',
      advice: '',
    });
    render(<AnnounceDishPage />);
    fireEvent.change(await screen.findByLabelText('Choisir une photo'), {
      target: { files: [new File(['x'], 'plat.jpg', { type: 'image/jpeg' })] },
    });
    const shown = await screen.findByRole('img', { name: 'Photo de l’annonce' });
    expect(shown).toHaveAttribute('src', 'data:image/jpeg;base64,APRES');
    fireEvent.click(screen.getByRole('button', { name: 'Voir l’originale' }));
    expect(shown).toHaveAttribute('src', 'data:image/jpeg;base64,AVANT');

    // La photo prise avant de choisir le plat reste celle de l'annonce.
    await pickDish();
    const save = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
    expect(calls('marketing/recipients/draft')[0][1].photo).toBe('data:image/jpeg;base64,AVANT');
    vi.unstubAllGlobals();
  });

  it('photo non autorisée : l’annonce part sans elle, une case suffit à la joindre', async () => {
    mockApi();
    let granted = false;
    const answer = api.post.getMockImplementation()!;
    api.post.mockImplementation(async (path: string, body: unknown) => {
      if (path === 'marketing/photo-rights') granted = true;
      return path.startsWith('marketing/photo-rights')
        ? { data: { granted, ...(granted && { grantedAt: '2027-01-07T11:00:00Z' }) } }
        : answer(path, body);
    });
    readShot.mockResolvedValue({
      original: 'data:image/jpeg;base64,AVANT',
      advice: '',
      source: 'a'.repeat(64),
    });
    URL.createObjectURL = () => 'blob:photo';
    URL.revokeObjectURL = () => {};
    render(<AnnounceDishPage />);
    fireEvent.change(await screen.findByLabelText('Choisir une photo'), {
      target: { files: [new File(['x'], 'plat.jpg', { type: 'image/jpeg' })] },
    });
    await pickDish();
    const box = await screen.findByRole('checkbox', { name: /J’ai le droit d’utiliser/ });
    expect(box).not.toBeChecked();

    await confirmReady();
    await waitFor(() => expect(calls('marketing/campaigns/campaign-1/send')).toHaveLength(1));
    expect(calls('marketing/recipients/draft')[0][1]).not.toHaveProperty('photo');
  });

  it('confirmer une fois rattache la photo, sans autre question ensuite', async () => {
    mockApi();
    let granted = false;
    const answer = api.post.getMockImplementation()!;
    api.post.mockImplementation(async (path: string, body: unknown) => {
      if (path === 'marketing/photo-rights') granted = true;
      return path.startsWith('marketing/photo-rights')
        ? { data: { granted, ...(granted && { grantedAt: '2027-01-07T11:00:00Z' }) } }
        : answer(path, body);
    });
    readShot.mockResolvedValue({
      original: 'data:image/jpeg;base64,AVANT',
      advice: '',
      source: 'a'.repeat(64),
    });
    URL.createObjectURL = () => 'blob:photo';
    URL.revokeObjectURL = () => {};
    render(<AnnounceDishPage />);
    fireEvent.change(await screen.findByLabelText('Choisir une photo'), {
      target: { files: [new File(['x'], 'plat.jpg', { type: 'image/jpeg' })] },
    });
    await pickDish();
    fireEvent.click(await screen.findByRole('checkbox', { name: /J’ai le droit d’utiliser/ }));
    await waitFor(() =>
      expect(screen.queryByRole('checkbox', { name: /J’ai le droit/ })).toBeNull(),
    );
    expect(await screen.findByText(/Droits confirmés le 07\/01\/2027/)).toBeInTheDocument();
  });

  it('sans service choisi, n’annonce aucun jour et ne permet ni envoi ni brouillon', async () => {
    mockApi();
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));

    const preview = await screen.findByTitle('Aperçu de « Joue de porc »');
    expect(preview.getAttribute('srcdoc')).toContain('Joue de porc');
    expect(preview.getAttribute('srcdoc')).not.toMatch(/jeudi|janvier|dîner/i);
    expect(screen.queryByRole('button', { name: /^Envoyer/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enregistrer en brouillon' })).toBeDisabled();
  });

  it('garde l’annonce quand personne ne peut la recevoir', async () => {
    mockApi();
    const answer = api.post.getMockImplementation()!;
    api.post.mockImplementation(async (path: string, body: unknown) =>
      path === 'marketing/recipients/preview'
        ? {
            data: {
              advice: { send: false, blocking: false, code: 'NOBODY_LEFT', message: 'Personne.' },
              timeZone: 'Europe/Paris',
              groups: [],
              excluded: [],
              limits: [],
              holdout: 0,
            },
          }
        : answer(path, body),
    );
    render(<AnnounceDishPage />);
    await pickDish();
    const save = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
    await waitFor(() => expect(save).toBeEnabled());
    expect(screen.queryByRole('button', { name: /^Envoyer/ })).toBeNull();
    fireEvent.click(save);

    expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
    expect(calls('marketing/recipients/draft')[0][1].recipients).toEqual([]);
  });

  it('reprend un brouillon avec son texte et son public, puis le réenregistre', async () => {
    mockApi();
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/recipients/draft/campaign-9'
        ? {
            data: {
              id: 'campaign-9',
              status: 'DRAFT',
              subject: 'Mon objet',
              bodyTemplate: 'Bonjour {{customer.firstName}}, à jeudi.\n\n{{unsubscribeUrl}}',
              targetServiceStart: '2027-01-09T11:00:00.000Z',
              updatedAt: '2027-01-07T08:00:00.000Z',
              photo: null,
              house: { headline: 'Joue de porc' },
              segmentId: null,
              recipients: ['c1', 'c2'],
            },
          }
        : answer(path),
    );
    api.put.mockResolvedValue({
      data: { id: 'campaign-9', updatedAt: '2027-01-07T12:00:00.000Z' },
    });
    window.history.replaceState(null, '', '?id=campaign-9');
    render(<AnnounceDishPage />);
    expect(await screen.findByDisplayValue('Mon objet')).toBeInTheDocument();
    expect(screen.getByLabelText('Date du service')).toHaveValue('2027-01-09');
    expect(await screen.findByText(/10 autres clients peuvent/)).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
    expect(api.put.mock.calls[0]).toEqual([
      'marketing/recipients/draft/campaign-9',
      expect.objectContaining({
        recipients: ['c1', 'c2'],
        subject: 'Mon objet',
        expectedUpdatedAt: '2027-01-07T08:00:00.000Z',
      }),
    ]);
    expect(calls('marketing/recipients/draft')).toHaveLength(0);
  });

  it('carte masquée : le brouillon reste ouvert, avec son texte et sa date', async () => {
    mockApi();
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/recipients/draft/campaign-9'
        ? {
            data: {
              id: 'campaign-9',
              status: 'DRAFT',
              subject: 'Mon objet',
              bodyTemplate: 'À jeudi.\n\n{{unsubscribeUrl}}',
              targetServiceStart: '2027-01-09T11:00:00.000Z',
              updatedAt: '2027-01-07T08:00:00.000Z',
              photo: null,
              house: { headline: 'Joue de porc' },
              segmentId: null,
              recipients: ['c1'],
            },
          }
        : path.endsWith('connect/site')
          ? { published: { ...design, hidden: ['carte'] } }
          : answer(path),
    );
    window.history.replaceState(null, '', '?id=campaign-9');
    render(<AnnounceDishPage />);
    expect(await screen.findByDisplayValue('Mon objet')).toBeInTheDocument();
    expect(screen.getByLabelText('Date du service')).toHaveValue('2027-01-09');
    expect(screen.getByText(/remettez votre carte en ligne/)).toBeInTheDocument();
  });

  it('brouillon antérieur sans fichier d’origine : rien à cocher, la photo se rechoisit', async () => {
    mockApi();
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/recipients/draft/campaign-9'
        ? {
            data: {
              id: 'campaign-9',
              status: 'DRAFT',
              subject: 'Mon objet',
              bodyTemplate: 'À jeudi.\n\n{{unsubscribeUrl}}',
              targetServiceStart: '2027-01-09T11:00:00.000Z',
              updatedAt: '2027-01-07T08:00:00.000Z',
              photo: 'data:image/jpeg;base64,ANCIENNE',
              house: { headline: 'Joue de porc' },
              segmentId: null,
              recipients: ['c1'],
            },
          }
        : answer(path),
    );
    const post = api.post.getMockImplementation()!;
    api.post.mockImplementation(async (path: string, body: unknown) =>
      path.startsWith('marketing/photo-rights') ? { data: { granted: false } } : post(path, body),
    );
    window.history.replaceState(null, '', '?id=campaign-9');
    render(<AnnounceDishPage />);
    expect(await screen.findByText(/n’est plus connu : choisissez-la à nouveau/)).toBeVisible();
    expect(screen.queryByRole('checkbox', { name: /J’ai le droit/ })).toBeNull();
  });

  it('une reprise s’ouvre dans le composeur, où elle peut être enregistrée', async () => {
    mockApi();
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/recipients/draft/campaign-9'
        ? { data: { id: 'campaign-9', status: 'DRAFT', elsewhere: true } }
        : answer(path),
    );
    const replace = vi.fn();
    vi.stubGlobal('location', { search: '?id=campaign-9', replace });
    render(<AnnounceDishPage />);

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith('/dashboard/marketing/campaigns/new?id=campaign-9'),
    );
    vi.unstubAllGlobals();
  });

  it('en conflit, garde la saisie et ne la repose qu’à la demande', async () => {
    mockApi();
    const answer = api.get.getMockImplementation()!;
    const version = (subject: string, updatedAt: string) => ({
      data: {
        id: 'campaign-9',
        status: 'DRAFT',
        subject,
        bodyTemplate: 'Bonjour, à jeudi.\n\n{{unsubscribeUrl}}',
        targetServiceStart: '2027-01-09T11:00:00.000Z',
        updatedAt,
        photo: null,
        house: { headline: 'Joue de porc' },
        segmentId: null,
        recipients: ['c1', 'c2'],
      },
    });
    let stored = version('Mon objet', '2027-01-07T08:00:00.000Z');
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/recipients/draft/campaign-9' ? stored : answer(path),
    );
    api.put.mockImplementationOnce(async () => {
      stored = version('Objet du collègue', '2027-01-07T09:00:00.000Z');
      throw toApiError(409, { error: 'CAMPAIGN_CHANGED', message: 'Modifiée ailleurs' });
    });
    window.history.replaceState(null, '', '?id=campaign-9');
    render(<AnnounceDishPage />);
    fireEvent.change(await screen.findByDisplayValue('Mon objet'), {
      target: { value: 'Ma nouvelle idée' },
    });
    const save = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(await screen.findByText(/modifiée sur un autre appareil/)).toBeInTheDocument();
    expect(screen.getByText('Objet du collègue')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Enregistrer|Envoyer/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Voir l’autre version' }));
    expect(await screen.findByDisplayValue('Objet du collègue')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Comparer et reprendre' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reprendre mes modifications' }));
    expect(await screen.findByDisplayValue('Ma nouvelle idée')).toBeInTheDocument();
    // Seul le premier essai a écrit : reprendre n'enregistre rien tout seul.
    expect(api.put).toHaveBeenCalledTimes(1);

    api.put.mockResolvedValue({
      data: { id: 'campaign-9', updatedAt: '2027-01-07T12:00:00.000Z' },
    });
    const again = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
    await waitFor(() => expect(again).toBeEnabled());
    fireEvent.click(again);
    expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
    expect(api.put.mock.calls[1][1]).toMatchObject({
      subject: 'Ma nouvelle idée',
      expectedUpdatedAt: '2027-01-07T09:00:00.000Z',
    });
  });

  it('en lecture seule, montre l’annonce sans rien proposer d’écrire', async () => {
    site.role = 'READ_ONLY';
    mockApi();
    render(<AnnounceDishPage />);
    await pickDish();
    expect(screen.queryByRole('button', { name: /Enregistrer|Envoyer|Ajuster/ })).toBeNull();
    expect(screen.queryByText(/Recherche des destinataires/)).toBeNull();
    expect(calls('marketing/recipients/preview')).toHaveLength(0);
  });

  const openAdjust = async () => {
    mockApi();
    render(<AnnounceDishPage />);
    await pickDish();
    fireEvent.click(await screen.findByRole('button', { name: 'Ajuster la présentation' }));
  };
  const mailShown = () =>
    (screen.getByTitle('E-mail avec vos ajustements') as HTMLIFrameElement).srcdoc;

  it('ne demande rien tant que le gérant n’ajuste pas', async () => {
    mockApi();
    render(<AnnounceDishPage />);
    await pickDish();
    await screen.findByRole('button', { name: 'Ajuster la présentation' });
    expect(screen.queryByText(/ressemble|C’est nous|Presque/)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    // La carte de test n’a pas de photo : « Sans photo » ne voudrait rien dire.
    fireEvent.click(screen.getByRole('button', { name: 'Ajuster la présentation' }));
    expect(screen.queryByRole('button', { name: 'Sans photo' })).toBeNull();
  });

  it('chaque retouche proposée change l’e-mail affiché', async () => {
    await openAdjust();
    const group = screen.getByRole('group', { name: 'Retouches' });
    const names = within(group)
      .getAllByRole('button')
      .map((button) => button.textContent!);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const before = mailShown();
      fireEvent.click(within(group).getByRole('button', { name }));
      expect(mailShown()).not.toBe(before);
      fireEvent.click(screen.getByRole('button', { name: 'Annuler mes retouches' }));
      expect(mailShown()).toBe(before);
    }
    expect(calls('marketing/house/preferences')).toHaveLength(0);
  });

  it('ne retient une retouche qu’à la demande', async () => {
    await openAdjust();
    fireEvent.click(screen.getByRole('button', { name: 'Autre mise en page' }));
    expect(calls('marketing/house/preferences')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Retenir pour les prochaines' }));
    await waitFor(() =>
      expect(calls('marketing/house/preferences')[0]?.[1]).toEqual({
        change: { direction: expect.any(String) },
      }),
    );
  });

  it('garde la présentation pour la maison, sur la version affichée', async () => {
    await openAdjust();
    fireEvent.click(
      screen.getByRole('button', { name: 'Garder cette présentation pour ma maison' }),
    );
    await waitFor(() =>
      expect(calls('marketing/house/approval')[0]?.[1]).toEqual({ fingerprint: 'f1', once: {} }),
    );
  });
});
