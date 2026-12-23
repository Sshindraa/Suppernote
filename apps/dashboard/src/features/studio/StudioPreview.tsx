'use client';

import type { CSSProperties } from 'react';
import type { StudioChannel } from './types';
import type { StudioHouseProfile } from './fixtures';
import type { CreativePlan, VisualDirectionId } from './creative';
import { visualProvenance } from './creative';
import { keepPunctuationAttached } from './draft-changes';
import { AfficheMotif, EtudeAssietteMotif, GravureMotif } from './StudioVisuals';

type StudioPreviewProps = {
  house: StudioHouseProfile;
  subject: string;
  body: string;
  dishTitle: string;
  dateLabel: string;
  /** Invitation de menu : date et heures, puis prix confirmé. */
  menu: { when: string; price: string | null } | null;
  /** Libellé du bouton, `null` sans destination vérifiée et utilisable. */
  cta: string | null;
  visualId: VisualDirectionId;
  plan: CreativePlan;
  mode: 'email' | 'poster';
  channel: StudioChannel;
  imagesBlocked: boolean;
};

function VisualBlock({
  house,
  visualId,
  imagesBlocked,
}: {
  house: StudioHouseProfile;
  visualId: VisualDirectionId;
  imagesBlocked: boolean;
}) {
  if (visualId === 'texte') return null;
  if (imagesBlocked) {
    return (
      <div
        className="flex min-h-28 items-center justify-center px-6 py-8 text-center text-xs"
        style={{
          backgroundColor: house.colors.paper,
          color: house.colors.ink,
          borderTop: `1px solid ${house.colors.ink}22`,
          borderBottom: `1px solid ${house.colors.ink}22`,
        }}
      >
        Images bloquées — le texte de l’invitation reste lisible.
      </div>
    );
  }
  return (
    <div className="aspect-[16/9] w-full overflow-hidden sm:aspect-[2/1]">
      {visualId === 'affiche' && <AfficheMotif palette={house.colors} />}
      {visualId === 'gravure' && <GravureMotif palette={house.colors} />}
      {visualId === 'assiette' && (
        <EtudeAssietteMotif
          palette={house.colors}
          alt="Étude de démonstration d’une assiette de tagliolini, ne représente pas la photo du plat servi"
        />
      )}
    </div>
  );
}

