// Moteur de décision photographique — implémentation de référence pour l'étude (lot E, E.8).
// Fonction pure, sans réseau ni modèle. Non branchée à l'application.
// Ces contrôles servent la démonstration : en production, l'appartenance et les droits
// doivent être vérifiés par le serveur (voir 04-IMAGE-DECISION-ENGINE.md).
// Les seuils sont des hypothèses à étalonner sur de vraies photos de restaurants.

export const POLICY = {
  version: 'e1.1',
  // Taille de la création produite pour chaque support (largeur, hauteur de référence).
  output: {
    email: [1200, 800],
    instagram_post: [1080, 1350],
    story: [1080, 1920],
    affiche: [2480, 3508],
  },
  maxUpscale: 1.15, // agrandissement toléré avant de juger la photo trop petite
  blurBelow: 25, // netteté (voir photo-core.js) : étalonnage sur 7 images, flous simulés
  meanLumaDark: 70, // 0-255
  clippedHighMax: 0.06, // part de pixels brûlés au-delà de laquelle rien ne se rattrape
  recentDays: 14, // délai avant de reproposer la même image
  askCooldownDays: 14, // délai entre deux demandes de photo à une maison
  generation: { conceptual: false, reconstruction: false }, // V1 : désactivées
};

const FOOD_INTENTS = new Set(['faim', 'partager', 'revenir']);
const PROVENANCES = new Set([
  'prise_dans_la_maison',
  'fournie_par_photographe',
  'importee_par_la_maison',
]);
const DOCUMENTARY = new Set(['original', 'corrigee']);

const present = (v) => (typeof v === 'string' && v.trim() !== '') || Number.isFinite(v);
const ratio = (aspect) => {
  if (aspect === 'A4') return 210 / 297;
  const [a, b] = String(aspect ?? '')
    .split(':')
    .map(Number);
  return a > 0 && b > 0 ? a / b : null;
};

/** Pourquoi cette maison ne peut pas afficher cette image sur ce support (null = elle peut). */
export function refusal(asset, { houseId, support, today }) {
  if (!asset) return 'absente';
  if (!present(houseId) || asset.houseId !== houseId) return 'autre_maison';
  if (!PROVENANCES.has(asset.provenance)) return 'provenance_inconnue';
  const drawing = asset.subject === 'illustration' && asset.origin === 'illustration';
  if (!drawing && !DOCUMENTARY.has(asset.origin)) return 'origine';
  if (asset.rejected || asset.withdrawn) return 'refusee';
  if (asset.expired || (asset.expiresAt && !(today && asset.expiresAt >= today))) return 'expiree';
  if (asset.rights?.[support] !== 'allowed') return 'droit';
  return null;
}

function dimensions(asset) {
  const q = asset.quality ?? {};
  if (q.width > 0 && q.height > 0) return [q.width, q.height];
  const r = ratio(asset.aspect);
  if (!(q.longSide > 0) || !r) return null; // dimensions inconnues : on ne devine pas
  return r >= 1 ? [q.longSide, q.longSide / r] : [q.longSide * r, q.longSide];
}

/**
 * Dimensions à conserver : la plus petite réduction qui couvre encore chaque support demandé.
 * L'admissibilité calculée sur la copie gardée reste celle du fichier d'origine.
 * maxSide ne borne que les panoramas, pour la mémoire du téléphone.
 */
export function keptSize(width, height, supports, policy = POLICY, maxSide = 3600) {
  const cover = Math.max(
    ...supports.map((s) => Math.max(policy.output[s][0] / width, policy.output[s][1] / height)),
  );
  const scale = Math.min(1, cover, maxSide / Math.max(width, height));
  return [Math.round(width * scale), Math.round(height * scale)];
}

/** 'identique', 'recadrage' (le sujet tient) ou 'entier' ; null si la photo est trop petite. */
export function framing(asset, { support, aspect }, policy = POLICY) {
  const size = dimensions(asset),
    output = policy.output[support];
  if (!size || !output) return null;
  const [w, h] = size;
  const target = ratio(aspect) ?? output[0] / output[1];
  const outW = output[0],
    outH = outW / target;
  const wholeFits = w * policy.maxUpscale >= Math.min(outW, (outH * w) / h);
  if (Math.abs(w / h - target) / target < 0.02) return wholeFits ? 'identique' : null;
  if (
    asset.subjectFitsAspects?.includes(aspect) &&
    Math.min(w, h * target) * policy.maxUpscale >= outW
  )
    return 'recadrage';
  return wholeFits ? 'entier' : null;
}

