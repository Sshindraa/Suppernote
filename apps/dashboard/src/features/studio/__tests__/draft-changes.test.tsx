import { fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import StudioDemo from '../StudioDemo';
import { draftStorageKey, loadDraft, STUDIO_STORAGE_PREFIX } from '../demo-store';
import { mentionedPrices } from '../draft-changes';

const WORD = 'La blanquette comme à la maison. À jeudi !';

const scenario = (id: string) =>
  fireEvent.change(screen.getByLabelText('Scénario de démonstration'), { target: { value: id } });
const rights = (value: string) =>
  fireEvent.change(screen.getByLabelText('Droits de la photo (simulés)'), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const subjectField = () => screen.getByLabelText<HTMLInputElement>('Objet de l’e-mail');
const messageField = () => screen.getByLabelText<HTMLTextAreaElement>('Votre message');
const write = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const email = () => screen.getByTestId('studio-preview-email').textContent ?? '';
const notes = () =>
  screen.queryAllByTestId('draft-note').map((node) => (node.textContent ?? '').replace(/\s/g, ' '));
const allNotes = () => notes().join(' | ');
const stored = () => loadDraft('demo-cantine', undefined, '2026-12-17:midi')!;
const photos = () => document.querySelectorAll('img[src*="studio-asset"]');
const current = () => screen.queryByRole('button', { name: 'Reprendre la version actuelle' });

const save = async () => {
  click(/Vérifier la campagne/);
  click('Enregistrer le brouillon');
  await screen.findByText('Brouillon enregistré');
};

/** Le jeudi 17 à 16 €, règle active, un mot personnel, brouillon enregistré. */
async function prepare(edit?: () => void) {
  const view = render(<StudioDemo />);
  scenario('lunch-week-2');
  click('Mettre le prix en premier');
  click('Retenir pour les prochains déjeuners');
  write(messageField(), WORD);
  edit?.();
  await save();
  click('Retour à la vérification');
  click('Retour au message');
  return view;
}

beforeEach(() => localStorage.clear());

describe('le prix change après l’enregistrement', () => {
  it('actualise l’objet composé, le signale, et ne touche pas au brouillon enregistré', async () => {
    await prepare();
    scenario('lunch-price-17');
    expect(subjectField().value).toMatch(/^17\s€ la formule · Blanquette de volaille jeudi midi$/);
    expect(email()).toMatch(/Formule à 17\s€/);
    expect(email()).not.toMatch(/16\s€/);
    expect(allNotes()).toContain('Formule actualisée : 17 € au lieu de 16 €.');
    expect(allNotes()).toContain('Objet actualisé');
    expect(messageField()).toHaveValue(WORD);
    expect(stored().subject).toMatch(/^16\s€/);
    expect(stored().revision).toBe(1);
  });

  it('ne signale plus rien une fois la version actuelle enregistrée', async () => {
    await prepare();
    scenario('lunch-price-17');
    await save();
    click('Retour à la vérification');
    click('Retour au message');
    scenario('lunch-price-17');
    expect(notes()).toEqual([]);
    expect(stored().subject).toMatch(/^17\s€/);
  });

  it('conserve les textes écrits à la main et désigne le seul ancien montant', async () => {
    const subject = 'Jeudi, blanquette à 16 €';
    const word = 'Toujours 16 €, et le café à 2 € !';
    await prepare(() => {
      write(subjectField(), subject);
      write(messageField(), word);
    });
    scenario('lunch-price-17');
    expect(subjectField()).toHaveValue(subject);
    expect(messageField()).toHaveValue(word);
    expect(allNotes()).toContain('Votre objet mentionne 16 €, le tarif confirmé est 17 €.');
    expect(allNotes()).toContain('Votre mot mentionne 16 €, le tarif confirmé est 17 €.');
    expect(allNotes()).not.toContain('2 €,');
    expect(current()).toBeNull();

    // L’enregistrement reste possible et la contradiction reste connue ensuite.
    await save();
    click('Retour à la vérification');
    expect(allNotes()).toContain('mentionne 16 €');
    click('Retour au message');
    scenario('lunch-price-17');
    expect(allNotes()).toContain('Votre objet mentionne 16 €');

    write(subjectField(), 'Jeudi, blanquette à 17 €');
    expect(allNotes()).not.toContain('Votre objet mentionne');
    expect(allNotes()).toContain('Votre mot mentionne');
  });

  it('retire le prix des parties automatiques et garde la règle pour la suite', async () => {
    await prepare();
    scenario('lunch-price-removed');
    expect(subjectField()).toHaveValue('Jeudi midi : blanquette de volaille');
    expect(email()).not.toContain('€');
    expect(allNotes()).toContain('Le prix n’est plus confirmé. 16 € a été retiré');
    expect(screen.getByText(/attend un prix confirmé/)).toBeInTheDocument();
    scenario('lunch-week-1');
    expect(subjectField().value).toMatch(/^14,50\s€ la formule/);
  });

  it('actualise le plat au même prix et fait relire le mot qui cite l’ancien', async () => {
    await prepare();
    scenario('lunch-dish-changed');
    expect(subjectField().value).toMatch(/^16\s€ la formule · Sauté de dinde au citron/);
    expect(allNotes()).toContain(
      'Plat actualisé : Sauté de dinde au citron au lieu de Blanquette de volaille.',
    );
    expect(messageField()).toHaveValue(WORD);
    expect(allNotes()).toContain('Votre mot mentionne « blanquette »');
    expect(allNotes()).not.toContain('Formule actualisée');
  });

  it('ne demande aucun geste quand rien n’a changé', async () => {
    await prepare();
    scenario('lunch-week-2');
    expect(notes()).toEqual([]);
    expect(current()).toBeNull();
    expect(messageField()).toHaveValue(WORD);
    click(/Vérifier la campagne/);
    expect(notes()).toEqual([]);
  });

  it('signale à la vérification ce qui reste à relire', async () => {
    await prepare(() => write(subjectField(), 'Blanquette à 16 €'));
    scenario('lunch-price-17');
    click(/Vérifier la campagne/);
    expect(allNotes()).toContain('au lieu de 16 €');
    expect(allNotes()).toContain('Votre objet mentionne 16 €');
    expect(screen.getByRole('button', { name: 'Enregistrer le brouillon' })).toBeEnabled();
  });

  it('garde l’ordre de l’objet du brouillon quand la règle de maison est oubliée', async () => {
    await prepare();
    click('Oublier la règle');
    scenario('lunch-week-2');
    expect(subjectField().value).toMatch(/^16\s€ la formule/);
    expect(notes()).toEqual([]);
  });

  it('place la reprise avant l’aperçu sur la confirmation', async () => {
    render(<StudioDemo />);
    scenario('lunch-week-2');
    await save();
    const resume = screen.getByRole('button', { name: 'Reprendre le brouillon' });
    const preview = screen.getByTestId('studio-preview-email');
    expect(resume.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('colle la ponctuation au mot à l’affichage sans toucher à la saisie', async () => {
    await prepare();
    scenario('lunch-week-2');
    expect(email()).toContain('À jeudi\u00a0!');
    expect(messageField()).toHaveValue(WORD);
    expect(stored().body).toBe(WORD);
  });
});

describe('brouillon sans provenance', () => {
  const legacy = (subject: string, body: string) =>
    localStorage.setItem(
      draftStorageKey('demo-cantine', '2026-12-17:midi'),
      JSON.stringify({
        houseId: 'demo-cantine',
        houseKey: 'cantine',
        subject,
        body,
        visualId: 'texte',
        operatingDate: '2026-12-17',
      }),
    );
  const oldSubject = '16,00 € la formule : blanquette de volaille, ce jeudi midi';
  const oldBody = 'La formule est à 16,00 €. Nous vous accueillons à partir de 12 h.';

  it('garde son texte et propose la version actuelle, annulable', () => {
    legacy(oldSubject, oldBody);
    render(<StudioDemo />);
    scenario('lunch-price-17');
    expect(subjectField()).toHaveValue(oldSubject);
    expect(messageField()).toHaveValue(oldBody);
    expect(allNotes()).toContain('Votre objet mentionne 16 €');
    expect(allNotes()).toContain('Jeudi midi : blanquette de volaille, formule à 17 €');
    click('Reprendre la version actuelle');
    expect(subjectField().value).toMatch(/^Jeudi midi : blanquette de volaille, formule à 17\s€$/);
    expect(messageField()).toHaveValue('');
    click('Annuler');
    expect(subjectField()).toHaveValue(oldSubject);
    expect(messageField()).toHaveValue(oldBody);
    expect(stored().subject).toBe(oldSubject);
  });

  it('signale aussi un ancien montant quand le prix n’est plus confirmé', () => {
    legacy(oldSubject, oldBody);
    render(<StudioDemo />);
    scenario('lunch-price-removed');
    expect(subjectField()).toHaveValue(oldSubject);
    expect(allNotes()).toContain('Votre objet mentionne 16 €, qui n’est pas confirmé');
    click('Reprendre la version actuelle');
    expect(subjectField()).toHaveValue('Jeudi midi : blanquette de volaille');
    expect(messageField()).toHaveValue('');
  });

  it('ne reprend que le champ contredit', () => {
    legacy(oldSubject, 'Venez avec vos voisins.');
    render(<StudioDemo />);
    scenario('lunch-price-17');
    click('Reprendre la version actuelle');
    expect(subjectField().value).toMatch(/formule à 17\s€$/);
    expect(messageField()).toHaveValue('Venez avec vos voisins.');
  });

  it('ne dit rien quand le texte reste juste', () => {
    legacy(oldSubject, oldBody);
    render(<StudioDemo />);
    scenario('lunch-week-2');
    expect(subjectField()).toHaveValue(oldSubject);
    expect(notes()).toEqual([]);
    expect(current()).toBeNull();
  });
});

describe('brouillon sans provenance retouché', () => {
  const key = () => draftStorageKey('demo-cantine', '2026-12-17:midi');
  const legacy = (subject: string, body: string) =>
    localStorage.setItem(
      key(),
      JSON.stringify({
        houseId: 'demo-cantine',
        houseKey: 'cantine',
        subject,
        body,
        visualId: 'texte',
        operatingDate: '2026-12-17',
      }),
    );
  const subject = '16,00 € la formule : blanquette de volaille, ce jeudi midi';
  const body = 'La formule est à 16 €.';
  const reopen = () => {
    const view = render(<StudioDemo />);
    scenario('lunch-price-17');
    return view;
  };

  it('garde l’alerte après un simple « ! », l’enregistrement et la réouverture', async () => {
    legacy(subject, body);
    const view = reopen();
    write(subjectField(), `${subject} !`);
    write(messageField(), `${body} !`);
    const stillWarned = () => {
      expect(allNotes()).toContain('Votre objet mentionne 16 €, le tarif confirmé est 17 €.');
      expect(allNotes()).toContain('Votre mot mentionne 16 €, le tarif confirmé est 17 €.');
    };
    stillWarned();
    await save();
    expect(stored().subject).toBe(`${subject} !`);
    expect(stored().body).toBe(`${body} !`);
    click('Retour à la vérification');
    stillWarned();
    view.unmount();
    reopen();
    expect(subjectField()).toHaveValue(`${subject} !`);
    expect(messageField()).toHaveValue(`${body} !`);
    stillWarned();
  });

  it('retire l’alerte quand le montant est corrigé, même après réouverture', async () => {
    legacy(subject, body);
    const view = reopen();
    write(subjectField(), 'Jeudi, la blanquette à 17 € !');
    write(messageField(), 'La formule est à 17 €.');
    expect(allNotes()).not.toContain('mentionne');
    await save();
    view.unmount();
    reopen();
    expect(allNotes()).not.toContain('mentionne');
  });

  it('ne signale pas un prix annexe à côté de la formule', async () => {
    const word = 'La formule est à 16 €, le café à 2 €.';
    legacy(subject, word);
    const view = reopen();
    expect(allNotes()).toContain('Votre mot mentionne 16 €');
    expect(allNotes()).not.toContain('2 €');
    write(messageField(), `${word} !`);
    await save();
    view.unmount();
    reopen();
    expect(messageField()).toHaveValue(`${word} !`);
    expect(allNotes()).toContain('Votre mot mentionne 16 €');
    expect(allNotes()).not.toContain('2 €');
  });

  it('ne remplace pas un mot qui ne cite qu’un prix annexe', () => {
    legacy(subject, 'Café à 2 € !');
    reopen();
    expect(allNotes()).not.toContain('Votre mot');
    click('Reprendre la version actuelle');
    expect(messageField()).toHaveValue('Café à 2 € !');
  });

  it('annule la reprise de la version actuelle, même après une retouche', () => {
    legacy(subject, body);
    reopen();
    click('Reprendre la version actuelle');
    write(messageField(), 'À jeudi.');
    click('Annuler');
    expect(subjectField()).toHaveValue(subject);
    expect(messageField()).toHaveValue(body);
    expect(allNotes()).toContain('Votre mot mentionne 16 €');
  });
});

describe('droits de la photo, support par support', () => {
  const choosePhoto = () => click(/Assiette/);
  const thumbnail = () => screen.queryByRole('button', { name: /Assiette/ });

  it('e-mail seulement : l’affiche reste typographique, le choix revient avec l’e-mail', () => {
    render(<StudioDemo />);
    rights('email');
    choosePhoto();
    expect(photos().length).toBeGreaterThan(0);
    click(/^Affiche$/);
    expect(photos()).toHaveLength(0);
    expect(thumbnail()).toBeNull();
    expect(allNotes()).toContain('La photo n’est pas autorisée sur l’affiche.');
    // La vignette « Texte » cochée ne doit pas faire croire que le choix est perdu.
    expect(screen.getByText(/Votre choix « Assiette » est gardé/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Retenir pour les prochaines campagnes' }),
    ).toBeNull();
    click(/^E-mail$/);
    expect(photos().length).toBeGreaterThan(0);
    expect(thumbnail()).toHaveAttribute('aria-pressed', 'true');
    expect(notes()).toEqual([]);
  });

  it('affiche seulement : la relecture montre l’e-mail sans photo et le choix est gardé', async () => {
    render(<StudioDemo />);
    choosePhoto();
    rights('poster');
    expect(photos()).toHaveLength(0);
    expect(allNotes()).toContain('La photo n’est pas autorisée dans l’e-mail.');
    click(/^Affiche$/);
    expect(photos().length).toBeGreaterThan(0);
    click(/Vérifier la campagne/);
    expect(screen.getByTestId('studio-preview-email')).toBeInTheDocument();
    expect(photos()).toHaveLength(0);
    expect(allNotes()).toContain('La photo n’est pas autorisée dans l’e-mail.');
    click('Enregistrer le brouillon');
    await screen.findByText('Brouillon enregistré');
    expect(photos()).toHaveLength(0);
    expect(screen.getByText(/· sans image/, { selector: 'p' })).toBeInTheDocument();
    expect(loadDraft('demo-carmelo')!.visualId).toBe('assiette');
  });

  it.each([
    ['withdrawn', 'L’autorisation de la photo a été retirée.'],
    ['unknown', 'Le droit d’utiliser la photo n’est pas établi.'],
  ])('%s : aucune image sur aucun support, même après des allers-retours', (value, message) => {
    render(<StudioDemo />);
    choosePhoto();
    rights(value);
    for (const mode of [/^Affiche$/, /^E-mail$/, /^Affiche$/, /^E-mail$/]) {
      click(mode);
      expect(photos()).toHaveLength(0);
      expect(thumbnail()).toBeNull();
      expect(allNotes()).toContain(message);
    }
  });

  it('une reprise ne restaure pas une autorisation retirée', async () => {
    render(<StudioDemo />);
    choosePhoto();
    await save();
    rights('withdrawn');
    click('Reprendre le brouillon');
    expect(photos()).toHaveLength(0);
    expect(allNotes()).toContain('retirée');
  });

  it('à froid, aucune image n’est montée avant d’avoir lu les droits', () => {
    expect(renderToString(<StudioDemo />)).not.toContain('studio-asset');
    localStorage.setItem(`${STUDIO_STORAGE_PREFIX}:bench:photo-rights`, 'poster');
    const added: Node[] = [];
    const observer = new MutationObserver((list) =>
      list.forEach((record) => added.push(...record.addedNodes)),
    );
    observer.observe(document.body, { childList: true, subtree: true });
    render(<StudioDemo />);
    const records = observer.takeRecords();
    records.forEach((record) => added.push(...record.addedNodes));
    observer.disconnect();
    const markup = added.map((node) => (node as Element).outerHTML ?? '').join('');
    expect(markup).not.toContain('studio-asset');
    expect(photos()).toHaveLength(0);
  });
});

describe('montants cités', () => {
  it('lit les écritures usuelles sans confondre les nombres', () => {
    expect(mentionedPrices('16 €, 16,00€, 14.5 euros, 116 €, 12 h, 2 couverts')).toEqual([
      1600, 1600, 1450, 11600,
    ]);
  });
});
