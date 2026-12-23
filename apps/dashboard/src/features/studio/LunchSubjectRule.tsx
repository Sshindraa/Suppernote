'use client';

import { forwardRef } from 'react';
import { Button } from '@/components/ui/button';

export type RuleNotice = 'removed' | 'not-saved' | 'not-removed' | null;

type LunchSubjectRuleProps = {
  houseName: string;
  /** Prix confirmé mis en forme, `null` s’il manque. */
  price: string | null;
  /** L’objet affiché commence par le prix. */
  priceFirst: boolean;
  retained: boolean;
  orderChoice: 'DEFAULT' | 'PRICE_FIRST' | null;
  askedOn: string | null;
  serviceDay: string;
  notice: RuleNotice;
  onPriceFirst: () => void;
  onException: () => void;
  onRetain: () => void;
  onForget: () => void;
  onRestoreSubject: (() => void) | null;
};

const NOTICES: Record<Exclude<RuleNotice, null>, string> = {
  removed: 'Règle retirée. Cette invitation garde son objet actuel.',
  'not-saved': 'La règle n’a pas été retenue. Elle vaut pour cette invitation seulement.',
  'not-removed': 'La règle n’a pas pu être retirée. Elle reste enregistrée.',
};

/** Consigne « prix en premier » des déjeuners, réglée à côté de l’objet, sans écran à part. */
export const LunchSubjectRule = forwardRef<HTMLDivElement, LunchSubjectRuleProps>(
  function LunchSubjectRule(props, ref) {
    const { price, priceFirst, retained, orderChoice, notice } = props;
    const action = (label: string, onClick: () => void, variant: 'ghost' | 'outline' = 'ghost') => (
      <Button
        type="button"
        variant={variant}
        size="sm"
        className="min-h-11 px-3 lg:min-h-9"
        onClick={onClick}
      >
        {label}
      </Button>
    );

    let status: string | null = null;
    if (retained && !price) status = 'Votre règle « prix en premier » attend un prix confirmé.';
    else if (retained && priceFirst) status = 'Prix en premier, comme pour vos déjeuners.';
    else if (retained && orderChoice === 'DEFAULT')
      status = 'Exception pour cette invitation. La règle reste pour les prochains déjeuners.';
    else if (retained) status = 'Cet objet ne commence pas par le prix.';
    else if (priceFirst && orderChoice === 'PRICE_FIRST')
      status = 'Prix en premier pour cette invitation seulement.';

    return (
      <div
        ref={ref}
        tabIndex={-1}
        role="group"
        aria-label="Ordre du prix dans l’objet"
        className="space-y-1 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {status && (
          <p role="status" className="text-xs text-muted-foreground">
            {status}
          </p>
        )}
        {retained && priceFirst && (
          <details className="text-xs text-muted-foreground">
            <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-9">
              Pourquoi ?
            </summary>
            <p>
              Vous l’avez demandé{props.askedOn ? ` le ${props.askedOn}` : ''} pour les déjeuners de{' '}
              {props.houseName}. Le prix vient du menu confirmé pour le {props.serviceDay}.
            </p>
          </details>
        )}
        {notice && (
          <p
            role={notice === 'removed' ? 'status' : 'alert'}
            className={
              notice === 'removed' ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'
            }
          >
            {NOTICES[notice]}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-1">
          {!retained &&
            price &&
            !priceFirst &&
            action('Mettre le prix en premier', props.onPriceFirst)}
          {!retained &&
            priceFirst &&
            orderChoice === 'PRICE_FIRST' &&
            action('Retenir pour les prochains déjeuners', props.onRetain, 'outline')}
          {retained && price && priceFirst && action('Exception cette fois', props.onException)}
          {retained &&
            price &&
            !priceFirst &&
            action('Remettre le prix en premier', props.onPriceFirst)}
          {retained && action('Oublier la règle', props.onForget)}
          {props.onRestoreSubject && action('Reprendre mon objet', props.onRestoreSubject)}
        </div>
      </div>
    );
  },
);