function defects(asset, policy) {
  const q = asset.quality ?? {};
  return (q.sharpness ?? 999) < policy.blurBelow || (q.clippedHigh ?? 0) > policy.clippedHighMax;
}

function corrections(asset, policy) {
  const q = asset.quality ?? {};
  const list = [];
  if ((q.meanLuma ?? 128) < policy.meanLumaDark) list.push('exposition');
  if (Math.abs(q.warmCast ?? 0) > 0.06) list.push('balance_des_blancs');
  if (Math.abs(q.tiltDeg ?? 0) > 1) list.push('redressement');
  return list;
}

function matchesSubject(asset, subject) {
  if (subject?.kind === 'plat') {
    return (
      asset.subject === 'plat' &&
      present(subject.dishId) &&
      present(subject.dishVersion) &&
      asset.dishId === subject.dishId &&
      asset.dishVersion === subject.dishVersion
    );
  }
  return present(subject?.kind) && asset.subject === subject.kind;
}

/** Candidates de la maison, autorisées, pertinentes et affichables, les meilleures d'abord. */
function rank(request, subject, policy) {
  const recent = (a) => Number((a.lastUsedDaysAgo ?? 999) < policy.recentDays);
  return (request.assets ?? [])
    .filter((a) => matchesSubject(a, subject) && !refusal(a, request) && !defects(a, policy))
    .map((a) => ({ a, framing: framing(a, request, policy), fixes: corrections(a, policy) }))
    .filter((c) => c.framing)
    .sort(
      (x, y) =>
        recent(x.a) - recent(y.a) ||
        Number(Boolean(y.a.ownerValidated)) - Number(Boolean(x.a.ownerValidated)) ||
        x.fixes.length - y.fixes.length,
    );
}

function canAsk(request, policy) {
  const p = request.photoRequest ?? {};
  return (
    Boolean(p.subjectAvailableBeforeSend) &&
    !p.inServiceRush &&
    (p.daysSinceLastAsk ?? 999) >= policy.askCooldownDays &&
    !p.declinedThisSubject
  );
}

function result(decision, extra) {
  return {
    policy: POLICY.version,
    decision,
    fallback: 'typographie',
    actions: [],
    reasons: [],
    ...extra,
  };
}

/** Correction et cadrage sont deux étapes : corriger n'empêche jamais d'examiner le format. */
function use(candidate, reasons, extra = {}) {
  const { a, fixes } = candidate;
  const decision = fixes.length
    ? 'corriger'
    : candidate.framing === 'recadrage'
      ? 'recadrer'
      : 'conserver';
  return result(decision, {
    assetId: a.id,
    framing: candidate.framing,
    ...(candidate.framing === 'entier' && { layout: 'photo_entiere_dans_la_composition' }),
    ...(fixes.length && { fixes }),
    actions: fixes.length
      ? ['Garder cette photo', 'Utiliser la version originale']
      : candidate.framing === 'recadrage'
        ? ['Garder cette photo', 'Changer la photo']
        : ['Garder cette photo'],
    reasons,
    ...extra,
  });
}

