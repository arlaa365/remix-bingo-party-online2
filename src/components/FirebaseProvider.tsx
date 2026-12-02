import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import {
  auth,
  db,
  ensureSessionAuthPersistence,
  handleFirestoreError,
  OperationType,
} from '../firebase';

export interface FirebaseMatchRecord {
  id: string;
  ownerId: string;
  roomCode: string;
  roundNumber: number;
  playerName: string;
  role: 'host' | 'player' | 'spectator';
  isWinner: boolean;
  patternLabel?: string;
  drawnCount: number;
  wonAtDrawCount?: number;
  createdAtMs: number;
}

export interface SaveMatchRecordInput {
  roomCode: string;
  roundNumber: number;
  playerName: string;
  role: 'host' | 'player' | 'spectator';
  isWinner: boolean;
  patternLabel?: string;
  drawnCount: number;
  wonAtDrawCount?: number;
}

export interface RoundSummaryWinner {
  playerName: string;
  boardNumber: number;
  patternLabel: string;
  winningNumber?: number | null;
  wonAtDrawCount?: number;
}

export interface FirebaseRoomRoundSummary {
  id: string;
  ownerId: string;
  roomCode: string;
  roundNumber: number;
  playerCount: number;
  boardCount: number;
  winners?: RoundSummaryWinner[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface RoomRoundSummaryInput {
  roomCode: string;
  roundNumber: number;
  playerCount: number;
  boardCount: number;
  winners?: RoundSummaryWinner[];
}

interface FirebaseContextValue {
  user: User | null;
  userDisplayName: string | null;
  authReady: boolean;
  profileReady: boolean;
  authLoading: boolean;
  authError: string | null;
  matchRecords: FirebaseMatchRecord[];
  roomRoundSummaries: FirebaseRoomRoundSummary[];
  clearAuthError: () => void;
  signInWithEmail: (
    email: string,
    password: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  signOutUser: () => Promise<void>;
  saveMatchRecord: (input: SaveMatchRecordInput) => Promise<void>;
  syncRoomRoundSummary: (input: RoomRoundSummaryInput) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue>({
  user: null,
  userDisplayName: null,
  authReady: false,
  profileReady: false,
  authLoading: false,
  authError: null,
  matchRecords: [],
  roomRoundSummaries: [],
  clearAuthError: () => {},
  signInWithEmail: async () => ({ ok: false }),
  signOutUser: async () => {},
  saveMatchRecord: async () => {},
  syncRoomRoundSummary: async () => {},
});

const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const ROOM_CODE_PATTERN = /^[A-Z0-9]{4,8}$/;

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return cleaned || 'record';
}

function sanitizeDisplayName(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim().replace(/\s+/g, ' ');
  return (trimmed || 'ผู้เล่น BINGO').slice(0, 80);
}

export function sanitizeRoundSummaryWinners(raw: unknown): RoundSummaryWinner[] {
  if (!Array.isArray(raw)) return [];
  const result: RoundSummaryWinner[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const playerName =
      typeof rec.playerName === 'string'
        ? rec.playerName.trim().replace(/\s+/g, ' ').slice(0, 80)
        : '';
    const patternLabel =
      typeof rec.patternLabel === 'string'
        ? rec.patternLabel.trim().replace(/\s+/g, ' ').slice(0, 200)
        : '';
    if (!playerName || !patternLabel) continue;
    const rawBoard = Number(rec.boardNumber);
    const boardNumber = Number.isFinite(rawBoard)
      ? Math.min(100, Math.max(1, Math.trunc(rawBoard)))
      : 1;
    const entry: RoundSummaryWinner = {
      playerName,
      boardNumber,
      patternLabel,
    };
    if (typeof rec.winningNumber === 'number' && Number.isFinite(rec.winningNumber)) {
      const wn = Math.trunc(rec.winningNumber);
      if (wn >= 1 && wn <= 75) {
        entry.winningNumber = wn;
      }
    }
    if (typeof rec.wonAtDrawCount === 'number' && Number.isFinite(rec.wonAtDrawCount)) {
      entry.wonAtDrawCount = Math.min(75, Math.max(0, Math.trunc(rec.wonAtDrawCount)));
    }
    result.push(entry);
    if (result.length >= 30) break;
  }
  return result;
}

function getSummaryFingerprint(
  playerCount: number,
  boardCount: number,
  winners: ReadonlyArray<RoundSummaryWinner>,
): string {
  const winnersKey = winners
    .map(
      (w) =>
        `${w.playerName}|${w.boardNumber}|${w.patternLabel}|${w.winningNumber ?? ''}|${w.wonAtDrawCount ?? ''}`,
    )
    .join(';');
  return `${playerCount}:${boardCount}:${winnersKey}`;
}

function mapFirebaseAuthError(code: string | undefined): string {
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง';
    case 'auth/invalid-email':
      return 'รูปแบบอีเมลไม่ถูกต้อง';
    case 'auth/user-disabled':
      return 'บัญชีผู้ใช้นี้ถูกปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ';
    case 'auth/too-many-requests':
      return 'มีการพยายามเข้าสู่ระบบหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่';
    case 'auth/operation-not-allowed':
      return 'ยังไม่ได้เปิดใช้งานการเข้าสู่ระบบด้วยอีเมลและรหัสผ่านใน Firebase Console';
    case 'auth/network-request-failed':
      return 'ไม่สามารถเชื่อมต่อเครือข่ายได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต';
    default:
      return 'ไม่สามารถเข้าสู่ระบบได้ กรุณาตรวจสอบอีเมลและรหัสผ่านแล้วลองใหม่';
  }
}

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [matchRecords, setMatchRecords] = useState<FirebaseMatchRecord[]>([]);
  const [roomRoundSummaries, setRoomRoundSummaries] = useState<FirebaseRoomRoundSummary[]>([]);
  const [asyncError, setAsyncError] = useState<Error | null>(null);
  const summarySyncQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const lastSyncedSummaryRef = useRef<Map<string, string>>(new Map());

  if (asyncError) {
    throw asyncError;
  }

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void (async () => {
      try {
        await ensureSessionAuthPersistence();
      } catch (error) {
        console.error('Failed to enforce session persistence:', error);
      }
      if (!active) return;

      unsubscribe = onAuthStateChanged(auth, (nextUser) => {
        setUser(nextUser);
        setAuthReady(true);
        if (!nextUser) {
          setProfileReady(false);
          setMatchRecords([]);
          setRoomRoundSummaries([]);
          lastSyncedSummaryRef.current.clear();
        }
      });
    })();

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!authReady || !user || !ID_PATTERN.test(user.uid)) {
      setProfileReady(false);
      return;
    }

