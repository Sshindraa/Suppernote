import { createHouseProfile } from '@suppernote/shared';
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toApiError } from '@/lib/api-error';
import { Atelier } from './Atelier';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() }));
const site = vi.hoisted(() => ({ role: 'OWNER' }));
const push = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', () => ({ useApi: () => ({ ...api, orgId: 'resto-1' }) }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({ activeSite: { id: 'resto-1', role: site.role } }),
}));

const campaign = (id: string, status: string, more: object = {}) => ({
  id,
  name: `Annonce ${id}`,
  status,
  channel: 'EMAIL',
  subject: 'Sujet',
  bodyTemplate: 'Bonjour',
  audienceCount: 8,
  acceptedCount: status === 'SENT' ? 8 : 0,
  scheduledAt: status === 'SCHEDULED' ? '2030-03-12T09:00:00.000Z' : null,
  completedAt: status === 'SENT' ? '2026-12-01T09:00:00.000Z' : null,
  updatedAt: '2026-12-01T09:00:00.000Z',
  lastErrorCode: null,
  ...more,
});

const reading = {
  asOf: '2026-12-29T00:00:00.000Z',
  sendsOpen: true,
  main: null,
  decisions: [],
  upcoming: [],
  drafts: [],
  results: [],
};

const report = {
  audience: { captured: 8 },
  delivery: {
    clicked: 0,
    unsubscribed: 0,
    outcomes: {
      delivered: 8,
      awaiting: 0,
      untracked: 0,
      rejected: 0,
      complained: 0,
      uncertain: 0,
      refused: 0,
      excluded: 0,
      waiting: 0,
    },
  },
  attribution: {
    reservationsCreated: 1,
    covers: 2,
    visitsHonored: 0,
    revenueCoverage: { visits: 0, pricedVisits: 0, amount: null, status: 'NO_VISIT' },
  },
  cost: { amount: null, status: 'NOT_AVAILABLE' },
  serviceFill: {
    treated: { customers: 8, covers: 2, coversPerCustomer: 0.25 },
    holdout: { customers: 3, covers: 0, coversPerCustomer: 0 },
    difference: 0.25,
    conclusive: false,
  },
};

/** Les réponses du serveur, à surcharger par chemin. */
let answers: Record<string, unknown>;
function answer(path: string) {
  const key = Object.keys(answers).find((k) => path.startsWith(k));
  const value = key ? answers[key] : { data: [] };
  return value instanceof Error
    ? Promise.reject(value)
    : value instanceof Promise
      ? value
      : Promise.resolve(value);
}

beforeEach(() => {
  vi.clearAllMocks();
  site.role = 'OWNER';
  window.history.replaceState(null, '', '/dashboard/marketing');
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.matchMedia = vi.fn().mockReturnValue({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  Element.prototype.scrollIntoView = vi.fn();
  answers = {
    'marketing/campaigns?scope=open': { data: [campaign('brouillon', 'DRAFT')] },
    'marketing/campaigns?scope=closed': { data: [campaign('envoyee', 'SENT')] },
    'marketing/studio/creations': { data: [] },
    'marketing/studio': { data: reading },
    'marketing/campaigns/envoyee/report': { data: report },
  };
  api.get.mockImplementation(answer);
  api.post.mockResolvedValue({ data: { render: { html: '<p>aperçu</p>' }, audience: {} } });
});

const openRow = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(name) }));

