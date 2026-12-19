'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '@/types/api';
import type { useApi } from '@/lib/api';
import {
  analyseWebsite,
  fetchHeartbeats,
  needsFallback,
  pickDefaultChoice,
  type FallbackAnswer,
  type Heartbeat,
  type InstallChoice,
  type WebsiteCheckResult,
} from './website-check';

type Api = Pick<ReturnType<typeof useApi>, 'get' | 'post'>;

export function useWebsiteCheck(api: Api, initialUrl: string) {
  const { get, post } = api;
  const [url, setUrl] = useState(initialUrl);
  const [analysis, setAnalysis] = useState<WebsiteCheckResult | null>(null);
  const [busy, setBusy] = useState<'analyse' | 'verify' | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [userChoice, setUserChoice] = useState<InstallChoice | null>(null);
  const [answer, setAnswer] = useState<FallbackAnswer>(null);
  const [heartbeats, setHeartbeats] = useState<Heartbeat[] | null>(null);
  const [heartbeatsError, setHeartbeatsError] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  const siteRequest = useRef(0);

  const loadHeartbeats = useCallback(
    (id: number) => {
      return fetchHeartbeats({ get, post }).then(
        (list) => {
          if (id !== siteRequest.current) return;
          setHeartbeats(list);
          setHeartbeatsError(null);
        },
        (err: unknown) => {
          if (id !== siteRequest.current) return;
          setHeartbeatsError(
            getErrorMessage(err, 'Impossible de charger le statut de l’installation.'),
          );
        },
      );
    },
    [get, post],
  );

  useEffect(() => {
    void loadHeartbeats(siteRequest.current);
  }, [loadHeartbeats]);

  function changeUrl(value: string) {
    if (busy) {
      siteRequest.current++;
      if (heartbeats === null) void loadHeartbeats(siteRequest.current);
    }
    setUrl(value);
    setAnalysis(null);
    setAnalysisError(null);
    setAnswer(null);
    setBusy(null);
    setVerified(false);
  }

  async function run(action: 'analyse' | 'verify') {
    const id = ++siteRequest.current;
    setBusy(action);
    setAnalysisError(null);
    setVerified(false);
    if (url.trim()) {
      try {
        const result = await analyseWebsite(api, url.trim());
        if (id !== siteRequest.current) return;
        setAnalysis(result);
        setHeartbeats(result.heartbeats);
        setHeartbeatsError(null);
        if (action === 'analyse') {
          setUserChoice(null);
          setAnswer(null);
        }
      } catch (err: unknown) {
        if (id !== siteRequest.current) return;
        setAnalysis(null);
        setAnalysisError(getErrorMessage(err, 'Impossible d’analyser votre site.'));
        await loadHeartbeats(id);
      }
    } else {
      await loadHeartbeats(id);
    }
    if (id !== siteRequest.current) return;
    setVerified(action === 'verify');
    setBusy(null);
  }

  const recommended = pickDefaultChoice(analysis, answer);
  // L’API renvoie les signaux de tous les domaines du restaurant.
  const origin = analysis && URL.canParse(analysis.url) ? new URL(analysis.url).origin : null;
  return {
    url,
    setUrl: changeUrl,
    analysis,
    busy,
    analysisError,
    analyse: () => run('analyse'),
    verify: () => run('verify'),
    verified,
    needsFallback: needsFallback(analysis),
    answer,
    setAnswer(value: FallbackAnswer) {
      setAnswer(value);
      setUserChoice(null);
    },
    recommended,
    choice: userChoice ?? recommended,
    setChoice: setUserChoice,
    heartbeats:
      origin && heartbeats ? heartbeats.filter((signal) => signal.origin === origin) : heartbeats,
    heartbeatsError,
  };
}
