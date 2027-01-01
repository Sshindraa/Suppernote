import { describe, expect, it } from 'vitest';
import { redactPiiInString } from '../../response-redaction';
import {
  CheckAvailabilityInputSchema,
  GetRestaurantDetailsInputSchema,
  SearchRestaurantsOutputSchema,
} from '../schemas';

// Le premier établissement d'un compte a pour identifiant son organisation Clerk, pas un UUID.
const ORG_ID = 'org_2NNEqL2nrIRdJ194ndJqAHwEfxC';
const UUID = '6f9619ff-8b86-4011-b42d-00cf4fc964ff';

describe('identifiants de restaurant côté MCP', () => {
  it.each([ORG_ID, UUID])('accepte %s en entrée', (restaurantId) => {
    expect(GetRestaurantDetailsInputSchema.safeParse({ restaurantId }).success).toBe(true);
    const slot = { restaurantId, partySize: 2, slotStart: '2099-06-05T19:00:00Z' };
    expect(CheckAvailabilityInputSchema.safeParse(slot).success).toBe(true);
  });

  it('refuse toujours un identifiant quelconque', () => {
    for (const restaurantId of ['abc', 'org_', 'org_a b', `${ORG_ID}; drop`]) {
      expect(GetRestaurantDetailsInputSchema.safeParse({ restaurantId }).success).toBe(false);
    }
  });

  it('accepte ces identifiants dans les résultats de recherche', () => {
    const summary = {
      id: ORG_ID,
      name: 'La Table',
      slug: 'la-table',
      formattedAddress: null,
      cuisineType: [],
      priceRange: null,
      maxOnlinePartySize: 4,
    };
    const result = {
      searchOutcome: 'capacity_exceeded',
      restaurants: [],
      capacityLimits: [summary],
    };
    expect(SearchRestaurantsOutputSchema.safeParse(result).success).toBe(true);
  });

  it('ne masque pas un identifiant Clerk comme un numéro de téléphone', () => {
    expect(redactPiiInString('org_a1234567890bc')).toBe('org_a1234567890bc');
  });
});
