// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ServiceClose } from './service-close';

const site = vi.hoisted(() => ({ role: 'STAFF' }));
const api = vi.hoisted(() => ({ orgId: 'r1', get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('@/lib/api', () => ({ useApi: () => api }));
vi.mock('@/features/sites/site-context', () => ({
  useSiteSelection: () => ({ activeSite: site, status: 'ready' }),
}));

const item = (id: string, over = {}) => ({
  id,
  kind: 'arrival',
  customerName: id,
  partySize: 2,
  startsAt: '2026-12-18T19:00:00.000Z',
  tableName: 'T1',
  answer: null,
  ...over,
});
const summary = (over = {}) => ({
  operatingDate: '2026-12-18',
  welcomedCovers: 84,
  walkInCovers: 6,
  noShows: 3,
  unknownCovers: 0,
  toVerify: [item('Alice'), item('Bruno'), item('Carla')],
  answered: [],
  stillOpen: 0,
  ...over,
});
const press = async (name: string | RegExp) => {
  const button = await screen.findByRole('button', { name });
  await act(async () => void fireEvent.click(button));
};

beforeEach(() => {
  site.role = 'STAFF';
  api.get.mockReset().mockResolvedValue(summary());
  api.post.mockReset().mockResolvedValue(undefined);
  api.patch.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

const openDialog = async () => {
  render(<ServiceClose variant="salle" />);
  await press(/Fin de service · 3 à vérifier/);
};

describe('Fin de service', () => {
  it('un absent, « les autres sont venus », enregistrer : rien d’écrit avant', async () => {
    await openDialog();
    const bruno = screen.getByRole('listitem', { name: 'Bruno' });
    fireEvent.click(bruno.querySelectorAll('button')[1]); // Pas venu
    await press('Les autres sont venus');
    expect(api.post).not.toHaveBeenCalled();
    await press('Enregistrer (3)');
    expect(api.post.mock.calls.map(([, body]) => [body.reservationId, body.answer])).toEqual([
      ['Alice', 'came'],
      ['Bruno', 'no_show'],
      ['Carla', 'came'],
    ]);
  });

  it('connexion perdue : ce qui n’est pas parti reste préparé', async () => {
    api.post.mockResolvedValueOnce(undefined).mockRejectedValue(new TypeError('Failed to fetch'));
    await openDialog();
    await press('Les autres sont venus');
    await press('Enregistrer (3)');
    expect(screen.getByRole('alert').textContent).toContain('Connexion perdue');
    expect(screen.getByRole('button', { name: 'Enregistrer (2)' })).toBeTruthy();
  });

  it('changé sur un autre appareil : dit, sans insister', async () => {
    api.post.mockRejectedValue(Object.assign(new Error('conflit'), { status: 409 }));
    await openDialog();
    await press('Les autres sont venus');
    await press('Enregistrer (3)');
    expect(screen.getByRole('alert').textContent).toContain('autre appareil');
  });

  it('table restée occupée : « Parti » passe par la clôture, avec sa synthèse', async () => {
    api.get.mockResolvedValue(summary({ toVerify: [item('Alice', { kind: 'table' })] }));
    render(<ServiceClose variant="salle" />);
    await press(/Fin de service · 1 à vérifier/);
    await press('Parti');
    expect(document.body.textContent).toContain('1 départ');
    expect(document.body.textContent).toContain('sans e-mail de remerciement');
    await press('Enregistrer (1)');
    expect(api.post.mock.calls[0][1]).toMatchObject({ answer: 'left', partySize: 2 });
    expect(api.patch).not.toHaveBeenCalled();
  });

  it('réservation modifiée après le choix : le choix tombe, rien ne part', async () => {
    const { rerender } = render(<ServiceClose variant="salle" refreshKey="a" />);
    await press(/Fin de service · 3 à vérifier/);
    await press('Les autres sont venus');
    api.get.mockResolvedValue(
      summary({ toVerify: [item('Alice', { partySize: 5 }), item('Bruno'), item('Carla')] }),
    );
    await act(async () => rerender(<ServiceClose variant="salle" refreshKey="b" />));
    expect(document.body.textContent).toContain('2 présences');
    expect(screen.getByRole('button', { name: 'Enregistrer (2)' })).toBeTruthy();
  });

  it('lecture seule : les chiffres, aucune réponse possible', async () => {
    site.role = 'READ_ONLY';
    await openDialog();
    expect(screen.queryByRole('button', { name: 'Venu' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Enregistrer/ })).toBeNull();
  });

  it('service entièrement renseigné : aucun geste demandé', async () => {
    api.get.mockResolvedValue(summary({ toVerify: [] }));
    const { container } = render(<ServiceClose variant="salle" />);
    await act(async () => {});
    expect(container.textContent).toBe('');
  });

  it('Pilotage : le bilan, sans confondre et sans interrompre le service', async () => {
    render(<ServiceClose variant="pilotage" />);
    await screen.findByRole('button', { name: 'Vérifier les 3 situations' });
    expect(document.body.textContent).toContain(
      '84 couverts accueillis · dont 6 sans réservation · 3 absences',
    );
    cleanup();
    api.get.mockResolvedValue(summary({ toVerify: [], stillOpen: 4 }));
    const { container } = render(<ServiceClose variant="pilotage" />);
    await act(async () => {});
    expect(container.textContent).toBe('');
  });
});
