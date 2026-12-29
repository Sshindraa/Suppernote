'use client';

/**
 * La création d'une annonce, en miniature puis telle qu'elle partira. Les couleurs viennent de la
 * maison : ce sont les seules valeurs hors tokens de la page.
 */
import { useEffect, useRef, useState } from 'react';
import { Maximize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export type Creation = {
  photoDataUrl: string | null;
  house: {
    accent: string;
    paper: string;
    headline: string;
    day: string;
  } | null;
};

/** Le premier mot qui dit le sujet : « La carte d’hiver » donne « Carte ». */
export function subjectWord(headline: string) {
  const word =
    headline.replace(/^(?:l[’']|(?:le|la|les|un|une|des)\s+)/i, '').split(/\s+/)[0] ?? '';
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export function Thumbnail({
  creation,
  name,
  price,
}: {
  creation?: Creation;
  name: string;
  price?: string;
}) {
  const house = creation?.house;
  const word = subjectWord(house?.headline || name);
  const kicker = price ? `${price} €` : house?.day ? `${house.day.slice(0, 3)}.` : '';
  const photo = creation?.photoDataUrl;
  return (
    <svg aria-hidden viewBox="0 0 52 64" className="h-[4.5rem] w-[3.75rem] shrink-0 self-center">
      <rect x="2" width="48" height="64" rx="4" fill={house?.paper ?? 'hsl(var(--secondary))'} />
      {photo && (
        <image href={photo} x="2" width="48" height="44" preserveAspectRatio="xMidYMid slice" />
      )}
      <g
        fill={house?.accent ?? 'hsl(var(--foreground))'}
        textAnchor="middle"
        fontFamily="Georgia, 'Times New Roman', serif"
        fontWeight="700"
      >
        <text
          x="26"
          y={photo ? 56 : kicker ? 24 : 36}
          fontSize={Math.min(13, 76 / word.length)}
          fontStyle="italic"
          {...(word.length > 11 && { textLength: 42, lengthAdjust: 'spacingAndGlyphs' })}
        >
          {word}
        </text>
        {/* Sans prix ni jour, le sujet seul, entre deux filets. */}
        {!photo && !kicker && (
          <>
            <rect x="12" y="19" width="28" height="1" />
            <rect x="12" y="45" width="28" height="1" />
          </>
        )}
        {!photo && kicker && (
          <>
            <rect x="8" y="31" width="36" height="1" />
            <rect x="8" y="34" width="36" height="1" />
            <text x="26" y="53" fontSize={kicker.length > 4 ? 12 : 15}>
              {kicker}
            </text>
          </>
        )}
      </g>
    </svg>
  );
}

/** Présentation seulement : la marge du navigateur est retirée, le message n'est pas touché. */
export const page = (html: string, scroll: boolean) =>
  `<!doctype html><meta charset="utf-8"><style>body{margin:0;${scroll ? '' : 'overflow:hidden'}}</style>${html}`;

const MAIL_WIDTH = 600;
/** Hauteur de l'en-tête et du titre : réduite au besoin pour qu'ils restent entiers. */
const MAIL_HEAD = 280;

export function EmailPreview({
  html,
  paper,
  name,
  recipient,
  title,
  className = 'h-48 sm:h-64 lg:h-[clamp(15rem,calc(100vh-36rem),24rem)]',
}: {
  /** Texte posé sur la ligne du bouton, au-dessus de l'aperçu. */
  title?: React.ReactNode;
  className?: string;
  html: string;
  paper?: string;
  name: string;
  recipient: string | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: MAIL_WIDTH, height: 300 });
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      // Aperçu masqué : une taille nulle donnerait une échelle impossible.
      if (element.clientWidth && element.clientHeight)
        setSize({ width: element.clientWidth, height: element.clientHeight });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scale = Math.min(1, size.width / MAIL_WIDTH, size.height / MAIL_HEAD);
  return (
    <>
      {/* Le bouton est hors de l'aperçu : il ne recouvre jamais le message. */}
      <div className={title === undefined ? 'flex flex-col gap-2' : 'flex flex-col-reverse gap-3'}>
        <div
          ref={box}
          // Au doigt, toucher l'aperçu l'ouvre ; au clavier, le bouton suffit.
          onClick={() => setOpen(true)}
          className={`relative cursor-pointer overflow-hidden rounded-lg border border-border ${className}`}
          style={{ background: paper }}
        >
          <iframe
            // Un cadre neuf à chaque version : modifier `srcDoc` ajouterait une page à
            // l'historique, et le retour du navigateur ne ferait que la défaire.
            key={html}
            title={`Aperçu de « ${name} »`}
            tabIndex={-1}
            sandbox=""
            srcDoc={page(html, false)}
            className="pointer-events-none origin-top-left"
            style={{
              width: size.width / scale,
              height: size.height / scale,
              transform: `scale(${scale})`,
            }}
          />
          {/* La coupe se fond dans le papier plutôt que de trancher une ligne. */}
          {paper && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-8"
              style={{ background: `linear-gradient(transparent, ${paper})` }}
            />
          )}
        </div>
        {title === undefined ? (
          <Button
            variant="outline"
            onClick={() => setOpen(true)}
            className="min-h-11 shrink-0 gap-2 self-end bg-card text-card-foreground"
          >
            <Maximize2 aria-hidden className="h-4 w-4" />
            E-mail entier
          </Button>
        ) : (
          <div className="flex min-h-14 items-center justify-between gap-3">
            <div className="min-w-0">{title}</div>
            <Button
              variant="outline"
              onClick={() => setOpen(true)}
              className="min-h-11 shrink-0 gap-2 self-end bg-card text-card-foreground"
            >
              <Maximize2 aria-hidden className="h-4 w-4" />
              E-mail entier
            </Button>
          </div>
        )}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-w-2xl gap-3 p-4"
          // Sinon le focus entre dans l'iframe, qui garde Échap pour elle.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{name}</DialogTitle>
            <DialogDescription>
              {recipient ? `Exemple avec le prénom « ${recipient} ».` : 'Tel qu’il partira.'}
            </DialogDescription>
          </DialogHeader>
          <iframe
            key={html}
            title={`E-mail entier de « ${name} »`}
            sandbox=""
            srcDoc={page(html, true)}
            className="h-[70vh] w-full rounded-lg border border-border"
            style={{ background: paper }}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