export function StudioPreview({
  house,
  subject,
  body,
  dishTitle,
  dateLabel,
  menu,
  cta,
  visualId,
  plan,
  mode,
  channel,
  imagesBlocked,
}: StudioPreviewProps) {
  const vars = {
    '--house-paper': house.colors.paper,
    '--house-ink': house.colors.ink,
    '--house-accent': house.colors.accent,
    '--house-accent-contrast': house.colors.accentContrast,
  } as CSSProperties;
  const provenance = visualProvenance(visualId, plan);
  const safeSubject = subject.trim() || 'Objet de votre message';
  const safeBody = body.trim() || (menu ? '' : 'Votre message apparaîtra ici.');
  const paragraphs = safeBody ? safeBody.split(/\r?\n/).map(keepPunctuationAttached) : [];
  const facts = menu ? [menu.when, menu.price && `Formule à ${menu.price}`].filter(Boolean) : [];

  if (channel !== 'EMAIL') {
    return (
      <div className="space-y-3" data-testid="studio-preview-text" style={vars}>
        <div
          className="rounded-2xl rounded-bl-sm p-5 shadow-sm"
          style={{
            backgroundColor: house.colors.ink,
            color: house.colors.paper,
            fontFamily: house.fonts.body,
          }}
        >
          <p className="text-sm font-semibold" style={{ color: house.colors.paper }}>
            {house.name}
          </p>
          {menu && (
            <div className="mt-2 text-sm leading-relaxed">
              <p>{dishTitle}</p>
              {facts.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          )}
          <div className="mt-2 space-y-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
            {paragraphs.map((line, index) => (
              <p key={index}>{line || '\u00a0'}</p>
            ))}
          </div>
          {cta && (
            <p className="mt-4 text-sm underline" style={{ color: house.colors.accentContrast }}>
              {cta}
            </p>
          )}
          <p className="mt-4 text-xs opacity-70">
            {channel === 'SMS' ? 'STOP · Se désinscrire' : 'Se désinscrire'}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          Aperçu indicatif. Aucun message ne sera envoyé. Message texte uniquement — aucun visuel
          n’est annoncé pour ce canal.
        </p>
      </div>
    );
  }

  if (mode === 'poster') {
    return (
      <div className="space-y-3" data-testid="studio-preview-poster" style={vars}>
        <div
          className="mx-auto w-full max-w-sm overflow-hidden rounded-2xl shadow-sm"
          style={{
            backgroundColor: house.colors.paper,
            color: house.colors.ink,
            fontFamily: house.fonts.body,
          }}
        >
          {visualId !== 'texte' ? (
            <div className="aspect-[4/5] w-full overflow-hidden">
              {imagesBlocked ? (
                <div
                  className="flex h-full items-center justify-center px-6 text-center text-sm"
                  style={{ backgroundColor: house.colors.paper, color: house.colors.ink }}
                >
                  Affiche sans image — le texte reste lisible.
                </div>
              ) : visualId === 'affiche' ? (
                <AfficheMotif palette={house.colors} />
              ) : visualId === 'gravure' ? (
                <GravureMotif palette={house.colors} />
              ) : (
                <EtudeAssietteMotif
                  palette={house.colors}
                  alt="Étude de démonstration d’une assiette de tagliolini, ne représente pas la photo du plat servi"
                />
              )}
            </div>
          ) : null}
          <div
            className="space-y-4 px-6 py-7 text-center"
            style={{ backgroundColor: house.colors.paper }}
          >
            <p
              className="text-lg font-medium"
              style={{ fontFamily: house.fonts.display, color: house.colors.accent }}
            >
              {house.name}
            </p>
            <h3
              className="text-balance text-2xl leading-tight"
              style={{ fontFamily: house.fonts.display }}
            >
              {dishTitle}
            </h3>
            {menu ? (
              <div className="space-y-1">
                {facts.map((line) => (
                  <p key={line} className="text-sm">
                    {line}
                  </p>
                ))}
              </div>
            ) : (
              <p className="text-sm" style={{ color: house.colors.ink, opacity: 0.8 }}>
                {dateLabel}
              </p>
            )}
            <div
              className="mx-auto max-w-xs space-y-2 text-sm leading-relaxed [overflow-wrap:anywhere]"
              style={{ opacity: 0.9 }}
            >
              {paragraphs.map((line, index) => (
                <p key={index}>{line || '\u00a0'}</p>
              ))}
            </div>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Aperçu indicatif. Aucun export ni envoi n’est disponible. {provenance}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="studio-preview-email" style={vars}>
      <div
        className="overflow-hidden rounded-2xl shadow-sm"
        style={{
          backgroundColor: house.colors.paper,
          color: house.colors.ink,
          fontFamily: house.fonts.body,
        }}
      >
        <div
          className="border-b px-4 py-3 text-sm font-medium [overflow-wrap:anywhere]"
          style={{ borderColor: `${house.colors.ink}1f`, opacity: 0.9 }}
          data-testid="preview-subject"
        >
          {safeSubject}
        </div>
        <div className="space-y-4 px-4 pb-5 pt-4 sm:space-y-5 sm:px-8 sm:pb-7 sm:pt-6">
          <p
            className="text-center text-xl font-medium sm:text-2xl"
            style={{ fontFamily: house.fonts.display, color: house.colors.accent }}
          >
            {house.name}
          </p>
          <VisualBlock house={house} visualId={visualId} imagesBlocked={imagesBlocked} />
          <h3
            className="text-balance text-center text-xl leading-tight [overflow-wrap:anywhere] sm:text-2xl"
            style={{ fontFamily: house.fonts.display }}
          >
            {dishTitle}
          </h3>
          {menu && (
            <div className="space-y-1 text-center">
              <p className="text-sm">{menu.when}</p>
              {menu.price && <p className="text-base font-semibold">Formule à {menu.price}</p>}
            </div>
          )}
          {paragraphs.length > 0 && (
            <div className="mx-auto max-w-md space-y-2 text-center text-sm leading-relaxed [overflow-wrap:anywhere] sm:space-y-3">
              {paragraphs.map((line, index) => (
                <p key={index}>{line || '\u00a0'}</p>
              ))}
            </div>
          )}
          {!menu && (
            <p className="text-center text-xs" style={{ opacity: 0.65 }}>
              {dateLabel}
            </p>
          )}
          {cta && (
            <div className="flex justify-center pt-1">
              <span
                className="inline-flex min-h-10 items-center justify-center rounded-full px-5 py-2 text-sm font-medium"
                style={{
                  backgroundColor: house.colors.accent,
                  color: house.colors.accentContrast,
                }}
              >
                {cta}
              </span>
            </div>
          )}
          <p className="text-center text-xs" style={{ opacity: 0.6 }}>
            {house.name} · Se désinscrire
          </p>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Aperçu indicatif. Aucun message ne sera envoyé. {provenance}
      </p>
    </div>
  );
}
