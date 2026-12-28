/** Composition d'un e-mail marketing : la même pour le client et pour le test du gérant. */
import {
  houseMailHtml,
  marketingEmailFooter,
  toMarketingHtml,
  type HouseMail,
} from '@suppernote/shared';
import { z } from 'zod';

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i);
export const photoDataUrl = z
  .string()
  .max(400_000)
  .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/);
/** Identité de la maison, telle que relue à l'écran. */
export const houseSchema = z.object({
  shape: z.enum(['feuille', 'enseigne']),
  accent: hexColor,
  paper: hexColor,
  name: z.string().max(120),
  signature: z.string().max(120),
  headline: z.string().max(120),
  day: z.string().max(10),
  logo: z
    .string()
    .max(200_000)
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/)
    .optional(),
});

export function composeMarketingEmail(args: {
  /** Message déjà personnalisé, avec ses adresses. */
  body: string;
  /** Photo et identité de la maison, facultatives, écrites et validées par la route de création. */
  visual?: { photoDataUrl: string | null; house: unknown } | null;
  restaurant: { name: string; formattedAddress?: string | null };
  reservationUrl: string;
  unsubscribeUrl: string;
}) {
  const { visual, reservationUrl, unsubscribeUrl } = args;
  const house = visual?.house as (HouseMail & { logo?: string }) | null | undefined;
  const attachments = [
    { contentId: 'photo', dataUrl: visual?.photoDataUrl },
    { contentId: 'logo', dataUrl: house?.logo },
  ].flatMap(({ contentId, dataUrl }) => {
    const [, contentType, content] =
      /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(dataUrl ?? '') ?? [];
    return content
      ? [{ content, contentType, contentId, filename: `${contentId}.${contentType.slice(6)}` }]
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
    : (photoSrc
        ? `<img src="${photoSrc}" alt="Photo du plat" style="max-width:100%;height:auto"><br><br>`
        : '') +
      // Une adresse longue ne doit pas élargir le message au-delà de l'écran du téléphone.
      `<div style="overflow-wrap:anywhere">${toMarketingHtml(text, {
        [reservationUrl]: 'Réserver une table',
        [unsubscribeUrl]: 'Se désinscrire',
      })}</div>`;
  return { html, ...(attachments.length ? { attachments } : {}) };
}
