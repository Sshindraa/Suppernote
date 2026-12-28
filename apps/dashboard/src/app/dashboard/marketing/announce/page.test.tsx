import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toApiError } from '@/lib/api-error';
import { nextSendSlot, previewHtml, publishedDishes } from './announce';
import AnnounceDishPage from './page';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), orgId: 'org_1' }));
vi.mock('@/lib/api', () => ({ useApi: () => api }));
// Le navigateur de test ne sait pas décoder une image : seule la lecture de la photo est simulée.
const readShot = vi.hoisted(() => vi.fn());
const toEmailImage = vi.hoisted(() => vi.fn());
vi.mock('./announce', async (original) => ({
  ...(await original<typeof import('./announce')>()),
  readShot,
  toEmailImage,
}));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({ activeSite: { name: 'La Cantine' } }),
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

function mockApi(send: () => Promise<unknown> = async () => ({ data: {} })) {
  api.get.mockImplementation(async (path: string) =>
    path === 'marketing/segments'
      ? {
          data: [{ id: 'segment-1', name: 'Habitués', systemKey: 'regulars_365d', isSystem: true }], // gitleaks:allow (nom de segment)
        }
      : { published: design },
  );
  api.post.mockImplementation(async (path: string) => {
    if (path === 'marketing/campaigns/audience-preview')
      return { eligibleCount: 12, excludedByReason: {}, sample: [] };
    if (path === 'marketing/fill-service/preview') return { data: { status: 'PLANNED' } };
    if (path === 'marketing/campaigns') return { data: { id: 'campaign-1' } };
    if (path.endsWith('/send')) return send();
    return { data: {} };
  });
}

const calls = (path: string) => api.post.mock.calls.filter(([called]) => called === path);

async function confirmSend() {
  fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
  const open = await screen.findByRole('button', { name: 'Envoyer l’annonce' });
  await waitFor(() => expect(open).toBeEnabled());
  fireEvent.click(open);
  expect(await screen.findByText('Envoyer à 12 clients ?')).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: 'Envoyer l’annonce' }).at(-1)!);
}