    let cancelled = false;
    const userPath = `users/${user.uid}`;
    const userDocRef = doc(db, 'users', user.uid);

    const syncUserProfile = async () => {
      let currentOp = OperationType.GET;
      try {
        const snap = await getDoc(userDocRef);
        const safeName = sanitizeDisplayName(
          user.displayName || user.email?.split('@')[0],
        );
        const safePhoto =
          typeof user.photoURL === 'string' && user.photoURL.length <= 512
            ? user.photoURL
            : undefined;

        if (!snap.exists()) {
          currentOp = OperationType.CREATE;
          const payload: Record<string, unknown> = {
            uid: user.uid,
            displayName: safeName,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (safePhoto) {
            payload.photoUrl = safePhoto;
          }
          await setDoc(userDocRef, payload);
        } else {
          currentOp = OperationType.UPDATE;
          const updatePayload: Record<string, unknown> = {
            displayName: safeName,
            updatedAt: serverTimestamp(),
          };
          if (safePhoto) {
            updatePayload.photoUrl = safePhoto;
          }
          await updateDoc(userDocRef, updatePayload);
        }
        if (!cancelled) {
          setProfileReady(true);
        }
      } catch (error) {
        if (!cancelled) {
          try {
            handleFirestoreError(error, currentOp, userPath);
          } catch (wrapped) {
            setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        }
      }
    };

    void syncUserProfile();
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  useEffect(() => {
    if (!authReady || !profileReady || !user || !ID_PATTERN.test(user.uid)) {
      return;
    }

    const recordsPath = `users/${user.uid}/matchRecords`;
    const recordsQuery = query(
      collection(db, 'users', user.uid, 'matchRecords'),
      where('ownerId', '==', user.uid),
    );

    const unsubscribe = onSnapshot(
      recordsQuery,
      (snapshot) => {
        const next: FirebaseMatchRecord[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          const ts = data.createdAt as Timestamp | undefined;
          const createdAtMs = ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0;
          next.push({
            id: docSnap.id,
            ownerId: String(data.ownerId ?? user.uid),
            roomCode: String(data.roomCode ?? ''),
            roundNumber: Number(data.roundNumber ?? 1),
            playerName: String(data.playerName ?? ''),
            role:
              data.role === 'host' || data.role === 'spectator' ? data.role : 'player',
            isWinner: Boolean(data.isWinner),
            patternLabel:
              typeof data.patternLabel === 'string' ? data.patternLabel : undefined,
            drawnCount: Number(data.drawnCount ?? 0),
            wonAtDrawCount:
              typeof data.wonAtDrawCount === 'number' ? data.wonAtDrawCount : undefined,
            createdAtMs,
          });
        });
        next.sort((a, b) => b.createdAtMs - a.createdAtMs);
        setMatchRecords(next.slice(0, 15));
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, recordsPath);
        } catch (wrapped) {
          setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      },
    );

    return () => unsubscribe();
  }, [authReady, profileReady, user]);

