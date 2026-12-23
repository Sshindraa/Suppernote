import type { StudioHouseProfile } from './fixtures';

type MotifProps = { palette: StudioHouseProfile['colors'] };

/** Motif original sans texte, réservé à l'étude de démonstration locale. */
export function AfficheMotif({ palette }: MotifProps) {
  return (
    <svg
      viewBox="0 0 800 1000"
      role="img"
      aria-label="Illustration de démonstration : fourchette et tagliolini, sans texte"
      className="h-full w-full"
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width="800" height="1000" fill={palette.accent} />
      <g fill="none" stroke={palette.accentContrast} strokeLinecap="round">
        <path d="M690 40 L470 360" strokeWidth="34" />
        <path d="M600 70 L390 380" strokeWidth="22" opacity="0.85" />
        <path d="M650 95 L505 305" strokeWidth="14" opacity="0.7" />
        <path
          d="M420 390 C330 450 430 520 350 585 C285 640 390 695 325 760 C285 800 322 855 380 872"
          strokeWidth="20"
        />
        <path
          d="M455 380 C370 455 470 515 395 585 C330 645 438 700 370 770 C335 806 372 850 430 860"
          strokeWidth="14"
        />
        <path d="M485 370 C415 445 510 505 445 570 C380 635 492 690 430 755" strokeWidth="10" />
        <path d="M365 400 C300 470 390 545 320 615" strokeWidth="12" />
        <path d="M520 392 C455 470 555 545 490 615" strokeWidth="12" />
      </g>
      <g fill={palette.accentContrast} opacity="0.88">
        <path d="M210 590 C240 545 302 535 340 570 C366 594 358 642 320 660 C272 682 190 650 210 590 Z" />
        <path d="M560 690 C592 650 650 648 682 678 C706 702 692 746 654 760 C610 777 540 746 560 690 Z" />
      </g>
      <g stroke={palette.accent} strokeWidth="3" opacity="0.5" fill="none">
        <path d="M232 600 C270 580 300 585 326 602" />
        <path d="M232 622 C274 614 296 616 326 628" />
        <path d="M238 644 C270 646 298 648 316 650" />
        <path d="M580 700 C612 682 646 686 672 704" />
        <path d="M576 722 C610 716 642 718 668 730" />
      </g>
    </svg>
  );
}

/** Motif botanique original sans texte, réservé à l'étude de démonstration locale. */
export function GravureMotif({ palette }: MotifProps) {
  const line = palette.forest;
  return (
    <svg
      viewBox="0 0 800 1000"
      role="img"
      aria-label="Illustration de démonstration : deux truffes en coupe, sans texte"
      className="h-full w-full"
      preserveAspectRatio="xMidYMid meet"
    >
      <rect width="800" height="1000" fill={palette.paper} />
      <g stroke={line} fill="none" strokeLinecap="round">
        <ellipse cx="330" cy="470" rx="150" ry="112" strokeWidth="3.5" />
        <path
          d="M205 445 C250 395 400 380 458 445 C500 500 455 575 345 582 C245 588 180 530 205 445 Z"
          strokeWidth="2"
        />
        <ellipse cx="525" cy="540" rx="132" ry="102" strokeWidth="3.5" />
        <path
          d="M435 500 C480 462 592 458 640 515 C676 560 642 626 540 632 C458 634 410 570 435 500 Z"
          strokeWidth="2"
        />
        <path d="M525 468 C500 520 540 565 510 622" strokeWidth="1.6" opacity="0.7" />
        <path d="M565 478 C575 525 555 570 585 612" strokeWidth="1.6" opacity="0.6" />
        <path d="M472 505 C492 540 478 580 498 615" strokeWidth="1.6" opacity="0.55" />
        {Array.from({ length: 13 }, (_, index) => (
          <path
            key={`hatch-a-${index}`}
            d={`M${196 + index * 18} ${392 + (index % 3) * 6} C${222 + index * 16} ${350 + (index % 4) * 5} ${250 + index * 15} ${338 + (index % 2) * 8} ${280 + index * 14} ${356 + (index % 3) * 4}`}
            strokeWidth="1"
            opacity="0.5"
          />
        ))}
        {Array.from({ length: 11 }, (_, index) => (
          <path
            key={`hatch-b-${index}`}
            d={`M${400 + index * 16} ${520 + (index % 2) * 12} C${430 + index * 15} ${490 + (index % 3) * 8} ${470 + index * 14} ${492 + (index % 2) * 6} ${502 + index * 13} ${524 + (index % 3) * 4}`}
            strokeWidth="1"
            opacity="0.45"
          />
        ))}
        <path d="M230 600 C300 640 420 652 520 640" strokeWidth="1.2" opacity="0.4" />
      </g>
    </svg>
  );
}

export function EtudeAssietteMotif({
  palette,
  alt,
}: {
  palette: StudioHouseProfile['colors'];
  alt: string;
}) {
  return (
    <div
      className="flex h-full w-full items-center justify-center overflow-hidden"
      style={{ backgroundColor: palette.paper }}
    >
      {/* Étude locale servie uniquement par la route de démonstration, hors production. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/studio-asset/01-studio.jpg" alt={alt} className="h-full w-full object-cover" />
    </div>
  );
}
