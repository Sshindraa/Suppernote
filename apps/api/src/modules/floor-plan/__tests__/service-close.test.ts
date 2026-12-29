import { describe, expect, it } from 'vitest';
import { summarizeClose, type Attestation, type CloseRow } from '../service-close.service';
import { evaluateRolePolicy } from '../../restaurants/role-policy';

const at = (time: string, day = '15') => new Date(`2027-01-${day}T${time}:00.000Z`);
const lunch = { start: at('11:00'), end: at('13:30') };
const dinner = { start: at('18:00'), end: at('22:00') };
let n = 0;
const row = (over: Partial<CloseRow>): CloseRow => ({
  id: `r${++n}`,
  state: 'CONFIRMED',
  source: null,
  partySize: 2,
  customerName: 'Client',
  startsAt: at('19:00'),
  endsAt: at('21:00'),
  tableName: 'T1',
  ...over,
});
const said = (r: CloseRow, answer: string, when = at('22:30')): Attestation => ({
  reservationId: r.id,
  answer,
  startsAt: r.startsAt.toISOString(),
  at: when,
});
const close = (rows: CloseRow[], log: Attestation[] = [], now = at('22:30')) =>
  summarizeClose({ operatingDate: '2027-01-15', rows, services: [lunch, dinner], log, now });

describe('clôture du service', () => {
  it('un service entièrement renseigné ne demande rien, sans double comptage', () => {
    const summary = close([
      row({ state: 'HONORED', partySize: 4 }),
      row({ state: 'HONORED', source: 'WALK_IN', partySize: 2 }),
      row({ state: 'NO_SHOW', partySize: 3 }),
    ]);
    expect(summary).toMatchObject({
      welcomedCovers: 6,
      walkInCovers: 2,
      noShows: 1,
      toVerify: [],
      stillOpen: 0,
    });
  });

  it('une réservation non renseignée n’est ni une visite ni une absence', () => {
    const summary = close([row({ partySize: 5 })]);
    expect(summary).toMatchObject({ welcomedCovers: 0, noShows: 0, unknownCovers: 5 });
    expect(summary.toVerify).toMatchObject([{ kind: 'arrival', partySize: 5 }]);
  });

  it('les deux services du jour, dense : 55 couverts et deux tables restées occupées', () => {
    const rows = [
      ...Array.from({ length: 20 }, () =>
        row({ state: 'HONORED', startsAt: at('12:00'), endsAt: at('13:30') }),
      ),
      row({ state: 'SEATED', partySize: 4 }),
      row({ state: 'SEATED', source: 'WALK_IN', partySize: 3 }),
      row({ startsAt: at('12:00'), endsAt: at('13:30') }),
    ];
    const summary = close(rows);
    expect(summary.welcomedCovers).toBe(47);
    expect(summary.walkInCovers).toBe(3);
    expect(summary.toVerify.map((item) => item.kind)).toEqual(['table', 'table', 'arrival']);
  });

  it('pendant le service, rien n’est à clôturer avant la fin du repas', () => {
    const summary = close(
      [row({ state: 'SEATED' }), row({ startsAt: at('21:00'), endsAt: at('23:00') })],
      [],
      at('21:15'),
    );
    expect(summary.toVerify).toEqual([]);
    expect(summary.stillOpen).toBe(2);
  });

  it('« Venu » compte, « déjà en sans résa » ne compte pas deux fois, « je ne sais pas » non plus', () => {
    const came = row({ partySize: 4 });
    const twice = row({ partySize: 2 });
    const walkIn = row({ state: 'SEATED', source: 'WALK_IN', partySize: 2 });
    const unknown = row({ partySize: 6 });
    const summary = close(
      [came, twice, walkIn, unknown],
      [said(came, 'came'), said(twice, 'counted_walk_in'), said(unknown, 'unknown')],
    );
    expect(summary.welcomedCovers).toBe(6);
    expect(summary.unknownCovers).toBe(6);
    expect(summary.answered.map((item) => item.answer)).toEqual([
      'came',
      'counted_walk_in',
      'unknown',
    ]);
    expect(summary.toVerify.map((item) => item.kind)).toEqual(['table']);
  });

  it('la dernière réponse vaut, et « clear » l’efface', () => {
    const r = row({});
    expect(close([r], [said(r, 'came'), said(r, 'clear')]).toVerify).toHaveLength(1);
  });

  it('une réservation déplacée redevient une question', () => {
    const r = row({});
    const before = said({ ...r, startsAt: at('18:30') }, 'came');
    expect(close([r], [before]).welcomedCovers).toBe(0);
  });

  it('« Toujours à table » se tait une heure', () => {
    const r = row({ state: 'SEATED' });
    const log = [said(r, 'ongoing', at('22:00'))];
    expect(close([r], log, at('22:30')).toVerify).toEqual([]);
    expect(close([r], log, at('23:30')).toVerify).toHaveLength(1);
  });

  it('une demande restée sans réponse passée l’heure est une incohérence', () => {
    expect(close([row({ state: 'PENDING' })]).toVerify).toMatchObject([{ kind: 'pending' }]);
  });

  it('droits : l’équipe répond, la lecture seule lit sans écrire', () => {
    const route = '/restaurants/:id/floor-plan/close';
    const answers = `${route}/answers`;
    expect(evaluateRolePolicy({ role: 'STAFF', method: 'GET', route }).allowed).toBe(true);
    expect(evaluateRolePolicy({ role: 'STAFF', method: 'POST', route: answers }).allowed).toBe(
      true,
    );
    expect(evaluateRolePolicy({ role: 'READ_ONLY', method: 'GET', route }).allowed).toBe(true);
    expect(evaluateRolePolicy({ role: 'READ_ONLY', method: 'POST', route: answers }).allowed).toBe(
      false,
    );
  });
});
