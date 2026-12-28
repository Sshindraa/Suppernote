/** Composition d'un e-mail marketing : la même pour le client et pour le test du gérant. */
import {
  houseMailHtml,
  marketingEmailFooter,
  toMarketingHtml,
  type HouseMail,
} from '@suppernote/shared';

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
      toMarketingHtml(text, {
        [reservationUrl]: 'Réserver une table',
        [unsubscribeUrl]: 'Se désinscrire',
      });
  return { html, ...(attachments.length ? { attachments } : {}) };
}