describe('annoncer un plat', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Midi à Paris : l'envoi immédiat est ouvert, quelle que soit l'heure de la machine.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-07T11:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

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
    // Après 20 h, le premier service annonçable est celui de demain.
    expect(screen.getByLabelText('Date du service')).toHaveValue('2027-01-08');
    // Celui de ce soir sera passé au départ : c'est dit sous la date.
    fireEvent.change(screen.getByLabelText('Date du service'), {
      target: { value: '2027-01-07' },
    });
    expect(await screen.findByText(/ce service sera passé/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Date du service'), {
      target: { value: '2027-01-08' },
    });
    const open = await screen.findByRole('button', { name: 'Programmer demain à 8 h' });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    expect(await screen.findByText('Programmer l’envoi à 12 clients ?')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Programmer demain à 8 h' }).at(-1)!);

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
    fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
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
    fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
    expect(await screen.findByText(/Renseignez votre plan de salle/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Envoyer l’annonce' })).toBeDisabled();
  });
  it('ne reprend ni un prix ambigu ni une carte masquée', () => {
    expect(publishedDishes(design as never).map((item) => item.price)).toEqual(['17\u00a0€', null]);
    expect(publishedDishes({ ...design, hidden: ['carte'] } as never)).toEqual([]);
    expect(publishedDishes(null)).toEqual([]);
  });

  it('envoie l’annonce du plat choisi, liée à son service', async () => {
    mockApi();
    render(<AnnounceDishPage />);
    await confirmSend();

    expect(await screen.findByText('Envoi lancé')).toBeInTheDocument();
    const [, body] = calls('marketing/campaigns')[0];
    expect(body).toMatchObject({
      channel: 'EMAIL',
      segmentId: 'segment-1',
      targetService: { service: 'soir' },
    });
    expect(body.bodyTemplate).toMatch(/\nJoue de porc\n17\s€\n/);
    expect(body.bodyTemplate).toContain('{{reservationLink}}');
    expect(body.bodyTemplate).toContain('{{unsubscribeUrl}}');
    expect(body.house).toMatchObject({
      shape: 'enseigne',
      accent: '#be3d28',
      name: 'La Cantine',
      // L'offre ne vit que dans le message : rien à corriger à deux endroits.
      headline: '',
    });
    expect(calls('marketing/campaigns/campaign-1/prepare')).toHaveLength(1);
    expect(calls('marketing/campaigns/campaign-1/send')).toHaveLength(1);
  });

  it('ne laisse pas envoyer quand les envois sont désactivés', async () => {
    mockApi();
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/providers/readiness' ? { data: { sendsEnabled: false } } : answer(path),
    );
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
    expect(await screen.findByText(/Envois désactivés/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Envoyer l’annonce' })).toBeDisabled();
    expect(calls('marketing/campaigns')).toHaveLength(0);
  });
  it('enregistre un brouillon sans rien envoyer, même envois coupés', async () => {
    mockApi();
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path === 'marketing/providers/readiness' ? { data: { sendsEnabled: false } } : answer(path),
    );
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
    const save = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
    expect(calls('marketing/campaigns')).toHaveLength(1);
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
    expect(calls('marketing/campaigns')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Envoyer l’annonce' })).toBeDisabled();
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
    fireEvent.click(screen.getByRole('button', { name: /Joue de porc/ }));
    const save = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
    expect(calls('marketing/campaigns')[0][1].photo).toBe('data:image/jpeg;base64,AVANT');
    vi.unstubAllGlobals();
  });

  describe('photo et plat', () => {
    const photograph = async (data: string) => {
      vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
      readShot.mockResolvedValueOnce({ original: data, advice: '' });
      fireEvent.change(await screen.findByLabelText('Choisir une photo'), {
        target: { files: [new File(['x'], 'plat.jpg', { type: 'image/jpeg' })] },
      });
    };
    afterEach(() => vi.unstubAllGlobals());

    it('ne laisse pas une photo suivre un changement de plat', async () => {
      mockApi();
      render(<AnnounceDishPage />);
      await photograph('data:image/jpeg;base64,JOUE');
      expect(await screen.findByRole('img', { name: 'Photo de l’annonce' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Joue de porc/ }));
      expect(screen.getByRole('img', { name: 'Photo de l’annonce' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Changer de plat' }));
      fireEvent.click(screen.getByRole('button', { name: /Formule du midi/ }));
      expect(screen.queryByRole('img', { name: 'Photo de l’annonce' })).not.toBeInTheDocument();
      expect(screen.getByText('Votre photo est restée avec « Joue de porc ».')).toBeInTheDocument();

      // Sans geste, le brouillon part sans photo.
      const save = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
      await waitFor(() => expect(save).toBeEnabled());
      fireEvent.click(save);
      expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
      expect(calls('marketing/campaigns')[0][1]).not.toHaveProperty('photo');
    });

    it('reprend la photo d’un autre plat sur un geste, et la rend au premier', async () => {
      mockApi();
      render(<AnnounceDishPage />);
      fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
      await photograph('data:image/jpeg;base64,JOUE');
      await screen.findByRole('img', { name: 'Photo de l’annonce' });
      fireEvent.click(screen.getByRole('button', { name: 'Changer de plat' }));
      fireEvent.click(screen.getByRole('button', { name: /Formule du midi/ }));
      fireEvent.click(screen.getByRole('button', { name: 'L’utiliser pour ce plat' }));
      expect(await screen.findByRole('img', { name: 'Photo de l’annonce' })).toHaveAttribute(
        'src',
        'data:image/jpeg;base64,JOUE',
      );
    });

    it('propose la photo du site sans la reprendre d’office', async () => {
      const menu = [
        {
          name: 'Plats',
          image: '',
          dishes: [{ ...dish('Joue de porc', '17'), image: 'https://x' }],
        },
      ];
      mockApi();
      const answer = api.get.getMockImplementation()!;
      api.get.mockImplementation(async (path: string) =>
        path.endsWith('/connect/site') ? { published: { ...design, menu } } : answer(path),
      );
      toEmailImage.mockResolvedValue('data:image/jpeg;base64,SITE');
      render(<AnnounceDishPage />);
      fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
      expect(screen.queryByRole('img', { name: 'Photo de l’annonce' })).not.toBeInTheDocument();
      expect(toEmailImage).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Reprendre cette photo' }));
      expect(await screen.findByRole('img', { name: 'Photo de l’annonce' })).toHaveAttribute(
        'src',
        'data:image/jpeg;base64,SITE',
      );
    });
  });

  describe('carte modifiée entre l’ouverture et l’enregistrement', () => {
    /** La première lecture ouvre la page ; les suivantes montrent la carte republiée. */
    function republish(after: () => unknown) {
      mockApi();
      const answer = api.get.getMockImplementation()!;
      let reads = 0;
      api.get.mockImplementation(async (path: string) =>
        path.endsWith('/connect/site') && reads++ ? after() : answer(path),
      );
    }
    const withCheek = (...line: Parameters<typeof dish>) => ({
      published: { ...design, menu: [{ name: 'Plats', image: '', dishes: [dish(...line)] }] },
    });
    async function saveCheek(edit?: (body: string) => string) {
      render(<AnnounceDishPage />);
      fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
      const message = screen.getByLabelText<HTMLTextAreaElement>('Votre message');
      if (edit) fireEvent.change(message, { target: { value: edit(message.value) } });
      const save = screen.getByRole('button', { name: 'Enregistrer en brouillon' });
      await waitFor(() => expect(save).toBeEnabled());
      fireEvent.click(save);
      return save;
    }
    const savedBody = () => calls('marketing/campaigns')[0][1].bodyTemplate as string;

    it('montre l’écart avant de reprendre le nouveau prix, et garde les mots du gérant', async () => {
      republish(() => withCheek('Joue de porc', '18', 'Pour 4 convives'));
      const save = await saveCheek((body) => body.replace('À bientôt,', 'Douze joues seulement.'));
      const notice = await screen.findByRole('alert');
      expect(notice).toHaveTextContent('Votre carte publiée a changé');
      expect(notice).toHaveTextContent(/17\s€.*18\s€.*Pour 4 convives/);
      expect(notice).toHaveFocus();
      expect(calls('marketing/campaigns')).toHaveLength(0);
      expect(save).toBeDisabled();

      fireEvent.click(screen.getByRole('button', { name: 'Reprendre la carte' }));
      await waitFor(() => expect(save).toHaveFocus());
      expect(calls('marketing/campaigns')).toHaveLength(0);
      fireEvent.click(save);
      expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
      expect(savedBody()).toMatch(/Joue de porc\n18\s€\nPour 4 convives\n/);
      expect(savedBody()).toContain('Douze joues seulement.');
    });

    it('garde l’annonce telle quelle si le gérant le décide', async () => {
      republish(() => withCheek('Joue de porc', '18'));
      const save = await saveCheek();
      fireEvent.click(await screen.findByRole('button', { name: 'Garder mon annonce' }));
      await waitFor(() => expect(save).toBeEnabled());
      fireEvent.click(save);
      expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
      expect(savedBody()).toMatch(/Joue de porc\n17\s€\n/);
    });

    it('signale un plat retiré, sans proposer de valeur à reprendre', async () => {
      republish(() => withCheek('Bavette', '19'));
      const save = await saveCheek();
      expect(await screen.findByRole('alert')).toHaveTextContent('n’est plus sur votre carte');
      expect(screen.queryByRole('button', { name: 'Reprendre la carte' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Garder mon annonce' }));
      await waitFor(() => expect(save).toBeEnabled());
      fireEvent.click(save);
      expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
    });

    it('laisse passer un prix d’exception quand la carte n’a pas bougé', async () => {
      republish(() => ({ published: design }));
      await saveCheek((body) => body.replace(/17\s€/, '15 €'));
      expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
      expect(savedBody()).toContain('\n15 €\n');
    });

    it('garde le brouillon et le dit quand la carte ne peut pas être relue', async () => {
      republish(() => {
        throw new Error('panne');
      });
      await saveCheek();
      expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
      expect(screen.getByText(/n’a pas pu être relue/)).toBeInTheDocument();
    });

    it('relit aussi la carte avant de proposer l’envoi', async () => {
      republish(() => withCheek('Joue de porc', '18'));
      render(<AnnounceDishPage />);
      fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
      const send = screen.getByRole('button', { name: 'Envoyer l’annonce' });
      await waitFor(() => expect(send).toBeEnabled());
      fireEvent.click(send);
      expect(await screen.findByRole('alert')).toHaveTextContent('Votre carte publiée a changé');
      expect(screen.queryByText(/Envoyer à 12 clients/)).not.toBeInTheDocument();
    });
  });

  it('fait suivre une correction du message dans l’objet et l’aperçu', async () => {
    mockApi();
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
    const message = screen.getByLabelText<HTMLTextAreaElement>('Votre message');
    fireEvent.change(message, {
      target: { value: message.value.replace('Joue de porc', 'Joue de bœuf').replace('17', '19') },
    });
    expect(screen.getByLabelText<HTMLInputElement>('Objet de l’e-mail').value).toMatch(
      / : Joue de bœuf$/,
    );
    const mail = screen.getByTitle<HTMLIFrameElement>('Aperçu de l’e-mail').srcdoc;
    expect(mail).toContain('>Joue de bœuf</h1>');
    expect(mail).toMatch(/>19\s€</);
    expect(mail).not.toContain('Joue de porc');
  });

  it('écarte un montant ambigu, puis le reprend si le gérant le demande', async () => {
    mockApi();
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Formule du midi/ }));
    const message = screen.getByLabelText<HTMLTextAreaElement>('Votre message');
    expect(message.value).not.toContain('€');
    fireEvent.click(screen.getByRole('button', { name: /^Ajouter 21/ }));
    expect(message.value).toMatch(/Formule du midi\n21\s€\n/);
    expect(screen.queryByRole('button', { name: /^Ajouter 21/ })).not.toBeInTheDocument();
  });

  it('distingue deux plats du même nom et garde le bon', async () => {
    const menu = [
      {
        name: 'Entrées',
        image: '',
        dishes: [dish('Huîtres', '17', 'Les six'), dish('Huîtres', '32', 'Les douze')],
      },
    ];
    mockApi();
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) =>
      path.endsWith('/connect/site') ? { published: { ...design, menu } } : answer(path),
    );
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Huîtres Les douze/ }));
    expect(screen.getByLabelText<HTMLTextAreaElement>('Votre message').value).toMatch(
      /Huîtres\n32\s€\nLes douze\n/,
    );
    // La liste repliée, le clavier reprend sur le plat choisi ; rouverte, sur ce même plat.
    const change = screen.getByRole('button', { name: 'Changer de plat' });
    expect(change).toHaveFocus();
    fireEvent.click(change);
    expect(screen.getByRole('button', { name: /Huîtres Les douze/ })).toHaveFocus();
  });

  it('n’enregistre pas un brouillon que le serveur refuserait faute de groupe', async () => {
    mockApi();
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (path: string) => {
      if (path === 'marketing/segments') throw new Error('panne');
      return answer(path);
    });
    render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
    expect(await screen.findByText(/Impossible de vérifier les destinataires/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enregistrer en brouillon' })).toBeDisabled();
  });

  it('repart de zéro en changeant de maison', async () => {
    mockApi();
    const { rerender } = render(<AnnounceDishPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Joue de porc/ }));
    expect(screen.getByTitle('Aperçu de l’e-mail')).toBeInTheDocument();
    const menu = [{ name: 'Plats', image: '', dishes: [dish('Bavette', '19')] }];
    api.get.mockImplementation(async (path: string) =>
      path === 'restaurants/org_2/connect/site'
        ? { published: { ...design, title: 'Autre maison', menu } }
        : { data: [] },
    );
    api.orgId = 'org_2';
    rerender(<AnnounceDishPage />);
    expect(await screen.findByRole('button', { name: /Bavette/ })).toBeInTheDocument();
    expect(screen.queryByText(/Joue de porc/)).not.toBeInTheDocument();
    expect(screen.queryByTitle('Aperçu de l’e-mail')).not.toBeInTheDocument();
    api.orgId = 'org_1';
  });
});
