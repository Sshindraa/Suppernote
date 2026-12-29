/**
 * Les compositions d'une maison. Chacune a sa hiérarchie, la place de sa photo, ses ornements, et une
 * version écrite pour l'absence de photo : sans elle, deux maisons ne doivent pas se ressembler.
 * Le choix vient de ce que la maison montre d'elle ; à égalité, un tirage stable sur son identifiant.
 */
import type { MailBlock } from './mail';

export const DIRECTION_IDS = [
  'carte',
  'enseigne',
  'affiche',
  'lettre',
  'ardoise',
  'vitrine',
] as const;
export type DirectionId = (typeof DIRECTION_IDS)[number];

/** Le logo reste toujours sur le papier : sur un bandeau de sa propre couleur, il disparaîtrait. */
export const DIRECTIONS: Record<DirectionId, { photo: MailBlock[]; bare: MailBlock[] }> = {
  // Une carte de table : tout au centre, la photo entre le mot et le nom du plat.
  carte: {
    photo: [
      { t: 'logo', w: 180, pad: '34px 0 14px' },
      { t: 'rule', color: 'accent', w: 56, pad: '0 0 14px' },
      { t: 'text', v: 'kicker', size: 17, italic: true, color: 'accent', align: 'center' },
      { t: 'photo', w: 440, pad: '18px 20px 0' },
      { t: 'text', v: 'headline', font: 'title', size: 36, align: 'center', pad: '14px 32px 0' },
      { t: 'text', v: 'when', size: 15, upper: true, align: 'center', pad: '12px 32px 0' },
      { t: 'text', v: 'price', size: 22, font: 'title', align: 'center', pad: '8px 32px 0' },
      { t: 'message', pad: '18px 40px 12px', align: 'center' },
      { t: 'text', v: 'signature', size: 13, italic: true, align: 'center', pad: '0 32px 30px' },
    ],
    bare: [
      { t: 'logo', w: 180, pad: '34px 0 20px' },
      {
        t: 'panel',
        bg: 'paper',
        border: [1, 'accent'],
        pad: '0 32px',
        blocks: [
          {
            t: 'text',
            v: 'kicker',
            size: 16,
            italic: true,
            color: 'accent',
            align: 'center',
            pad: '30px 24px 0',
          },
          {
            t: 'text',
            v: 'headline',
            font: 'title',
            size: 38,
            align: 'center',
            pad: '10px 24px 0',
          },
          { t: 'rule', color: 'accent', w: 40, h: 1, pad: '18px 0' },
          { t: 'text', v: 'when', size: 14, upper: true, align: 'center', pad: '0 24px' },
          {
            t: 'text',
            v: 'price',
            size: 22,
            font: 'title',
            align: 'center',
            pad: '10px 24px 30px',
          },
        ],
      },
      { t: 'message', pad: '24px 40px 12px', align: 'center' },
      { t: 'text', v: 'signature', size: 13, italic: true, align: 'center', pad: '0 32px 30px' },
    ],
  },
  // Une devanture : photo pleine largeur, titre à gauche.
  enseigne: {
    photo: [
      { t: 'logo', w: 180, pad: '24px 0' },
      { t: 'photo' },
      { t: 'text', v: 'kicker', size: 14, upper: true, color: 'accent', pad: '24px 32px 0' },
      { t: 'text', v: 'headline', font: 'title', size: 40, pad: '6px 32px 0' },
      { t: 'text', v: 'when', size: 18, pad: '10px 32px 0' },
      { t: 'text', v: 'price', size: 26, font: 'title', color: 'accent', pad: '8px 32px 0' },
      { t: 'message', pad: '16px 32px 30px' },
    ],
    bare: [
      { t: 'logo', w: 180, pad: '24px 0' },
      {
        t: 'panel',
        bg: 'panel',
        blocks: [
          {
            t: 'text',
            v: 'kicker',
            size: 14,
            upper: true,
            tracking: 0.08,
            pad: '30px 32px 0',
          },
          { t: 'text', v: 'headline', font: 'title', size: 46, pad: '8px 32px 0' },
          { t: 'text', v: 'when', size: 18, pad: '16px 32px 0' },
          { t: 'text', v: 'price', size: 28, font: 'title', pad: '6px 32px 30px' },
        ],
      },
      { t: 'message', pad: '24px 32px 30px' },
    ],
  },
  // Une affiche : grandes capitales, filet épais.
  affiche: {
    photo: [
      { t: 'logo', w: 180, align: 'left', pad: '26px 32px 0' },
      { t: 'text', v: 'kicker', font: 'title', size: 24, italic: true, color: 'accent' },
      { t: 'photo', pad: '18px 0 0' },
      { t: 'text', v: 'headline', font: 'title', size: 52, upper: true, pad: '18px 32px 0' },
      { t: 'text', v: 'when', font: 'title', size: 24, italic: true, color: 'accent' },
      { t: 'text', v: 'price', size: 20, pad: '6px 32px 0' },
      { t: 'message', pad: '16px 32px 24px' },
      { t: 'rule', color: 'accent', w: 536, h: 8, pad: '0 32px 24px' },
    ],
    bare: [
      { t: 'stripes', colors: ['accent', 'paper'], cell: 14 },
      { t: 'logo', w: 180, align: 'left', pad: '26px 32px 0' },
      { t: 'text', v: 'kicker', font: 'title', size: 24, italic: true, color: 'accent' },
      { t: 'text', v: 'headline', font: 'title', size: 64, upper: true, pad: '10px 32px 0' },
      { t: 'disc', v: 'price', bg: 'panel', color: 'onPanel', d: 108, size: 28, pad: '22px 0 0' },
      {
        t: 'text',
        v: 'when',
        font: 'title',
        size: 24,
        italic: true,
        align: 'center',
        pad: '14px 32px 0',
      },
      { t: 'message', pad: '20px 32px 24px' },
      { t: 'rule', color: 'accent', w: 536, h: 8, pad: '0 32px 24px' },
    ],
  },
  // Un mot de la maison : marges de lettre, le plat nommé puis raconté, la photo jointe en fin.
  lettre: {
    photo: [
      { t: 'logo', w: 130, align: 'left', pad: '30px 40px 0' },
      { t: 'text', v: 'headline', font: 'title', size: 30, pad: '26px 40px 0' },
      { t: 'text', v: 'when', size: 15, italic: true, pad: '6px 40px 0' },
      { t: 'text', v: 'price', size: 17, color: 'accent', pad: '4px 40px 0' },
      { t: 'rule', color: 'accent', w: 520, h: 1, pad: '18px 40px 0' },
      { t: 'message', size: 17, pad: '20px 40px 4px' },
      { t: 'text', v: 'signature', size: 14, italic: true, pad: '8px 40px 0' },
      { t: 'photo', w: 520, pad: '22px 40px 0' },
    ],
    bare: [
      { t: 'logo', w: 130, align: 'left', pad: '30px 40px 0' },
      { t: 'text', v: 'kicker', size: 13, upper: true, color: 'accent', pad: '26px 40px 0' },
      { t: 'text', v: 'headline', font: 'title', size: 34, pad: '6px 40px 0' },
      { t: 'text', v: 'when', size: 15, italic: true, pad: '8px 40px 0' },
      { t: 'text', v: 'price', size: 17, color: 'accent', pad: '4px 40px 0' },
      { t: 'rule', color: 'accent', w: 520, h: 1, pad: '18px 40px 0' },
      { t: 'message', size: 17, pad: '20px 40px 4px' },
      { t: 'text', v: 'signature', size: 14, italic: true, pad: '8px 40px 6px' },
    ],
  },
  // Une ardoise : le plat annoncé dans un bloc de couleur avant tout le reste.
  ardoise: {
    photo: [
      { t: 'logo', w: 160, pad: '22px 0' },
      {
        t: 'panel',
        bg: 'panel',
        pad: '0 20px',
        blocks: [
          { t: 'text', v: 'when', size: 14, upper: true, align: 'center', pad: '24px 24px 0' },
          { t: 'text', v: 'headline', font: 'title', size: 34, align: 'center', pad: '8px 24px 0' },
          {
            t: 'text',
            v: 'price',
            size: 24,
            font: 'title',
            align: 'center',
            pad: '10px 24px 22px',
          },
        ],
      },
      { t: 'photo', w: 560, pad: '0 20px' },
      { t: 'message', pad: '20px 32px 30px', align: 'center' },
    ],
    bare: [
      { t: 'logo', w: 160, pad: '22px 0' },
      {
        t: 'panel',
        bg: 'panel',
        pad: '0 20px',
        blocks: [
          {
            t: 'text',
            v: 'kicker',
            size: 14,
            upper: true,
            tracking: 0.14,
            align: 'center',
            pad: '36px 24px 0',
          },
          {
            t: 'text',
            v: 'headline',
            font: 'title',
            size: 44,
            align: 'center',
            pad: '14px 24px 0',
          },
          { t: 'rule', color: 'onPanel', w: 120, h: 1, pad: '20px 0' },
          { t: 'text', v: 'when', size: 17, align: 'center', pad: '0 24px' },
          {
            t: 'text',
            v: 'price',
            size: 26,
            font: 'title',
            align: 'center',
            pad: '12px 24px 36px',
          },
        ],
      },
      { t: 'message', pad: '24px 32px 30px', align: 'center' },
    ],
  },
  // Une vitrine : la photo ouvre l'e-mail, la maison signe en dessous.
  vitrine: {
    photo: [
      { t: 'photo' },
      { t: 'text', v: 'headline', font: 'title', size: 34, align: 'center', pad: '28px 32px 0' },
      { t: 'rule', color: 'accent', w: 32, h: 1, pad: '16px 0' },
      { t: 'text', v: 'when', size: 15, align: 'center' },
      { t: 'text', v: 'price', size: 18, color: 'accent', align: 'center', pad: '6px 32px 0' },
      { t: 'message', pad: '20px 48px 16px', align: 'center' },
      { t: 'logo', w: 120, pad: '8px 0 6px' },
      { t: 'text', v: 'signature', size: 13, italic: true, align: 'center', pad: '0 32px 30px' },
    ],
    bare: [
      { t: 'rule', color: 'accent', w: 536, h: 1, pad: '34px 32px 4px' },
      { t: 'rule', color: 'accent', w: 536, h: 3, pad: '0 32px 28px' },
      {
        t: 'text',
        v: 'headline',
        font: 'title',
        size: 46,
        italic: true,
        align: 'center',
        pad: '0 32px',
      },
      { t: 'text', v: 'when', size: 15, align: 'center', pad: '16px 32px 0' },
      { t: 'text', v: 'price', size: 18, color: 'accent', align: 'center', pad: '6px 32px 0' },
      { t: 'message', pad: '24px 48px 16px', align: 'center' },
      { t: 'rule', color: 'accent', w: 536, h: 3, pad: '12px 32px 4px' },
      { t: 'rule', color: 'accent', w: 536, h: 1, pad: '0 32px 24px' },
      { t: 'logo', w: 120, pad: '0 0 6px' },
      { t: 'text', v: 'signature', size: 13, italic: true, align: 'center', pad: '0 32px 30px' },
    ],
  },
};

