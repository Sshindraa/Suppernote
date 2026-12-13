import type { PrismaClient } from '@prisma/client';
import { LONG_TRANSACTION_OPTIONS } from '../../shared/db/transaction-options';

/** Ne touche ni aux réservations, ni aux messages laissés à l'équipe, ni aux mesures agrégées. */
export async function retainVoiceTranscripts(
  prisma: PrismaClient,
  mode: 'dry-run' | 'apply',
  days: number,
  now = new Date(),
) {
  if (!Number.isInteger(days) || days < 1 || days > 30)
    throw new Error('Invalid transcript retention');
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const result = { mode, cutoff, transcripts: 0, debugTurns: 0, fingerprints: 0 };
  const batchSize = 250;
  let after: string | undefined;
  while (true) {
    // tenant-scoping: global — maintenance RGPD sur tous les restaurants, aucun texte chargé.
    const calls: { id: string }[] = await prisma.call.findMany({
      where: {
        createdAt: { lte: cutoff },
        id: after ? { gt: after } : undefined,
        OR: [
          { transcript: { not: null } },
          { voiceDebugTurns: { some: {} } },
          { voiceTurns: { some: { transcriptFingerprint: { not: null } } } },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batchSize,
    });
    if (!calls.length) break;
    const ids = { in: calls.map(({ id }) => id) };
    const texts = { id: ids, transcript: { not: null } };
    const debug = { callId: ids };
    const hashes = { callId: ids, transcriptFingerprint: { not: null } };
    if (mode === 'apply') {
      const counts = await prisma.$transaction(async (tx) => {
        // tenant-scoping: global — identifiants des appels arrivés à échéance.
        const transcripts = await tx.call.updateMany({ where: texts, data: { transcript: null } });
        // tenant-scoping: global — mêmes appels.
        const debugTurns = await tx.voiceDebugTurn.deleteMany({ where: debug });
        const fingerprints = await tx.voiceTurnTelemetry.updateMany({
          where: hashes,
          data: { transcriptFingerprint: null },
        });
        return { transcripts, debugTurns, fingerprints };
      }, LONG_TRANSACTION_OPTIONS);
      result.transcripts += counts.transcripts.count;
      result.debugTurns += counts.debugTurns.count;
      result.fingerprints += counts.fingerprints.count;
    } else {
      // tenant-scoping: global — comptages uniquement.
      result.transcripts += await prisma.call.count({ where: texts });
      // tenant-scoping: global — comptages uniquement.
      result.debugTurns += await prisma.voiceDebugTurn.count({ where: debug });
      result.fingerprints += await prisma.voiceTurnTelemetry.count({ where: hashes });
    }
    if (calls.length < batchSize) break;
    after = calls.at(-1)?.id;
  }
  return result;
}
