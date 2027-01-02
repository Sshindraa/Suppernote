import { describe, expect, it } from 'vitest';

import translations from './clerk-fr.json';

describe('traduction Clerk', () => {
  // Premier écran après l'inscription : Clerk affiche l'anglais pour toute clé absente.
  it('couvre l’écran de création du restaurant', () => {
    const task = (translations as Record<string, any>).taskChooseOrganization;
    expect(task?.createOrganization).toMatchObject({
      formFieldLabel__name: 'Nom du restaurant',
      formButtonSubmit: 'Continuer',
    });
    expect(task?.signOut?.actionLink).toBe('Se déconnecter');
    expect((translations as Record<string, any>).userProfile?.profilePage?.imageFormSubtitle).toBe(
      'Importer',
    );
  });
});
