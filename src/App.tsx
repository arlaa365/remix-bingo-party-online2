import { useCallback, useEffect, useRef, useState } from 'react';
import { TopBar } from './components/TopBar';
import { HomeLobby } from './components/HomeLobby';
import { GameRoom, resolveVerifiedPlayerName } from './components/GameRoom';
import { SpectatorScreen } from './components/SpectatorScreen';
import { WinnerModal, type WinnerModalMode } from './components/WinnerModal';
import type {
  ClientGameState,
  ClientWsMessage,
  RoomSettings,
  ServerWsMessage,
  WinnerInfo,
} from './types/bingo';
import {
  playBingoFanfare,
  playDrawSound,
  playErrorSound,
  playMarkSound,
  setSoundMuted,
  unlockSoundFx,
} from './utils/soundFx';
import { useFirebase } from './components/FirebaseProvider';
import { LoginScreen } from './components/LoginScreen';
import {
  RoundRecordsModal,
  convertWinnerInfosToSummary,
} from './components/RoundRecordsModal';
import { getApiUrl, getWebSocketUrl } from './utils/backendUrl';

interface SessionCredentials {
  roomCode: string;
  playerId: string;
  token: string;
}

const SESSION_STORAGE_KEY = 'bingo_party_session_v1';
const HIGHLIGHT_STORAGE_KEY = 'bingo_party_highlight_drawn_v1';

