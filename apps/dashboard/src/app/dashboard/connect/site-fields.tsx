'use client';
import { type ReactNode, useEffect, useState } from 'react';
import { useApi } from '@/lib/api';
import {
  ArrowDown,
  ArrowUp,
  Plus,
  Trash2,
  ImagePlus,
  Wand2,
  ChevronLeft,
  ExternalLink,
} from 'lucide-react';
import {
  SITE_THEMES,
  siteContrast,
  validConnectAddress,
  type ConnectDesign,
  type SiteSection,
  type SitePhoto,
} from '@suppernote/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

export const labels = {
  identity: 'Identité visuelle',
  cover: 'Accueil',
  reservation: 'Réservation',
  maison: 'Notre histoire',
  carte: 'La carte',
  photos: 'Galerie photos',
  groupes: 'Groupes et privatisation',
  experiences: 'Expériences',
  cadeau: 'Cartes cadeaux',
  horaires: 'Accès et réseaux',
  url: 'Adresse web',
  sections: 'Ordre des sections',
};
export type Panel = keyof typeof labels;
type Props = {
  site: ConnectDesign;
  edit: (mutate: (d: ConnectDesign) => void) => void;
  panel: Panel;
  index: number;
  select: (i: number) => void;
  activeDish?: number;
  setDish: (i?: number) => void;
  gifts: boolean;
  experiences: number;
  host: string;
};
const hint = 'text-xs leading-relaxed text-muted-foreground';
function AddressStatus({ address }: { address: string }) {
  const { get } = useApi();
  const [check, setCheck] = useState<{ address: string; available: boolean | null }>();
  const valid = validConnectAddress(address);
  useEffect(() => {
    if (!valid) return;
    let active = true;
    const timer = setTimeout(() => {
      get<{ available: boolean }>('restaurants/check-slug?slug=' + encodeURIComponent(address))
        .then((result) => {
          if (active) setCheck({ address, available: result.available });
        })
        .catch(() => {
          if (active) setCheck({ address, available: null });
        });
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [address, valid, get]);
  if (!valid)
    return (
      <p role="alert" className="text-sm text-destructive">
        Utilisez 3 à 80 lettres minuscules, chiffres ou tirets. Les codes de 8 caractères sans tiret
        sont réservés aux SMS.
      </p>
    );
  if (check?.address !== address) return <p className={hint}>Vérification de l’adresse…</p>;
  if (check.available === null)
    return <p className={hint}>L’adresse sera vérifiée à la publication.</p>;
  return (
    <p
      role="status"
      className={cn('text-sm', check.available ? 'text-success' : 'text-destructive')}
    >
      {check.available
        ? 'Adresse disponible'
        : 'Adresse déjà utilisée. Ajoutez votre ville au nom.'}
    </p>
  );
}
function Field({
  label,
  value,
  onChange,
  multi = false,
  max = 120,
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  multi?: boolean;
  max?: number;
}) {
  const props = {
    value,
    maxLength: max,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  };
  return (
    <label className="block space-y-1.5 text-sm font-medium">
      <span>{label}</span>
      {multi ? (
        <textarea
          {...props}
          className="min-h-28 w-full rounded-xl border bg-background p-3 text-sm font-normal focus-visible:ring-2 focus-visible:ring-ring"
        />
      ) : (
        <Input {...props} className="bg-background font-normal" />
      )}
    </label>
  );
}
async function resize(file: File, max: number) {
  if (
    !['image/png', 'image/webp', 'image/jpeg'].includes(file.type) ||
    file.size > 10 * 1024 * 1024
  )
    throw Error();
  const img = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  const data = canvas.toDataURL('image/webp', 0.78);
  if (data.length > 400000) throw Error();
  return data;
}
function Upload({
  label,
  onPick,
  small = false,
}: {
  label: string;
  onPick: (src: string) => void;
  small?: boolean;
}) {
  return (
    <label className="relative inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-xl border bg-background px-3 py-2 text-sm font-medium transition-all duration-200 hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
      <ImagePlus size={16} />
      {label}
      <input
        aria-label={label}
        type="file"
        accept="image/png,image/webp,image/jpeg"
        className="absolute inset-0 w-full cursor-pointer opacity-0"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          try {
            onPick(await resize(file, small ? 380 : 1280));
          } catch {
            toast.error('Choisissez une image JPG, WebP ou PNG plus légère (10 Mo maximum).');
          }
        }}
      />
    </label>
  );
}
function Picture({
  src,
  label,
  onChange,
  small,
}: {
  src: string;
  label: string;
  onChange: (src: string) => void;
  small?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {src && (
        <div
          className="size-12 rounded-lg border bg-cover bg-center"
          style={{ backgroundImage: 'url("' + src + '")' }}
        />
      )}
      <Upload label={label} onPick={onChange} small={small} />
      {src && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={'Supprimer · ' + label}
          onClick={() => onChange('')}
        >
          <Trash2 />
        </Button>
      )}
    </div>
  );
}
function move<T>(list: T[], i: number, by: number) {
  list.splice(i + by, 0, ...list.splice(i, 1));
}
function Order({
  i,
  n,
  change,
  label,
}: {
  i: number;
  n: number;
  change: (by: number) => void;
  label: string;
}) {
  return (
    <div className="flex">
      <Button
        aria-label={'Monter · ' + label}
        size="icon"
        variant="ghost"
        disabled={!i}
        onClick={() => change(-1)}
      >
        <ArrowUp />
      </Button>
      <Button
        aria-label={'Descendre · ' + label}
        size="icon"
        variant="ghost"
        disabled={i === n - 1}
        onClick={() => change(1)}
      >
        <ArrowDown />
      </Button>
    </div>
  );
}
function GalleryFields({
  list,
  mutate,
  limit,
}: {
  list: SitePhoto[];
  mutate: (fn: (a: SitePhoto[]) => void) => void;
  limit: number;
}) {
  return (
    <>
      {list.map((p, i) => (
        <div key={i} className="space-y-2 border-b pb-3">
          <div
            className="h-28 rounded-xl bg-muted bg-cover bg-center"
            style={{ backgroundImage: 'url("' + p.src + '")' }}
          />
          <div className="flex items-center justify-between">
            <Upload
              label="Remplacer"
              onPick={(src) =>
                mutate((a) => {
                  a[i].src = src;
                })
              }
            />
            <Order
              i={i}
              n={list.length}
              label={'Photo ' + (i + 1)}
              change={(by) => mutate((a) => move(a, i, by))}
            />
            <Button
              size="icon"
              variant="ghost"
              aria-label={'Supprimer la photo ' + (i + 1)}
              onClick={() => mutate((a) => a.splice(i, 1))}
            >
              <Trash2 />
            </Button>
          </div>
          <Input
            aria-label={'Description de la photo ' + (i + 1)}
            placeholder="Description de la photo"
            maxLength={240}
            value={p.alt}
            onChange={(e) =>
              mutate((a) => {
                a[i].alt = e.target.value;
              })
            }
          />
        </div>
      ))}
      {list.length < limit && (
        <Upload
          label="Ajouter une photo"
          onPick={(src) => mutate((a) => a.push({ src, alt: '' }))}
        />
      )}
    </>
  );
}
function palette(src: string, apply: (color: string) => void) {
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, 32, 32);
    const data = ctx.getImageData(0, 0, 32, 32).data;
    let best = -1,
      colors = [40, 40, 40];
    for (let i = 0; i < data.length; i += 4) {
      const rgb = [data[i], data[i + 1], data[i + 2]];
      const score = Math.max(...rgb) - Math.min(...rgb);
      if (data[i + 3] > 180 && score > best) {
        best = score;
        colors = rgb;
      }
    }
    const hex = () => '#' + colors.map((c) => c.toString(16).padStart(2, '0')).join('');
    while (siteContrast(hex(), '#ffffff') < 4.5) colors = colors.map((c) => Math.floor(c * 0.92));
    apply(hex());
  };
  img.src = src;
}
export function SiteFields({
  site,
  edit,
  panel,
  index,
  select,
  activeDish,
  setDish,
  gifts,
  experiences,
  host,
}: Props) {
  const text = (
    key: {
      [K in keyof ConnectDesign]: ConnectDesign[K] extends string ? K : never;
    }[keyof ConnectDesign],
    label: string,
    max = 120,
    multi = false,
  ) => (
    <Field
      label={label}
      value={site[key]}
      max={max}
      multi={multi}
      onChange={(s) =>
        edit((d) => {
          Object.assign(d, { [key]: s });
        })
      }
    />
  );
  const toggle = (key: SiteSection) => (
    <Switch
      aria-label={'Afficher · ' + labels[key]}
      checked={!site.hidden.includes(key)}
      onCheckedChange={(v) =>
        edit((d) => {
          d.hidden = v ? d.hidden.filter((k) => k !== key) : [...d.hidden, key];
        })
      }
    />
  );
  const c = site.menu[index];
  const dish = activeDish === undefined ? null : c?.dishes[activeDish];
  let fields: ReactNode;
  switch (panel) {
    case 'identity':
      fields = (
        <>
          {text('title', 'Nom affiché')}
          <Picture
            label="Logo"
            small
            src={site.logo}
            onChange={(src) =>
              edit((d) => {
                d.logo = src;
              })
            }
          />
          {site.logo && (
            <Button
              variant="outline"
              onClick={() =>
                palette(site.logo, (color) =>
                  edit((d) => {
                    d.accent = color;
                    d.paper = '#ffffff';
                  }),
                )
              }
            >
              <Wand2 />
              Palette du logo
            </Button>
          )}
          <div>
            <h4 className="mb-2 text-sm font-medium">Ambiance du site</h4>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(SITE_THEMES) as ConnectDesign['theme'][]).map((theme) => (
                <button
                  type="button"
                  key={theme}
                  aria-pressed={site.theme === theme}
                  className={cn(
                    'flex min-h-20 flex-col items-center justify-center rounded-xl border transition-all duration-200 hover:shadow-sm',
                    site.theme === theme && 'ring-2 ring-foreground ring-offset-2 ring-offset-card',
                  )}
                  style={{ background: SITE_THEMES[theme][1], color: SITE_THEMES[theme][0] }}
                  onClick={() =>
                    edit((d) => {
                      d.theme = theme;
                      [d.accent, d.paper] = SITE_THEMES[theme];
                      d.font =
                        theme === 'Trattoria'
                          ? 'Manuscrite'
                          : ['Studio', 'Comptoir'].includes(theme)
                            ? 'Moderne'
                            : 'Classique';
                    })
                  }
                >
                  <span
                    className={cn(
                      'text-2xl leading-tight',
                      ['Trattoria', 'Riviera'].includes(theme) && 'italic',
                      !['Studio', 'Comptoir'].includes(theme) && 'font-serif',
                    )}
                  >
                    Aa
                  </span>
                  <span className="text-xs">{theme}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            {(['accent', 'paper'] as const).map((key) => (
              <label key={key} className="flex-1 text-xs font-medium">
                {key === 'accent' ? 'Couleur principale' : 'Fond'}
                <span className="mt-1 flex items-center gap-2 rounded-lg border px-2 py-1.5">
                  <input
                    type="color"
                    className="size-7 cursor-pointer bg-transparent"
                    value={site[key]}
                    onChange={(e) =>
                      edit((d) => {
                        d[key] = e.target.value;
                      })
                    }
                  />
                  {site[key]}
                </span>
              </label>
            ))}
          </div>
          {siteContrast(site.accent, site.paper) < 4.5 && (
            <p role="alert" className="text-sm text-destructive">
              Contraste insuffisant pour publier.
            </p>
          )}
          <label className="text-sm font-medium">
            Typographie
            <select
              value={site.font}
              onChange={(e) =>
                edit((d) => {
                  d.font = e.target.value as ConnectDesign['font'];
                })
              }
              className="mt-1 h-10 w-full rounded-xl border bg-background px-2"
            >
              {['Manuscrite', 'Classique', 'Moderne'].map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
        </>
      );
      break;
    case 'url':
      fields = (
        <>
          {text('address', host + '/r/', 80)}
          <AddressStatus address={site.address} />
          <p className={hint}>
            À la publication, les anciens liens et QR codes resteront valables. Le sous-domaine ne
            changera pas.
          </p>
        </>
      );
      break;
    case 'sections':
      fields = (
        <>
          {site.sections.map((k, i) => (
            <div key={k} className="flex items-center gap-2 border-b pb-2">
              {toggle(k)}
              <span className="flex-1 text-sm">{labels[k]}</span>
              <Order
                label={labels[k]}
                i={i}
                n={site.sections.length}
                change={(by) => edit((d) => move(d.sections, i, by))}
              />
            </div>
          ))}
        </>
      );
      break;
    case 'cover':
      fields = (
        <>
          {text('signature', 'Signature sous le nom')}
          <GalleryFields list={site.cover} limit={10} mutate={(fn) => edit((d) => fn(d.cover))} />
        </>
      );
      break;
    case 'photos':
      fields = (
        <GalleryFields list={site.gallery} limit={20} mutate={(fn) => edit((d) => fn(d.gallery))} />
      );
      break;
    case 'maison':
      fields = (
        <>
          {text('storyTitle', 'Titre', 120, true)}
          {text('story', 'Histoire de la maison', 3200, true)}
          <Picture
            label="Photo de la maison"
            src={site.portrait}
            onChange={(src) =>
              edit((d) => {
                d.portrait = src;
              })
            }
          />
        </>
      );
      break;
    case 'reservation':
      fields = (
        <>
          {text('action', 'Bouton de réservation', 40)}
          <label className="flex items-center justify-between gap-2 text-sm">
            Réserver par téléphone
            <Switch
              checked={site.call}
              onCheckedChange={(v) =>
                edit((d) => {
                  d.call = v;
                })
              }
            />
          </label>
          <p className={hint}>
            Les créneaux, la capacité et les fermetures sont synchronisés avec votre établissement.
          </p>
        </>
      );
      break;
    case 'groupes':
      fields = (
        <>
          {text('groups', 'Accueil des groupes', 1200, true)}
          {text('groupUrl', 'Lien de réservation HTTPS', 1024)}
          {text('privateUrl', 'Privatisation · lien HTTPS', 1024)}
          <Picture
            label="Photo de groupe"
            src={site.groupPhoto}
            onChange={(src) =>
              edit((d) => {
                d.groupPhoto = src;
              })
            }
          />
        </>
      );
      break;
    case 'horaires':
      fields = (
        <>
          {text('access', 'Indications d’accès', 400, true)}
          {text('instagram', 'Instagram · lien HTTPS', 1024)}
          {text('facebook', 'Facebook · lien HTTPS', 1024)}
          <a
            href="/dashboard/settings#settings-hours"
            className="flex items-center gap-2 text-sm underline"
          >
            Modifier les horaires synchronisés <ExternalLink size={15} />
          </a>
        </>
      );
      break;
    case 'cadeau':
    case 'experiences':
      fields = (
        <>
          {panel === 'cadeau' && text('giftTitle', 'Titre des cartes cadeaux')}
          <p className={hint}>
            {panel === 'cadeau'
              ? gifts
                ? 'L’achat en ligne est disponible.'
                : 'La section apparaîtra dès l’activation de la vente.'
              : experiences
                ? experiences + ' offre(s) synchronisée(s).'
                : 'La section apparaîtra dès qu’une expérience sera réservable.'}
          </p>
          <a
            className="flex items-center gap-2 text-sm underline"
            href={panel === 'cadeau' ? '/dashboard/gift-cards' : '/dashboard/experiences'}
          >
            Gérer mes offres <ExternalLink size={15} />
          </a>
        </>
      );
      break;
    case 'carte':
      fields =
        dish && activeDish !== undefined ? (
          <>
            <Button variant="ghost" onClick={() => setDish(undefined)}>
              <ChevronLeft />
              {c.name || 'Catégorie'}
            </Button>
            {(['name', 'description', 'price'] as const).map((key, i) => (
              <Field
                key={key}
                value={dish[key]}
                label={['Nom du plat', 'Description', 'Prix en euros'][i]}
                multi={i === 1}
                max={[120, 500, 12][i]}
                onChange={(s) =>
                  edit((d) => {
                    d.menu[index].dishes[activeDish][key] = s;
                  })
                }
              />
            ))}
            <Picture
              small
              label="Photo du plat"
              src={dish.image}
              onChange={(src) =>
                edit((d) => {
                  d.menu[index].dishes[activeDish].image = src;
                })
              }
            />
            <Button
              variant="outline"
              onClick={() => {
                edit((d) => d.menu[index].dishes.splice(activeDish, 1));
                setDish(undefined);
              }}
            >
              <Trash2 />
              Supprimer le plat
            </Button>
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-1">
              {site.menu.map((v, i) => (
                <Button
                  key={i}
                  size="sm"
                  variant={i === index ? 'default' : 'outline'}
                  onClick={() => select(i)}
                >
                  {v.name || 'Sans titre'}
                </Button>
              ))}
              {site.menu.length < 16 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    edit((d) => d.menu.push({ name: '', image: '', dishes: [] }));
                    select(site.menu.length);
                  }}
                >
                  <Plus />
                  Catégorie
                </Button>
              )}
            </div>
            {c && (
              <>
                <Field
                  label="Nom de la catégorie"
                  value={c.name}
                  onChange={(s) =>
                    edit((d) => {
                      d.menu[index].name = s;
                    })
                  }
                />
                <Picture
                  label="Photo de catégorie"
                  src={c.image}
                  onChange={(src) =>
                    edit((d) => {
                      d.menu[index].image = src;
                    })
                  }
                />
                <div>
                  {c.dishes.map((item, i) => (
                    <button
                      type="button"
                      key={i}
                      onClick={() => setDish(i)}
                      className="flex w-full justify-between gap-2 border-b py-3 text-left text-sm transition-all duration-200 hover:text-muted-foreground"
                    >
                      <span className="truncate">{item.name || 'Sans titre'}</span>
                      <span className="shrink-0">{item.price} €</span>
                    </button>
                  ))}
                </div>
                <Button
                  variant="outline"
                  disabled={c.dishes.length >= 80}
                  onClick={() => {
                    edit((d) =>
                      d.menu[index].dishes.push({
                        name: '',
                        price: '',
                        description: '',
                        image: '',
                      }),
                    );
                    setDish(c.dishes.length);
                  }}
                >
                  <Plus />
                  Ajouter un plat
                </Button>
                <Button
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => {
                    if (window.confirm('Supprimer cette catégorie et ses plats du brouillon ?')) {
                      edit((d) => d.menu.splice(index, 1));
                      select(0);
                    }
                  }}
                >
                  <Trash2 />
                  Supprimer la catégorie
                </Button>
              </>
            )}
            {text('menuUrl', 'Carte complète · lien HTTPS', 1024)}
          </>
        );
      break;
  }
  return (
    <div className="space-y-4">
      {(site.sections as string[]).includes(panel) && (
        <div className="flex items-center justify-between text-sm">
          Afficher sur le site{toggle(panel as SiteSection)}
        </div>
      )}
      {fields}
    </div>
  );
}