describe('nouvelle page Marketing', () => {
  it('pendant la vérification : liste, correction et arrêt possibles, mais aucun envoi', async () => {
    answers['marketing/studio'] = new Promise(() => {});
    render(<Atelier />);

    expect(await screen.findByText('Annonce brouillon')).toBeInTheDocument();
    expect(screen.getByText('Vérification…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Envoyer ou programmer' })).toBeNull();
    expect(screen.queryByText('Rien à régler')).toBeNull();
  });

  it('si la vérification échoue, le dit et laisse agir sur les annonces', async () => {
    answers['marketing/studio'] = new Error('panne');
    render(<Atelier />);

    expect(await screen.findByText(/n’ont pas pu être vérifiés/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Envoyer ou programmer' })).toBeEnabled();
    expect(screen.queryByText('Rien à régler')).toBeNull();
  });

  it('pendant la vérification, une annonce programmée peut encore être déprogrammée', async () => {
    answers['marketing/studio'] = new Promise(() => {});
    answers['marketing/campaigns?scope=open'] = { data: [campaign('prevue', 'SCHEDULED')] };
    render(<Atelier />);
    await openRow('Annonce prevue');

    expect(screen.getByRole('button', { name: 'Déprogrammer' })).toBeEnabled();
  });

  it('une lecture en échec pour une annonce n’est pas dite sans problème', async () => {
    const fact = 'Les destinataires n’ont pas pu être relus.';
    answers['marketing/studio'] = {
      data: {
        ...reading,
        drafts: [
          {
            id: 'brouillon',
            actions: [],
            findings: [{ code: 'PUBLIC_INVERIFIABLE', level: 'INVERIFIABLE', fact }],
          },
        ],
      },
    };
    render(<Atelier />);

    expect(await screen.findByText('Vérification incomplète')).toBeInTheDocument();
    expect(screen.getByText('Non vérifié')).toBeInTheDocument();
    expect(screen.getByText(`Non vérifié. ${fact}`)).toBeInTheDocument();
    expect(screen.queryByText('Rien à régler')).toBeNull();
  });

  it('une annonce de plat déprogrammée se rouvre dans l’éditeur du plat', async () => {
    answers['marketing/campaigns?scope=open'] = {
      data: [campaign('reprise', 'READY', { objective: 'Annoncer un plat' })],
    };
    render(<Atelier />);
    await openRow('Annonce reprise');
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }));

    expect(push).toHaveBeenCalledWith('/dashboard/marketing/announce?id=reprise');
  });

  it('première visite sans carte : la phrase à écrire, sans programme, et elle suit', async () => {
    answers['marketing/campaigns?scope=open'] = { data: [] };
    answers['marketing/campaigns?scope=closed'] = { data: [] };
    answers['restaurants/resto-1/connect/site'] = { published: null };
    render(<Atelier />);

    const field = await screen.findByLabelText('Que souhaitez-vous annoncer ?');
    expect(screen.queryByRole('navigation', { name: 'Programme' })).toBeNull();
    const write = screen.getByRole('button', { name: 'Rédiger le message' });
    expect(write).toBeDisabled();
    fireEvent.change(field, { target: { value: 'Nous fermons lundi.' } });
    fireEvent.click(write);

    expect(push).toHaveBeenCalledWith('/dashboard/marketing/campaigns/new');
    const stored = window.sessionStorage.getItem('sokar:campaign-draft')!;
    expect(JSON.parse(stored).body).toContain('Nous fermons lundi.');
    expect(stored).not.toContain('Lien de réservation');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('carte illisible : une erreur, jamais « pas de carte »', async () => {
    answers['marketing/campaigns?scope=open'] = { data: [] };
    answers['marketing/campaigns?scope=closed'] = { data: [] };
    answers['restaurants/resto-1/connect/site'] = new Error('panne');
    render(<Atelier />);

    expect(await screen.findByText('Impossible de lire votre carte.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Que souhaitez-vous annoncer ?')).toBeNull();
  });

  it('un plat de la carte : aucun service annoncé avant qu’il soit choisi', async () => {
    answers['marketing/campaigns?scope=open'] = { data: [] };
    answers['marketing/campaigns?scope=closed'] = { data: [] };
    answers['restaurants/resto-1/connect/site'] = {
      published: {
        title: 'Maison d’essai',
        hidden: [],
        menu: [
          {
            name: 'Plats',
            dishes: [
              { name: 'Gratin', price: '17', description: '' },
              { name: 'Tarte aux poires', price: '9', description: '' },
            ],
          },
        ],
      },
    };
    answers['restaurants/resto-1'] = {
      name: 'Maison d’essai',
      slug: 'maison',
      publishedAt: '2026-01-01T00:00:00.000Z',
      agenticOptIn: true,
      exposureSettings: { connectPublished: true },
    };
    answers['marketing/house'] = {
      data: {
        profile: createHouseProfile({
          houseId: 'house-1',
          timezone: 'Europe/Paris',
          info: {
            name: { value: 'Maison d’essai', source: 'account', observedAt: '2027-01-01' },
          },
          look: {},
        }),
        knowledge: [],
        fingerprint: 'f1',
      },
    };
    render(<Atelier />);

    expect(await screen.findByText('Quand servez-vous ce plat ?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Relire l’annonce' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Soir' })).toHaveAttribute('aria-pressed', 'false');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('retrouve le plat, le jour et le service choisis, sans rien enregistrer', async () => {
    answers['marketing/campaigns?scope=open'] = { data: [] };
    answers['marketing/campaigns?scope=closed'] = { data: [] };
    const card = (price: string) => ({
      published: {
        title: 'Maison d’essai',
        hidden: [],
        menu: [
          {
            name: 'Plats',
            dishes: [
              { name: 'Gratin', price: '17', description: '' },
              { name: 'Tarte aux poires', price, description: '' },
            ],
          },
        ],
      },
    });
    answers['restaurants/resto-1/connect/site'] = card('9');
    answers['restaurants/resto-1'] = { name: 'Maison d’essai', slug: 'maison' };
    answers['marketing/house'] = {
      data: {
        profile: createHouseProfile({
          houseId: 'house-1',
          timezone: 'Europe/Paris',
          info: {
            name: { value: 'Maison d’essai', source: 'account', observedAt: '2027-01-01' },
          },
          look: {},
        }),
        knowledge: [],
        fingerprint: 'f1',
      },
    };
    const first = render(<Atelier />);
    fireEvent.keyDown(await screen.findByRole('button', { name: 'Changer de plat' }), {
      key: 'Enter',
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tarte aux poires' }));
    fireEvent.click(screen.getByRole('button', { name: 'Midi' }));
    first.unmount();

    // Une sélection incomplète revient telle quelle : aucun jour n'est inventé.
    const second = render(<Atelier />);
    expect(await screen.findByRole('heading', { name: 'Tarte aux poires' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Midi' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Date')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2027-01-09' } });
    second.unmount();

    answers['restaurants/resto-1/connect/site'] = card('10');
    render(<Atelier />);
    expect(await screen.findByLabelText('Date')).toHaveValue('2027-01-09');
    expect(screen.getByText(/Le prix de ce plat a changé/)).toHaveTextContent('9');
    fireEvent.click(screen.getByRole('button', { name: 'Relire l’annonce' }));
    expect(push).toHaveBeenLastCalledWith(
      '/dashboard/marketing/announce?plat=Tarte+aux+poires&rubrique=Plats&date=2027-01-09&service=midi',
    );
    // Le service est seulement vérifié : aucun brouillon n'est créé.
    expect(api.post.mock.calls.map(([path]) => path)).not.toContain('marketing/recipients/draft');

    // Le plat retiré garde son nom : rien du voisin, ni dans l'e-mail ni dans le choix gardé.
    cleanup();
    answers['restaurants/resto-1/connect/site'] = {
      published: {
        title: 'Maison d’essai',
        hidden: [],
        menu: [{ name: 'Plats', dishes: [{ name: 'Gratin', price: '17', description: '' }] }],
      },
    };
    render(<Atelier />);
    expect(await screen.findByText(/Ce plat n’est plus à votre carte/)).toBeInTheDocument();
    const mail = screen.getByTitle(/e-mail|aperçu/i).getAttribute('srcdoc');
    expect(mail).toContain('Tarte aux poires');
    expect(mail).not.toMatch(/17\s*€/);
  });

  it('propose l’envoi d’un brouillon, avec confirmation du nombre de destinataires', async () => {
    render(<Atelier />);
    fireEvent.click(await screen.findByRole('button', { name: 'Envoyer ou programmer' }));

    expect(screen.getByRole('dialog')).toHaveTextContent('8 destinataires');
    expect(api.post).not.toHaveBeenCalledWith('marketing/campaigns/brouillon/send');
  });

  it('en lecture seule : ni création, ni action, ni aperçu demandé', async () => {
    site.role = 'READ_ONLY';
    render(<Atelier />);

    expect(await screen.findByText('Rien à régler')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Nouvelle annonce' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Envoyer ou programmer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Autres opérations' })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalledWith('marketing/fill-suggestions');
  });

  it('résultats : comparaison avec les clients gardés à part, et export CSV', async () => {
    render(<Atelier />);
    await openRow('Annonce envoyee');
    fireEvent.click(await screen.findByRole('button', { name: 'Tous les résultats' }));
    expect(screen.getByText('title')).toBeInTheDocument(); // ServiceFillReport, messages factices
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Autres opérations' }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByRole('menuitem', { name: /CSV/ })).toHaveAttribute(
      'href',
      '/api/proxy/marketing/campaigns/envoyee/report.csv?siteId=resto-1',
    );
  });

  it('résultats hors formule : le dit, et ne propose pas d’export', async () => {
    answers['marketing/campaigns/envoyee/report'] = toApiError(403, {
      error: 'CAPABILITY_NOT_INCLUDED',
    });
    render(<Atelier />);
    await openRow('Annonce envoyee');

    expect(
      await screen.findByText('Cette fonctionnalité n’est pas incluse dans votre formule.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Autres opérations' })).toBeNull();
  });

  it('un lien ?campaign= vers une annonce ancienne la retrouve', async () => {
    window.history.replaceState(null, '', '/dashboard/marketing?campaign=vieille');
    answers['marketing/campaigns/vieille'] = { data: campaign('vieille', 'CANCELLED') };
    render(<Atelier />);

    await waitFor(() => expect(api.get).toHaveBeenCalledWith('marketing/campaigns/vieille'));
    expect(await screen.findByText('Cette annonce a été abandonnée.')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('marketing/campaigns/vieille');
  });

  it('au retour d’un autre écran, rouvre l’annonce d’origine', async () => {
    window.sessionStorage.setItem('suppernote:marketing:retour', 'envoyee');
    render(<Atelier />);

    expect(await screen.findByText('1 réservation associée')).toBeInTheDocument();
  });

  it('l’historique se poursuit page par page', async () => {
    const page = Array.from({ length: 20 }, (_, i) => campaign(`h${i}`, 'SENT'));
    answers = {
      'marketing/campaigns?scope=closed&limit=20&cursor=h19': {
        data: [campaign('ancienne', 'SENT')],
      },
      ...answers,
      'marketing/campaigns?scope=closed': { data: page },
    };
    render(<Atelier />);
    fireEvent.click(await screen.findByRole('button', { name: 'Toutes les annonces' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Voir les envois plus anciens' }));

    expect((await screen.findAllByText('Annonce ancienne')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Voir les envois plus anciens' })).toBeNull();
  });

  it('réponse perdue : ne prétend pas que rien n’a changé', async () => {
    answers['marketing/campaigns?scope=open'] = { data: [campaign('prevue', 'SCHEDULED')] };
    render(<Atelier />);
    api.post.mockImplementation((path: string) =>
      path.endsWith('/unschedule')
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve({ data: { render: { html: '' }, audience: {} } }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Déprogrammer' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Vérifiez l’état de l’annonce');
  });

  it('action faite puis connexion coupée : dit les deux, et garde la page', async () => {
    answers['marketing/campaigns?scope=open'] = { data: [campaign('prevue', 'SCHEDULED')] };
    render(<Atelier />);
    const button = await screen.findByRole('button', { name: 'Déprogrammer' });
    answers['marketing/campaigns?scope=open'] = new TypeError('Failed to fetch');
    fireEvent.click(button);

    expect(await screen.findByRole('status')).toHaveTextContent('La page n’a pas pu être relue');
    expect(screen.getByRole('alert')).toHaveTextContent('Connexion perdue');
    expect(screen.queryByText('Rien à régler')).toBeNull();
    expect(screen.getByRole('region', { name: 'Annonce prevue' })).toBeInTheDocument();
  });

  it('action refusée pour trop de demandes : un seul état, sans relecture ni connexion perdue', async () => {
    answers['marketing/campaigns?scope=open'] = { data: [campaign('prevue', 'SCHEDULED')] };
    render(<Atelier />);
    api.post.mockImplementation((path: string) =>
      path.endsWith('/unschedule')
        ? Promise.reject(toApiError(429, { message: 'Rate limit exceeded, retry in 30 seconds' }))
        : Promise.resolve({ data: { render: { html: '' }, audience: {} } }),
    );
    const button = await screen.findByRole('button', { name: 'Déprogrammer' });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('marketing/studio/creations'));
    const reads = api.get.mock.calls.length;
    fireEvent.click(button);

    expect(await screen.findByRole('status')).toHaveTextContent('vos choix sont gardés');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.get.mock.calls.length).toBe(reads);
    expect(
      api.post.mock.calls.filter(([path]) => String(path).endsWith('/unschedule')),
    ).toHaveLength(1);
  });

  it('ne suggère un service à remplir que sur une prévision étayée', async () => {
    const slot = { date: '2030-03-14', service: 'soir', emptyPlaces: 14, canPrepare: true };
    answers['marketing/fill-suggestions'] = { data: [{ ...slot, forecastSource: 'simple' }] };
    const { unmount } = render(<Atelier />);
    await screen.findByText('Rien à régler');
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('marketing/fill-suggestions'));
    expect(screen.queryByText(/places resteraient libres/)).toBeNull();
    unmount();

    answers['marketing/fill-suggestions'] = { data: [{ ...slot, forecastSource: 'historique' }] };
    render(<Atelier />);
    expect(await screen.findByText(/environ 14 places resteraient libres/)).toBeInTheDocument();
  });

  it('les messages automatiques ne sont lus qu’à la demande', async () => {
    render(<Atelier />);
    await screen.findByText('Rien à régler');
    expect(api.get).not.toHaveBeenCalledWith('marketing/automations');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Plus d’options' }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Messages automatiques' }));

    expect(await screen.findByText('Client dormant')).toBeInTheDocument();
  });
});

describe('« Garder », enregistré par le serveur', () => {
  const decision = { kind: 'PRIX', subject: 'parmentier', circumstances: 'a'.repeat(64) };
  const change = {
    label: 'Message',
    before: 'Le parmentier à 18 €.',
    after: 'Le parmentier à 19 €.',
  };
  const price = { dish: 'Parmentier', current: '19', written: ['18'], changes: [change] };
  const label = '18 € gardé, la carte indique 19 €.';

  const draft = (more: object) => ({
    data: {
      ...reading,
      drafts: [{ id: 'brouillon', actions: [], findings: [], ...more }],
    },
  });
  const asked = draft({ findings: [{ code: 'PRIX_DIFFERENT', price, decision }] });
  const kept = draft({ kept: [{ ...decision, label, decidedAt: '2026-12-29T09:00:00.000Z' }] });

  /** Ce que le serveur fait d'un « Garder », avant de répondre ou de se taire. */
  function onKeep(then: () => Promise<unknown>) {
    api.post.mockImplementation((path: string) =>
      path === 'marketing/studio/decisions'
        ? then()
        : Promise.resolve({ data: { render: { html: '<p>aperçu</p>' }, audience: {} } }),
    );
  }
  const keep = async () =>
    fireEvent.click(await screen.findByRole('button', { name: 'Garder 18 €' }));

  beforeEach(() => {
    answers['marketing/studio'] = asked;
    answers['marketing/campaigns?scope=open'] = {
      data: [campaign('brouillon', 'DRAFT', { bodyTemplate: 'Le parmentier à 18 €.' })],
    };
  });

  it('enregistre aussitôt, retire la question et laisse le choix consultable', async () => {
    onKeep(async () => {
      answers['marketing/studio'] = kept;
      return { data: { kept: true } };
    });
    render(<Atelier />);
    await keep();

    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.getByText('Rien à régler')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Garder 18 €' })).toBeNull();
    expect(api.post).toHaveBeenCalledWith('marketing/studio/decisions', {
      campaignId: 'brouillon',
      ...decision,
    });
  });

  it('enregistrement refusé : la question reste, rien n’est dit acquis', async () => {
    onKeep(() => Promise.reject(toApiError(409, { error: 'CIRCONSTANCES_CHANGEES' })));
    render(<Atelier />);
    await keep();

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Rien n’a été modifié. La situation a changé',
    );
    expect(screen.getByRole('button', { name: 'Garder 18 €' })).toBeEnabled();
    expect(screen.queryByText(label)).toBeNull();
  });

  it('réponse perdue : la page montre ce que le serveur a réellement gardé', async () => {
    onKeep(() => {
      answers['marketing/studio'] = kept;
      return Promise.reject(new TypeError('Connexion impossible.'));
    });
    render(<Atelier />);
    await keep();

    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('La réponse du serveur n’est pas arrivée');
  });

  it('un double clic n’enregistre qu’une fois', async () => {
    onKeep(() => new Promise(() => {}));
    render(<Atelier />);
    await keep();
    await keep();

    expect(
      api.post.mock.calls.filter(([path]) => path === 'marketing/studio/decisions'),
    ).toHaveLength(1);
  });

  it('annule le geste depuis l’annonce, et la question revient', async () => {
    answers['marketing/studio'] = kept;
    api.del.mockImplementation(async () => {
      answers['marketing/studio'] = asked;
    });
    render(<Atelier />);
    fireEvent.click(await screen.findByRole('button', { name: `Annuler ce choix : ${label}` }));

    expect(await screen.findByRole('button', { name: 'Garder 18 €' })).toBeInTheDocument();
    expect(api.del).toHaveBeenCalledWith(
      'marketing/studio/decisions?campaignId=brouillon&kind=PRIX&subject=parmentier',
    );
  });

  it('en lecture seule, le choix se consulte sans se modifier', async () => {
    site.role = 'READ_ONLY';
    answers['marketing/studio'] = kept;
    render(<Atelier />);

    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Annuler ce choix/ })).toBeNull();
  });
});