export function loadHighlightDrawnPreference(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const saved = localStorage.getItem(HIGHLIGHT_STORAGE_KEY);
    if (saved === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveHighlightDrawnPreference(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(HIGHLIGHT_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

function loadSavedSession(): SessionCredentials | null {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SessionCredentials;
    if (parsed?.roomCode && parsed?.playerId && parsed?.token) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveSession(creds: SessionCredentials | null): void {
  try {
    if (!creds) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(creds));
    }
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

function getRoomCodeFromUrl(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  const code = params.get('room') ?? '';
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export default function App() {
  const [urlRoomCode] = useState<string>(() => getRoomCodeFromUrl());
  const [credentials, setCredentials] = useState<SessionCredentials | null>(() =>
    loadSavedSession(),
  );
  const [gameState, setGameState] = useState<ClientGameState | null>(null);
  const [loading, setLoading] = useState(false);
  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [muted, setMuted] = useState(false);
  const [highlightDrawn, setHighlightDrawn] = useState<boolean>(() =>
    loadHighlightDrawnPreference(),
  );
  const [showWinnerModal, setShowWinnerModal] = useState(false);
  const [winnerModalMode, setWinnerModalMode] = useState<WinnerModalMode>('auto');
  const [showRoundRecordsModal, setShowRoundRecordsModal] = useState(false);
  const [shakeCell, setShakeCell] = useState<string | null>(null);
  const [rerollingBoardId, setRerollingBoardId] = useState<string | null>(null);
  const [rerollSuccess, setRerollSuccess] = useState<{ boardId: string; message: string } | null>(null);
  const [rerollError, setRerollError] = useState<{ boardId: string; message: string } | null>(null);
  const [restoringSession, setRestoringSession] = useState<boolean>(() =>
    Boolean(loadSavedSession()),
  );
  const [kickedNotice, setKickedNotice] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const gameStateRef = useRef<ClientGameState | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rerollSuccessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rerollErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isRerollingRef = useRef<boolean>(false);
  const lastRoundRef = useRef<number>(0);
  const lastSeenStateRef = useRef<{ roomCode: string; roundNumber: number; drawCount: number } | null>(null);
  const announcedCallsRef = useRef<Set<string>>(new Set());
  const seenWinnerKeysRef = useRef<Set<string>>(new Set());
  const savedMatchKeysRef = useRef<Set<string>>(new Set());
  const pendingClickCellRef = useRef<string | null>(null);
  const {
    user: firebaseUser,
    userDisplayName: firebaseUserName,
    authReady: firebaseAuthReady,
    profileReady: firebaseProfileReady,
    authLoading: firebaseAuthLoading,
    authError: firebaseAuthError,
    matchRecords: firebaseMatchRecords,
    roomRoundSummaries,
    clearAuthError,
    signInWithEmail,
    signOutUser,
    saveMatchRecord,
    syncRoomRoundSummary,
  } = useFirebase();

  const triggerShakeCell = useCallback((cellKey: string) => {
    setShakeCell(cellKey);
    if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
    shakeTimerRef.current = setTimeout(() => {
      setShakeCell(null);
      shakeTimerRef.current = null;
    }, 350);
  }, []);

  useEffect(() => {
    return () => {
      if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
      if (rerollSuccessTimerRef.current) clearTimeout(rerollSuccessTimerRef.current);
      if (rerollErrorTimerRef.current) clearTimeout(rerollErrorTimerRef.current);
      if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    gameStateRef.current = gameState;
  }, [gameState]);

  useEffect(() => {
    if (!gameState || gameState.status !== 'finished' || !firebaseUser || !firebaseProfileReady) {
      return;
    }
    const key = `${firebaseUser.uid}:${gameState.roomCode}:r${gameState.roundNumber}`;
    if (savedMatchKeysRef.current.has(key)) {
      return;
    }
    savedMatchKeysRef.current.add(key);

    const myWin = gameState.winners.find((w) => w.playerId === gameState.me.id);
    const role: 'host' | 'player' | 'spectator' = gameState.me.isHost
      ? 'host'
      : gameState.me.role === 'spectator'
        ? 'spectator'
        : 'player';

    void saveMatchRecord({
      roomCode: gameState.roomCode,
      roundNumber: gameState.roundNumber,
      playerName: gameState.me.name,
      role,
      isWinner: Boolean(myWin),
      patternLabel: myWin?.patternLabel,
      drawnCount: gameState.drawnNumbers.length,
      wonAtDrawCount: myWin?.wonAtDrawCount,
    });
  }, [gameState, firebaseUser, firebaseProfileReady, saveMatchRecord]);

  useEffect(() => {
    if (!gameState || !gameState.me.isHost || !firebaseUser || !firebaseProfileReady) {
      return;
    }
    const competing = gameState.players.filter(
      (p) => !p.isHost && p.role !== 'spectator',
    );
    const playerCount = competing.length;
    const boardCount = competing.reduce((sum, p) => sum + (p.boardCount || 0), 0);
    const hasExistingSummary = roomRoundSummaries.some(
      (s) =>
        s.roomCode === gameState.roomCode &&
        s.roundNumber === gameState.roundNumber,
    );

    if (
      playerCount > 0 ||
      boardCount > 0 ||
      gameState.roundNumber > 1 ||
      gameState.status !== 'waiting' ||
      gameState.winners.length > 0 ||
      hasExistingSummary
    ) {
      void syncRoomRoundSummary({
        roomCode: gameState.roomCode,
        roundNumber: gameState.roundNumber,
        playerCount,
        boardCount,
        winners: convertWinnerInfosToSummary(gameState.winners),
      });
    }
  }, [
    gameState,
    firebaseUser,
    firebaseProfileReady,
    roomRoundSummaries,
    syncRoomRoundSummary,
  ]);

  const seedSeenWinners = useCallback(
    (roomCode: string, roundNumber: number, winners: WinnerInfo[], clearExisting = true) => {
      if (clearExisting) {
        seenWinnerKeysRef.current.clear();
      }
      for (const w of winners) {
        seenWinnerKeysRef.current.add(
          `${roomCode}:${w.roundNumber ?? roundNumber}:${w.boardId}`,
        );
      }
    },
    [],
  );

  const handleLiveWinners = useCallback(
    (
      roomCode: string,
      roundNumber: number,
      allWinners: WinnerInfo[],
      myId: string,
      isHost: boolean,
    ) => {
      if (allWinners.length === 0) return;

      const makeKey = (w: WinnerInfo) =>
        `${roomCode}:${w.roundNumber ?? roundNumber}:${w.boardId}`;

      const unseen = allWinners.filter(
        (w) => !seenWinnerKeysRef.current.has(makeKey(w)),
      );
      if (unseen.length === 0) return;

      const hadAlreadyWonBefore =
        !isHost &&
        allWinners.some(
          (w) => w.playerId === myId && seenWinnerKeysRef.current.has(makeKey(w)),
        );

      for (const w of allWinners) {
        seenWinnerKeysRef.current.add(makeKey(w));
      }

      const iJustWon = !isHost && unseen.some((w) => w.playerId === myId);

      if (isHost) {
        setWinnerModalMode('auto');
        setShowWinnerModal(true);
        playBingoFanfare();
      } else if (iJustWon) {
        setWinnerModalMode('self');
        setShowWinnerModal(true);
        playBingoFanfare();
      } else if (!hadAlreadyWonBefore) {
        setWinnerModalMode('auto');
        setShowWinnerModal(true);
        playBingoFanfare();
      }
    },
    [],
  );

  const showTempActionError = useCallback((msg: string) => {
    setActionError(msg);
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    errorTimerRef.current = setTimeout(() => setActionError(null), 3500);
  }, []);

  useEffect(() => {
    const handleFirstGesture = () => {
      unlockSoundFx();
    };

    window.addEventListener('pointerdown', handleFirstGesture, { once: true, passive: true });
    window.addEventListener('keydown', handleFirstGesture, { once: true, passive: true });

    return () => {
      window.removeEventListener('pointerdown', handleFirstGesture);
      window.removeEventListener('keydown', handleFirstGesture);
    };
  }, []);

  useEffect(() => {
    const handleOffline = () => {
      setWsConnected(false);
    };
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const announceConfirmedDraw = useCallback(
    (roomCode: string, roundNumber: number, drawCount: number, num: number) => {
      const key = `${roomCode}:${roundNumber}:${drawCount}:${num}`;
      if (announcedCallsRef.current.has(key)) return;
      announcedCallsRef.current.add(key);
      playDrawSound();
    },
    [],
  );

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      setSoundMuted(next);
      if (!next) {
        unlockSoundFx();
      }
      return next;
    });
  }, []);

  const handleToggleHighlight = useCallback(() => {
    setHighlightDrawn((prev) => {
      const next = !prev;
      saveHighlightDrawnPreference(next);
      return next;
    });
  }, []);

  const sendWs = useCallback((msg: ClientWsMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    } else {
      showTempActionError('กำลังเชื่อมต่อเซิร์ฟเวอร์ กรุณาลองอีกครั้งสักครู่');
    }
  }, [showTempActionError]);

  // Restore saved session immediately on page refresh via HTTP
  useEffect(() => {
    if (!firebaseAuthReady || !firebaseUser) {
      return;
    }
    if (!credentials || gameState) {
      setRestoringSession(false);
      return;
    }

    let active = true;
    (async () => {
      try {
        const res = await fetch(
          getApiUrl(`/api/rooms/${encodeURIComponent(credentials.roomCode)}/reconnect`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              playerId: credentials.playerId,
              token: credentials.token,
            }),
          },
        );
        if (!active) return;
        if (!res.ok) {
          saveSession(null);
          setCredentials(null);
          return;
        }
        const data = await res.json();
        if (!active || !data?.state) return;
        const restored = data.state as ClientGameState;
        // Pre-seed current draw so page refresh does not re-announce old numbers
        lastSeenStateRef.current = {
          roomCode: restored.roomCode,
          roundNumber: restored.roundNumber,
          drawCount: restored.drawnNumbers.length,
        };
        if (restored.currentNumber !== null && restored.drawnNumbers.length > 0) {
          announcedCallsRef.current.add(
            `${restored.roomCode}:${restored.roundNumber}:${restored.drawnNumbers.length}:${restored.currentNumber}`,
          );
        }
        setGameState(restored);
        lastRoundRef.current = restored.roundNumber;
        seedSeenWinners(restored.roomCode, restored.roundNumber, restored.winners, true);
        setShowWinnerModal(false);
      } catch {
        // Fallback to WebSocket auth if HTTP check fails transiently
      } finally {
        if (active) setRestoringSession(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [credentials, gameState, firebaseAuthReady, firebaseUser]);

  // Connect WebSocket whenever credentials are set and Firebase user is authenticated
  useEffect(() => {
    if (!firebaseAuthReady || !firebaseUser || !credentials) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
      return;
    }

    let cancelled = false;
    let attempt = 0;

    const connect = () => {
      if (cancelled) return;
      const wsUrl = getWebSocketUrl('/ws');
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) {
          ws.close();
          return;
        }
        attempt = 0;
        setWsConnected(true);
        ws.send(
          JSON.stringify({
            type: 'auth',
            roomCode: credentials.roomCode,
            playerId: credentials.playerId,
            token: credentials.token,
          } satisfies ClientWsMessage),
        );
      };

      ws.onmessage = (event) => {
        let msg: ServerWsMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerWsMessage;
        } catch {
          return;
        }

        if (msg.type === 'state_sync') {
          const next = msg.state;
          const prevSeen = lastSeenStateRef.current;

          if (
            !prevSeen ||
            prevSeen.roomCode !== next.roomCode ||
            prevSeen.roundNumber !== next.roundNumber
          ) {
            // New room or new round started: reset draw deduplication and seed initial draw count
            if (prevSeen && prevSeen.roundNumber !== next.roundNumber) {
              announcedCallsRef.current.clear();
            }
            if (next.drawnNumbers.length > 0 && next.currentNumber !== null) {
              if (prevSeen && prevSeen.roundNumber !== next.roundNumber) {
                // Round restarted and already has a newly drawn number
                announceConfirmedDraw(
                  next.roomCode,
                  next.roundNumber,
                  next.drawnNumbers.length,
                  next.currentNumber,
                );
              } else {
                // Initial connection/refresh: do not replay historical draw
                announcedCallsRef.current.add(
                  `${next.roomCode}:${next.roundNumber}:${next.drawnNumbers.length}:${next.currentNumber}`,
                );
              }
            }
            lastSeenStateRef.current = {
              roomCode: next.roomCode,
              roundNumber: next.roundNumber,
              drawCount: next.drawnNumbers.length,
            };
          } else {
            if (next.drawnNumbers.length > prevSeen.drawCount) {
              for (let idx = prevSeen.drawCount; idx < next.drawnNumbers.length; idx += 1) {
                const drawnNum = next.drawnNumbers[idx];
                announceConfirmedDraw(
                  next.roomCode,
                  next.roundNumber,
                  idx + 1,
                  drawnNum,
                );
              }
            }
            prevSeen.drawCount = next.drawnNumbers.length;
          }

          setGameState(next);
          setLobbyError(null);
          setRestoringSession(false);
          if (next.status !== 'waiting' && next.status !== 'finished') {
            setRerollSuccess(null);
          }
          if (next.status === 'waiting') {
            setRerollError(null);
          }

          // Reset or trigger WinnerModal cleanly with deduplication
          const isInitialRoomEntry = !prevSeen || prevSeen.roomCode !== next.roomCode;
          if (next.roundNumber !== lastRoundRef.current || isInitialRoomEntry) {
            lastRoundRef.current = next.roundNumber;
            seedSeenWinners(next.roomCode, next.roundNumber, next.winners, true);
            setShowWinnerModal(false);
          } else if (next.winners.length > 0) {
            handleLiveWinners(
              next.roomCode,
              next.roundNumber,
              next.winners,
              next.me.id,
              next.me.isHost,
            );
          } else {
            seenWinnerKeysRef.current.clear();
            setShowWinnerModal(false);
          }
        } else if (msg.type === 'board_rerolled') {
          setGameState(msg.state);
        } else if (msg.type === 'number_drawn') {
          const round =
            typeof msg.roundNumber === 'number'
              ? msg.roundNumber
              : lastSeenStateRef.current?.roomCode === credentials.roomCode
                ? lastSeenStateRef.current.roundNumber
                : lastRoundRef.current || 1;
          announceConfirmedDraw(credentials.roomCode, round, msg.drawCount, msg.number);
          if (lastSeenStateRef.current?.roomCode === credentials.roomCode) {
            lastSeenStateRef.current.drawCount = Math.max(
              lastSeenStateRef.current.drawCount,
              msg.drawCount,
            );
          }

          // Idempotently apply auto-mark on matching room & round (never toggle, safe for duplicates/out-of-order)
          setGameState((prev) => {
            if (!prev || prev.roomCode !== credentials.roomCode) return prev;
            if (typeof msg.roundNumber === 'number' && prev.roundNumber !== msg.roundNumber) {
              return prev;
            }
            const alreadyDrawn = prev.drawnNumbers.includes(msg.number);
            const nextDrawnNumbers = alreadyDrawn
              ? prev.drawnNumbers
              : [...prev.drawnNumbers, msg.number];
            const nextCurrentNumber =
              msg.drawCount >= prev.drawnNumbers.length ? msg.number : prev.currentNumber;
            const isAutoMark =
              typeof msg.autoMarkEnabled === 'boolean'
                ? msg.autoMarkEnabled
                : prev.settings.autoMarkEnabled !== false;
            const nextSettings =
              typeof msg.autoMarkEnabled === 'boolean' &&
              msg.autoMarkEnabled !== prev.settings.autoMarkEnabled
                ? { ...prev.settings, autoMarkEnabled: msg.autoMarkEnabled }
                : prev.settings;

            if (prev.me.isHost || prev.me.role === 'spectator' || !isAutoMark) {
              return {
                ...prev,
                settings: nextSettings,
                drawnNumbers: nextDrawnNumbers,
                currentNumber: nextCurrentNumber,
              };
            }

            const nextBoards = prev.me.boards.map((boardItem) => {
              if (
                boardItem.roomCode !== prev.roomCode ||
                boardItem.roundNumber !== prev.roundNumber ||
                boardItem.hasPreparedNextBoard
              ) {
                return boardItem;
              }
              const nextMarked = boardItem.marked.map((rowArr, rIdx) =>
                rowArr.map((isCellMarked, cIdx) => {
                  const val = boardItem.board[rIdx]?.[cIdx];
                  if (val === 'FREE' || val === msg.number) {
                    return true;
                  }
                  return isCellMarked;
                }),
              );
              return {
                ...boardItem,
                marked: nextMarked,
              };
            });

            return {
              ...prev,
              settings: nextSettings,
              drawnNumbers: nextDrawnNumbers,
              currentNumber: nextCurrentNumber,
              me: {
                ...prev.me,
                boards: nextBoards,
              },
            };
          });
        } else if (msg.type === 'winner_announced') {
          const currentSnapshot = gameStateRef.current;
          const targetRound =
            typeof msg.roundNumber === 'number'
              ? msg.roundNumber
              : (currentSnapshot?.roundNumber ?? (lastRoundRef.current || 1));

          if (currentSnapshot && currentSnapshot.roomCode === credentials.roomCode) {
            setGameState((prev) => {
              if (!prev || prev.roomCode !== credentials.roomCode) return prev;
              if (typeof msg.roundNumber === 'number' && prev.roundNumber !== msg.roundNumber) {
                return prev;
              }
              return {
                ...prev,
                winners: msg.winners,
              };
            });
          }

          handleLiveWinners(
            credentials.roomCode,
            targetRound,
            msg.winners,
            currentSnapshot?.me.id ?? credentials.playerId,
            Boolean(currentSnapshot?.me.isHost),
          );
        } else if (msg.type === 'ready_countdown_warning') {
          playErrorSound();
          showTempActionError(msg.message);
        } else if (msg.type === 'action_error') {
          if (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'UNAUTHORIZED') {
            saveSession(null);
            setCredentials(null);
            setGameState(null);
            setRestoringSession(false);
            setLobbyError(msg.message);
          } else {
            playErrorSound();
            showTempActionError(msg.message);
            if (pendingClickCellRef.current) {
              triggerShakeCell(pendingClickCellRef.current);
            }
          }
        } else if (msg.type === 'kicked') {
          cancelled = true;
          playErrorSound();
          announcedCallsRef.current.clear();
          seenWinnerKeysRef.current.clear();
          lastSeenStateRef.current = null;
          saveSession(null);
          setCredentials(null);
          setGameState(null);
          setShowWinnerModal(false);
          setShowRoundRecordsModal(false);
          setRestoringSession(false);
          setActionError(null);
          setLobbyError(null);
          setKickedNotice(msg.message || 'คุณถูกผู้ควบคุมนำออกจากห้องแล้ว');
          window.history.replaceState(null, '', window.location.pathname);
        } else if (msg.type === 'room_closed') {
          cancelled = true;
          saveSession(null);
          setCredentials(null);
          setGameState(null);
          setShowRoundRecordsModal(false);
          setRestoringSession(false);
          setLobbyError(msg.message);
        }
      };

      ws.onclose = (event) => {
        setWsConnected(false);
        if (cancelled || event.code === 4003) return;
        const delay = Math.min(1000 * Math.pow(1.5, attempt), 8000);
        attempt += 1;
        reconnectTimerRef.current = setTimeout(connect, delay);
      };
    };

    connect();

    const pingInterval = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'ping' }));
      }
    }, 20000);

    return () => {
      cancelled = true;
      clearInterval(pingInterval);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [credentials, firebaseAuthReady, firebaseUser, showTempActionError, announceConfirmedDraw, seedSeenWinners, handleLiveWinners, triggerShakeCell]);

  // Keep URL query param clean when entering/leaving room (show ?room= only for Host)
  useEffect(() => {
    if (!gameState) return;
    if (gameState.me.isHost && gameState.roomCode) {
      const targetUrl = `${window.location.pathname}?room=${gameState.roomCode}`;
      if (window.location.search !== `?room=${gameState.roomCode}`) {
        window.history.replaceState(null, '', targetUrl);
      }
    } else if (!gameState.me.isHost && window.location.search) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [gameState?.roomCode, gameState?.me.isHost]);

  const handleCreateRoom = async (playerName: string, settings: RoomSettings) => {
    setLobbyError(null);
    setKickedNotice(null);
    setLoading(true);
    try {
      const res = await fetch(getApiUrl('/api/rooms'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerName, settings }),
      });
      const data = await res.json();
      if (!res.ok) {
        playErrorSound();
        setLobbyError(data.message ?? 'ไม่สามารถสร้างห้องได้');
        return;
      }
      const creds: SessionCredentials = {
        roomCode: data.roomCode,
        playerId: data.playerId,
        token: data.token,
      };
      unlockSoundFx();
      announcedCallsRef.current.clear();
      lastSeenStateRef.current = {
        roomCode: data.state.roomCode,
        roundNumber: data.state.roundNumber,
        drawCount: data.state.drawnNumbers.length,
      };
      saveSession(creds);
      setGameState(data.state);
      lastRoundRef.current = data.state.roundNumber;
      seedSeenWinners(data.state.roomCode, data.state.roundNumber, data.state.winners, true);
      setShowWinnerModal(false);
      setCredentials(creds);
    } catch {
      setLobbyError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้');
    } finally {
      setLoading(false);
    }
  };

  const handleJoinRoom = async (
    roomCode: string,
    playerName: string,
    preferSpectator = false,
  ) => {
    setLobbyError(null);
    setKickedNotice(null);
    setLoading(true);
    try {
      const saved = loadSavedSession();
      const matchingToken =
        saved && saved.roomCode === roomCode.trim().toUpperCase()
          ? saved.token
          : undefined;

      const res = await fetch(
        getApiUrl(`/api/rooms/${encodeURIComponent(roomCode.trim())}/join`),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerName,
          token: matchingToken,
          preferSpectator,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        playErrorSound();
        setLobbyError(data.message ?? 'ไม่สามารถเข้าร่วมห้องได้');
        return;
      }
      const creds: SessionCredentials = {
        roomCode: data.roomCode,
        playerId: data.playerId,
        token: data.token,
      };
      unlockSoundFx();
      announcedCallsRef.current.clear();
      if (data.state.drawnNumbers.length > 0 && data.state.currentNumber !== null) {
        announcedCallsRef.current.add(
          `${data.state.roomCode}:${data.state.roundNumber}:${data.state.drawnNumbers.length}:${data.state.currentNumber}`,
        );
      }
      lastSeenStateRef.current = {
        roomCode: data.state.roomCode,
        roundNumber: data.state.roundNumber,
        drawCount: data.state.drawnNumbers.length,
      };
      saveSession(creds);
      setGameState(data.state);
      lastRoundRef.current = data.state.roundNumber;
      seedSeenWinners(data.state.roomCode, data.state.roundNumber, data.state.winners, true);
      setShowWinnerModal(false);
      setCredentials(creds);
    } catch {
      setLobbyError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้');
    } finally {
      setLoading(false);
    }
  };

  const handleRerollBoard = useCallback(
    async (boardId: string) => {
      if (
        !gameState ||
        !credentials ||
        isRerollingRef.current ||
        gameState.me.isHost ||
        gameState.me.role === 'spectator'
      ) {
        return;
      }
      if (gameState.status !== 'waiting' && gameState.status !== 'finished') {
        playErrorSound();
        const msg = 'ไม่สามารถสุ่มตารางใหม่ได้ เนื่องจากเกมเริ่มแล้ว';
        setRerollError({ boardId, message: msg });
        if (rerollErrorTimerRef.current) clearTimeout(rerollErrorTimerRef.current);
        rerollErrorTimerRef.current = setTimeout(() => setRerollError(null), 3500);
        return;
      }
      if (gameState.me.isReady) {
        playErrorSound();
        const msg = 'ยืนยันพร้อมแล้ว ไม่สามารถสุ่มตารางใหม่ได้ กรุณาแจ้งผู้ควบคุมห้อง';
        setRerollError({ boardId, message: msg });
        if (rerollErrorTimerRef.current) clearTimeout(rerollErrorTimerRef.current);
        rerollErrorTimerRef.current = setTimeout(() => setRerollError(null), 3500);
        return;
      }

      isRerollingRef.current = true;
      setRerollingBoardId(boardId);
      setRerollSuccess(null);
      setRerollError(null);
      setActionError(null);

      try {
        const res = await fetch(
          getApiUrl(`/api/rooms/${encodeURIComponent(credentials.roomCode)}/reroll`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              playerId: credentials.playerId,
              token: credentials.token,
              boardId,
            }),
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.state) {
          const errMsg =
            typeof data?.message === 'string' && data.message
              ? data.message
              : 'สุ่มตารางใหม่ไม่สำเร็จ กรุณาลองอีกครั้ง';
          playErrorSound();
          setRerollError({ boardId, message: errMsg });
          if (rerollErrorTimerRef.current) clearTimeout(rerollErrorTimerRef.current);
          rerollErrorTimerRef.current = setTimeout(() => setRerollError(null), 4000);
          return;
        }

        const updatedBoardId =
          typeof data?.rerolledBoardId === 'string' && data.rerolledBoardId
            ? data.rerolledBoardId
            : boardId;
        setGameState(data.state);
        playMarkSound();
        setRerollSuccess({ boardId: updatedBoardId, message: 'ได้ตารางใหม่แล้ว' });
        if (rerollSuccessTimerRef.current) clearTimeout(rerollSuccessTimerRef.current);
        rerollSuccessTimerRef.current = setTimeout(() => setRerollSuccess(null), 2800);
      } catch {
        playErrorSound();
        setRerollError({ boardId, message: 'สุ่มตารางใหม่ไม่สำเร็จ กรุณาลองอีกครั้ง' });
        if (rerollErrorTimerRef.current) clearTimeout(rerollErrorTimerRef.current);
        rerollErrorTimerRef.current = setTimeout(() => setRerollError(null), 4000);
      } finally {
        isRerollingRef.current = false;
        setRerollingBoardId(null);
      }
    },
    [gameState, credentials],
  );

  const handleSetPlayerBoards = useCallback(
    async (
      targetPlayerId: string,
      boardCount: number,
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!gameState || !credentials || !gameState.me.isHost) {
        return { ok: false, error: 'เฉพาะผู้ควบคุมเกมเท่านั้นที่ปรับจำนวนตารางได้' };
      }

      try {
        const res = await fetch(
          getApiUrl(`/api/rooms/${encodeURIComponent(credentials.roomCode)}/player-boards`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              playerId: credentials.playerId,
              token: credentials.token,
              targetPlayerId,
              boardCount,
            }),
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.state) {
          const errMsg =
            typeof data?.message === 'string' && data.message
              ? data.message
              : 'ไม่สามารถปรับจำนวนตารางได้ กรุณาลองอีกครั้ง';
          playErrorSound();
          return { ok: false, error: errMsg };
        }

        setGameState(data.state);
        playMarkSound();
        return { ok: true };
      } catch {
        playErrorSound();
        return { ok: false, error: 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกจำนวนตารางได้' };
      }
    },
    [gameState, credentials],
  );

  const handleSetMemberRole = useCallback(
    async (
      targetPlayerId: string,
      role: 'player' | 'spectator',
    ): Promise<{ ok: boolean; activationMode?: 'immediate' | 'next_round' | 'spectator'; error?: string }> => {
      if (!gameState || !credentials || !gameState.me.isHost) {
        return { ok: false, error: 'เฉพาะผู้ควบคุมเกมเท่านั้นที่เปลี่ยนสถานะสมาชิกได้' };
      }

      try {
        const res = await fetch(
          getApiUrl(`/api/rooms/${encodeURIComponent(credentials.roomCode)}/member-role`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              playerId: credentials.playerId,
              token: credentials.token,
              targetPlayerId,
              role,
            }),
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.state) {
          const errMsg =
            typeof data?.message === 'string' && data.message
              ? data.message
              : 'ไม่สามารถเปลี่ยนสถานะสมาชิกได้ กรุณาลองอีกครั้ง';
          playErrorSound();
          return { ok: false, error: errMsg };
        }

        setGameState(data.state);
        playMarkSound();
        return { ok: true, activationMode: data.activationMode };
      } catch {
        playErrorSound();
        return { ok: false, error: 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อเปลี่ยนสถานะสมาชิกได้' };
      }
    },
    [gameState, credentials],
  );

  const handleKickMember = useCallback(
    async (targetPlayerId: string): Promise<{ ok: boolean; error?: string }> => {
      if (!gameState || !credentials || !gameState.me.isHost) {
        return { ok: false, error: 'เฉพาะผู้ควบคุมเกมเท่านั้นที่นำสมาชิกออกจากห้องได้' };
      }

      try {
        const res = await fetch(
          getApiUrl(`/api/rooms/${encodeURIComponent(credentials.roomCode)}/kick-member`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              playerId: credentials.playerId,
              token: credentials.token,
              targetPlayerId,
            }),
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.state) {
          const errMsg =
            typeof data?.message === 'string' && data.message
              ? data.message
              : 'ไม่สามารถนำสมาชิกออกจากห้องได้ กรุณาลองอีกครั้ง';
          playErrorSound();
          return { ok: false, error: errMsg };
        }

        setGameState(data.state);
        playMarkSound();
        return { ok: true };
      } catch {
        playErrorSound();
        return { ok: false, error: 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อนำสมาชิกออกจากห้องได้' };
      }
    },
    [gameState, credentials],
  );

  const handleReorderMembers = useCallback(
    async (
      orderedPlayerIds: string[],
      movingPlayerId?: string,
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!gameState || !credentials || !gameState.me.isHost) {
        return { ok: false, error: 'เฉพาะผู้ควบคุมเกมเท่านั้นที่จัดลำดับผู้เล่นได้' };
      }

      try {
        const res = await fetch(
          getApiUrl(`/api/rooms/${encodeURIComponent(credentials.roomCode)}/reorder-members`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              playerId: credentials.playerId,
              token: credentials.token,
              orderedPlayerIds,
              movingPlayerId,
            }),
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.state) {
          const errMsg =
            typeof data?.message === 'string' && data.message
              ? data.message
              : 'ไม่สามารถบันทึกลำดับผู้เล่นได้ กรุณาลองอีกครั้ง';
          playErrorSound();
          return { ok: false, error: errMsg };
        }

        setGameState(data.state);
        playMarkSound();
        return { ok: true };
      } catch {
        playErrorSound();
        return { ok: false, error: 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกลำดับผู้เล่นได้' };
      }
    },
    [gameState, credentials],
  );

  const handleSetReady = useCallback(
    async (
      isReady: boolean,
      targetPlayerId?: string,
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!gameState || !credentials) {
        return { ok: false, error: 'กรุณาเข้าร่วมห้องเกมก่อน' };
      }
      if (targetPlayerId && targetPlayerId !== credentials.playerId && !gameState.me.isHost) {
        return { ok: false, error: 'ผู้เล่นสามารถเปลี่ยนสถานะพร้อมได้เฉพาะของตัวเองเท่านั้น' };
      }
      if (!gameState.me.isHost && !isReady) {
        return {
          ok: false,
          error: 'ผู้เล่นไม่สามารถยกเลิกสถานะพร้อมเองได้ กรุณาแจ้งผู้ควบคุมห้อง',
        };
      }
      if (gameState.status !== 'waiting' && gameState.status !== 'finished') {
        const errMsg = 'ไม่สามารถเปลี่ยนสถานะพร้อมได้หลังจากเกมเริ่มแล้ว';
        playErrorSound();
        showTempActionError(errMsg);
        return { ok: false, error: errMsg };
      }

      try {
        const res = await fetch(
          getApiUrl(`/api/rooms/${encodeURIComponent(credentials.roomCode)}/ready`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              playerId: credentials.playerId,
              token: credentials.token,
              isReady,
              targetPlayerId,
            }),
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.state) {
          const errMsg =
            typeof data?.message === 'string' && data.message
              ? data.message
              : 'ไม่สามารถเปลี่ยนสถานะพร้อมได้ กรุณาลองอีกครั้ง';
          playErrorSound();
          showTempActionError(errMsg);
          return { ok: false, error: errMsg };
        }

        setGameState(data.state);
        playMarkSound();
        return { ok: true };
      } catch {
        const errMsg = 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่ออัปเดตสถานะความพร้อมได้';
        playErrorSound();
        showTempActionError(errMsg);
        return { ok: false, error: errMsg };
      }
    },
    [gameState, credentials, showTempActionError],
  );

  const handleLeaveRoom = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'leave_room' }));
    }
    announcedCallsRef.current.clear();
    seenWinnerKeysRef.current.clear();
    lastSeenStateRef.current = null;
    if (rerollSuccessTimerRef.current) clearTimeout(rerollSuccessTimerRef.current);
    if (rerollErrorTimerRef.current) clearTimeout(rerollErrorTimerRef.current);
    if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
    isRerollingRef.current = false;
    setRerollingBoardId(null);
    setRerollSuccess(null);
    setRerollError(null);
    setShakeCell(null);
    saveSession(null);
    setCredentials(null);
    setGameState(null);
    setShowWinnerModal(false);
    setShowRoundRecordsModal(false);
    setActionError(null);
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  const handleSignOut = useCallback(async () => {
    if (credentials || gameState) {
      handleLeaveRoom();
    }
    await signOutUser();
  }, [credentials, gameState, handleLeaveRoom, signOutUser]);

  const handleCellClick = useCallback(
    (boardId: string, row: number, col: number) => {
      if (!gameState || gameState.me.isHost || gameState.me.role === 'spectator') return;
      const targetBoard = gameState.me.boards.find((b) => b.id === boardId);
      if (!targetBoard || targetBoard.hasPreparedNextBoard) return;

      if (gameState.status !== 'playing') {
        playErrorSound();
        showTempActionError(
          gameState.status === 'waiting'
            ? 'กรุณารอเจ้าของห้องกดเริ่มเกมก่อน'
            : gameState.status === 'paused'
              ? 'เกมถูกหยุดชั่วคราวอยู่'
              : 'รอบนี้จบลงแล้ว',
        );
        return;
      }

      const cellValue = targetBoard.board[row]?.[col];
      const currentlyMarked = Boolean(targetBoard.marked[row]?.[col]);
      const isAutoMark = gameState.settings.autoMarkEnabled !== false;
      const cellKey = `${boardId}:${row}-${col}`;
      pendingClickCellRef.current = cellKey;

      // Client-side immediate validation feedback (server also strictly validates)
      if (!currentlyMarked) {
        if (typeof cellValue !== 'number' || !gameState.drawnNumbers.includes(cellValue)) {
          playErrorSound();
          triggerShakeCell(cellKey);
          showTempActionError(`เลข ${cellValue} ยังไม่ถูกสุ่มออก ไม่สามารถเลือกได้`);
          return;
        }
        playMarkSound();
      } else if (isAutoMark) {
        playErrorSound();
        triggerShakeCell(cellKey);
        showTempActionError('ระบบเปิดติ๊กอัตโนมัติอยู่ ไม่สามารถยกเลิกเครื่องหมายได้');
        return;
      } else if (targetBoard.winningCells.length > 0) {
        playErrorSound();
        triggerShakeCell(cellKey);
        showTempActionError('ตารางนี้ชนะ BINGO แล้ว ไม่สามารถแก้ไขเครื่องหมายได้');
        return;
      } else {
        playMarkSound();
      }

      sendWs({ type: 'toggle_mark', boardId, row, col });
    },
    [gameState, sendWs, showTempActionError, triggerShakeCell],
  );

  const handleStartGame = useCallback(() => sendWs({ type: 'start_game' }), [sendWs]);
  const handlePauseGame = useCallback(() => sendWs({ type: 'pause_game' }), [sendWs]);
  const handleResumeGame = useCallback(() => sendWs({ type: 'resume_game' }), [sendWs]);
  const handleDrawNumber = useCallback(() => sendWs({ type: 'draw_number' }), [sendWs]);
  const handleSetAutoDraw = useCallback(
    (payload: { enabled?: boolean; intervalSec?: number }) =>
      sendWs({ type: 'set_auto_draw', ...payload }),
    [sendWs],
  );
  const handleStartReadyCountdown = useCallback(
    async (durationSec?: number): Promise<{ ok: boolean; error?: string }> => {
      if (!gameState || !credentials || !gameState.me.isHost) {
        return { ok: false, error: 'เฉพาะผู้ควบคุมเกมเท่านั้นที่เริ่มนับถอยหลังได้' };
      }

      try {
        const res = await fetch(
          getApiUrl(`/api/rooms/${encodeURIComponent(credentials.roomCode)}/ready-countdown/start`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              playerId: credentials.playerId,
              token: credentials.token,
              durationSec,
            }),
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.state) {
          const errMsg =
            typeof data?.message === 'string' && data.message
              ? data.message
              : 'ไม่สามารถเริ่มนับถอยหลังเตรียมพร้อมได้';
          playErrorSound();
          showTempActionError(errMsg);
          return { ok: false, error: errMsg };
        }

        setGameState(data.state);
        playMarkSound();
        return { ok: true };
      } catch {
        const errMsg = 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อเริ่มนับถอยหลังได้';
        playErrorSound();
        showTempActionError(errMsg);
        return { ok: false, error: errMsg };
      }
    },
    [gameState, credentials, showTempActionError],
  );
  const handleSetReadyCountdownDuration = useCallback(
    async (durationSec: number): Promise<{ ok: boolean; error?: string }> => {
      if (!gameState || !credentials || !gameState.me.isHost) {
        return { ok: false, error: 'เฉพาะผู้ควบคุมเกมเท่านั้นที่ตั้งเวลาเตรียมพร้อมได้' };
      }

      try {
        const res = await fetch(
          getApiUrl(`/api/rooms/${encodeURIComponent(credentials.roomCode)}/ready-countdown/duration`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              playerId: credentials.playerId,
              token: credentials.token,
              durationSec,
            }),
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.state) {
          const errMsg =
            typeof data?.message === 'string' && data.message
              ? data.message
              : 'ไม่สามารถบันทึกเวลาเตรียมพร้อมได้';
          playErrorSound();
          showTempActionError(errMsg);
          return { ok: false, error: errMsg };
        }

        setGameState(data.state);
        return { ok: true };
      } catch {
        const errMsg = 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกเวลาเตรียมพร้อมได้';
        playErrorSound();
        showTempActionError(errMsg);
        return { ok: false, error: errMsg };
      }
    },
    [gameState, credentials, showTempActionError],
  );
  const handleRestartGame = useCallback(() => sendWs({ type: 'restart_game' }), [sendWs]);
  const handleEndGame = useCallback(() => sendWs({ type: 'end_game' }), [sendWs]);
  const handleUpdateSettings = useCallback(
    async (settings: Partial<RoomSettings>): Promise<{ ok: boolean; error?: string }> => {
      if (!gameState || !credentials || !gameState.me.isHost) {
        const msg = 'เฉพาะผู้ควบคุมเกมเท่านั้นที่เปลี่ยนการตั้งค่าห้องได้';
        playErrorSound();
        showTempActionError(msg);
        return { ok: false, error: msg };
      }

      try {
        const res = await fetch(
          getApiUrl(`/api/rooms/${encodeURIComponent(credentials.roomCode)}/settings`),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              playerId: credentials.playerId,
              token: credentials.token,
              settings,
            }),
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.state) {
          const errMsg =
            typeof data?.message === 'string' && data.message
              ? data.message
              : 'ไม่สามารถบันทึกการตั้งค่าได้ กรุณาลองอีกครั้ง';
          playErrorSound();
          showTempActionError(errMsg);
          return { ok: false, error: errMsg };
        }

        setGameState(data.state);
        playMarkSound();
        return { ok: true };
      } catch {
        const errMsg = 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกการตั้งค่าได้';
        playErrorSound();
        showTempActionError(errMsg);
        return { ok: false, error: errMsg };
      }
    },
    [gameState, credentials, showTempActionError],
  );
  const handleOpenWinnerModal = useCallback(() => {
    setWinnerModalMode('history');
    setShowWinnerModal(true);
  }, []);
  const handleCloseWinnerModal = useCallback(() => setShowWinnerModal(false), []);
  const handleOpenRoundRecords = useCallback(() => setShowRoundRecordsModal(true), []);
  const handleCloseRoundRecords = useCallback(() => setShowRoundRecordsModal(false), []);

  const handleScrollToSection = useCallback((id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  const isSpectatorView = Boolean(
    gameState && !gameState.me.isHost && gameState.me.role === 'spectator',
  );

  useEffect(() => {
    if (!isSpectatorView && typeof document !== 'undefined') {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void> | void;
      };
      if (doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
        void doc.exitFullscreen().catch(() => {});
      } else if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
        void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
      }
    }
  }, [isSpectatorView]);

  const winnerModalNode =
    gameState &&
    showWinnerModal &&
    (gameState.winners.length > 0 ||
      (winnerModalMode === 'history' &&
        (gameState.pastRoundWinners?.length ?? 0) > 0)) ? (
      <WinnerModal
        winners={gameState.winners}
        pastRoundWinners={gameState.pastRoundWinners}
        players={gameState.players}
        readyCountdown={gameState.readyCountdown}
        currentRoundNumber={gameState.roundNumber}
        drawnCount={gameState.drawnNumbers.length}
        status={gameState.status}
        isHost={gameState.me.isHost}
        myId={gameState.me.id}
        mode={winnerModalMode}
        onRestartGame={handleRestartGame}
        onClose={handleCloseWinnerModal}
      />
    ) : null;

  if (!firebaseAuthReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F7FB] px-4">
        <p className="text-sm font-semibold text-slate-700">
          กำลังตรวจสอบสถานะการเข้าสู่ระบบ...
        </p>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <LoginScreen
        loading={firebaseAuthLoading}
        error={firebaseAuthError}
        onClearError={clearAuthError}
        onLogin={signInWithEmail}
      />
    );
  }

  if (isSpectatorView && gameState) {
    return (
      <>
        <SpectatorScreen
          gameState={gameState}
          muted={muted}
          wsConnected={wsConnected}
          actionError={actionError}
          onToggleMute={handleToggleMute}
          onOpenWinnerModal={handleOpenWinnerModal}
          onLeaveRoom={handleLeaveRoom}
        />
        {winnerModalNode}
      </>
    );
  }

  const competingPlayers = gameState
    ? gameState.players.filter((p) => !p.isHost && p.role !== 'spectator')
    : [];
  const spectatorMembers = gameState
    ? gameState.players.filter((p) => !p.isHost && p.role === 'spectator')
    : [];
  const totalBoardsCount = competingPlayers.reduce(
    (sum, p) => sum + (p.boardCount || 0),
    0,
  );
  const onlineSpectatorsCount = spectatorMembers.filter((p) => p.connected).length;

  return (
    <>
      <div className="min-h-screen flex flex-col bg-[#F6F7FB] text-slate-900">
        <TopBar
          inRoom={Boolean(gameState)}
          isHost={gameState?.me.isHost}
          isSpectator={Boolean(
            gameState && !gameState.me.isHost && gameState.me.role === 'spectator',
          )}
          roomCode={gameState?.me.isHost ? gameState.roomCode : undefined}
          playerName={
            gameState && !gameState.me.isHost
              ? resolveVerifiedPlayerName(gameState, restoringSession)
              : undefined
          }
          playerCount={
            gameState ? gameState.players.filter((p) => !p.isHost).length : undefined
          }
          competingCount={gameState ? competingPlayers.length : undefined}
          totalBoards={gameState ? totalBoardsCount : undefined}
          onlineSpectatorCount={gameState ? onlineSpectatorsCount : undefined}
          spectatorCount={gameState ? spectatorMembers.length : undefined}
          maxPlayers={gameState?.maxPlayers}
          roundNumber={gameState?.roundNumber}
          status={gameState?.status}
          hasCurrentWinners={Boolean(gameState && gameState.winners.length > 0)}
          hasPastWinners={Boolean(
            gameState && (gameState.pastRoundWinners?.length ?? 0) > 0,
          )}
          onOpenWinnerModal={gameState ? handleOpenWinnerModal : undefined}
          onOpenRoundRecords={
            gameState?.me.isHost ? handleOpenRoundRecords : undefined
          }
          muted={muted}
          onToggleMute={handleToggleMute}
          onLeaveRoom={gameState ? handleLeaveRoom : undefined}
          onScrollToSection={handleScrollToSection}
          firebaseUserName={firebaseUserName}
          firebaseAuthReady={firebaseAuthReady}
          onSignOut={() => void handleSignOut()}
        />

        <div className="flex-1">
          {restoringSession && !gameState ? (
            <div className="mx-auto max-w-md px-4 py-20 text-center">
              <p className="text-sm font-semibold text-slate-600">
                กำลังโหลดข้อมูลห้องเกม...
              </p>
              <p className="mt-1 text-xs font-medium text-slate-500">
                กำลังโหลดชื่อ…
              </p>
            </div>
          ) : !gameState ? (
            <HomeLobby
              initialRoomCode={urlRoomCode}
              initialName={firebaseUserName ?? ''}
              firebaseUserName={firebaseUserName}
              matchRecords={firebaseMatchRecords}
              loading={loading}
              error={lobbyError}
              onClearError={() => setLobbyError(null)}
              onCreateRoom={handleCreateRoom}
              onJoinRoom={handleJoinRoom}
            />
          ) : (
            <GameRoom
              gameState={gameState}
              highlightDrawn={highlightDrawn}
              shakeCell={shakeCell}
              actionError={actionError}
              wsConnected={wsConnected}
              rerollingBoardId={rerollingBoardId}
              rerollSuccess={rerollSuccess}
              rerollError={rerollError}
              onToggleHighlight={handleToggleHighlight}
              onRerollBoard={handleRerollBoard}
              onCellClick={handleCellClick}
              onSetPlayerBoards={handleSetPlayerBoards}
              onSetMemberRole={handleSetMemberRole}
              onKickMember={handleKickMember}
              onReorderMembers={handleReorderMembers}
              onSetReady={handleSetReady}
              onStartReadyCountdown={handleStartReadyCountdown}
              onSetReadyCountdownDuration={handleSetReadyCountdownDuration}
              onStartGame={handleStartGame}
              onPauseGame={handlePauseGame}
              onResumeGame={handleResumeGame}
              onDrawNumber={handleDrawNumber}
              onSetAutoDraw={handleSetAutoDraw}
              onRestartGame={handleRestartGame}
              onEndGame={handleEndGame}
              onUpdateSettings={handleUpdateSettings}
              onOpenRoundRecords={
                gameState.me.isHost ? handleOpenRoundRecords : undefined
              }
            />
          )}
        </div>

        {winnerModalNode}

        {!gameState && kickedNotice && (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="kicked-notice-title"
            data-testid="kicked-notice-modal"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          >
            <div className="animate-pop-in w-full max-w-sm rounded-2xl border border-rose-200 bg-white p-6 shadow-2xl">
              <h2
                id="kicked-notice-title"
                className="font-display text-lg font-extrabold text-slate-900"
              >
                ถูกนำออกจากห้องเกม
              </h2>
              <p className="mt-2 text-sm text-slate-700 leading-relaxed">
                {kickedNotice}
              </p>
              <button
                type="button"
                onClick={() => setKickedNotice(null)}
                className="mt-5 w-full rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                รับทราบ
              </button>
            </div>
          </div>
        )}

        <footer className="border-t border-slate-200/80 bg-white/60 py-5 text-center text-xs text-slate-500">
          BINGO Party Online · ตาราง 5×5 สุ่มเลข 1–75 แบบ Real-time
        </footer>
      </div>

      {gameState?.me.isHost && (
        <RoundRecordsModal
          isOpen={showRoundRecordsModal}
          currentRoomCode={gameState.roomCode}
          currentRoundNumber={gameState.roundNumber}
          livePlayerCount={competingPlayers.length}
          liveBoardCount={totalBoardsCount}
          currentRoundWinners={gameState.winners}
          pastRoundWinners={gameState.pastRoundWinners}
          summaries={roomRoundSummaries}
          onClose={handleCloseRoundRecords}
        />
      )}
    </>
  );
}
