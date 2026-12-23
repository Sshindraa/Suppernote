import { ServiceBookMemoryReadService } from '../../../../apps/api/src/modules/service-book-memory/service-book-memory.read';
import { FakeServiceBookPrisma } from '../../../../apps/api/src/modules/service-book-memory/__tests__/fixtures';
import { purgeGlissante, retirerMaisons } from './conservation';
import { JEUDI, MAISON, releves, serviceDu, MERCREDI_16H } from './monde';

const service = serviceDu(JEUDI, 'soir', MERCREDI_16H);
const AUTRE = '9d8c7b6a-5e4f-4d3c-9b2a-1f0e9d8c7b6a';

/** Ce que la lecture existante conclut avec les relevés qui restent. */
async function lire(rows: ReturnType<typeof releves>) {
  const cible = { ...rows.find((r) => r.serviceId.endsWith(':1'))! };
  const faux = new FakeServiceBookPrisma({
    restaurants: [],
    reservations: [],
    snapshots: [
      ...rows,
      {
        ...cible,
        id: 'cible',
        restaurantId: MAISON,
        operatingDate: JEUDI,
        serviceId: service.id,
        deadline: 'J_MINUS_1',
        comparisonFingerprint: releves().find((r) => r.serviceId.endsWith(':1'))!
          .comparisonFingerprint,
      },
    ] as never,
  });
  const lu = await new ServiceBookMemoryReadService(faux as never).compare({
    restaurantId: MAISON,
    operatingDate: JEUDI,
    serviceId: service.id,
    deadline: 'J_MINUS_1',
  });
  return [lu.comparables.count, lu.status];
}

describe('conservation', () => {
  it('8 semaines suffisent seulement sans aucun relevé manqué', async () => {
    expect(await lire(purgeGlissante(releves(), JEUDI, 56))).toEqual([8, 'COMPARAISON_COMPLETE']);
    const unManque = releves().filter((r) => r.operatingDate !== '2027-02-11');
    expect(await lire(purgeGlissante(unManque, JEUDI, 56))).toEqual([7, 'CONSTAT_DESCRIPTIF']);
  });

  it('garder 6 semaines rend toute comparaison impossible', async () => {
    expect(await lire(purgeGlissante(releves(), JEUDI, 42))).toEqual([6, 'CONSTAT_DESCRIPTIF']);
  });

  it('au-delà de 84 jours, un relevé n’est plus jamais lu', async () => {
    const ancien = releves().map((r) => ({ ...r, operatingDate: '2026-12-17' }));
    expect(purgeGlissante(ancien, JEUDI, 84)).toEqual([]);
  });

  it('retirer une maison efface ses relevés et laisse les autres', () => {
    const rows = [...releves(), ...releves(AUTRE)];
    const reste = retirerMaisons(rows, [MAISON]);
    expect(reste).toHaveLength(releves().length);
    expect(reste.every((r) => r.restaurantId === AUTRE)).toBe(true);
    expect(retirerMaisons(rows, [MAISON, AUTRE])).toEqual([]);
  });
});
