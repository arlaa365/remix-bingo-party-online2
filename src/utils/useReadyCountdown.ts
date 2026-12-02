import { useEffect, useRef, useState } from 'react';
import type { GameStatus, ReadyCountdownState } from '../types/bingo';

export function computeInitialRemainingSec(
  readyCountdown: ReadyCountdownState | undefined,
  status: GameStatus,
): number | null {
  const isPrepStatus = status === 'waiting' || status === 'finished';
  if (
    !isPrepStatus ||
    !readyCountdown ||
    readyCountdown.status !== 'running' ||
    readyCountdown.remainingMs === null
  ) {
    return null;
  }
  return readyCountdown.remainingMs <= 0
    ? 0
    : Math.ceil(readyCountdown.remainingMs / 1000);
}

export function useReadyCountdownSeconds(
  readyCountdown: ReadyCountdownState | undefined,
  status: GameStatus,
): number | null {
  const [remainingSec, setRemainingSec] = useState<number | null>(() =>
    computeInitialRemainingSec(readyCountdown, status),
  );
  const deadlineRef = useRef<number | null>(null);

  const isRunning =
    (status === 'waiting' || status === 'finished') &&
    readyCountdown?.status === 'running' &&
    readyCountdown.remainingMs !== null;

  useEffect(() => {
    if (!isRunning || readyCountdown?.remainingMs === null || readyCountdown?.remainingMs === undefined) {
      deadlineRef.current = null;
      setRemainingSec(null);
      return;
    }

    deadlineRef.current = Date.now() + readyCountdown.remainingMs;

    const update = () => {
      if (deadlineRef.current === null) return;
      const msLeft = deadlineRef.current - Date.now();
      setRemainingSec(msLeft <= 0 ? 0 : Math.ceil(msLeft / 1000));
    };

    update();
    const timer = setInterval(update, 200);
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        update();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [
    isRunning,
    readyCountdown?.id,
    readyCountdown?.endsAt,
    readyCountdown?.remainingMs,
    readyCountdown?.serverNow,
    readyCountdown?.preparationEpoch,
    status,
  ]);

  if (remainingSec !== null) {
    return remainingSec;
  }
  return computeInitialRemainingSec(readyCountdown, status);
}
