import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findPhone: vi.fn(),
  identity: vi.fn(),
  customers: vi.fn(),
  stats: vi.fn(),
}));
vi.mock('../../customers/customer.service', () => ({ findCustomerForPhone: mocks.findPhone }));
vi.mock('../../customers/customer-lifecycle', () => ({ loadCustomerVisitStats: mocks.stats }));
vi.mock('../../../shared/db/client', () => ({
  db: {
    customerIdentity: { findUnique: mocks.identity },
    customer: { findMany: mocks.customers },
  },
}));

import { inspectNoShowCustomer, NoShowBookingBlockedError } from '../core/no-show-policy';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findPhone.mockResolvedValue(null);
  mocks.identity.mockResolvedValue(null);
  mocks.customers.mockResolvedValue([]);
  mocks.stats.mockResolvedValue(new Map());
});

describe('identité et historique no-show', () => {
  it('retrouve le client du restaurant par téléphone et utilise ses absences CRM', async () => {
    mocks.findPhone.mockResolvedValue({ id: 'client-1' });
    mocks.stats.mockResolvedValue(new Map([['client-1', { noShows365d: 3 }]]));
    const result = await inspectNoShowCustomer({
      restaurantId: 'restaurant-1',
      phone: '0612345678',
    });
    expect(mocks.findPhone).toHaveBeenCalledWith('restaurant-1', '0612345678', '+33612345678');
    expect(mocks.stats).toHaveBeenCalledWith('restaurant-1', ['client-1']);
    expect(result).toEqual({ customerId: 'client-1', noShows: 3, matchedByPhone: true });
  });

  it('utilise une identité e-mail active du même restaurant si le téléphone est inconnu', async () => {
    mocks.identity.mockResolvedValue({
      customer: {
        id: 'client-2',
        restaurantId: 'restaurant-1',
        archivedAt: null,
        mergedIntoId: null,
      },
    });
    mocks.stats.mockResolvedValue(new Map([['client-2', { noShows365d: 2 }]]));
    const result = await inspectNoShowCustomer({
      restaurantId: 'restaurant-1',
      phone: '+33612345678',
      email: ' CLIENT@EXAMPLE.ORG ',
    });
    expect(result).toEqual({ customerId: 'client-2', noShows: 2, matchedByPhone: false });
    expect(mocks.identity).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          restaurantId_type_normalizedValue: {
            restaurantId: 'restaurant-1',
            type: 'EMAIL',
            normalizedValue: 'client@example.org',
          },
        },
      }),
    );
  });

  it('ignore les profils archivés et les e-mails ambigus', async () => {
    mocks.identity.mockResolvedValue({
      customer: {
        id: 'ancien',
        restaurantId: 'restaurant-1',
        archivedAt: new Date(),
        mergedIntoId: null,
      },
    });
    mocks.customers.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    expect(
      await inspectNoShowCustomer({
        restaurantId: 'restaurant-1',
        phone: '+33612345678',
        email: 'client@example.org',
      }),
    ).toEqual({ customerId: null, noShows: 0, matchedByPhone: false });
    expect(mocks.stats).not.toHaveBeenCalled();
  });

  it('retourne un refus générique sans nom ni coordonnées', () => {
    const error = new NoShowBookingBlockedError();
    expect(error.code).toBe('CALL_RESTAURANT_REQUIRED');
    expect(error.message).toBe('Veuillez appeler le restaurant pour effectuer votre réservation.');
  });
});
