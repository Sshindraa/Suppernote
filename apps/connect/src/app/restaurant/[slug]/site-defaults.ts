import type { PublicRestaurantDto } from '@/lib/api-client';
import { SITE_SECTIONS, SITE_THEMES, type ConnectDesign } from '@suppernote/shared';

export function initialDesign(r: PublicRestaurantDto): ConnectDesign {
  const theme = 'Maison';
  const [accent, paper] = SITE_THEMES[theme];
  const gallery = r.images.gallery.slice(0, 20).map((src) => ({ src, alt: r.name }));
  const cover = r.images.cover ? [{ src: r.images.cover, alt: r.name }] : gallery.slice(0, 1);
  return {
    address: /^[a-z0-9]{8}$/i.test(r.slug) ? r.slug + '-restaurant' : r.slug,
    theme,
    font: 'Classique',
    accent,
    paper,
    logo: '',
    title: r.name,
    signature: [r.cuisineTypes[0] || 'Restaurant', r.address.city].filter(Boolean).join(' · '),
    cover,
    action: 'Réserver',
    call: false,
    storyTitle: 'La maison',
    story: r.description ?? '',
    portrait: gallery[0]?.src ?? '',
    menu: [],
    menuUrl: '',
    gallery,
    groups: '',
    groupUrl: '',
    privateUrl: '',
    groupPhoto: '',
    giftTitle: 'Un dîner en cadeau',
    access: '',
    instagram: '',
    facebook: '',
    sections: [...SITE_SECTIONS],
    hidden: [],
  };
}
