import { CapacityAwareAvailabilityService } from '../floor-plan/availability-capacity-aware.service';
import { loadMinLeadTimeMinutes } from '../../shared/reservations/lead-time.js';
import { GiftCardService } from './gift-card.service';
import { GiftCardSlot } from './gift-card.types.js';
import type { PrismaClient } from '@prisma/client';
import { HOURS_TO_MINUTES } from '../../shared/constants/time.js';
import { isSubscriptionMissing, SUBSCRIPTION_ACCESS_SELECT } from '../billing/subscription-access';

export class GiftCardSlotsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GiftCardSlotsError';
  }
}

export class GiftCardSlotsService {
  private readonly availability: CapacityAwareAvailabilityService;
  private readonly giftCardService: GiftCardService;

  constructor(private readonly prisma: PrismaClient) {
    this.availability = new CapacityAwareAvailabilityService(prisma);
    this.giftCardService = new GiftCardService(prisma);
  }

  async suggestSlots(args: {
    giftCardCode: string;
    partySize?: number;
    preferredDate?: Date;
    preferredTime?: string;
  }): Promise<GiftCardSlot[]> {
    const validation = await this.giftCardService.validateCode(args.giftCardCode);
    if (!validation.valid) {
      throw new GiftCardSlotsError(`Carte cadeau invalide : ${validation.reason}`);
    }

    const giftCard = await this.giftCardService.findByCodeOrShortCodeWithPack(args.giftCardCode);
    if (!giftCard) {
      throw new GiftCardSlotsError('Carte cadeau introuvable');
    }

    const partySize =
      args.partySize ?? giftCard.preferredPartySize ?? giftCard.pack?.maxPartySize ?? 2;

    const preferredDate = args.preferredDate ?? giftCard.preferredDate ?? undefined;
    const preferredTime = args.preferredTime ?? giftCard.preferredTime ?? undefined;

    // Sans abonnement, la réservation serait refusée : ne proposer aucun créneau.
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: giftCard.restaurantId },
      select: { account: SUBSCRIPTION_ACCESS_SELECT },
    });
    if (isSubscriptionMissing(restaurant?.account)) return [];

    const slots: GiftCardSlot[] = [];
    // Surface en ligne : les créneaux proposés respectent le délai minimum du restaurant, sinon la
    // réservation (qui le contrôle) refuserait ce que la carte vient de proposer.
    const minLeadTimeMinutes = await loadMinLeadTimeMinutes(this.prisma, giftCard.restaurantId);

    if (preferredDate) {
      const dateStr = preferredDate.toISOString().slice(0, 10);
      const daySlots = await this.availability.getAvailability({
        restaurantId: giftCard.restaurantId,
        date: dateStr,
        partySize,
        minLeadTimeMinutes,
      });
      const available = daySlots.slots.filter((s) => s.available);
      this.addMatchingSlots(available, dateStr, preferredTime, slots, 3);
    }

    if (slots.length < 3) {
      const start = preferredDate ? new Date(preferredDate) : new Date();
      for (let offset = 0; offset < 14 && slots.length < 3; offset++) {
        const date = new Date(start);
        date.setDate(date.getDate() + offset);
        const dateStr = date.toISOString().slice(0, 10);

        const daySlots = await this.availability.getAvailability({
          restaurantId: giftCard.restaurantId,
          date: dateStr,
          partySize,
          minLeadTimeMinutes,
        });

        const available = daySlots.slots.filter((s) => s.available);
        this.addMatchingSlots(available, dateStr, preferredTime, slots, 3 - slots.length);
      }
    }

    return slots.slice(0, 3);
  }

  private addMatchingSlots(
    available: Array<{ time: string; available: boolean }>,
    dateStr: string,
    preferredTime: string | undefined,
    slots: GiftCardSlot[],
    maxSlots: number,
  ): void {
    if (!preferredTime) {
      for (const slot of available.slice(0, maxSlots)) {
        slots.push({ date: dateStr, time: slot.time });
      }
      return;
    }

    const preferredHour = Number(preferredTime.split(':')[0]);
    const preferredMinute = Number(preferredTime.split(':')[1] ?? 0);
    const preferredMinutes = preferredHour * HOURS_TO_MINUTES + preferredMinute;

    const sorted = available
      .map((s) => {
        const [h, m] = s.time.split(':').map(Number);
        const minutes = h * HOURS_TO_MINUTES + m;
        return { ...s, diff: Math.abs(minutes - preferredMinutes) };
      })
      .sort((a, b) => a.diff - b.diff);

    for (const slot of sorted.slice(0, maxSlots)) {
      slots.push({ date: dateStr, time: slot.time });
    }
  }
}