  useEffect(() => {
    if (!authReady || !profileReady || !user || !ID_PATTERN.test(user.uid)) {
      return;
    }

    const summariesPath = `users/${user.uid}/roomRoundSummaries`;
    const summariesQuery = query(
      collection(db, 'users', user.uid, 'roomRoundSummaries'),
      where('ownerId', '==', user.uid),
    );

    const unsubscribe = onSnapshot(
      summariesQuery,
      (snapshot) => {
        const next: FirebaseRoomRoundSummary[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          const createdTs = data.createdAt as Timestamp | undefined;
          const updatedTs = data.updatedAt as Timestamp | undefined;
          const createdAtMs =
            createdTs && typeof createdTs.toMillis === 'function' ? createdTs.toMillis() : 0;
          const updatedAtMs =
            updatedTs && typeof updatedTs.toMillis === 'function' ? updatedTs.toMillis() : 0;
          const parsedWinners = sanitizeRoundSummaryWinners(data.winners);
          const summaryItem: FirebaseRoomRoundSummary = {
            id: docSnap.id,
            ownerId: String(data.ownerId ?? user.uid),
            roomCode: String(data.roomCode ?? ''),
            roundNumber: Number(data.roundNumber ?? 1),
            playerCount: Number(data.playerCount ?? 0),
            boardCount: Number(data.boardCount ?? 0),
            winners: parsedWinners,
            createdAtMs,
            updatedAtMs,
          };
          next.push(summaryItem);
          lastSyncedSummaryRef.current.set(
            `${user.uid}:${docSnap.id}`,
            getSummaryFingerprint(
              summaryItem.playerCount,
              summaryItem.boardCount,
              parsedWinners,
            ),
          );
        });
        next.sort((a, b) => a.roundNumber - b.roundNumber);
        setRoomRoundSummaries(next);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, summariesPath);
        } catch (wrapped) {
          setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      },
    );