describe('prévision : une décision prise garde sa conséquence', () => {
  const at = '2030-03-20T09:00:00.000Z';
  const limit = {
    a: { id: 'autre', title: 'Blanquette', sendAt: '2030-03-11T09:00:00.000Z', alone: 2 },
    b: { id: 'prevue', title: 'Carte', sendAt: '2030-03-12T09:00:00.000Z', alone: 0 },
    shared: 8,
    options: [{ code: 'REPORTER', at, reach: { a: 8, b: 8, people: 8 } }],
  };
  const upcoming = (audience: object | null, more: object = {}) => ({
    data: {
      ...reading,
      upcoming: [{ id: 'prevue', actions: [], findings: [], audience, ...more }],
    },
  });
  const none = { captured: 8, reachable: 8, expected: 0, takenBy: ['Blanquette'], excluded: {} };
  const show = async (answered: object) => {
    answers['marketing/campaigns?scope=open'] = { data: [campaign('prevue', 'SCHEDULED')] };
    answers['marketing/studio'] = answered;
    render(<Atelier />);
    await openRow('Annonce prevue');
  };

  it('brouillon sans destinataire : la ligne ne le dit qu’une fois', async () => {
    const nobody = {
      code: 'PLUS_PERSONNE',
      level: 'OBSTACLE',
      fact: 'Aucun des 8 destinataires ne recevrait ce message.',
      obsoleteWhen: 'la date change',
      engagementId: 'brouillon',
    };
    answers['marketing/campaigns?scope=open'] = { data: [campaign('brouillon', 'DRAFT')] };
    answers['marketing/studio'] = {
      data: {
        ...reading,
        attention: [nobody],
        drafts: [
          {
            id: 'brouillon',
            actions: [],
            findings: [nobody],
            audience: { captured: 8, reachable: 0, excluded: {} },
          },
        ],
      },
    };
    render(<Atelier />);

    const row = await screen.findByRole('button', { name: /Annonce brouillon/ });
    await waitFor(() => expect(row).toHaveTextContent('Aucun destinataire prévu'));
    expect(row.textContent?.match(/Aucun destinataire prévu/g)).toHaveLength(1);
  });

  it('aucun destinataire prévu : le dit, avec la cause, sans reposer de question', async () => {
    await show(upcoming(none, { limit }));

    expect(await screen.findByText(/« Blanquette » part avant et touche/)).toBeInTheDocument();
    expect(screen.getAllByText(/Aucun destinataire prévu/).length).toBeGreaterThan(1);
    expect(screen.getByText('Rien à régler')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Garder les dates' })).toBeNull();
  });

  it('propose de consulter un autre créneau, vérifié par le serveur avant confirmation', async () => {
    await show(upcoming(none, { limit }));
    fireEvent.click(await screen.findByRole('button', { name: 'Voir un autre créneau' }));

    expect(await screen.findByRole('button', { name: 'Confirmer le report' })).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith(
      'marketing/campaigns/prevue/reschedule',
      expect.objectContaining({ scheduledAt: at, dryRun: true }),
    );
  });

  it('envois fermés : aucun report proposé, le serveur le refuserait', async () => {
    const answered = upcoming(none, { limit });
    await show({ data: { ...answered.data, sendsOpen: false } });

    expect(await screen.findByText(/part avant et touche/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Voir un autre créneau' })).toBeNull();
    expect(screen.getAllByText(/Programmée pour/).length).toBeGreaterThan(0);
  });

  it('en lecture seule, la prévision se lit sans proposer d’action', async () => {
    site.role = 'READ_ONLY';
    await show(upcoming(none, { limit }));

    expect(await screen.findByText(/part avant et touche/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Voir un autre créneau' })).toBeNull();
  });

  it('une vérification indisponible ne se lit jamais comme zéro client', async () => {
    await show(
      upcoming(null, {
        findings: [
          { code: 'PUBLIC_INVERIFIABLE', level: 'INVERIFIABLE', fact: 'Lecture impossible.' },
        ],
      }),
    );

    expect((await screen.findAllByText(/non vérifi/i)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Aucun destinataire prévu|Aucun client/)).toBeNull();
  });

  it('envois fermés : dit à côté du geste, sans promettre de départ', async () => {
    answers['marketing/studio'] = { data: { ...reading, sendsOpen: false } };
    answers['marketing/campaigns?scope=open'] = { data: [campaign('prevue', 'SCHEDULED')] };
    render(<Atelier />);

    expect(await screen.findByText(/les envois sont fermés : rien ne part/)).toBeInTheDocument();
    expect(screen.getByText(/vous pouvez préparer et enregistrer/)).toBeInTheDocument();
    expect(screen.queryByText(/Envoi prévu/)).toBeNull();
  });

  it('la disposition précédente reste disponible pour comparer', async () => {
    render(<Atelier version="v1" />);

    expect(await screen.findByRole('region', { name: 'Brouillons' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Programme' })).toBeNull();
  });
});
