import type { StudioContext } from './types';
import type { VisualDirectionId } from './creative';
import type { SubjectOrder } from './invitation';
import type { DraftProvenance } from './draft-changes';

export type StudioDemoDraft = {
  houseId: string;
  houseKey: 'carmelo' | 'cantine';
  subject: string;
  body: string;
  visualId: VisualDirectionId | null;
  operatingDate: string;
  savedAt: string;
  revision: number;
  /** `AAAA-MM-JJ:midi|soir` pour les semaines rejouables ; absent pour les brouillons antérieurs. */
  occurrence?: string;
  /** Choix fait pour cette invitation seulement. */
  subjectOrder?: SubjectOrder | null;
  /** Qui a rédigé, et sur quels faits. Absent des brouillons antérieurs. */
  provenance?: DraftProvenance;
};

export type StudioHousePreferences = {
  preferredVisualId?: VisualDirectionId | null;
  /** Consigne de présentation des déjeuners, demandée explicitement. Jamais un prix ni un texte. */
  lunchSubjectOrder?: 'PRICE_FIRST' | null;
  lunchSubjectSince?: string | null;
};

export const STUDIO_STORAGE_PREFIX = 'studio-demo:v1';

export const draftStorageKey = (houseId: string, occurrence?: string) =>
  `${STUDIO_STORAGE_PREFIX}:draft:${houseId}${occurrence ? `:${occurrence}` : ''}`;
export const preferencesStorageKey = (houseId: string) =>
  `${STUDIO_STORAGE_PREFIX}:preferences:${houseId}`;

function getStorage(storage?: Storage): Storage | null {
  if (storage) return storage;
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadDraft(
  houseId: string,
  storage?: Storage,
  occurrence?: string,
): StudioDemoDraft | null {
  const store = getStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(draftStorageKey(houseId, occurrence));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StudioDemoDraft>;
    if (
      parsed.houseId !== houseId ||
      typeof parsed.subject !== 'string' ||
      typeof parsed.body !== 'string' ||
      typeof parsed.operatingDate !== 'string'
    ) {
      return null;
    }
    return {
      houseId,
      houseKey: parsed.houseKey === 'cantine' ? 'cantine' : 'carmelo',
      subject: parsed.subject,
      body: parsed.body,
      visualId: parsed.visualId ?? null,
      operatingDate: parsed.operatingDate,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date(0).toISOString(),
      revision: typeof parsed.revision === 'number' ? parsed.revision : 1,
      ...(occurrence ? { occurrence } : {}),
      ...(parsed.subjectOrder === 'PRICE_FIRST' || parsed.subjectOrder === 'DEFAULT'
        ? { subjectOrder: parsed.subjectOrder }
        : {}),
      ...(parsed.provenance?.facts && parsed.provenance.former
        ? { provenance: parsed.provenance }
        : {}),
    };
  } catch {
    return null;
  }
}

export function saveDraft(draft: StudioDemoDraft, storage?: Storage): boolean {
  const store = getStorage(storage);
  if (!store) return false;
  try {
    store.setItem(draftStorageKey(draft.houseId, draft.occurrence), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function loadPreferences(houseId: string, storage?: Storage): StudioHousePreferences {
  const store = getStorage(storage);
  if (!store) return {};
  try {
    const raw = store.getItem(preferencesStorageKey(houseId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StudioHousePreferences;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function savePreferences(
  houseId: string,
  preferences: StudioHousePreferences,
  storage?: Storage,
): boolean {
  const store = getStorage(storage);
  if (!store) return false;
  try {
    store.setItem(preferencesStorageKey(houseId), JSON.stringify(preferences));
    return true;
  } catch {
    return false;
  }
}

export function clearStudioDemoStorage(storage?: Storage): void {
  const store = getStorage(storage);
  if (!store) return;
  try {
    const keys: string[] = [];
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key && key.startsWith(STUDIO_STORAGE_PREFIX)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    // Le stockage local peut être indisponible : la démo reste utilisable sans persistance.
  }
}

/**
 * Change la date du service sans déplacer implicitement la proposition :
 * la confirmation du plat et le relevé historique de l'ancienne occurrence sont invalidés.
 */
export function changeContextDate(context: StudioContext, operatingDate: string): StudioContext {
  const previousServiceId = context.service.id;
  const [year, month, day] = operatingDate.split('-').map(Number);
  const validDate =
    Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)
      ? operatingDate
      : (context.service.id.split(':')[1] ?? '2026-12-10');
  const serviceId = `svc:${validDate}:1`;
  return {
    ...context,
    service: {
      ...context.service,
      id: serviceId,
      startsAt: `${validDate}${context.service.startsAt.slice(10)}`,
      endsAt: `${validDate}${context.service.endsAt.slice(10)}`,
      configurationChanged: false,
    },
    evidence: undefined,
    offer: context.offer
      ? {
          ...context.offer,
          // Une confirmation liée à l'ancienne date ne vaut pas pour la nouvelle.
          confirmedFor:
            context.offer.confirmedFor === previousServiceId ? null : context.offer.confirmedFor,
          confirmed: false,
          // Le prix était confirmé avec l'ancienne date : il ne suit pas.
          ...(context.offer.priceCents !== undefined ? { priceCents: null } : {}),
        }
      : context.offer,
  };
}
