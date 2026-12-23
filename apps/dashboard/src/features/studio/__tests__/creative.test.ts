import { beforeEach, describe, expect, it } from 'vitest';
import {
  CREATIVE_PUBLIC_MESSAGES,
  SimulatedCreativeProvider,
  StudioCreativeRun,
  buildCreativePlan,
  checkGenerationGate,
  resolveVisualSelection,
  toPublicCreativeState,
  validateStudioContent,
  visualProvenance,
} from '../creative';
import {
  changeContextDate,
  clearStudioDemoStorage,
  loadDraft,
  loadPreferences,
  saveDraft,
  savePreferences,
} from '../demo-store';
import { STUDIO_HOUSES, baseStudioContext, houseContext, scenarioById } from '../fixtures';
import { decideStudio } from '../intelligence';

const carmelo = STUDIO_HOUSES.carmelo;
const cantine = STUDIO_HOUSES.cantine;
const generationContext = () =>
  baseStudioContext({ creative: { generationRequested: true, processingConsent: true } });

describe('Suppernote Studio — squelette, frontière simulée et cas M à AA', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('M — droits expirés : repli typographique, aucun transfert, dérivés signalés', () => {
    const context = scenarioById('visual-rights').context;
    const plan = buildCreativePlan({ house: carmelo, context });
    expect(plan.visualAllowed).toBe(true);
    expect(plan.blockedIds).toEqual(['affiche', 'gravure', 'assiette']);
    expect(plan.options.find((option) => option.id === 'texte')?.allowed).toBe(true);
    expect(plan.invalidationMessage).toContain('repli typographique');
    expect(resolveVisualSelection({ plan, requestedId: 'affiche' })).toEqual({
      selectedId: 'texte',
      invalidated: true,
    });
    expect(plan.recommendedId).toBe('texte');
  });

  it('U — SMS : aucun visuel disponible, repli texte automatique', () => {
    const context = scenarioById('sms').context;
    const plan = buildCreativePlan({ house: carmelo, context });
    expect(plan.visualAllowed).toBe(false);
    expect(plan.blockedIds).toEqual(['affiche', 'gravure', 'assiette']);
    expect(plan.selectedDefaultId).toBe('texte');
    expect(resolveVisualSelection({ plan, requestedId: 'affiche' }).selectedId).toBe('texte');
  });

  it('préférence de maison : appliquée si autorisée, sinon repli sur le défaut', () => {
    const context = baseStudioContext();
    const withPreference = buildCreativePlan({
      house: carmelo,
      context,
      housePreference: 'gravure',
    });
    expect(withPreference.recommendedId).toBe('gravure');
    expect(withPreference.selectedDefaultId).toBe('gravure');
    const expired = buildCreativePlan({
      house: carmelo,
      context: scenarioById('visual-rights').context,
      housePreference: 'gravure',
    });
    expect(expired.recommendedId).toBe('texte');
  });

  it('O — texte long : avertissement, aucun texte coupé', () => {
    const longLine = 'a'.repeat(200);
    const validation = validateStudioContent({
      subject: 'Objet '.repeat(30),
      body: `Bonjour,\n${longLine}\n${'Mot'.repeat(20)}`,
      channel: 'EMAIL',
    });
    expect(validation.valid).toBe(true);
    expect(validation.warnings).toContain('LIGNE_TRES_LONGUE');
    expect(validation.warnings).toContain('MOT_TRES_LONG');
    expect(validation.message).toContain('pas coupé');
    expect(validation.longestLine).toBeGreaterThanOrEqual(200);
    const normal = validateStudioContent({
      subject: 'Jeudi, la truffe blanche à la carte',
      body: 'Jeudi 10 décembre, nous servons nos tagliolini au dîner.',
      channel: 'EMAIL',
    });
    expect(normal.warnings).toEqual([]);
  });

  it('provenance : l’étude d’assiette est qualifiée, jamais présentée comme une photo réelle', () => {
    const plan = buildCreativePlan({ house: carmelo, context: baseStudioContext() });
    expect(visualProvenance('assiette', plan)).toContain(
      'Étude de démonstration — ne représente pas la photo du plat servi',
    );
    expect(visualProvenance('affiche', plan)).toBe('Illustration de démonstration.');
  });

  it('Q — résultat tardif d’une ancienne version ignoré, travail courant intact', async () => {
    const provider = new SimulatedCreativeProvider({ id: 'A' });
    const run = new StudioCreativeRun(provider);
    const context = generationContext();
    const pending = await run.submit({
      intentId: 'intent-q',
      directionId: 'affiche',
      baseVersion: 1,
      selectionVersion: 1,
      outcome: 'pending',
      context,
    });
    expect(pending.publicState.state).toBe('PREPARING');
    const late = run.applyResult({
      baseVersion: 0,
      selectionVersion: 0,
      state: 'READY',
      assetId: 'demo-old-asset',
    });
    expect(late.ignoredLateResult).toBe(true);
    expect(late.publicState.state).toBe('PREPARING');
    expect(late.publicState.currentAssetId).toBeNull();
    const current = run.applyResult({
      baseVersion: 1,
      selectionVersion: 1,
      state: 'READY',
      assetId: 'demo-new-asset',
    });
    expect(current.ignoredLateResult).toBe(false);
    expect(current.publicState).toMatchObject({
      state: 'READY',
      currentAssetId: 'demo-new-asset',
    });
  });

  it('R — double clic et perte de réponse : une seule intention, aucune relance automatique', async () => {
    const provider = new SimulatedCreativeProvider({ id: 'A' });
    const run = new StudioCreativeRun(provider);
    const context = generationContext();
    const args = {
      intentId: 'intent-r',
      directionId: 'affiche' as const,
      baseVersion: 1,
      selectionVersion: 1,
      outcome: 'lost_response' as const,
      context,
    };
    const [first, second] = await Promise.all([run.submit(args), run.submit(args)]);
    expect(provider.submissions).toBe(1);
    expect(first.publicState.state).toBe('UNCERTAIN');
    expect(second.publicState.state).toBe('UNCERTAIN');
    expect(first.publicState.canRequestAnother).toBe(false);
    expect(first.publicState.messageKey).toBe('visual.uncertain');
    const reconciled = await run.reconcile('intent-r');
    expect(provider.submissions).toBe(1);
    expect(reconciled.publicState.state).toBe('UNCERTAIN');
  });

  it('Y — attente, échec puis reprise : travail accessible, action claire, pas de double commande', async () => {
    const provider = new SimulatedCreativeProvider({ id: 'A' });
    const run = new StudioCreativeRun(provider);
    const context = generationContext();
    const preparing = await run.submit({
      intentId: 'intent-y',
      directionId: 'gravure',
      baseVersion: 2,
      selectionVersion: 1,
      outcome: 'pending',
      context,
    });
    expect(preparing.publicState).toMatchObject({
      state: 'PREPARING',
      canEditText: true,
      canRequestAnother: false,
    });
    await run.submit({
      intentId: 'intent-y',
      directionId: 'gravure',
      baseVersion: 2,
      selectionVersion: 1,
      outcome: 'pending',
      context,
    });
    expect(provider.submissions).toBe(1);
    const failed = run.applyResult({
      baseVersion: 2,
      selectionVersion: 1,
      state: 'FAILED',
      assetId: null,
    });
    expect(failed.publicState).toMatchObject({
      state: 'FAILED',
      canEditText: true,
      canRequestAnother: true,
    });
    expect(CREATIVE_PUBLIC_MESSAGES[failed.publicState.messageKey]).toBe(
      'Le nouveau visuel est indisponible. Votre brouillon est conservé.',
    );
    const recovered = await run.submit({
      intentId: 'intent-y-2',
      directionId: 'texte',
      baseVersion: 2,
      selectionVersion: 2,
      outcome: 'success',
      context,
    });
    expect(recovered.publicState.state).toBe('READY');
    expect(provider.submissions).toBe(2);
  });

  it('W — changer de fournisseur simulé ne change ni texte, ni action, ni référence publique', async () => {
    const context = generationContext();
    const projections = await Promise.all(
      (['A', 'B'] as const).map(async (id) => {
        const provider = new SimulatedCreativeProvider({ id });
        const run = new StudioCreativeRun(provider);
        const result = await run.submit({
          intentId: 'intent-w',
          directionId: 'affiche',
          baseVersion: 1,
          selectionVersion: 1,
          outcome: 'success',
          context,
        });
        return {
          publicState: result.publicState,
          messages: CREATIVE_PUBLIC_MESSAGES,
        };
      }),
    );
    expect(projections[0]).toEqual(projections[1]);
    expect(JSON.stringify(projections[0])).not.toContain('provider');
  });

  it('X — aucun nom de fournisseur, URL, identifiant ou erreur brute dans la projection écran', async () => {
    const provider = new SimulatedCreativeProvider({
      id: 'A',
      name: 'higgsfield-secret-provider',
      url: 'https://api.higgsfield.invalid/v1/jobs',
    });
    const run = new StudioCreativeRun(provider);
    const result = await run.submit({
      intentId: 'intent-x',
      directionId: 'affiche',
      baseVersion: 1,
      selectionVersion: 1,
      outcome: 'failure',
      context: generationContext(),
    });
    const projection = JSON.stringify(result.publicState);
    expect(projection).not.toContain('higgsfield');
    expect(projection).not.toContain('provider-alpha');
    expect(projection).not.toContain('http');
    expect(projection).not.toContain('job-');
    expect(projection).not.toContain('502');
    expect(result.publicState.supportRef).toMatch(/^assist-[0-9a-f]{8}$/);
    const direct = toPublicCreativeState({
      intentId: 'intent-x',
      publicState: 'FAILED',
      currentAssetId: null,
    });
    expect(JSON.stringify(direct)).not.toMatch(/provider|http|job-/i);
  });

  it('AA — consentement et supplément éventuel : accord préalable, aucun appel sans accord', async () => {
    const withoutConsent = scenarioById('generation-without-consent').context;
    expect(
      checkGenerationGate({ context: withoutConsent, supplementAcknowledged: false }),
    ).toMatchObject({
      allowed: false,
      state: 'CONSENT_REQUIRED',
    });
    const provider = new SimulatedCreativeProvider({ id: 'A' });
    const run = new StudioCreativeRun(provider);
    const blocked = await run.submit({
      intentId: 'intent-aa',
      directionId: 'affiche',
      baseVersion: 1,
      selectionVersion: 1,
      outcome: 'success',
      context: withoutConsent,
    });
    expect(blocked.publicState.state).toBe('CONSENT_REQUIRED');
    expect(provider.submissions).toBe(0);

    const supplementContext = baseStudioContext({
      creative: {
        generationRequested: true,
        processingConsent: true,
        clientSupplementCents: 400,
      },
    });
    expect(
      checkGenerationGate({ context: supplementContext, supplementAcknowledged: false }),
    ).toMatchObject({
      allowed: false,
      state: 'SUPPLEMENT_CONFIRMATION_REQUIRED',
      clientSupplement: { amountCents: 400, currency: 'EUR' },
    });
    const stillBlocked = await run.submit({
      intentId: 'intent-aa-2',
      directionId: 'affiche',
      baseVersion: 1,
      selectionVersion: 1,
      outcome: 'success',
      context: supplementContext,
    });
    expect(stillBlocked.publicState.state).toBe('CONSENT_REQUIRED');
    expect(provider.submissions).toBe(0);
    const allowed = await run.submit({
      intentId: 'intent-aa-2',
      directionId: 'affiche',
      baseVersion: 1,
      selectionVersion: 1,
      outcome: 'success',
      context: supplementContext,
      supplementAcknowledged: true,
    });
    expect(allowed.publicState.state).toBe('READY');
    expect(provider.submissions).toBe(1);
    expect(JSON.stringify(allowed.publicState)).not.toMatch(/coût|cost|cent|fournisseur/i);
  });

  it('date modifiée : la confirmation du plat et le relevé de l’ancienne occurrence sont invalidés', () => {
    const context = baseStudioContext();
    const changed = changeContextDate(context, '2026-12-17');
    expect(changed.service.id).toBe('svc:2026-12-17:1');
    expect(changed.evidence).toBeUndefined();
    expect(changed.offer).toMatchObject({ confirmed: false, confirmedFor: null });
    expect(decideStudio(changed)).toMatchObject({
      state: 'SILENCE',
      reasonCode: 'MEMOIRE_ABSENTE',
    });
    const manual = decideStudio({ ...changed, origin: 'REQUESTED' });
    expect(manual.state).toBe('QUESTION');
    expect(manual.question?.text).toContain('tagliolini');
  });

  it('préférences et brouillons isolés par maison, remise à zéro locale', () => {
    savePreferences(carmelo.id, { preferredVisualId: 'gravure' });
    savePreferences(cantine.id, { preferredVisualId: 'texte' });
    expect(loadPreferences(carmelo.id)).toEqual({ preferredVisualId: 'gravure' });
    expect(loadPreferences(cantine.id)).toEqual({ preferredVisualId: 'texte' });
    const draft = {
      houseId: carmelo.id,
      houseKey: 'carmelo' as const,
      subject: 'Objet Carmelo',
      body: 'Texte Carmelo',
      visualId: 'affiche' as const,
      operatingDate: '2026-12-10',
      savedAt: '2026-12-08T16:10:00.000Z',
      revision: 1,
    };
    expect(saveDraft(draft)).toBe(true);
    expect(loadDraft(carmelo.id)).toEqual(draft);
    expect(loadDraft(cantine.id)).toBeNull();
    localStorage.setItem('unrelated-key', 'keep-me');
    clearStudioDemoStorage();
    expect(loadPreferences(carmelo.id)).toEqual({});
    expect(loadDraft(carmelo.id)).toBeNull();
    expect(localStorage.getItem('unrelated-key')).toBe('keep-me');
  });

  it('une seconde maison ne reprend ni le visuel ni le contenu de la première', () => {
    const reference = scenarioById('reference');
    const carmeloContext = houseContext('carmelo', reference);
    const cantineContext = houseContext('cantine', reference);
    const carmeloPlan = buildCreativePlan({ house: carmelo, context: carmeloContext });
    const cantinePlan = buildCreativePlan({ house: cantine, context: cantineContext });
    expect(carmeloPlan.recommendedId).toBe('affiche');
    expect(cantinePlan.recommendedId).toBe('texte');
    expect(cantineContext.offer?.title).not.toBe(carmeloContext.offer?.title);
  });
});
