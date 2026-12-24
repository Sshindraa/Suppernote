import { expect, it } from 'vitest';
import { channelChoices } from './offered-channels';

it('ne propose que l’e-mail, sauf si un brouillon utilise déjà un autre canal', () => {
  expect(channelChoices('EMAIL')).toEqual(['EMAIL']);
  expect(channelChoices('SMS')).toEqual(['EMAIL', 'SMS']);
});
