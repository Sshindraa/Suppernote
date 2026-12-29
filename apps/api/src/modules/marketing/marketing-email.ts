/** Composition d'un e-mail marketing : la même pour le client et pour le test du gérant. */
import {
  composeHouseMail,
  hasMailVersion,
  houseMailHtml,
  marketingEmailFooter,
  plainMailHtml,
  type HouseMail,
} from '@suppernote/shared';
import { z } from 'zod';

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i);
export const photoDataUrl = z
  .string()
  .max(400_000)
  .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/);
export const logoDataUrl = z
  .string()
  .max(200_000)
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/);
/** Identité de la maison, telle que relue à l'écran. */
export const houseSchema = z
  .object({
    shape: z.enum(['feuille', 'enseigne']),
    accent: hexColor,
    paper: hexColor,
    name: z.string().max(120),
    signature: z.string().max(120),
    headline: z.string().max(120),
    day: z.string().max(10),
    logo: logoDataUrl.optional(),
  })
  // Un champ inconnu est refusé, jamais effacé en silence.
  .strict();

export function composeMarketingEmail(args: {
  /** Message déjà personnalisé, avec ses adresses. */
  body: string;
  /** Photo et identité de la maison, facultatives, écrites et validées par la route de création. */
  visual?: { photoDataUrl: string | null; house: unknown } | null;
  restaurant: { name: string; formattedAddress?: string | null };
  reservationUrl: string;
  unsubscribeUrl: string;
}): {
  html: string;
  text?: string;
  attachments?: Array<{
    content: string;
    contentType: string;
    contentId: string;
    filename: string;
  }>;
} {
  const { visual, reservationUrl, unsubscribeUrl } = args;
  if (hasMailVersion(visual?.house)) {
    // Les contrôles de départ (relecture, faits périmés) sont faits avant le premier message.
    return composeHouseMail({
      house: visual!.house,
      body: args.body,
      photoDataUrl: visual!.photoDataUrl,
      restaurant: args.restaurant,
      reservationUrl,
      unsubscribeUrl,
      purpose: 'preview',
    });
  }
  const house = visual?.house as (HouseMail & { logo?: string }) | null | undefined;
  const attachments = [
    { contentId: 'photo', dataUrl: visual?.photoDataUrl },
    { contentId: 'logo', dataUrl: house?.logo },
  ].flatMap(({ contentId, dataUrl }) => {
    const [, contentType, content] =
      /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(dataUrl ?? '') ?? [];
    return content
      ? [
          {
            content,
            contentType: contentType!,
            contentId,
            filename: `${contentId}.${contentType!.slice(6)}`,
          },
        ]
      : [];
  });
  const photoSrc = visual?.photoDataUrl ? 'cid:photo' : undefined;
  const text = `${args.body}\n\n${marketingEmailFooter(args.restaurant)}`;
  const html = house
    ? houseMailHtml(house, {
        text,
        reservationUrl,
        unsubscribeUrl,
        photoSrc,
        logoSrc: house.logo ? 'cid:logo' : undefined,
      })
    : plainMailHtml({
        name: args.restaurant.name,
        text,
        reservationUrl,
        unsubscribeUrl,
        photoSrc,
      });
  return { html, ...(attachments.length ? { attachments } : {}) };
}
