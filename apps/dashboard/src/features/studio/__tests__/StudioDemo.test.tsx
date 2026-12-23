import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StudioDemo from '../StudioDemo';

function chooseScenario(id: string) {
  fireEvent.change(screen.getByLabelText('Scénario de démonstration'), {
    target: { value: id },
  });
}

describe('Suppernote Studio — parcours intégré et cas N, O, P, Q, R, S, U, V, Y, Z', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('scénario de référence : décision calculée, faits explicables, édition en direct', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('aucun appel réseau autorisé')));
    vi.stubGlobal('fetch', fetchSpy);
    render(<StudioDemo />);
    expect(screen.getByRole('heading', { name: 'Nouvelle campagne' })).toBeInTheDocument();
    expect(screen.getByTestId('computed-decision')).toHaveTextContent('PREPARER');
    const preview = screen.getByTestId('studio-preview-email');
    expect(preview).toHaveTextContent('Carmelo');
    expect(preview).toHaveTextContent('Jeudi, la truffe blanche à la carte');
    expect(preview).toHaveTextContent('Tagliolini à la truffe blanche');
    expect(screen.getByText(/Couverts confirmés au relevé · 24/)).toBeInTheDocument();
    expect(screen.getByText(/Comparables \(8\) · 30 – 46/)).toBeInTheDocument();
    expect(screen.getByText(/Écart avec la médiane historique · 14/)).toBeInTheDocument();
    expect(
      screen.getByText(/Écart historique, jamais un nombre de places disponibles/),
    ).toBeInTheDocument();

    const subject = screen.getByLabelText('Objet de l’e-mail');
    fireEvent.change(subject, { target: { value: 'Une soirée autour de la truffe' } });
    expect(screen.getByTestId('preview-subject')).toHaveTextContent(
      'Une soirée autour de la truffe',
    );

    const body = screen.getByLabelText('Votre message');
    fireEvent.change(body, {
      target: { value: 'Bonjour,\nJeudi soir, la truffe blanche est à la carte.' },
    });
    expect(preview).toHaveTextContent('Jeudi soir, la truffe blanche est à la carte.');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('N — changer de visuel conserve exactement le texte corrigé', () => {
    render(<StudioDemo />);
    const body = screen.getByLabelText('Votre message');
    fireEvent.change(body, { target: { value: 'Texte corrigé à la main, à conserver.' } });
    fireEvent.click(screen.getByRole('button', { name: /Gravure/ }));
    expect(body).toHaveValue('Texte corrigé à la main, à conserver.');
    expect(screen.getByTestId('studio-preview-email')).toHaveTextContent(
      'Texte corrigé à la main, à conserver.',
    );
    expect(screen.getByText('Illustration de démonstration.')).toBeInTheDocument();
  });

  it('O — texte très long : avertissement visible, texte intégral dans l’aperçu', () => {
    render(<StudioDemo />);
    const longLine = `Début ${'x'.repeat(200)} fin`;
    fireEvent.change(screen.getByLabelText('Votre message'), { target: { value: longLine } });
    expect(screen.getByText(/Certaines lignes sont très longues/)).toBeInTheDocument();
    expect(screen.getByTestId('studio-preview-email').textContent).toContain(longLine);
  });

  it('V — sauvegarde : échec conserve le travail, nouvelle tentative puis reprise après rechargement', async () => {
    const { unmount } = render(<StudioDemo />);
    fireEvent.click(screen.getByLabelText('Échec de l’enregistrement'));
    fireEvent.change(screen.getByLabelText('Votre message'), {
      target: { value: 'Message conservé malgré la panne.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Vérifier la campagne/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le brouillon' }));
    expect(
      await screen.findByText(/L’enregistrement n’a pas abouti\. Votre travail est conservé\./),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Message conservé malgré la panne.').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByLabelText('Échec de l’enregistrement'));
    fireEvent.click(screen.getByRole('button', { name: /Réessayer l’enregistrement/ }));
    expect(await screen.findByText('Brouillon enregistré')).toBeInTheDocument();
    expect(screen.getAllByText('Aucun message n’a été envoyé.').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Reprendre le brouillon' }));
    expect(screen.getByLabelText('Votre message')).toHaveValue('Message conservé malgré la panne.');
    unmount();

    render(<StudioDemo />);
    expect(
      screen.getByText(/Brouillon local repris\. Aucun message n’a été envoyé\./),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Votre message')).toHaveValue('Message conservé malgré la panne.');
  });

  it('J — service complet pendant la relecture : RETIRER, texte conservé, nouvelle date explicite', () => {
    render(<StudioDemo />);
    fireEvent.click(screen.getByRole('button', { name: /Vérifier la campagne/ }));
    expect(screen.getByRole('heading', { name: 'Vérifiez votre campagne' })).toBeInTheDocument();
    chooseScenario('service-full');
    expect(
      screen.getByText(
        /Ce service est complet\. Votre texte est conservé ; choisissez une autre date/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enregistrer le brouillon' })).toBeNull();
    expect(screen.getByTestId('studio-preview-email')).toHaveTextContent(
      'Jeudi 10 décembre, nous servons nos tagliolini',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Revoir la date' }));
    expect(screen.getByRole('heading', { name: 'Que souhaitez-vous faire ?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Message/ }));
    expect(screen.getByTestId('studio-preview-email')).toHaveTextContent(
      'Jeudi 10 décembre, nous servons nos tagliolini à la truffe blanche au dîner. Nous vous accueillons à partir de 19 h.',
    );
  });

  it('H — question sur le plat : une question, réponse explicite, la décision se recalcule', () => {
    render(<StudioDemo />);
    chooseScenario('offer-unconfirmed');
    expect(
      screen.getByText('Les tagliolini à la truffe blanche seront-ils à la carte ce jeudi soir ?'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('computed-decision')).toHaveTextContent('QUESTION');
    fireEvent.click(screen.getByRole('button', { name: 'Oui, pour ce service' }));
    expect(screen.getByTestId('computed-decision')).toHaveTextContent('PREPARER');
    expect(screen.getByRole('button', { name: /Vérifier la campagne/ })).toBeEnabled();
  });

  it('P — consultation seule sans écriture et isolation d’un autre établissement', () => {
    render(<StudioDemo />);
    chooseScenario('read-only');
    expect(screen.getByText(/Consultation uniquement : votre rôle/)).toBeInTheDocument();
    expect(screen.getByLabelText('Votre message')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Vérifier la campagne/ })).toBeNull();

    chooseScenario('other-scope');
    expect(
      screen.getByText(/Cet établissement ne fait pas partie de votre périmètre/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Tagliolini/)).toBeNull();
    expect(screen.queryByTestId('studio-preview-email')).toBeNull();
  });

  it('S — refus de ce jeudi : plus de proposition pour cette occurrence', () => {
    render(<StudioDemo />);
    chooseScenario('dismissed');
    expect(screen.getByTestId('computed-decision')).toHaveTextContent('SILENCE');
    expect(screen.getByText(/Ce jeudi a déjà été écarté/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Vérifier la campagne/ })).toBeNull();
  });

  it('U — SMS : aperçu texte, aucun sélecteur de visuel ni d’affiche', () => {
    render(<StudioDemo />);
    chooseScenario('sms');
    expect(screen.getByTestId('studio-preview-text')).toHaveTextContent('Carmelo');
    expect(screen.getByText(/Message texte uniquement — aucun visuel/)).toBeInTheDocument();
    expect(screen.queryByText('Visuel de l’invitation')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Affiche$/ })).toBeNull();
  });

  it('préférences : retenue pour Carmelo, isolée de la Cantine, retirable', () => {
    render(<StudioDemo />);
    fireEvent.click(screen.getByRole('button', { name: /Gravure/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Retenir pour les prochaines campagnes' }));
    expect(screen.getByText('Préférence de la maison appliquée : Gravure')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Maison fictive'), { target: { value: 'cantine' } });
    expect(screen.getByLabelText('Votre message')).toHaveValue(
      'À midi, la soupe du jour est prête au comptoir. Nous vous accueillons à partir de 12 h.',
    );
    expect(screen.getByTestId('studio-preview-email')).toHaveTextContent('La Cantine du Coin');
    expect(screen.queryByText(/Préférence de la maison appliquée : Gravure/)).toBeNull();

    fireEvent.change(screen.getByLabelText('Maison fictive'), { target: { value: 'carmelo' } });
    expect(screen.getByText('Préférence de la maison appliquée : Gravure')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retirer la préférence' }));
    expect(screen.getByText('Choix appliqué à cette campagne uniquement.')).toBeInTheDocument();
  });

  it('date modifiée : revalidation requise avant de vérifier', () => {
    render(<StudioDemo />);
    fireEvent.click(screen.getByRole('button', { name: /Objectif/ }));
    fireEvent.change(screen.getByLabelText('Date du service'), { target: { value: '2026-12-17' } });
    expect(screen.getByText(/La date a changé/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Message/ }));
    expect(screen.getByTestId('computed-decision')).toHaveTextContent('SILENCE');
    fireEvent.click(screen.getByRole('button', { name: 'Créer une invitation manuelle' }));
    expect(screen.getByTestId('computed-decision')).toHaveTextContent('QUESTION');
    fireEvent.click(screen.getByRole('button', { name: 'Oui, pour ce service' }));
    expect(screen.getByTestId('computed-decision')).toHaveTextContent('PREPARER');
    expect(screen.getByRole('button', { name: /Vérifier la campagne/ })).toBeEnabled();
  });

  it('états simulés de création : attente, échec, incertain, résultat tardif — aucun nom technique', () => {
    render(<StudioDemo />);
    const simulated = screen.getByLabelText('Simulation de création');
    fireEvent.change(simulated, { target: { value: 'preparing' } });
    expect(
      screen.getByText('Votre visuel est en préparation. Vous pouvez continuer à écrire.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Votre message')).toBeEnabled();

    fireEvent.change(simulated, { target: { value: 'failed' } });
    expect(
      screen.getByText('Le nouveau visuel est indisponible. Votre brouillon est conservé.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Référence d’assistance : assist-/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/provider|higgsfield|http/i);

    fireEvent.change(simulated, { target: { value: 'uncertain' } });
    expect(screen.getByText('Nous vérifions si votre visuel est prêt.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Garder le visuel actuel' })).toBeNull();

    fireEvent.change(simulated, { target: { value: 'late_old' } });
    expect(
      screen.getByText(/Un résultat tardif d’une ancienne version est arrivé : il a été ignoré/),
    ).toBeInTheDocument();
  });

  it('M — droits visuels expirés : repli texte choisi, visuels indisponibles', () => {
    render(<StudioDemo />);
    chooseScenario('visual-rights');
    expect(screen.getByTestId('computed-decision')).toHaveTextContent('PREPARER');
    expect(screen.getByText(/Certains visuels ne sont plus utilisables/)).toBeInTheDocument();
    expect(screen.queryByText('Visuel de l’invitation')).toBeNull();
    expect(document.querySelectorAll('img, svg[role="img"]')).toHaveLength(0);
    expect(screen.getByText(/Invitation sans image\./)).toBeInTheDocument();
  });

  it('AA — autorisation de traitement absente : message explicite, aucun fournisseur', () => {
    render(<StudioDemo />);
    chooseScenario('generation-without-consent');
    expect(screen.getByText('Autorisation de traitement absente.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/higgsfield|provider|http/i);
  });

  it('Z — aperçu d’affiche : identité de la maison, mentions, aucun bouton d’export factice', () => {
    render(<StudioDemo />);
    fireEvent.click(screen.getByRole('button', { name: /^Affiche$/ }));
    const poster = screen.getByTestId('studio-preview-poster');
    expect(poster).toHaveTextContent('Carmelo');
    expect(poster).toHaveTextContent('Tagliolini à la truffe blanche');
    expect(poster).toHaveTextContent('Jeudi 10 décembre');
    expect(screen.getByText(/Aucun export n’est disponible dans ce lot/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /exporter|télécharger|envoyer/i })).toBeNull();
    expect(poster.textContent).not.toContain('Suppernote');
  });
});
