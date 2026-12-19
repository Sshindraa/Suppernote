'use client';

import { useEffect, useState } from 'react';
import { useApi } from '@/lib/api';
import type { OnboardingRestaurant, OnboardingState } from './types';

export function useRestaurantProfile() {
  const { get, orgId } = useApi();
  const [profile, setProfile] = useState<OnboardingRestaurant>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    let active = true;
    get<OnboardingState>('restaurant/onboarding')
      .then(({ restaurant }) => {
        if (active) setProfile(restaurant);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [get, orgId, attempt]);

  function retry() {
    setFailed(false);
    setAttempt((n) => n + 1);
  }

  return { profile, setProfile, failed, retry };
}
