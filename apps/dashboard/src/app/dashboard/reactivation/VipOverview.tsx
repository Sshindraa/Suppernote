import Link from 'next/link';
import { ArrowRight, CalendarClock, Mail, ShieldCheck, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

export type Overview = {
  counts: { recent: number; dormant: number; older: number; never: number };
  onboardingDone: boolean;
  automationActive: boolean;
  canManage: boolean;
  sendsEnabled: boolean;
  restaurantName: string;
  eligibleCount: number;
  alreadyContacted: number;
  editableEmailBody: string;
  emailExample: { subject: string; body: string };
};

function selectionMessage(overview: Overview, total: number) {
  const { counts, onboardingDone, automationActive } = overview;
  if (automationActive)
    return {
      title: 'Relance automatique activée',
      reason:
        'Les relances sont gérées dans Marketing. Aucune nouvelle liste manuelle ne sera préparée ici.',
    };
  if (!onboardingDone)
    return {
      title: 'Configuration à terminer',
      reason: 'Terminez la configuration du restaurant pour démarrer la sélection hebdomadaire.',
    };
  if (!total)
    return {
      title: 'Choisissez vos premiers VIP',
      reason:
        'Dans votre fichier client, cliquez sur l’étoile à côté du nom d’un client pour le marquer VIP.',
    };
  if (overview.eligibleCount)
    return {
      title: overview.eligibleCount + ' VIP à relancer par e-mail',
      reason: 'Suppernote vérifiera à nouveau les visites avant de préparer la liste de lundi.',
    };
  const title = 'Aucun VIP à relancer aujourd’hui';
  if (counts.dormant)
    return {
      title,
      reason:
        overview.alreadyContacted === counts.dormant
          ? 'Une relance est déjà prévue ou envoyée (ou peut-être partie) pour chaque VIP absent depuis 90 à 180 jours.'
          : 'Parmi les VIP absents depuis 90 à 180 jours, aucun autre client ne peut recevoir d’e-mail marketing.',
    };
  const subject = total === 1 ? 'Votre client VIP' : 'Vos ' + total + ' clients VIP';
  if (counts.never === total)
    return {
      title,
      reason: subject + (total === 1 ? ' n’a' : ' n’ont') + ' encore aucune visite enregistrée.',
    };
  if (counts.recent === total)
    return {
      title,
      reason: subject + (total === 1 ? ' est venu' : ' sont venus') + ' il y a moins de 90 jours.',
    };
  if (counts.older === total)
    return {
      title,
      reason:
        subject +
        (total === 1 ? ' est venu' : ' sont venus') +
        ' pour la dernière fois il y a plus de 180 jours.',
    };
  return { title, reason: 'Aucune dernière visite ne se situe entre 90 et 180 jours.' };
}

export function VipSummary({ overview }: { overview: Overview }) {
  const { counts, automationActive } = overview;
  const total = counts.recent + counts.dormant + counts.older + counts.never;
  const { dormant } = counts;
  const groups = [
    { label: 'Moins de 90 jours', count: counts.recent },
    { label: '90 à 180 jours', count: dormant },
    { label: 'Plus de 180 jours', count: counts.older },
    { label: 'Aucune visite enregistrée', count: counts.never },
  ].filter((group) => group.count > 0);
  const { title, reason } = selectionMessage(overview, total);
  return (
    <Card className="space-y-5 p-5 sm:p-6 lg:p-8">
      <div className="space-y-2">
        <h2 className="text-lg font-semibold tracking-tight sm:text-xl">{title}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{reason}</p>
      </div>
      {!automationActive && groups.length > 1 && (
        <div className="space-y-2 text-sm">
          <h3 className="font-medium">Dernière visite des {total} VIP</h3>
          <dl className="divide-y divide-border">
            {groups.map((group) => (
              <div key={group.label} className="flex items-center justify-between gap-3 py-2">
                <dt className="text-muted-foreground">{group.label}</dt>
                <dd className="font-medium tabular-nums">{group.count}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {!automationActive && (
        <div className="space-y-5 border-t border-border pt-5">
          <div className="flex gap-3">
            <CalendarClock className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">
                Sélection le lundi à 10 h{' '}
                <span className="font-normal text-muted-foreground">(Paris)</span>
              </h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Dernière visite il y a{' '}
                <strong className="font-medium text-foreground">90 à 180 jours</strong>.
              </p>
            </div>
          </div>
          <div className="flex gap-3">
            <Mail className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">Un seul e-mail par absence</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Pour recevoir une autre relance, le client doit revenir, puis être absent au moins
                90 jours.
              </p>
            </div>
          </div>
          <div className="flex gap-3">
            <ShieldCheck className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">Vous validez la liste</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Seuls les VIP qui ont accepté les e-mails marketing sont retenus.
              </p>
            </div>
          </div>
        </div>
      )}
      <Button asChild className="min-h-11 rounded-full px-5">
        {automationActive ? (
          <Link href="/dashboard/marketing#automations-title">
            Voir les automatisations <ArrowRight aria-hidden />
          </Link>
        ) : (
          <Link href={total ? '/dashboard/customers?vip=1' : '/dashboard/customers'}>
            <Star aria-hidden />
            {total ? 'Voir mes VIP' : 'Choisir mes VIP'}
            <ArrowRight aria-hidden />
          </Link>
        )}
      </Button>
    </Card>
  );
}

export function EmailPreview({ overview }: { overview: Overview }) {
  return (
    <aside
      aria-label="Aperçu de l’e-mail"
      className="min-w-0 space-y-4 rounded-2xl border border-border bg-muted/30 p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Aperçu de l’e-mail</h2>
        <span className="text-xs text-muted-foreground">Exemple</span>
      </div>
      <div className="space-y-4 rounded-2xl bg-primary p-4 text-primary-foreground sm:p-5">
        <div className="flex items-center gap-2.5 text-sm font-medium [overflow-wrap:anywhere]">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-foreground/10">
            <Mail className="size-4" aria-hidden />
          </span>
          <div>
            {overview.restaurantName}
            <p className="text-xs font-normal opacity-75">À Camille</p>
          </div>
        </div>
        <h3 className="border-t border-primary-foreground/15 pt-4 text-lg font-semibold tracking-tight">
          {overview.emailExample.subject}
        </h3>
        <p className="whitespace-pre-line text-sm leading-relaxed [overflow-wrap:anywhere]">
          {overview.emailExample.body
            .split(/(\[Lien de (?:réservation|désinscription)\])/)
            .map((part, i) =>
              part === '[Lien de réservation]' ? (
                <span
                  className="inline-block rounded-full bg-primary-foreground px-4 py-2 font-medium text-primary"
                  key={i}
                >
                  Réserver une table
                </span>
              ) : part === '[Lien de désinscription]' ? (
                <span className="text-xs underline underline-offset-2" key={i}>
                  Se désinscrire
                </span>
              ) : (
                part
              ),
            )}
        </p>
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">
        Le prénom et les liens sont personnalisés à l’envoi.
      </p>
    </aside>
  );
}
