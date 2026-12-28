'use client';

import { Calendar } from 'lucide-react';
import { useApi } from '@/lib/api';
import { useOnboarding } from '../onboarding-provider';
import { StepHeader, SubmitButton } from '../ui';
import type { StepProps } from '../types';
import { HoursEditor } from './HoursEditor';

export function HoursStep({ onComplete }: StepProps) {
  const { patch, orgId } = useApi();
  const { state, updateTask, placeImportDraft, setPlaceImportDraft } = useOnboarding();
  const openingHours = placeImportDraft?.openingHours ?? state?.restaurant.openingHours;

  return (
    <HoursEditor
      openingHours={openingHours}
      defaultHours={state?.defaultHours}
      header={
        <StepHeader
          icon={Calendar}
          title="Vos horaires de réservation"
          body="Réglez chaque service une fois : votre choix s’applique automatiquement aux jours ouverts."
        />
      }
      onSubmit={async (hours) => {
        await patch(`restaurants/${orgId}`, { openingHours: hours });
        if (placeImportDraft)
          setPlaceImportDraft({ ...placeImportDraft, openingHours: hours, hoursNeedReview: [] });
        await updateTask('complete', 'hours');
        onComplete('floor');
      }}
      renderSubmit={({ saving, disabled, disabledReason }) => (
        <SubmitButton saving={saving} disabled={disabled} disabledReason={disabledReason}>
          Continuer
        </SubmitButton>
      )}
    />
  );
}