export function decide(request, policy = POLICY) {
  const { intent, subject, house = {}, assets = [], houseId } = request;
  if (!present(houseId))
    return result('typographie', {
      reasons: ['Maison non identifiée : aucune image n’est utilisée.'],
    });

  if (intent === 'information') {
    const [door] = rank(request, { kind: 'facade' }, policy);
    return door
      ? use(door, ['Information de service : la façade situe la maison, aucun plat.'], {
          actions: ['Sans photo'],
        })
      : result('typographie', { reasons: ['Information de service : le texte suffit.'] });
  }

  const [best] = rank(request, subject, policy);
  if (best) {
    const recent = (best.a.lastUsedDaysAgo ?? 999) < policy.recentDays;
    return use(best, [
      recent
        ? 'Seule image valable, déjà utilisée récemment.'
        : 'Photo de la maison, du bon sujet, autorisée sur ce support.',
    ]);
  }

  // Aucune image exploitable du sujet.
  const unusable = assets.some(
    (a) => a.houseId === houseId && matchesSubject(a, subject) && !a.rejected,
  );
  const why = unusable
    ? 'Les photos du sujet existent mais ne sont pas exploitables ou pas autorisées.'
    : 'Aucune photo du sujet.';

  if (FOOD_INTENTS.has(intent) && subject?.kind === 'plat' && canAsk(request, policy)) {
    return result('demander_photo', {
      actions: ['Prendre une photo', 'Sans photo'],
      reasons: [why, 'Le plat sera disponible avant l’envoi.'],
    });
  }

  const substituteKind =
    intent === 'venir'
      ? 'salle'
      : intent === 'savoir_faire'
        ? 'geste'
        : intent === 'confiance'
          ? 'equipe'
          : null;
  if (substituteKind) {
    const [sub] = rank(request, { kind: substituteKind }, policy);
    if (sub) {
      return use(
        sub,
        [why, `Photo réelle de la maison (${substituteKind}), sans prétendre montrer le plat.`],
        { neverCaptionAsDish: true, actions: ['Garder cette photo', 'Sans photo'] },
      );
    }
  }

  if (house.allowsIllustration) {
    const [drawing] = rank(request, { kind: 'illustration' }, policy);
    if (drawing)
      return result('illustrer', {
        assetId: drawing.a.id,
        actions: ['Sans photo'],
        reasons: [why, 'Illustration déjà dessinée pour la maison, lisible comme un dessin.'],
      });
  }
  if (policy.generation.conceptual && house.allowsConceptual) {
    return result('generer_concept', {
      disclosure: 'obligatoire',
      actions: ['Sans photo'],
      reasons: [why],
    });
  }
  return result('typographie', {
    actions: canAsk(request, policy) ? ['Prendre une photo'] : [],
    reasons: [why, 'Le nom et la date font l’image.'],
  });
}

const MESSAGES = {
  absente: 'Cette photo n’est plus disponible.',
  autre_maison: 'Cette photo n’est pas rattachée à votre maison.',
  provenance_inconnue: 'L’origine de cette photo n’est pas connue.',
  origine: 'Cette image n’est pas une photo utilisable.',
  refusee: 'Cette photo a été retirée.',
  expiree: 'L’autorisation de cette photo a expiré.',
  droit: 'Cette photo n’est pas autorisée sur ce support.',
  plat_change: 'Cette photo ne montre plus le plat annoncé.',
  trop_petite: 'Cette photo est trop petite pour ce format.',
};

/**
 * Relit un brouillon avant de l'afficher : au retour, et à chaque changement de support.
 * Ne modifie jamais le brouillon enregistré ; renvoie ce qu'on a le droit de montrer.
 */
export function resolveDraft(
  draft,
  { houseId, assets = [], today, subject = draft.subject },
  policy = POLICY,
) {
  const signals = [];
  const sameHouse = present(houseId) && draft.houseId === houseId;
  const check = (entry, support, aspect) => {
    if (!entry.assetId) return { ...entry, assetId: null, render: 'typographie' };
    const asset = sameHouse
      ? assets.find((a) => a.id === entry.assetId && a.houseId === houseId)
      : undefined;
    let code = sameHouse ? refusal(asset, { houseId, support, today }) : 'autre_maison';
    if (!code && asset.subject === 'plat' && !matchesSubject(asset, subject)) code = 'plat_change';
    const frame = code ? null : framing(asset, { support, aspect }, policy);
    if (!code && !frame) code = 'trop_petite';
    if (!code) return { ...entry, support, render: 'photo', framing: frame };
    if (!signals.some((s) => s.support === support && s.code === code))
      signals.push({ support, code, message: MESSAGES[code] });
    return { ...entry, support, assetId: null, render: 'typographie' };
  };
  const main = check(draft, draft.support, draft.aspect);
  return {
    ...main,
    variants: (draft.variants ?? []).map((v) => check(v, v.support, v.aspect)),
    thumbnails: (draft.thumbnails ?? []).map((t) => check(t, t.support, t.aspect)),
    signals,
  };
}
