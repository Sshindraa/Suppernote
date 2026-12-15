import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallSession } from '../stream/types';

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    call: {
      findUnique: vi.fn(),
    },
    latencyTrace: {
      upsert: vi.fn(),
    },
    voiceCallTelemetry: {
      upsert: vi.fn(),
    },
    voiceTurnTelemetry: {
      upsert: vi.fn(),
    },
  },
}));

vi.mock('../../../shared/db/client', () => ({ db: mockDb }));
vi.mock('../../../shared/logger/pino', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('../../../shared/sentry/client', () => ({ captureException: vi.fn() }));
vi.mock('../stream/debug-log', () => ({ writeDebugLog: vi.fn() }));

import {
  completeVoiceTurnInput,
  markVoiceTurnLlmFirstToken,
  markVoiceTurnAudioSent,
  recordVoiceTurnEvent,
  startVoiceTurn,
} from '../stream/turn-telemetry';
import { persistLatencyTrace } from '../stream/session-persistence';

function makeSession(): CallSession {
  return {
    callControlId: 'cc-persistence',
    callLegId: 'leg-persistence',
    callSessionId: 'cs-persistence',
    restaurantId: 'restaurant-1',
    transcript: '',
    ended: true,
    sttModel: 'deepgram-nova-3',
    currentTurn: null,
    voiceTurnHistory: [],
    voiceCallTelemetry: {},
    conversation: { intent: 'reservation', pendingQuestion: 'time' },
  } as unknown as CallSession;
}

describe('voice session persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.$transaction.mockImplementation((fn) => fn(mockDb));
    mockDb.$queryRaw.mockResolvedValue([{ id: 'call-db-1' }]);
    mockDb.call.findUnique.mockResolvedValue({
      id: 'call-db-1',
      sttProvider: 'deepgram-nova-3',
      llmProvider: 'cerebras',
      ttsProvider: 'cartesia-sonic',
      intent: 'RESERVATION',
      outcome: null,
      reservation: null,
    });
  });

  it('ne réinscrit pas une empreinte si la suppression a remporté le verrou', async () => {
    const session = makeSession();
    startVoiceTurn(session, 'texte fictif');
    mockDb.$queryRaw.mockResolvedValueOnce([]);
    await persistLatencyTrace(session);
    expect(mockDb.$queryRaw).toHaveBeenCalled();
    expect(mockDb.voiceTurnTelemetry.upsert).not.toHaveBeenCalled();
  });

  it('persiste chaque tour et garde le premier jalon LLM dans le bilan', async () => {
    vi.useFakeTimers();
    try {
      const session = makeSession();
      startVoiceTurn(session, 'Quels horaires ?');
      recordVoiceTurnEvent(session, 'llm_started');
      vi.advanceTimersByTime(125);
      markVoiceTurnLlmFirstToken(session);
      recordVoiceTurnEvent(session, 'tts_synthesis_started', { source: 'http_stream' });
      vi.advanceTimersByTime(25);
      markVoiceTurnAudioSent(session);
      recordVoiceTurnEvent(session, 'tts_completed', { durationMs: 90 });

      vi.advanceTimersByTime(20);
      startVoiceTurn(session, 'Merci');
      recordVoiceTurnEvent(session, 'tts_synthesis_started', { source: 'http_stream' });
      recordVoiceTurnEvent(session, 'tts_completed', { durationMs: 30 });

      await persistLatencyTrace(session);
      await persistLatencyTrace(session);

      expect(mockDb.voiceTurnTelemetry.upsert).toHaveBeenCalledTimes(2);
      const firstTurn = mockDb.voiceTurnTelemetry.upsert.mock.calls[0][0].create;
      const secondTurn = mockDb.voiceTurnTelemetry.upsert.mock.calls[1][0].create;
      expect(firstTurn).toMatchObject({
        path: 'llm',
        sequence: 1,
        llmFirstTokenMs: 125,
        llmProvider: 'cerebras',
        llmModel: expect.any(String),
      });
      expect(secondTurn).toMatchObject({ path: 'deterministic', sequence: 2 });
      expect(secondTurn.llmFirstTokenMs).toBeNull();
      expect(secondTurn.llmProvider).toBeNull();
      expect(secondTurn.llmModel).toBeNull();

      expect(mockDb.voiceCallTelemetry.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({
            callId: 'call-db-1',
            firstLlmFirstTokenMs: 125,
            firstTtsFirstAudioMs: 150,
            llmProvider: 'cerebras',
            llmModel: expect.any(String),
            llmTurnCount: 1,
            deterministicTurnCount: 1,
            reservationIntentAbandoned: true,
          }),
        }),
      );
      expect(mockDb.latencyTrace.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({ llmFirstToken: 125 }),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('persists end-of-speech, hold duration and whether first audio was a filler', async () => {
    vi.useFakeTimers();
    try {
      const session = makeSession();
      startVoiceTurn(session, 'Tour de test');
      const startedAt = Date.now();
      vi.advanceTimersByTime(350);
      completeVoiceTurnInput(session, 'Tour de test', [], {
        speechEndAt: startedAt + 100,
        sttFinalAt: startedAt + 300,
        turnDispatchedAt: startedAt + 350,
      });
      vi.advanceTimersByTime(150);
      markVoiceTurnAudioSent(session, { ttsPath: 'filler', isFiller: true });

      await persistLatencyTrace(session);

      const persisted = mockDb.voiceTurnTelemetry.upsert.mock.calls[0][0].create;
      expect(persisted).toMatchObject({
        endOfSpeechToSttFinalMs: 200,
        holdMs: 50,
        endOfSpeechToFirstAudioMs: 400,
        firstAudioIsFiller: true,
        speechEndAt: new Date(startedAt + 100),
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
