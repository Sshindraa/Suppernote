import { describe, expect, it } from 'vitest';
import { describeCalendar, describeDate } from '../stream/structured-turn/prompt';
import { outsideOpeningHoursFact } from '../stream/structured-turn/fact-guards';
import { isWithinOpeningHours, openingHourTimes } from '../stream/conversation-controller';
import { formatUpcomingClosures } from '../prompts';

// 2026-12-24 = jeudi.
const hours = {
  thu: { open: '12:00', close: '14:30' },
  fri: { open: '12:00', close: '14:30' },
};
const closures = [{ startDate: '2026-12-24', endDate: '2026-12-25', label: 'Noël' }];

describe('fermetures exceptionnelles côté voix', () => {
  it('le calendrier donne la date fermée comme un fait, sans changer les autres jours', () => {
    const calendar = describeCalendar('2026-12-23', hours, closures);
    expect(calendar).toContain(
      '2026-12-24 jeudi (demain) : FERMÉ ce jour-là (fermeture exceptionnelle : Noël)',
    );
    expect(calendar).toContain('2026-12-25 vendredi (après-demain) : FERMÉ');
    expect(describeDate('2026-12-24', hours)?.hours).toBe('ouvert 12:00–14:30');
    // Sans fermeture : sortie identique à celle d'avant.
    expect(describeCalendar('2026-12-23', hours, [])).toBe(describeCalendar('2026-12-23', hours));
  });

  it('le garde donne un fait de fermeture, quelle que soit l’heure demandée', () => {
    const fact = outsideOpeningHoursFact(hours, { date: '2026-12-24', time: '12:30' }, closures);
    expect(fact).toContain('fermé');
    expect(fact).toContain('Noël');
    expect(outsideOpeningHoursFact(hours, { date: '2026-12-24', time: '12:30' })).toBeNull();
  });

  it('une date fermée n’a aucune heure candidate, une date ouverte garde les siennes', () => {
    expect(openingHourTimes(hours, '2026-12-24', closures)).toEqual([]);
    expect(isWithinOpeningHours(hours, '2026-12-24', '12:30', closures)).toBe(false);
    expect(openingHourTimes(hours, '2026-12-24')).not.toEqual([]);
    expect(isWithinOpeningHours(hours, '2026-12-24', '12:30')).toBe(true);
  });

  it('le prompt ne change pas sans fermeture à venir, et liste les fermetures sinon', () => {
    const now = new Date('2026-12-10T10:00:00Z');
    expect(formatUpcomingClosures([], now)).toBe('');
    expect(formatUpcomingClosures(undefined, now)).toBe('');
    expect(formatUpcomingClosures([{ startDate: '2026-01-01', endDate: '2026-01-05' }], now)).toBe(
      '',
    );
    const block = formatUpcomingClosures(closures, now);
    expect(block).toContain('du 2026-12-24 au 2026-12-25 inclus : FERMÉ toute la journée (Noël)');
  });
});
