'use client';

import { useState } from 'react';
import { priceAmounts, toCents } from '@suppernote/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/** La ligne avant le lien de réservation, ou avant la formule de fin s'il n'y en a pas. */
function insertLine(body: string, line: string) {
  const blocks = body ? body.split('\n\n') : [];
  const link = blocks.findIndex((block) => block.includes('«Lien de réservation»'));
  blocks.splice(link >= 0 ? link : Math.max(blocks.length - 1, 0), 0, line);
  return blocks.join('\n\n');
}

/**
 * La carte affiche un prix que l'annonce ne reprend pas. Le gérant peut dire ce qu'il couvre : ses
 * mots sont repris tels quels, rien n'est deviné. Envoyer sans prix reste possible.
 */
export function PriceCoverage({
  price,
  dish,
  others,
  subject,
  body,
  setBody,
  readOnly,
}: {
  price: string;
  dish: string;
  /** Les autres plats de la carte : leurs prix cités ne sont pas celui-ci. */
  others: string[];
  subject: string;
  body: string;
  setBody: (value: string) => void;
  readOnly: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState('');
  const [added, setAdded] = useState('');
  const cents = toCents(price.replace(/[^\d,]/g, ''));
  const amounts = priceAmounts(`${subject}\n${body}`, dish, others);
  // Le montant est déjà écrit, par ce champ ou à la main : il n'y a plus rien à ajouter.
  if (amounts.some((a) => a.cents === cents)) {
    return added && body.includes(added) ? (
      <p role="status" className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
        Ajouté au message : « {added} »
      </p>
    ) : null;
  }
  // Un autre montant pour ce plat, souvent l'ancien prix : en ajouter un second l'aggraverait.
  if (amounts.some((a) => a.ofDish)) {
    return (
      <p role="status" className="text-sm font-medium">
        Votre carte indique {price}. Vérifiez le montant dans le message.
      </p>
    );
  }
  // Ces signes désignent les champs de personnalisation.
  const clean = words
    .replace(/[«»{}[\]]/g, '')
    .replace(/[\s.]+$/, '')
    .trim();
  return (
    <div className="space-y-1">
      <p className="text-sm text-muted-foreground">
        Le prix de {price} n’est pas dans l’annonce : nous ne savons pas ce qu’il couvre.{' '}
        {!readOnly && !open && (
          // La zone tactile déborde la ligne sans l'écarter : l'envoi reste à l'écran.
          <Button
            type="button"
            variant="link"
            className="-my-3 h-auto px-0 py-3 align-baseline underline underline-offset-4"
            onClick={() => setOpen(true)}
          >
            Préciser ce prix
          </Button>
        )}
      </p>
      {open && !readOnly && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!clean) return;
            const line = `${price} : ${clean}.`;
            setAdded(line);
            setOpen(false);
            setBody(insertLine(body, line));
          }}
        >
          <label className="block text-sm font-medium">
            Ce que vous servez pour {price}
            <Input
              autoFocus
              value={words}
              maxLength={200}
              enterKeyHint="done"
              placeholder="Par exemple : entrée, plat et café"
              onChange={(event) => setWords(event.target.value)}
              className="mt-1 h-11"
            />
          </label>
          <Button type="submit" variant="outline" className="min-h-11" disabled={!clean}>
            Ajouter au message
          </Button>
        </form>
      )}
    </div>
  );
}
