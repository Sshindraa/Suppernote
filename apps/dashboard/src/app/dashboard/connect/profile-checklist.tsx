'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlignLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleCheck,
  Clock,
  Euro,
  Image as ImageIcon,
  Images,
  Link2,
  MapPin,
  Sparkles,
  Store,
  Users,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import { useApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { DataFetchError } from '@/components/DataFetchError';

type ScoreItem = { key: string; label: string; weight: number; done: boolean };
type Score = {
  score: number;
  items: ScoreItem[];
  missing: ScoreItem[];
  completed: number;
  total: number;
};

const fields: Record<string, { icon: LucideIcon; label?: string; hint: string; anchor?: string }> =
  {
    name: { icon: Store, hint: 'Vérifiez le nom affiché aux clients.', anchor: 'info' },
    slug: { icon: Link2, label: 'Adresse web', hint: 'Choisissez le lien à partager.' },
    description: { icon: AlignLeft, hint: 'Présentez votre table en quelques mots.' },
    coverImageUrl: { icon: ImageIcon, hint: 'Montrez votre salle ou un plat signature.' },
    location: {
      icon: MapPin,
      label: 'Adresse et localisation',
      hint: 'Aidez les clients à vous trouver.',
      anchor: 'profile',
    },
    cuisineType: { icon: UtensilsCrossed, hint: 'Précisez les spécialités de la maison.' },
    openingHours: {
      icon: Clock,
      label: 'Horaires d’ouverture',
      hint: 'Renseignez au moins trois jours.',
      anchor: 'hours',
    },
    priceRange: { icon: Euro, hint: 'Donnez une idée du budget à prévoir.' },
    ambianceDietary: {
      icon: Sparkles,
      label: 'Ambiance et options',
      hint: 'Indiquez les occasions et régimes adaptés.',
    },
    capacity: {
      icon: Users,
      label: 'Taille des groupes',
      hint: 'Fixez le nombre maximal de convives.',
    },
    images: { icon: Images, label: 'Galerie photos', hint: 'Ajoutez une photo à votre galerie.' },
  };

export function ProfileChecklist({
  path,
  revision,
  onSelect,
}: {
  path: string;
  revision: number;
  onSelect: (key: string) => void;
}) {
  const { get } = useApi();
  const [score, setScore] = useState<Score>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [completed, setCompleted] = useState(false);
  useEffect(() => {
    let active = true;
    get<Score>(path + '/score')
      .then((result) => {
        if (active) {
          setScore(result);
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [get, path, revision, attempt]);

  if (failed)
    return (
      <div className="p-5">
        <DataFetchError
          message="Impossible de charger la fiche."
          onRetry={() => {
            setFailed(false);
            retry((n) => n + 1);
          }}
        />
      </div>
    );
  if (!score) return <Skeleton className="m-5 h-96" />;
  const items = completed ? score.items.filter((item) => item.done) : score.missing;
  return (
    <>
      <div className="flex items-center gap-4 p-5 lg:px-6">
        <div className="relative grid size-16 shrink-0 place-items-center">
          <svg
            className="absolute inset-0 size-full -rotate-90"
            viewBox="0 0 64 64"
            fill="none"
            strokeWidth="5"
            aria-hidden="true"
          >
            <circle cx="32" cy="32" r="29" className="stroke-muted" />
            <circle
              cx="32"
              cy="32"
              r="29"
              pathLength="100"
              strokeDasharray="100"
              strokeDashoffset={100 - score.score}
              strokeLinecap="round"
              className="stroke-current transition-all duration-500"
            />
          </svg>
          <span
            className="text-sm font-semibold tabular-nums"
            role="img"
            title="Chaque élément contribue au score selon son importance."
            aria-label={`Score de la fiche : ${score.score} sur 100`}
          >
            {score.score} %
          </span>
        </div>
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Fiche du restaurant</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {score.completed} sur {score.total} éléments renseignés
          </p>
        </div>
      </div>
      <div className="mx-5 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 lg:mx-6">
        {[false, true].map((done) => (
          <button
            type="button"
            key={String(done)}
            onClick={() => setCompleted(done)}
            aria-pressed={completed === done}
            className={cn(
              'flex h-9 items-center justify-center gap-2 rounded-lg text-sm font-medium text-muted-foreground transition-all duration-200 hover:text-foreground',
              completed === done && 'bg-card text-foreground shadow-sm',
            )}
          >
            {done ? 'Renseignés' : 'À compléter'}{' '}
            <span className="text-xs tabular-nums text-muted-foreground">
              {done ? score.completed : score.missing.length}
            </span>
          </button>
        ))}
      </div>
      <div className="mx-3 my-2 divide-y divide-border lg:mx-4 md:max-h-[22rem] md:overflow-y-auto">
        {!items.length && (
          <div className="flex min-h-48 flex-col items-center justify-center gap-2 p-6 text-center">
            <CircleCheck className="size-7 text-success" />
            <p className="font-medium">
              {completed ? 'Aucun élément renseigné' : 'Votre fiche est complète'}
            </p>
            <button
              className="text-sm underline underline-offset-4 transition-all duration-200 hover:text-muted-foreground"
              onClick={() => setCompleted(!completed)}
            >
              {completed ? 'Compléter ma fiche' : 'Vérifier mes informations'}
            </button>
          </div>
        )}
        {items.map(({ key, label, weight, done }) => {
          const field = fields[key] ?? {
            icon: Store,
            anchor: 'profile',
            hint: 'Complétez la fiche dans les paramètres.',
          };
          const Icon = field.icon;
          const row =
            'group flex w-full items-center gap-3 border-border px-2 py-3 text-left transition-all duration-200 hover:bg-muted/70';
          const content = (
            <>
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted">
                <Icon size={17} strokeWidth={1.7} />
              </span>
              <span className="min-w-0 flex-1 text-sm font-medium">
                {field.label ?? label}
                {!done && (
                  <span className="block text-xs font-normal leading-5 text-muted-foreground">
                    {field.hint}
                  </span>
                )}
              </span>
              {done ? (
                <Check size={16} className="text-success" />
              ) : (
                <span className="hidden text-xs font-medium tabular-nums text-muted-foreground lg:inline">
                  +{weight} pts
                </span>
              )}
              {field.anchor ? (
                <ArrowUpRight size={16} />
              ) : (
                <ChevronRight
                  size={16}
                  className="transition-transform duration-200 group-hover:translate-x-0.5"
                />
              )}
            </>
          );
          return field.anchor ? (
            <Link key={key} href={'/dashboard/settings#settings-' + field.anchor} className={row}>
              {content}
            </Link>
          ) : (
            <button key={key} type="button" className={row} onClick={() => onSelect(key)}>
              {content}
            </button>
          );
        })}
      </div>
    </>
  );
}
