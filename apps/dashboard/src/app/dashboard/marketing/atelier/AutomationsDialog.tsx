'use client';

/** Les réglages des messages automatiques, ouverts depuis l'en-tête : rien d'eux sur la page. */
import { useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Automations } from '../Automations';

export function AutomationsDialog({
  open,
  readOnly,
  onClose,
}: {
  open: boolean;
  readOnly: boolean;
  onClose: () => void;
}) {
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState(false);
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) return;
          if (dirty) setLeaving(true);
          else onClose();
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Messages automatiques</DialogTitle>
            <DialogDescription>
              {readOnly
                ? 'Accès en lecture seule.'
                : 'Les messages envoyés seuls à vos clients, et leurs réglages.'}
            </DialogDescription>
          </DialogHeader>
          <Automations readOnly={readOnly} onDirtyChange={setDirty} />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={leaving}
        title="Fermer sans enregistrer ?"
        description="Vos modifications seront perdues."
        confirmLabel="Fermer"
        cancelLabel="Continuer"
        onCancel={() => setLeaving(false)}
        onConfirm={() => {
          setLeaving(false);
          setDirty(false);
          onClose();
        }}
      />
    </>
  );
}