/** Ce que la maison montre d'elle, sans rien lui demander. */
export type Signals = {
  writing: 'serif' | 'sans' | 'condensed' | 'hand' | 'round';
  /** Fond sombre. */
  night: boolean;
  /** Elle parle d'elle avec chaleur. */
  warm: boolean;
  /** Sa carte décrit longuement ses plats. */
  wordy: boolean;
};

const BY_WRITING: Record<Signals['writing'], DirectionId[]> = {
  serif: ['carte', 'vitrine', 'lettre'],
  // Pas d'ardoise à la craie pour une écriture droite et moderne.
  sans: ['enseigne', 'affiche', 'vitrine'],
  condensed: ['affiche', 'vitrine', 'ardoise'],
  hand: ['lettre', 'ardoise', 'carte'],
  round: ['ardoise', 'enseigne', 'lettre'],
};

export function stableHash(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

/** Toutes les directions, la plus fidèle d'abord : les suivantes servent à « proposez autrement ». */
export function rankDirections(signals: Signals, houseId: string): DirectionId[] {
  let close = [...BY_WRITING[signals.writing]];
  // Une maison qui parle d'elle ou décrit beaucoup se raconte ; une maison de nuit s'affiche.
  if (signals.warm || signals.wordy) close = [...new Set<DirectionId>([...close, 'lettre'])];
  if (signals.night) close = [...new Set<DirectionId>(['ardoise', ...close])];
  // Le tirage départage entre compositions compatibles ; il ne prétend pas connaître la maison.
  const start = stableHash(houseId) % close.length;
  const ranked = [...close.slice(start), ...close.slice(0, start)];
  return [...ranked, ...DIRECTION_IDS.filter((id) => !ranked.includes(id))];
}
