/** Le worker d'envoi dans son propre processus, comme `suppernote-workers` en production. */
import { RESEND_SLOT_SCRIPT } from '../../../apps/api/src/shared/email/rate-limit';
import { redisCache } from '../../../apps/api/src/shared/redis/client';
import '../../../apps/api/src/modules/marketing/marketing-campaign.worker';

// Sans l'espacement de 150 ms entre deux e-mails, on mesure notre traitement seul.
if (process.env.CHARGE_SANS_DEBIT) {
  const evaluer = redisCache.eval.bind(redisCache);
  redisCache.eval = ((script: string, ...reste: [number, ...string[]]) =>
    script === RESEND_SLOT_SCRIPT
      ? Promise.resolve(0)
      : evaluer(script, ...reste)) as typeof redisCache.eval;
}

process.send?.('pret');