    return () => unsubscribe();
  }, [authReady, profileReady, user]);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const signInWithEmail = useCallback(
    async (
      email: string,
      password: string,
    ): Promise<{ ok: boolean; error?: string }> => {
      if (authLoading) return { ok: false };
      setAuthLoading(true);
      setAuthError(null);
      try {
        await ensureSessionAuthPersistence();
        await signInWithEmailAndPassword(auth, email.trim(), password);
        return { ok: true };
      } catch (error) {
        const code = (error as { code?: string })?.code;
        const message = mapFirebaseAuthError(code);
        setAuthError(message);
        return { ok: false, error: message };
      } finally {
        setAuthLoading(false);
      }
    },
    [authLoading],
  );

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    await signOut(auth);
  }, []);

  const saveMatchRecord = useCallback(
    async (input: SaveMatchRecordInput) => {
      if (!authReady || !profileReady || !user) {
        return;
      }
      if (!ID_PATTERN.test(user.uid)) {
        return;
      }

      const cleanedRoomCode = input.roomCode
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 8);
      if (!ROOM_CODE_PATTERN.test(cleanedRoomCode)) {
        return;
      }

      const safeRound = Math.min(10000, Math.max(1, Math.trunc(input.roundNumber || 1)));
      const recordId = sanitizeId(`${cleanedRoomCode}-r${safeRound}`);
      const safeName = sanitizeDisplayName(input.playerName);
      const safeDrawnCount = Math.min(75, Math.max(0, Math.trunc(input.drawnCount || 0)));
      const safeRole =
        input.role === 'host' || input.role === 'spectator' ? input.role : 'player';
      const recordPath = `users/${user.uid}/matchRecords/${recordId}`;
      const recordRef = doc(db, 'users', user.uid, 'matchRecords', recordId);

      const payload: Record<string, unknown> = {
        id: recordId,
        ownerId: user.uid,
        roomCode: cleanedRoomCode,
        roundNumber: safeRound,
        playerName: safeName,
        role: safeRole,
        isWinner: Boolean(input.isWinner),
        drawnCount: safeDrawnCount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (typeof input.patternLabel === 'string' && input.patternLabel.trim()) {
        payload.patternLabel = input.patternLabel.trim().slice(0, 160);
      }
      if (typeof input.wonAtDrawCount === 'number' && Number.isFinite(input.wonAtDrawCount)) {
        payload.wonAtDrawCount = Math.min(
          75,
          Math.max(0, Math.trunc(input.wonAtDrawCount)),
        );
      }

      let currentOp = OperationType.GET;
      try {
        const existingSnap = await getDoc(recordRef);
        if (!existingSnap.exists()) {
          currentOp = OperationType.CREATE;
          await setDoc(recordRef, payload);
        } else {
          currentOp = OperationType.UPDATE;
          const updatePayload: Record<string, unknown> = {
            playerName: safeName,
            role: safeRole,
            isWinner: Boolean(input.isWinner),
            drawnCount: safeDrawnCount,
            updatedAt: serverTimestamp(),
          };
          if (typeof input.patternLabel === 'string' && input.patternLabel.trim()) {
            updatePayload.patternLabel = input.patternLabel.trim().slice(0, 160);
          }
          if (typeof input.wonAtDrawCount === 'number' && Number.isFinite(input.wonAtDrawCount)) {
            updatePayload.wonAtDrawCount = Math.min(
              75,
              Math.max(0, Math.trunc(input.wonAtDrawCount)),
            );
          }
          await updateDoc(recordRef, updatePayload);
        }
      } catch (error) {
        try {
          handleFirestoreError(error, currentOp, recordPath);
        } catch (wrapped) {
          setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    },
    [authReady, profileReady, user],
  );

  const syncRoomRoundSummary = useCallback(
    async (input: RoomRoundSummaryInput) => {
      if (!authReady || !profileReady || !user || !ID_PATTERN.test(user.uid)) {
        return;
      }

      const cleanedRoomCode = input.roomCode
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 8);
      if (!ROOM_CODE_PATTERN.test(cleanedRoomCode)) {
        return;
      }

      const safeRound = Math.min(10000, Math.max(1, Math.trunc(input.roundNumber || 1)));
      const safePlayerCount = Math.min(500, Math.max(0, Math.trunc(input.playerCount || 0)));
      const safeBoardCount = Math.min(5000, Math.max(0, Math.trunc(input.boardCount || 0)));
      const safeWinners = sanitizeRoundSummaryWinners(input.winners);
      const summaryId = sanitizeId(`${cleanedRoomCode}_r${safeRound}`);
      const cacheKey = `${user.uid}:${summaryId}`;
      const fingerprint = getSummaryFingerprint(
        safePlayerCount,
        safeBoardCount,
        safeWinners,
      );

      if (lastSyncedSummaryRef.current.get(cacheKey) === fingerprint) {
        return;
      }

      const runSync = async () => {
        if (lastSyncedSummaryRef.current.get(cacheKey) === fingerprint) {
          return;
        }
        const summaryPath = `users/${user.uid}/roomRoundSummaries/${summaryId}`;
        const summaryRef = doc(db, 'users', user.uid, 'roomRoundSummaries', summaryId);
        let currentOp = OperationType.GET;
        try {
          const existingSnap = await getDoc(summaryRef);
          if (!existingSnap.exists()) {
            currentOp = OperationType.CREATE;
            const createPayload: Record<string, unknown> = {
              id: summaryId,
              ownerId: user.uid,
              roomCode: cleanedRoomCode,
              roundNumber: safeRound,
              playerCount: safePlayerCount,
              boardCount: safeBoardCount,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            if (safeWinners.length > 0) {
              createPayload.winners = safeWinners;
            }
            await setDoc(summaryRef, createPayload);
          } else {
            currentOp = OperationType.UPDATE;
            const existingData = existingSnap.data();
            const existingWinners = sanitizeRoundSummaryWinners(existingData.winners);
            const nextWinners =
              safeWinners.length > 0 ? safeWinners : existingWinners;
            const existingFingerprint = getSummaryFingerprint(
              Number(existingData.playerCount ?? 0),
              Number(existingData.boardCount ?? 0),
              existingWinners,
            );
            const targetFingerprint = getSummaryFingerprint(
              safePlayerCount,
              safeBoardCount,
              nextWinners,
            );
            if (existingFingerprint === targetFingerprint) {
              lastSyncedSummaryRef.current.set(cacheKey, fingerprint);
              return;
            }
            const updatePayload: Record<string, unknown> = {
              playerCount: safePlayerCount,
              boardCount: safeBoardCount,
              updatedAt: serverTimestamp(),
            };
            if (nextWinners.length > 0) {
              updatePayload.winners = nextWinners;
            }
            await updateDoc(summaryRef, updatePayload);
          }
          lastSyncedSummaryRef.current.set(cacheKey, fingerprint);
        } catch (error) {
          try {
            handleFirestoreError(error, currentOp, summaryPath);
          } catch (wrapped) {
            setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        }
      };

      const prevPromise = summarySyncQueueRef.current.get(cacheKey) ?? Promise.resolve();
      const nextPromise = prevPromise.then(runSync, runSync);
      summarySyncQueueRef.current.set(cacheKey, nextPromise);
      await nextPromise;
    },
    [authReady, profileReady, user],
  );

  const userDisplayName = useMemo(() => {
    if (!user) return null;
    return sanitizeDisplayName(user.displayName || user.email?.split('@')[0] || user.email);
  }, [user]);

  const value = useMemo<FirebaseContextValue>(
    () => ({
      user,
      userDisplayName,
      authReady,
      profileReady,
      authLoading,
      authError,
      matchRecords,
      roomRoundSummaries,
      clearAuthError,
      signInWithEmail,
      signOutUser,
      saveMatchRecord,
      syncRoomRoundSummary,
    }),
    [
      user,
      userDisplayName,
      authReady,
      profileReady,
      authLoading,
      authError,
      matchRecords,
      roomRoundSummaries,
      clearAuthError,
      signInWithEmail,
      signOutUser,
      saveMatchRecord,
      syncRoomRoundSummary,
    ],
  );

  return (
    <FirebaseContext.Provider value={value}>{children}</FirebaseContext.Provider>
  );
}

export function useFirebase(): FirebaseContextValue {
  return useContext(FirebaseContext);
}
