import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RightsRequest } from './rights-request';

type Reply = { status?: number; body?: unknown };

const PROOF = ['verification', 'token'].join('-');

const SENT: Reply = { body: { channel: 'sms' } };
const CONFIRMED: Reply = { body: { verificationToken: PROOF } };

function mockApi(...replies: Reply[]) {
  const fetchMock = vi.fn();
  for (const { status = 200, body = {} } of replies)
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function calls(fetchMock: ReturnType<typeof mockApi>) {
  return fetchMock.mock.calls.map(([url, init]) => ({
    path: new URL(url as string).pathname,
    body: JSON.parse((init as RequestInit).body as string),
    token: ((init as RequestInit).headers as Record<string, string>)['X-Identity-Token'],
  }));
}

async function requestCode(user: ReturnType<typeof userEvent.setup>, choice?: RegExp) {
  if (choice) await user.click(screen.getByRole('radio', { name: choice }));
  await user.type(screen.getByLabelText('Votre numéro de téléphone'), '06 12 34 56 78');
  await user.click(screen.getByRole('button', { name: 'Recevoir un code par SMS' }));
}

async function submitCode(user: ReturnType<typeof userEvent.setup>, button: string) {
  await user.type(await screen.findByLabelText('Code reçu par SMS'), '123456');
  await user.click(screen.getByRole('button', { name: button }));
}

afterEach(() => vi.unstubAllGlobals());

describe('RightsRequest', () => {
  it('stops advertising after an SMS check, with an export-intent token', async () => {
    const user = userEvent.setup();
    const fetchMock = mockApi(SENT, CONFIRMED, {
      body: { ok: true, updated: 1, customersWithdrawn: 2 },
    });
    render(<RightsRequest />);

    await requestCode(user);
    await submitCode(user, 'Confirmer');

    expect(await screen.findByRole('heading', { name: 'C’est noté' })).toBeInTheDocument();
    expect(calls(fetchMock)).toEqual([
      {
        path: '/api/rgpd/request-verification',
        body: { subject: '+33612345678', intent: 'export' },
        token: undefined,
      },
      {
        path: '/api/rgpd/confirm-verification',
        body: { subject: '+33612345678', intent: 'export', code: '123456' },
        token: undefined,
      },
      {
        path: '/api/rgpd/withdraw-marketing',
        body: { subject: '+33612345678' },
        token: PROOF,
      },
    ]);
  });

  it('warns before erasing, then erases with an erase-intent token', async () => {
    const user = userEvent.setup();
    const fetchMock = mockApi(SENT, CONFIRMED, { body: { ok: true } });
    render(<RightsRequest />);

    await requestCode(user, /Effacer mes données/);
    expect(screen.getByText(/L’effacement est définitif/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await submitCode(user, 'Effacer définitivement mes données');

    expect(await screen.findByRole('heading', { name: 'Vos données sont effacées' })).toBeVisible();
    expect(calls(fetchMock).map(({ path, body }) => [path, body.intent])).toEqual([
      ['/api/rgpd/request-verification', 'erase'],
      ['/api/rgpd/confirm-verification', 'erase'],
      ['/api/rgpd/erase', undefined],
    ]);
  });

  it('does not call the API for an unusable number', async () => {
    const user = userEvent.setup();
    const fetchMock = mockApi();
    render(<RightsRequest />);

    await user.type(screen.getByLabelText('Votre numéro de téléphone'), '0612');
    await user.click(screen.getByRole('button', { name: 'Recevoir un code par SMS' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Saisissez un numéro valide');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the code step after a wrong code, and restarts after too many attempts', async () => {
    const user = userEvent.setup();
    mockApi(
      SENT,
      { status: 400, body: { code: 'INVALID_CODE' } },
      { status: 400, body: { code: 'MAX_ATTEMPTS' } },
    );
    render(<RightsRequest />);

    await requestCode(user);
    await submitCode(user, 'Confirmer');
    expect(await screen.findByRole('alert')).toHaveTextContent('Le code saisi est incorrect.');

    await user.click(screen.getByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Trop d’essais');
    expect(screen.getByLabelText('Votre numéro de téléphone')).toBeInTheDocument();
  });

  it('retries an erasure with the same token when the opposition register is down', async () => {
    const user = userEvent.setup();
    const fetchMock = mockApi(
      SENT,
      CONFIRMED,
      { status: 503, body: { code: 'MARKETING_OPTOUT_REGISTER_UNAVAILABLE' } },
      { body: { ok: true } },
    );
    render(<RightsRequest />);

    await requestCode(user, /Effacer mes données/);
    await submitCode(user, 'Effacer définitivement mes données');
    expect(await screen.findByRole('alert')).toHaveTextContent('n’ont pas été effacées');

    await user.click(screen.getByRole('button', { name: 'Réessayer l’effacement' }));

    expect(await screen.findByRole('heading', { name: 'Vos données sont effacées' })).toBeVisible();
    expect(calls(fetchMock).map(({ path, token }) => [path, token])).toEqual([
      ['/api/rgpd/request-verification', undefined],
      ['/api/rgpd/confirm-verification', undefined],
      ['/api/rgpd/erase', PROOF],
      ['/api/rgpd/erase', PROOF],
    ]);
  });

  it.each([
    {
      choice: /Effacer mes données/,
      button: 'Effacer définitivement mes données',
      reply: { status: 404, body: { code: 'SUBJECT_NOT_FOUND' } },
    },
    {
      choice: /publicité/,
      button: 'Confirmer',
      reply: { body: { ok: true, updated: 0, customersWithdrawn: 0 } },
    },
  ])('says when nothing matches the number ($button)', async ({ choice, button, reply }) => {
    const user = userEvent.setup();
    mockApi(SENT, CONFIRMED, reply);
    render(<RightsRequest />);

    await requestCode(user, choice);
    await submitCode(user, button);

    expect(await screen.findByRole('heading', { name: 'Aucune donnée à ce numéro' })).toBeVisible();
  });

  it.each([
    { reply: { status: 429 }, message: 'Trop de demandes' },
    { reply: { status: 500 }, message: 'privacy@suppernote.com' },
  ])('explains a refused code request ($reply.status)', async ({ reply, message }) => {
    const user = userEvent.setup();
    mockApi(reply);
    render(<RightsRequest />);

    await requestCode(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByLabelText('Code reçu par SMS')).not.toBeInTheDocument();
  });
});
