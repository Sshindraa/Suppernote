import { describe, expect, it } from 'vitest';
import { LINE_VIEW, isTaskView, resolveOnboardingView } from './tracks';

describe('écran Votre ligne', () => {
  it('se résout depuis ?step=ligne sans devenir une tâche d’onboarding', () => {
    expect(resolveOnboardingView('ligne')).toBe(LINE_VIEW);
    expect(isTaskView(LINE_VIEW)).toBe(false);
  });
});
