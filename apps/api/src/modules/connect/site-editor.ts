import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  SITE_SECTIONS,
  SITE_THEMES,
  validConnectAddress,
  siteContrast,
  isConnectDemoSlug,
  type ConnectDesign,
  type ConnectVersion,
} from '@suppernote/shared';
import { requireOrg } from '../../plugins/clerk';

const text = z.string().max(120);
const link = z.union([z.literal(''), z.string().max(1024).url().startsWith('https://')]);
const picture = z
  .string()
  .max(400000)
  .refine(
    (src) =>
      !src ||
      /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/]+=*$/.test(src) ||
      /^https:\/\/(res\.cloudinary\.com|images\.unsplash\.com)\//.test(src),
  );
const photo = z.object({ src: picture, alt: z.string().max(240) });
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const sections = z
  .array(z.enum(SITE_SECTIONS))
  .max(SITE_SECTIONS.length)
  .refine((a) => new Set(a).size === a.length);
export const designSchema = z.object({
  address: z.string().max(80),
  theme: z.enum(
    Object.keys(SITE_THEMES) as [keyof typeof SITE_THEMES, ...(keyof typeof SITE_THEMES)[]],
  ),
  font: z.enum(['Manuscrite', 'Classique', 'Moderne']),
  accent: color,
  paper: color,
  logo: picture,
  title: text,
  signature: text,
  action: z.string().max(40),
  call: z.boolean(),
  cover: z.array(photo).max(10),
  storyTitle: text,
  story: z.string().max(3200),
  portrait: picture,
  menu: z
    .array(
      z.object({
        name: text,
        image: picture,
        dishes: z
          .array(
            z.object({
              name: text,
              description: z.string().max(500),
              price: z.string().max(12),
              image: picture,
            }),
          )
          .max(80),
      }),
    )
    .max(16),
  menuUrl: link,
  gallery: z.array(photo).max(20),
  groups: z.string().max(1200),
  groupUrl: link,
  privateUrl: link,
  groupPhoto: picture,
  giftTitle: text,
  access: z.string().max(400),
  instagram: link,
  facebook: link,
  sections: sections.refine((a) => a.length === SITE_SECTIONS.length),
  hidden: sections,
});
const change = z.object({
  revision: z.number().int().nonnegative(),
  design: designSchema,
  publish: z.boolean(),
});
export function publishIssue(d: ConnectDesign) {
  if (!validConnectAddress(d.address) || isConnectDemoSlug(d.address))
    return 'Adresse non disponible. Utilisez 3 à 80 caractères et évitez les codes SMS de 8 caractères.';
  if (!d.title.trim() || !d.action.trim()) return 'Renseignez le nom et le bouton de réservation.';
  if (siteContrast(d.accent, d.paper) < 4.5) return 'Augmentez le contraste des couleurs du site.';
  if (
    !d.hidden.includes('carte') &&
    d.menu.some(
      (c) =>
        !c.name.trim() ||
        !c.dishes.length ||
        c.dishes.some((p) => !p.name.trim() || !/^\d{1,6}([.,]\d{1,2})?$/.test(p.price)),
    )
  )
    return 'Complétez chaque catégorie, plat et prix de la carte.';
}
class SiteConflict extends Error {}
export function registerSiteEditor(app: FastifyInstance) {
  const load = async (req: FastifyRequest, reply: FastifyReply) => {
    const restaurantId = req.restaurantId;
    if ((req.params as { id: string }).id !== restaurantId)
      return reply.code(403).send({ error: 'Accès refusé.' });
    const site = await app.db.connectSite.findUnique({
      where: { restaurantId },
      select: { revision: true, draft: true, published: true, history: true },
    });
    return reply
      .header('Cache-Control', 'private, no-store')
      .send(site ?? { revision: 0, draft: null, published: null, history: [] });
  };
  const save = async (req: FastifyRequest, reply: FastifyReply) => {
    const restaurantId = req.restaurantId;
    if ((req.params as { id: string }).id !== restaurantId)
      return reply.code(403).send({ error: 'Accès refusé.' });
    const input = change.safeParse(req.body);
    if (!input.success)
      return reply
        .code(400)
        .send({ error: 'Vérifiez les images, la longueur des textes et les liens HTTPS.' });
    const { design, publish, revision } = input.data;
    if (Buffer.byteLength(JSON.stringify(design)) > 900000)
      return reply.code(413).send({ error: 'Site trop volumineux. Réduisez le nombre de photos.' });
    const issue = publish && publishIssue(design);
    if (issue) return reply.code(400).send({ error: issue });
    try {
      const result = await app.db.$transaction(async (tx) => {
        const site = await tx.connectSite.upsert({
          where: { restaurantId },
          create: { restaurantId },
          update: {},
          select: { history: publish, revision: true },
        });
        if (site.revision !== revision)
          throw new SiteConflict(
            'Ce brouillon a changé dans un autre onglet. Rechargez la version récente.',
          );
        const written = await tx.connectSite.updateMany({
          where: { restaurantId, revision },
          data: { revision: { increment: 1 }, draft: design },
        });
        if (!written.count)
          throw new SiteConflict('Le brouillon a été modifié. Rechargez la version récente.');
        if (!publish) return { revision: revision + 1 };
        const r = await tx.restaurant.findUniqueOrThrow({
          where: { id: restaurantId },
          select: { slug: true, siteStatus: true },
        });
        if (!r.slug || isConnectDemoSlug(r.slug) || r.siteStatus !== 'ACTIVE')
          throw new SiteConflict('Vérifiez l’adresse et l’activation du restaurant.');
        // Réserver également le premier lien imprimé avant toute personnalisation.
        for (const address of new Set([r.slug, design.address])) {
          // tenant-scoping: global — vérifie l'unicité de l'adresse publique sur tous les sites.
          const existing = await tx.restaurant.findUnique({
            where: { slug: address },
            select: { id: true },
          });
          if (existing && existing.id !== restaurantId)
            throw new SiteConflict('Cette adresse est déjà utilisée.');
          const alias = await tx.connectAddress.upsert({
            where: { address },
            create: { address, restaurantId },
            update: {},
          });
          if (alias.restaurantId !== restaurantId)
            throw new SiteConflict('Cette adresse est déjà utilisée.');
        }
        const now = new Date();
        const version = { design, at: now.toISOString() };
        const history = [version, ...(site.history as unknown as ConnectVersion[])].slice(0, 10);
        await tx.connectSite.update({
          where: { restaurantId },
          data: { published: design, history },
        });
        const exposure = { connectPublished: true, connectPublishedAt: now };
        await tx.restaurantExposureSettings.upsert({
          where: { restaurantId },
          update: exposure,
          create: { restaurantId, ...exposure },
        });
        await tx.restaurant.update({
          where: { id: restaurantId },
          data: { publishedAt: now, agenticOptIn: true },
        });
        return { revision: revision + 1, at: version.at };
      });
      return reply.send(result);
    } catch (e) {
      if (e instanceof SiteConflict) return reply.code(409).send({ error: e.message });
      if ((e as { code?: string }).code === 'P2002')
        return reply.code(409).send({ error: 'Adresse ou version déjà utilisée.' });
      throw e;
    }
  };
  for (const path of ['/restaurants/:id/connect/site', '/api/restaurants/:id/connect/site']) {
    app.get(path, { preHandler: requireOrg() }, load);
    app.patch(path, { preHandler: requireOrg() }, save);
  }
}
