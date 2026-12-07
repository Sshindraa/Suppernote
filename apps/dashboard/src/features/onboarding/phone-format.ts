import { normalizePhone } from '@suppernote/shared';

/** Numéro saisi par un restaurateur : chiffres et séparateurs usuels, E.164 plausible, pas de 00000000. */
export function isValidPhoneInput(raw: string) {
  return (
    /^[+\d\s().-]+$/.test(raw) &&
    /^\+[1-9]\d{9,14}$/.test(normalizePhone(raw)) &&
    !/0{8,}$/.test(normalizePhone(raw))
  );
}

/** +33 9 73 03 43 88 → 09 73 03 43 88 : le format qu'un restaurateur français lit au téléphone. */
export function toNationalDisplay(e164: string) {
  const national = e164.startsWith('+33') ? `0${e164.slice(3)}` : e164;
  return /^0\d{9}$/.test(national) ? national.replace(/(\d{2})(?=\d)/g, '$1 ') : national;
}

export type PhoneLineType = 'mobile' | 'fixed' | 'box';

/**
 * Le plan de numérotation français indique la ligne : 06/07 mobile, 09 box (VoIP des opérateurs),
 * 01 à 05 géographique (ligne classique, ou numéro conservé sur une box). Hors de France : pas d'avis.
 */
export function detectLineType(e164: string): PhoneLineType | null {
  if (/^\+33[67]\d{8}$/.test(e164)) return 'mobile';
  if (/^\+339\d{8}$/.test(e164)) return 'box';
  if (/^\+33[1-5]\d{8}$/.test(e164)) return 'fixed';
  return null;
}

/** +33 1 23 45 67 89 → 01 23 45 67 89 : les lignes fixes se composent au format national. */
export function toNational(e164: string) {
  return e164.startsWith('+33') ? `0${e164.slice(3)}` : e164;
}

/** +331****6789 → ['+33', '1', '23', '45', '67', '89'] : des blocs faciles à recopier sur un clavier. */
export function digitGroups(number: string) {
  if (/^\+33\d{9}$/.test(number)) {
    return ['+33', number[3], ...(number.slice(4).match(/\d{2}/g) ?? [])];
  }
  if (/^0\d{9}$/.test(number)) return number.match(/\d{2}/g) ?? [number];
  return [number];
}

export type LineGuide = {
  title: string;
  code: string;
  parts: [string, string, string];
  help: string;
  stop: string;
};

/** Le geste exact pour activer le renvoi, avec le numéro Suppernote déjà rempli. */
export function lineGuide(type: PhoneLineType, assistantPhoneNumber: string): LineGuide {
  if (type === 'mobile') {
    return {
      title: 'Depuis le téléphone du restaurant, composez ces caractères à la suite, puis appelez.',
      code: `**21*${assistantPhoneNumber}#`,
      parts: ['**21*', assistantPhoneNumber, '#'],
      help: 'Un message de l’opérateur confirme l’activation.',
      stop: '##21#',
    };
  }
  if (type === 'fixed') {
    return {
      title: 'Depuis la ligne fixe du restaurant, composez ces caractères à la suite.',
      code: `*21*${toNational(assistantPhoneNumber)}#`,
      parts: ['*21*', toNational(assistantPhoneNumber), '#'],
      help: 'Si le code n’est pas reconnu, activez le renvoi depuis l’espace client de votre opérateur.',
      stop: '#21#',
    };
  }
  return {
    title: 'Activez le renvoi dans l’espace client de votre opérateur.',
    code: '',
    parts: ['', assistantPhoneNumber, ''],
    help: `Rubrique « Renvoi d’appel » de votre abonnement, vers le ${toNationalDisplay(assistantPhoneNumber)}. Le code à composer dépend de l’opérateur.`,
    stop: '',
  };
}
