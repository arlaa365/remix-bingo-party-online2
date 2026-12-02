import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  DEFAULT_AUTO_DRAW_SEC,
  DEFAULT_MAX_BOARDS_PER_PLAYER,
  DEFAULT_MAX_PLAYERS,
  DEFAULT_READY_COOLDOWN_SEC,
  MAX_AUTO_DRAW_SEC,
  MAX_READY_COOLDOWN_SEC,
  MIN_AUTO_DRAW_SEC,
  MIN_BOARDS_PER_PLAYER,
  MIN_READY_COOLDOWN_SEC,
  clampAutoDrawInterval,
  type BingoCellValue,
  type ClientGameState,
  type ClientPlayerBoard,
  type GameStatus,
  type MemberRole,
  type PastRoundWinnerSummary,
  type PublicPlayer,
  type PublicPlayerBoardSummary,
  type ReadyCountdownState,
  type ReadyCountdownStatus,
  type RoomSettings,
  type WinPatternType,
  type WinnerInfo,
} from '../src/types/bingo.ts';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
const SNAPSHOT_PATH = '/tmp/bingo-party-rooms.json';
const ROOM_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours idle cleanup
const MAX_ROUND_HISTORY = 10;

export function getMaxPlayers(): number {
  const raw = Number(process.env.MAX_PLAYERS);
  if (Number.isInteger(raw) && raw >= 40 && raw <= 200) {
    return raw;
  }
  return DEFAULT_MAX_PLAYERS;
}

export const MAX_PLAYERS = getMaxPlayers();

export function getMaxBoardsPerPlayer(): number {
  const raw = Number(process.env.MAX_BOARDS_PER_PLAYER);
  if (Number.isInteger(raw) && raw >= MIN_BOARDS_PER_PLAYER && raw <= 50) {
    return raw;
  }
  return DEFAULT_MAX_BOARDS_PER_PLAYER;
}

export const MAX_BOARDS_PER_PLAYER = getMaxBoardsPerPlayer();

export interface PlayerBoard {
  id: string;
  boardNumber: number;
  roomCode: string;
  playerId: string;
  roundNumber: number;
  board: BingoCellValue[][];
  marked: boolean[][];
  winningCells: Array<[number, number]>;
  hasPreparedNextBoard?: boolean;
  oneAwayCleared?: boolean;
}

export interface FinishedBoardSnapshot {
  id: string;
  boardNumber: number;
  markedCount: number;
  hasBingo: boolean;
  boardSignature: string;
}

export interface FinishedPlayerSnapshot {
  boardCount: number;
  markedCount: number;
  hasBingo: boolean;
  boardSignature: string;
  boards: FinishedBoardSnapshot[];
}

export interface FinishedRoundSnapshot {
  roundNumber: number;
  drawnNumbers: number[];
  currentNumber: number | null;
  winners: WinnerInfo[];
  players: Record<string, FinishedPlayerSnapshot>;
}

export interface ServerPlayer {
  id: string;
  token: string;
  name: string;
  role: MemberRole;
  isReady: boolean;
  boards: PlayerBoard[];
  connected: boolean;
  joinedAt: number;
}

export interface ServerReadyCountdown {
  id: string | null;
  status: ReadyCountdownStatus;
  defaultDurationSec: number;
  activeDurationSec: number | null;
  roundNumber: number;
  preparationEpoch: number;
  startedAt: number | null;
  endsAt: number | null;
  expiredAt: number | null;
  invalidBoardPlayerNames: string[];
}

export interface ServerRoom {
  code: string;
  hostId: string;
  status: GameStatus;
  settings: RoomSettings;
  drawnNumbers: number[];
  currentNumber: number | null;
  winners: WinnerInfo[];
  finishedRoundSnapshot?: FinishedRoundSnapshot | null;
  roundHistory?: FinishedRoundSnapshot[];
  players: Map<string, ServerPlayer>;
  memberOrder: string[];
  roundNumber: number;
  preparationEpoch: number;
  readyCountdown: ServerReadyCountdown;
  autoDrawEnabled: boolean;
  autoDrawIntervalSec: number;
  autoDrawNextAt: number | null;
  createdAt: number;
  updatedAt: number;
}

interface LegacySerializedPlayer {
  id: string;
  token: string;
  name: string;
  role?: MemberRole;
  isReady?: boolean;
  boards?: Partial<PlayerBoard>[];
  board?: BingoCellValue[][] | null;
  marked?: boolean[][] | null;
  winningCells?: Array<[number, number]>;
  hasPreparedNextBoard?: boolean;
  oneAwayCleared?: boolean;
  connected?: boolean;
  joinedAt: number;
}

interface LegacySerializedWinner extends Omit<WinnerInfo, 'boardId' | 'boardNumber'> {
  boardId?: string;
  boardNumber?: number;
}

interface LegacySerializedPlayerSnapshot {
  boardCount?: number;
  markedCount: number;
  hasBingo: boolean;
  boardSignature: string;
  boards?: FinishedBoardSnapshot[];
}

interface SerializedFinishedRoundSnapshot {
  roundNumber: number;
  drawnNumbers: number[];
  currentNumber: number | null;
  winners: LegacySerializedWinner[];
  players: Record<string, LegacySerializedPlayerSnapshot>;
}

interface SerializedRoom {
  code: string;
  hostId: string;
  status: GameStatus;
  settings: RoomSettings;
  drawnNumbers: number[];
  currentNumber: number | null;
  winners: LegacySerializedWinner[];
  finishedRoundSnapshot?: SerializedFinishedRoundSnapshot | null;
  roundHistory?: SerializedFinishedRoundSnapshot[];
  players: LegacySerializedPlayer[];
  memberOrder?: string[];
  roundNumber: number;
  preparationEpoch?: number;
  readyCountdown?: Partial<ServerReadyCountdown>;
  autoDrawEnabled?: boolean;
  autoDrawIntervalSec?: number;
  createdAt: number;
  updatedAt: number;
}

export class EngineError extends Error {
  code: string;
  constructor(message: string, code = 'INVALID_ACTION') {
    super(message);
    this.code = code;
  }
}

export function sanitizePlayerName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 24);
  return cleaned;
}

export function normalizeNameForComparison(raw: unknown): string {
  return sanitizePlayerName(raw).normalize('NFC').toLowerCase();
}

export function sanitizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function cryptoShuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function generateBingoBoard(): BingoCellValue[][] {
  const ranges: Array<[number, number]> = [
    [1, 15],  // B
    [16, 30], // I
    [31, 45], // N
    [46, 60], // G
    [61, 75], // O
  ];

  const columns: BingoCellValue[][] = ranges.map(([min, max], colIndex) => {
    const pool: number[] = [];
    for (let n = min; n <= max; n++) {
      pool.push(n);
    }
    const picked = cryptoShuffle(pool).slice(0, 5);
    if (colIndex === 2) {
      const col: BingoCellValue[] = [...picked];
      col[2] = 'FREE';
      return col;
    }
    return picked;
  });

  // Convert columns [col][row] into row-major matrix [row][col]
  const board: BingoCellValue[][] = [];
  for (let row = 0; row < 5; row++) {
    const rowCells: BingoCellValue[] = [];
    for (let col = 0; col < 5; col++) {
      rowCells.push(columns[col][row]);
    }
    board.push(rowCells);
  }
  return board;
}

export function boardSignature(board: BingoCellValue[][]): string {
  return board.map((row) => row.join(',')).join('|');
}

export function validateBingoBoard(board: BingoCellValue[][]): boolean {
  if (!Array.isArray(board) || board.length !== 5) return false;
  const ranges: Array<[number, number]> = [
    [1, 15],
    [16, 30],
    [31, 45],
    [46, 60],
    [61, 75],
  ];
  const seen = new Set<number>();

  for (let col = 0; col < 5; col++) {
    const [min, max] = ranges[col];
    for (let row = 0; row < 5; row++) {
      if (!Array.isArray(board[row]) || board[row].length !== 5) return false;
      const val = board[row][col];
      if (row === 2 && col === 2) {
        if (val !== 'FREE') return false;
        continue;
      }
      if (typeof val !== 'number' || !Number.isInteger(val)) return false;
      if (val < min || val > max) return false;
      if (seen.has(val)) return false;
      seen.add(val);
    }
  }
  return seen.size === 24;
}

export function createInitialMarked(): boolean[][] {
  const marked: boolean[][] = [];
  for (let r = 0; r < 5; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < 5; c++) {
      row.push(r === 2 && c === 2);
    }
    marked.push(row);
  }
  return marked;
}

function countMarkedCells(marked: boolean[][] | null | undefined): number {
  if (!marked) return 0;
  let count = 0;
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      if (marked[r]?.[c]) count++;
    }
  }
  return count;
}

export function evaluateBingoWin(
  board: BingoCellValue[][],
  marked: boolean[][],
  drawnNumbers: number[],
  allowFourCorners: boolean,
): Omit<WinnerInfo, 'playerId' | 'playerName' | 'boardId' | 'boardNumber' | 'wonAtDrawCount'> | null {
  const drawnSet = new Set(drawnNumbers);

  const isCellVerified = (r: number, c: number): boolean => {
    if (!marked[r]?.[c]) return false;
    const val = board[r]?.[c];
    if (val === 'FREE') return true;
    return typeof val === 'number' && drawnSet.has(val);
  };

  const matchedLines: Array<{
    patternType: WinPatternType;
    patternLabel: string;
    cells: Array<[number, number]>;
  }> = [];

  // 1. Check 5 horizontal rows
  for (let r = 0; r < 5; r++) {
    const cells: Array<[number, number]> = [];
    let allOk = true;
    for (let c = 0; c < 5; c++) {
      if (!isCellVerified(r, c)) {
        allOk = false;
        break;
      }
      cells.push([r, c]);
    }
    if (allOk) {
      matchedLines.push({
        patternType: 'row',
        patternLabel: `แนวนอนแถวที่ ${r + 1}`,
        cells,
      });
    }
  }

  // 2. Check 5 vertical columns
  const colNames = ['B', 'I', 'N', 'G', 'O'];
  for (let c = 0; c < 5; c++) {
    const cells: Array<[number, number]> = [];
    let allOk = true;
    for (let r = 0; r < 5; r++) {
      if (!isCellVerified(r, c)) {
        allOk = false;
        break;
      }
      cells.push([r, c]);
    }
    if (allOk) {
      matchedLines.push({
        patternType: 'col',
        patternLabel: `แนวตั้งคอลัมน์ ${colNames[c]}`,
        cells,
      });
    }
  }

  // 3. Main diagonal (top-left to bottom-right)
  const mainDiag: Array<[number, number]> = [
    [0, 0],
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 4],
  ];
  if (mainDiag.every(([r, c]) => isCellVerified(r, c))) {
    matchedLines.push({
      patternType: 'diagonal',
      patternLabel: 'แนวทแยงมุม (ซ้ายบน-ขวาล่าง)',
      cells: mainDiag,
    });
  }

  // 4. Anti-diagonal (top-right to bottom-left)
  const antiDiag: Array<[number, number]> = [
    [0, 4],
    [1, 3],
    [2, 2],
    [3, 1],
    [4, 0],
  ];
  if (antiDiag.every(([r, c]) => isCellVerified(r, c))) {
    matchedLines.push({
      patternType: 'diagonal',
      patternLabel: 'แนวทแยงมุม (ขวาบน-ซ้ายล่าง)',
      cells: antiDiag,
    });
  }

  // 5. Four Corners (optional rule)
  if (allowFourCorners) {
    const corners: Array<[number, number]> = [
      [0, 0],
      [0, 4],
      [4, 0],
      [4, 4],
    ];
    if (corners.every(([r, c]) => isCellVerified(r, c))) {
      matchedLines.push({
        patternType: 'four_corners',
        patternLabel: 'มุมทั้ง 4 ช่อง',
        cells: corners,
      });
    }
  }

  if (matchedLines.length === 0) {
    return null;
  }

  const seenCells = new Set<string>();
  const winningCells: Array<[number, number]> = [];
  for (const line of matchedLines) {
    for (const [r, c] of line.cells) {
      const key = `${r}-${c}`;
      if (seenCells.has(key)) continue;
      seenCells.add(key);
      winningCells.push([r, c]);
    }
  }

  const winningLines = matchedLines.map(({ patternType, patternLabel }) => ({
    patternType,
    patternLabel,
  }));

  return {
    patternType: matchedLines[0].patternType,
    patternLabel:
      matchedLines.length > 1
        ? matchedLines.map((l) => l.patternLabel).join(' + ')
        : matchedLines[0].patternLabel,
    winningLines,
    winningCells,
  };
}

function createBoardId(roomCode: string, roundNumber: number): string {
  return `${roomCode}-r${roundNumber}-${crypto.randomUUID()}`;
}

export interface SharedBroadcastContext {
  publicPlayers: PublicPlayer[];
  hostPublicPlayers: PublicPlayer[];
  drawnNumbers: number[];
  winners: WinnerInfo[];
  pastRoundWinners: PastRoundWinnerSummary[];
  settings: RoomSettings;
  remainingMs: number | null;
  readyCountdown: ReadyCountdownState;
}

export class BingoRoomManager {
  private rooms = new Map<string, ServerRoom>();
  private roomLocks = new Set<string>();
  private recentRemovedMemberIds = new Map<string, Set<string>>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private persistQueue: Promise<void> = Promise.resolve();
  private maxBoardsPerPlayer: number;
  private maxPlayersLimit: number;
  private snapshotPath: string;

  constructor(options?: {
    maxBoardsPerPlayer?: number;
    maxPlayers?: number;
    snapshotPath?: string;
  }) {
    this.maxBoardsPerPlayer =
      typeof options?.maxBoardsPerPlayer === 'number' &&
      Number.isInteger(options.maxBoardsPerPlayer) &&
      options.maxBoardsPerPlayer >= MIN_BOARDS_PER_PLAYER
        ? options.maxBoardsPerPlayer
        : MAX_BOARDS_PER_PLAYER;
    this.maxPlayersLimit =
      typeof options?.maxPlayers === 'number' &&
      Number.isInteger(options.maxPlayers) &&
      options.maxPlayers >= 1
        ? options.maxPlayers
        : MAX_PLAYERS;
    this.snapshotPath = options?.snapshotPath ?? SNAPSHOT_PATH;
    this.loadSnapshot();
  }

  public get maxPlayers(): number {
    return this.maxPlayersLimit;
  }

  public pruneExpiredRooms(): string[] {
    const now = Date.now();
    const removed: string[] = [];
    for (const [code, room] of this.rooms.entries()) {
      if (now - room.updatedAt > ROOM_TTL_MS) {
        this.rooms.delete(code);
        this.roomLocks.delete(code);
        this.recentRemovedMemberIds.delete(code);
        removed.push(code);
      }
    }
    if (removed.length > 0) {
      this.schedulePersist();
    }
    return removed;
  }

  private withRoomLock<T>(roomCode: string, fn: () => T): T {
    if (this.roomLocks.has(roomCode)) {
      throw new EngineError('กำลังดำเนินการในห้องนี้ กรุณาลองอีกครั้ง', 'ROOM_BUSY');
    }
    this.roomLocks.add(roomCode);
    try {
      return fn();
    } finally {
      this.roomLocks.delete(roomCode);
    }
  }

  private generateUniqueBoardForRoom(
    existingSignatures: Set<string>,
  ): BingoCellValue[][] {
    for (let attempt = 0; attempt < 250; attempt++) {
      const candidate = generateBingoBoard();
      if (!validateBingoBoard(candidate)) continue;
      const sig = boardSignature(candidate);
      if (!existingSignatures.has(sig)) {
        existingSignatures.add(sig);
        return candidate;
      }
    }
    throw new EngineError(
      'ไม่สามารถสุ่มตารางใหม่ที่ไม่ซ้ำได้ในขณะนี้ กรุณาลองอีกครั้ง',
      'REROLL_FAILED',
    );
  }

  private createBoardRecord(
    roomCode: string,
    playerId: string,
    roundNumber: number,
    boardNumber: number,
    occupiedSignatures: Set<string>,
    hasPreparedNextBoard = false,
    oneAwayCleared = hasPreparedNextBoard,
  ): PlayerBoard {
    const board = this.generateUniqueBoardForRoom(occupiedSignatures);
    return {
      id: createBoardId(roomCode, roundNumber),
      boardNumber,
      roomCode,
      playerId,
      roundNumber,
      board,
      marked: createInitialMarked(),
      winningCells: [],
      hasPreparedNextBoard,
      oneAwayCleared,
    };
  }

  private collectOccupiedSignatures(room: ServerRoom): Set<string> {
    const occupied = new Set<string>();
    for (const p of room.players.values()) {
      if (p.id === room.hostId || p.role === 'spectator') continue;
      for (const b of p.boards) {
        occupied.add(boardSignature(b.board));
      }
    }
    if (room.finishedRoundSnapshot) {
      for (const [snapPlayerId, snap] of Object.entries(room.finishedRoundSnapshot.players)) {
        if (snapPlayerId === room.hostId) continue;
        if (Array.isArray(snap.boards)) {
          for (const bSnap of snap.boards) {
            if (bSnap.boardSignature) occupied.add(bSnap.boardSignature);
          }
        }
        if (snap.boardSignature) {
          occupied.add(snap.boardSignature);
        }
      }
    }
    return occupied;
  }

  private buildSerializedSnapshot(): string {
    const now = Date.now();
    const serialized: SerializedRoom[] = [];
    for (const room of this.rooms.values()) {
      if (now - room.updatedAt > ROOM_TTL_MS) continue;
      serialized.push({
        ...room,
        players: Array.from(room.players.values()),
      });
    }
    return JSON.stringify(serialized);
  }

  private schedulePersist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistQueue = this.persistQueue
        .then(async () => {
          const payload = this.buildSerializedSnapshot();
          await fs.promises.writeFile(this.snapshotPath, payload, 'utf8');
        })
        .catch(() => {
          // Ignore snapshot write failures in ephemeral environments
        });
    }, 300);
    this.persistTimer.unref?.();
  }

  public saveSnapshotNow(): void {
    try {
      const payload = this.buildSerializedSnapshot();
      fs.writeFileSync(this.snapshotPath, payload, 'utf8');
    } catch {
      // Ignore snapshot write failures in ephemeral environments
    }
  }

  private normalizeFinishedSnapshot(
    rawSnap: SerializedFinishedRoundSnapshot,
    roomCode: string,
    playersMap: Map<string, ServerPlayer>,
  ): FinishedRoundSnapshot {
    const players: Record<string, FinishedPlayerSnapshot> = {};
    for (const [playerId, snap] of Object.entries(rawSnap.players ?? {})) {
      const boards: FinishedBoardSnapshot[] =
        Array.isArray(snap.boards) && snap.boards.length > 0
          ? snap.boards.map((b, idx) => ({
              id: b.id || `${roomCode}-r${rawSnap.roundNumber}-snap-${playerId}-${idx + 1}`,
              boardNumber:
                typeof b.boardNumber === 'number' && b.boardNumber >= 1 ? b.boardNumber : idx + 1,
              markedCount: typeof b.markedCount === 'number' ? b.markedCount : 0,
              hasBingo: Boolean(b.hasBingo),
              boardSignature: b.boardSignature ?? '',
            }))
          : [
              {
                id:
                  playersMap.get(playerId)?.boards[0]?.id ??
                  `${roomCode}-r${rawSnap.roundNumber}-snap-${playerId}-1`,
                boardNumber: 1,
                markedCount: typeof snap.markedCount === 'number' ? snap.markedCount : 0,
                hasBingo: Boolean(snap.hasBingo),
                boardSignature: snap.boardSignature ?? '',
              },
            ];

      players[playerId] = {
        boardCount:
          typeof snap.boardCount === 'number' && snap.boardCount >= 1
            ? snap.boardCount
            : boards.length,
        markedCount: typeof snap.markedCount === 'number' ? snap.markedCount : boards[0]?.markedCount ?? 0,
        hasBingo: Boolean(snap.hasBingo) || boards.some((b) => b.hasBingo),
        boardSignature: snap.boardSignature || boards[0]?.boardSignature || '',
        boards,
      };
    }

    const winners: WinnerInfo[] = (rawSnap.winners ?? []).map((w) => {
      const playerObj = playersMap.get(w.playerId);
      const matchedBoard =
        (w.boardId ? playerObj?.boards.find((b) => b.id === w.boardId) : undefined) ??
        playerObj?.boards[0];
      const fallbackBoardId =
        matchedBoard?.id ??
        players[w.playerId]?.boards[0]?.id ??
        `${roomCode}-r${rawSnap.roundNumber}-legacy-${w.playerId}`;
      return {
        ...w,
        boardId: w.boardId || fallbackBoardId,
        boardNumber:
          typeof w.boardNumber === 'number' && w.boardNumber >= 1 ? w.boardNumber : 1,
        roundNumber:
          typeof w.roundNumber === 'number' && w.roundNumber >= 1
            ? w.roundNumber
            : rawSnap.roundNumber,
        roomCode: w.roomCode || roomCode,
        winningLines: Array.isArray(w.winningLines)
          ? w.winningLines.map((l) => ({ ...l }))
          : undefined,
        winningCells: Array.isArray(w.winningCells)
          ? w.winningCells.map(([r, c]) => [r, c] as [number, number])
          : [],
        boardSnapshot: Array.isArray(w.boardSnapshot)
          ? w.boardSnapshot.map((row) => [...row])
          : matchedBoard?.board.map((row) => [...row]),
        markedSnapshot: Array.isArray(w.markedSnapshot)
          ? w.markedSnapshot.map((row) => [...row])
          : matchedBoard?.marked.map((row) => [...row]),
        drawnNumbersAtWin: Array.isArray(w.drawnNumbersAtWin)
          ? [...w.drawnNumbersAtWin]
          : Array.isArray(rawSnap.drawnNumbers)
            ? [...rawSnap.drawnNumbers]
            : [],
        winningNumber:
          typeof w.winningNumber === 'number'
            ? w.winningNumber
            : (rawSnap.currentNumber ?? null),
      };
    });

    return {
      roundNumber: rawSnap.roundNumber,
      drawnNumbers: Array.isArray(rawSnap.drawnNumbers) ? [...rawSnap.drawnNumbers] : [],
      currentNumber: rawSnap.currentNumber ?? null,
      winners,
      players,
    };
  }

  private loadSnapshot(): void {
    try {
      if (!fs.existsSync(this.snapshotPath)) return;
      const raw = fs.readFileSync(this.snapshotPath, 'utf8');
      const parsed = JSON.parse(raw) as SerializedRoom[];
      if (!Array.isArray(parsed)) return;
      const now = Date.now();
      for (const item of parsed) {
        if (!item?.code || now - item.updatedAt > ROOM_TTL_MS) continue;
        const playersMap = new Map<string, ServerPlayer>();
        for (const p of item.players ?? []) {
          const isHost = p.id === item.hostId;
          const resolvedRole: MemberRole = isHost
            ? 'host'
            : p.role === 'spectator'
              ? 'spectator'
              : 'player';
          let boards: PlayerBoard[] = [];

          if (resolvedRole === 'player') {
            if (Array.isArray(p.boards) && p.boards.length > 0) {
              boards = p.boards
                .filter((b) => Array.isArray(b?.board) && validateBingoBoard(b.board))
                .map((b, idx) => ({
                  id:
                    typeof b.id === 'string' && b.id
                      ? b.id
                      : createBoardId(item.code, item.roundNumber),
                  boardNumber: idx + 1,
                  roomCode: item.code,
                  playerId: p.id,
                  roundNumber:
                    typeof b.roundNumber === 'number' ? b.roundNumber : item.roundNumber,
                  board: b.board!,
                  marked:
                    Array.isArray(b.marked) && b.marked.length === 5
                      ? b.marked
                      : createInitialMarked(),
                  winningCells: Array.isArray(b.winningCells) ? b.winningCells : [],
                  hasPreparedNextBoard: Boolean(b.hasPreparedNextBoard),
                  oneAwayCleared: Boolean(b.oneAwayCleared),
                }));
            } else if (Array.isArray(p.board) && validateBingoBoard(p.board)) {
              // Migrate legacy single-board snapshot without losing numbers or marks
              boards = [
                {
                  id: createBoardId(item.code, item.roundNumber),
                  boardNumber: 1,
                  roomCode: item.code,
                  playerId: p.id,
                  roundNumber: item.roundNumber,
                  board: p.board,
                  marked:
                    Array.isArray(p.marked) && p.marked.length === 5
                      ? p.marked
                      : createInitialMarked(),
                  winningCells: Array.isArray(p.winningCells) ? p.winningCells : [],
                  hasPreparedNextBoard: Boolean(p.hasPreparedNextBoard),
                  oneAwayCleared: Boolean(p.oneAwayCleared),
                },
              ];
            }

            if (boards.length === 0) {
              const occupied = new Set<string>();
              for (const existingPlayer of playersMap.values()) {
                for (const b of existingPlayer.boards) {
                  occupied.add(boardSignature(b.board));
                }
              }
              boards = [
                this.createBoardRecord(item.code, p.id, item.roundNumber, 1, occupied, false),
              ];
            }
          }

          playersMap.set(p.id, {
            id: p.id,
            token: p.token,
            name: p.name,
            role: resolvedRole,
            isReady: resolvedRole === 'player' ? Boolean(p.isReady) : false,
            boards,
            connected: false,
            joinedAt: p.joinedAt,
          });
        }

        const winners: WinnerInfo[] = (item.winners ?? []).map((w) => {
          const playerObj = playersMap.get(w.playerId);
          const matchedBoard =
            (w.boardId ? playerObj?.boards.find((b) => b.id === w.boardId) : undefined) ??
            playerObj?.boards[0];
          return {
            ...w,
            boardId:
              w.boardId ||
              matchedBoard?.id ||
              `${item.code}-r${item.roundNumber}-legacy-${w.playerId}`,
            boardNumber:
              typeof w.boardNumber === 'number' && w.boardNumber >= 1 ? w.boardNumber : 1,
            roundNumber:
              typeof w.roundNumber === 'number' && w.roundNumber >= 1
                ? w.roundNumber
                : (item.roundNumber || 1),
            roomCode: w.roomCode || item.code,
            winningLines: Array.isArray(w.winningLines)
              ? w.winningLines.map((l) => ({ ...l }))
              : undefined,
            winningCells: Array.isArray(w.winningCells)
              ? w.winningCells.map(([r, c]) => [r, c] as [number, number])
              : [],
            boardSnapshot: Array.isArray(w.boardSnapshot)
              ? w.boardSnapshot.map((row) => [...row])
              : matchedBoard?.board.map((row) => [...row]),
            markedSnapshot: Array.isArray(w.markedSnapshot)
              ? w.markedSnapshot.map((row) => [...row])
              : matchedBoard?.marked.map((row) => [...row]),
            drawnNumbersAtWin: Array.isArray(w.drawnNumbersAtWin)
              ? [...w.drawnNumbersAtWin]
              : Array.isArray(item.drawnNumbers)
                ? [...item.drawnNumbers]
                : [],
            winningNumber:
              typeof w.winningNumber === 'number'
                ? w.winningNumber
                : (item.currentNumber ?? null),
          };
        });

        const finishedRoundSnapshot = item.finishedRoundSnapshot
          ? this.normalizeFinishedSnapshot(item.finishedRoundSnapshot, item.code, playersMap)
          : null;

        const roundHistory = Array.isArray(item.roundHistory)
          ? item.roundHistory.map((snap) =>
              this.normalizeFinishedSnapshot(snap, item.code, playersMap),
            )
          : [];

        const restoredRoundNumber = item.roundNumber || 1;
        const restoredEpoch =
          typeof item.preparationEpoch === 'number' &&
          Number.isInteger(item.preparationEpoch) &&
          item.preparationEpoch >= 1
            ? item.preparationEpoch
            : 1;
        const rawRc = item.readyCountdown;
        const restoredDefaultSec =
          typeof rawRc?.defaultDurationSec === 'number' &&
          Number.isInteger(rawRc.defaultDurationSec) &&
          rawRc.defaultDurationSec >= MIN_READY_COOLDOWN_SEC &&
          rawRc.defaultDurationSec <= MAX_READY_COOLDOWN_SEC
            ? rawRc.defaultDurationSec
            : DEFAULT_READY_COOLDOWN_SEC;
        const isPrepPhase = item.status === 'waiting' || item.status === 'finished';
        const restoredStatus: ReadyCountdownStatus =
          isPrepPhase &&
          (rawRc?.status === 'running' || rawRc?.status === 'expired' || rawRc?.status === 'idle')
            ? rawRc.status
            : 'idle';

        const restoredRoom: ServerRoom = {
          code: item.code,
          hostId: item.hostId,
          status: item.status,
          settings: {
            allowFourCorners: item.settings?.allowFourCorners ?? true,
            allowUnmark: item.settings?.allowUnmark ?? true,
            stopOnWin: item.settings?.stopOnWin ?? true,
            autoMarkEnabled: item.settings?.autoMarkEnabled ?? true,
            highlightOneAwayEnabled: item.settings?.highlightOneAwayEnabled ?? true,
            defaultJoinRole:
              item.settings?.defaultJoinRole === 'spectator' ? 'spectator' : 'player',
          },
          drawnNumbers: Array.isArray(item.drawnNumbers) ? item.drawnNumbers : [],
          currentNumber: item.currentNumber ?? null,
          winners,
          finishedRoundSnapshot,
          roundHistory,
          players: playersMap,
          memberOrder: Array.isArray(item.memberOrder)
            ? item.memberOrder.filter((id): id is string => typeof id === 'string')
            : [],
          roundNumber: restoredRoundNumber,
          preparationEpoch: restoredEpoch,
          readyCountdown:
            restoredStatus === 'running' && typeof rawRc?.id === 'string' && typeof rawRc?.endsAt === 'number'
              ? {
                  id: rawRc.id,
                  status: 'running',
                  defaultDurationSec: restoredDefaultSec,
                  activeDurationSec:
                    typeof rawRc.activeDurationSec === 'number' ? rawRc.activeDurationSec : restoredDefaultSec,
                  roundNumber:
                    typeof rawRc.roundNumber === 'number' ? rawRc.roundNumber : restoredRoundNumber,
                  preparationEpoch:
                    typeof rawRc.preparationEpoch === 'number' ? rawRc.preparationEpoch : restoredEpoch,
                  startedAt: typeof rawRc.startedAt === 'number' ? rawRc.startedAt : null,
                  endsAt: rawRc.endsAt,
                  expiredAt: null,
                  invalidBoardPlayerNames: [],
                }
              : {
                  id: restoredStatus === 'expired' && typeof rawRc?.id === 'string' ? rawRc.id : null,
                  status: restoredStatus,
                  defaultDurationSec: restoredDefaultSec,
                  activeDurationSec:
                    restoredStatus === 'expired' && typeof rawRc?.activeDurationSec === 'number'
                      ? rawRc.activeDurationSec
                      : null,
                  roundNumber: restoredRoundNumber,
                  preparationEpoch: restoredEpoch,
                  startedAt: null,
                  endsAt: null,
                  expiredAt:
                    restoredStatus === 'expired' && typeof rawRc?.expiredAt === 'number'
                      ? rawRc.expiredAt
                      : null,
                  invalidBoardPlayerNames:
                    restoredStatus === 'expired' && Array.isArray(rawRc?.invalidBoardPlayerNames)
                      ? rawRc.invalidBoardPlayerNames.filter((n): n is string => typeof n === 'string')
                      : [],
                },
          autoDrawEnabled: false,
          autoDrawIntervalSec: clampAutoDrawInterval(
            item.autoDrawIntervalSec ?? DEFAULT_AUTO_DRAW_SEC,
          ),
          autoDrawNextAt: null,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
        };

        this.syncMemberOrderLocked(restoredRoom);

        if (restoredRoom.status === 'playing' || restoredRoom.status === 'paused') {
          this.syncMarksAndEvaluateWinnersLocked(restoredRoom);
        }

        this.rooms.set(item.code, restoredRoom);
      }
    } catch {
      // Start fresh if snapshot is corrupted
    }
  }

  private recordRemovedMemberId(roomCode: string, memberId: string): void {
    let set = this.recentRemovedMemberIds.get(roomCode);
    if (!set) {
      set = new Set<string>();
      this.recentRemovedMemberIds.set(roomCode, set);
    }
    set.add(memberId);
    if (set.size > 100) {
      const oldest = set.values().next().value;
      if (oldest) set.delete(oldest);
    }
  }

  private syncMemberOrderLocked(room: ServerRoom): string[] {
    const seen = new Set<string>();
    const nextOrder: string[] = [];

    for (const id of room.memberOrder ?? []) {
      if (
        typeof id === 'string' &&
        id !== room.hostId &&
        room.players.has(id) &&
        !seen.has(id)
      ) {
        seen.add(id);
        nextOrder.push(id);
      }
    }

    const missingPlayers = Array.from(room.players.values())
      .filter((p) => p.id !== room.hostId && !seen.has(p.id))
      .sort((a, b) => a.joinedAt - b.joinedAt);

    for (const p of missingPlayers) {
      seen.add(p.id);
      nextOrder.push(p.id);
    }

    room.memberOrder = nextOrder;
    return nextOrder;
  }

  private generateUniqueRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `B${crypto.randomInt(10000, 99999)}`;
  }

  public getRoom(code: string): ServerRoom | undefined {
    return this.rooms.get(sanitizeRoomCode(code));
  }

  public getAllRoomCodes(): string[] {
    return Array.from(this.rooms.keys());
  }

  public createRoom(
    rawPlayerName: string,
    partialSettings?: Partial<RoomSettings>,
  ): { roomCode: string; playerId: string; token: string; state: ClientGameState } {
    const playerName = sanitizePlayerName(rawPlayerName);
    if (!playerName) {
      throw new EngineError('กรุณากรอกชื่อผู้เล่นก่อนสร้างห้อง', 'INVALID_NAME');
    }

    const code = this.generateUniqueRoomCode();
    const playerId = crypto.randomUUID();
    const token = crypto.randomBytes(24).toString('hex');
    const now = Date.now();

    const hostPlayer: ServerPlayer = {
      id: playerId,
      token,
      name: playerName,
      role: 'host',
      isReady: false,
      boards: [],
      connected: true,
      joinedAt: now,
    };

    const settings: RoomSettings = {
      allowFourCorners: partialSettings?.allowFourCorners ?? true,
      allowUnmark: partialSettings?.allowUnmark ?? true,
      stopOnWin: partialSettings?.stopOnWin ?? true,
      autoMarkEnabled: partialSettings?.autoMarkEnabled ?? true,
      highlightOneAwayEnabled: partialSettings?.highlightOneAwayEnabled ?? true,
      defaultJoinRole:
        partialSettings?.defaultJoinRole === 'player' ? 'player' : 'spectator',
    };

    const room: ServerRoom = {
      code,
      hostId: playerId,
      status: 'waiting',
      settings,
      drawnNumbers: [],
      currentNumber: null,
      winners: [],
      finishedRoundSnapshot: null,
      roundHistory: [],
      players: new Map([[playerId, hostPlayer]]),
      memberOrder: [],
      roundNumber: 1,
      preparationEpoch: 1,
      readyCountdown: {
        id: null,
        status: 'idle',
        defaultDurationSec: DEFAULT_READY_COOLDOWN_SEC,
        activeDurationSec: null,
        roundNumber: 1,
        preparationEpoch: 1,
        startedAt: null,
        endsAt: null,
        expiredAt: null,
        invalidBoardPlayerNames: [],
      },
      autoDrawEnabled: false,
      autoDrawIntervalSec: DEFAULT_AUTO_DRAW_SEC,
      autoDrawNextAt: null,
      createdAt: now,
      updatedAt: now,
    };

    this.rooms.set(code, room);
    this.saveSnapshotNow();

    return {
      roomCode: code,
      playerId,
      token,
      state: this.toClientState(room, playerId),
    };
  }

  private hasDuplicateName(
    room: ServerRoom,
    candidateName: string,
    excludePlayerId?: string,
  ): boolean {
    const normalizedCandidate = normalizeNameForComparison(candidateName);
    if (!normalizedCandidate) return false;
    for (const p of room.players.values()) {
      if (excludePlayerId && p.id === excludePlayerId) continue;
      if (normalizeNameForComparison(p.name) === normalizedCandidate) {
        return true;
      }
    }
    return false;
  }

  public joinRoom(
    rawRoomCode: string,
    rawPlayerName: string,
    existingToken?: string,
    options?: { preferSpectator?: boolean },
  ): { roomCode: string; playerId: string; token: string; state: ClientGameState } {
    const code = sanitizeRoomCode(rawRoomCode);
    const room = this.rooms.get(code);
    if (!room) {
      throw new EngineError('ไม่พบห้องนี้ กรุณาตรวจสอบรหัสห้องอีกครั้ง', 'ROOM_NOT_FOUND');
    }

    return this.withRoomLock(room.code, () => {
      // Check if player is reconnecting with a valid token
      if (existingToken) {
        for (const player of room.players.values()) {
          if (player.token === existingToken) {
            const updatedName = sanitizePlayerName(rawPlayerName);
            if (updatedName) {
              if (this.hasDuplicateName(room, updatedName, player.id)) {
                throw new EngineError(
                  'ชื่อนี้ถูกใช้งานแล้วในห้องนี้ กรุณาใช้ชื่ออื่น',
                  'DUPLICATE_NAME',
                );
              }
              player.name = updatedName;
            }
            player.connected = true;
            room.updatedAt = Date.now();
            this.schedulePersist();
            return {
              roomCode: code,
              playerId: player.id,
              token: player.token,
              state: this.toClientState(room, player.id),
            };
          }
        }
      }

      const playerName = sanitizePlayerName(rawPlayerName);
      if (!playerName) {
        throw new EngineError('กรุณากรอกชื่อผู้เล่นก่อนเข้าร่วมห้อง', 'INVALID_NAME');
      }

      // Reject duplicate display name against all current room members (host, competing players, spectators)
      if (this.hasDuplicateName(room, playerName)) {
        throw new EngineError(
          'ชื่อนี้ถูกใช้งานแล้วในห้องนี้ กรุณาใช้ชื่ออื่น',
          'DUPLICATE_NAME',
        );
      }

      let memberCount = 0;
      for (const p of room.players.values()) {
        if (p.id !== room.hostId) memberCount++;
      }
      if (memberCount >= this.maxPlayersLimit) {
        throw new EngineError(
          `ห้องเต็มแล้ว (รองรับสมาชิกในห้องสูงสุด ${this.maxPlayersLimit} คน)`,
          'ROOM_FULL',
        );
      }

      const playerId = crypto.randomUUID();
      const token = crypto.randomBytes(24).toString('hex');
      const now = Date.now();

      // Server-authoritative join role: if room requires spectator-first, enforce spectator;
      // otherwise honor optional spectator-only preference or assign competing player.
      const assignedRole: MemberRole =
        room.settings.defaultJoinRole === 'spectator'
          ? 'spectator'
          : options?.preferSpectator
            ? 'spectator'
            : 'player';

      let initialBoards: PlayerBoard[] = [];
      if (assignedRole === 'player') {
        const occupiedSignatures = this.collectOccupiedSignatures(room);
        const isMidRoundWithDraws =
          (room.status === 'playing' || room.status === 'paused') && room.drawnNumbers.length > 0;
        const boardRoundNumber =
          room.status === 'finished' || isMidRoundWithDraws ? room.roundNumber + 1 : room.roundNumber;
        const preparedForNextRound = room.status === 'finished' || isMidRoundWithDraws;
        initialBoards = [
          this.createBoardRecord(
            code,
            playerId,
            boardRoundNumber,
            1,
            occupiedSignatures,
            preparedForNextRound,
          ),
        ];
      }

      const newPlayer: ServerPlayer = {
        id: playerId,
        token,
        name: playerName,
        role: assignedRole,
        isReady: false,
        boards: initialBoards,
        connected: true,
        joinedAt: now,
      };

      room.players.set(playerId, newPlayer);
      this.syncMemberOrderLocked(room);
      if (
        assignedRole === 'player' &&
        (room.status === 'playing' || room.status === 'paused') &&
        room.drawnNumbers.length === 0
      ) {
        this.syncMarksAndEvaluateWinnersLocked(room);
      }
      room.updatedAt = now;
      this.saveSnapshotNow();

      return {
        roomCode: code,
        playerId,
        token,
        state: this.toClientState(room, playerId),
      };
    });
  }

  public getPlayerState(
    rawRoomCode: string,
    playerId: string,
    token: string,
  ): ClientGameState {
    const { room } = this.authenticatePlayer(rawRoomCode, playerId, token);
    return this.toClientState(room, playerId);
  }

  public authenticatePlayer(
    rawRoomCode: string,
    playerId: string,
    token: string,
  ): { room: ServerRoom; player: ServerPlayer } {
    const code = sanitizeRoomCode(rawRoomCode);
    const room = this.rooms.get(code);
    if (!room) {
      throw new EngineError('ไม่พบห้องนี้หรือห้องถูกปิดแล้ว', 'ROOM_NOT_FOUND');
    }
    const player = room.players.get(playerId);
    if (!player || player.token !== token) {
      throw new EngineError('สิทธิ์การเข้าถึงห้องไม่ถูกต้อง', 'UNAUTHORIZED');
    }
    player.connected = true;
    room.updatedAt = Date.now();
    return { room, player };
  }

  public setPlayerDisconnected(roomCode: string, playerId: string): boolean {
    const room = this.rooms.get(roomCode);
    if (!room) return false;
    const player = room.players.get(playerId);
    if (!player) return false;
    player.connected = false;
    room.updatedAt = Date.now();
    this.schedulePersist();
    return true;
  }

  public leaveRoom(roomCode: string, playerId: string, token: string): { roomDeleted: boolean } {
    const { room } = this.authenticatePlayer(roomCode, playerId, token);
    return this.withRoomLock(room.code, () => {
      room.players.delete(playerId);
      this.recordRemovedMemberId(room.code, playerId);
      room.winners = room.winners.filter((w) => w.playerId !== playerId);

      if (room.players.size === 0) {
        this.rooms.delete(room.code);
        this.recentRemovedMemberIds.delete(room.code);
        this.schedulePersist();
        return { roomDeleted: true };
      }

      // Transfer host automatically if host left; new host becomes game controller without personal boards
      if (room.hostId === playerId) {
        const orderedCandidates = this.syncMemberOrderLocked(room)
          .map((id) => room.players.get(id))
          .filter((p): p is ServerPlayer => Boolean(p));
        const nextHost =
          orderedCandidates.find((p) => p.connected) ??
          orderedCandidates[0] ??
          Array.from(room.players.values()).find((p) => p.connected) ??
          Array.from(room.players.values())[0];
        if (nextHost) {
          room.hostId = nextHost.id;
          nextHost.role = 'host';
          nextHost.isReady = false;
          nextHost.boards = [];
        }
      }

      this.syncMemberOrderLocked(room);
      room.updatedAt = Date.now();
      this.schedulePersist();
      return { roomDeleted: false };
    });
  }

  private assertHost(room: ServerRoom, playerId: string): void {
    if (room.hostId !== playerId) {
      throw new EngineError('เฉพาะผู้ควบคุมเกม (Host) เท่านั้นที่ดำเนินการนี้ได้', 'HOST_ONLY');
    }
  }

  private captureFinishedRoundSnapshot(room: ServerRoom): void {
    if (
      room.finishedRoundSnapshot &&
      room.finishedRoundSnapshot.roundNumber === room.roundNumber
    ) {
      return;
    }

    const winnerIds = new Set(room.winners.map((w) => w.playerId));
    const winnerBoardIds = new Set(room.winners.map((w) => w.boardId));
    const playerSnapshots: Record<string, FinishedPlayerSnapshot> = {};

    for (const p of room.players.values()) {
      if (p.id === room.hostId || p.role === 'spectator' || p.boards.length === 0) continue;

      const boardSnapshots: FinishedBoardSnapshot[] = p.boards.map((b) => ({
        id: b.id,
        boardNumber: b.boardNumber,
        markedCount: countMarkedCells(b.marked),
        hasBingo: winnerBoardIds.has(b.id),
        boardSignature: boardSignature(b.board),
      }));

      const bestMarkedCount = boardSnapshots.reduce(
        (max, b) => Math.max(max, b.markedCount),
        0,
      );

      playerSnapshots[p.id] = {
        boardCount: boardSnapshots.length,
        markedCount: bestMarkedCount,
        hasBingo: winnerIds.has(p.id),
        boardSignature: boardSnapshots[0]?.boardSignature ?? '',
        boards: boardSnapshots,
      };
    }

    const snapshot: FinishedRoundSnapshot = {
      roundNumber: room.roundNumber,
      drawnNumbers: [...room.drawnNumbers],
      currentNumber: room.currentNumber,
      winners: room.winners.map((w) => ({
        ...w,
        winningLines: w.winningLines?.map((l) => ({ ...l })),
        winningCells: w.winningCells.map(([r, c]) => [r, c] as [number, number]),
        boardSnapshot: w.boardSnapshot?.map((row) => [...row]),
        markedSnapshot: w.markedSnapshot?.map((row) => [...row]),
        drawnNumbersAtWin: w.drawnNumbersAtWin ? [...w.drawnNumbersAtWin] : undefined,
      })),
      players: playerSnapshots,
    };

    room.finishedRoundSnapshot = snapshot;
    if (!room.roundHistory) {
      room.roundHistory = [];
    }
    if (!room.roundHistory.some((h) => h.roundNumber === snapshot.roundNumber)) {
      room.roundHistory.push(snapshot);
      if (room.roundHistory.length > MAX_ROUND_HISTORY) {
        room.roundHistory.splice(0, room.roundHistory.length - MAX_ROUND_HISTORY);
      }
    }
  }

  private resetPlayersReadyLocked(room: ServerRoom): void {
    for (const p of room.players.values()) {
      p.isReady = false;
    }
  }

  private hasValidPlayerBoards(player: ServerPlayer): boolean {
    if (player.role !== 'player') return false;
    if (!Array.isArray(player.boards) || player.boards.length === 0) {
      return false;
    }
    return player.boards.every((b) => Array.isArray(b.board) && validateBingoBoard(b.board));
  }

  private validateReadyCooldownSec(raw: unknown): number {
    if (
      typeof raw !== 'number' ||
      !Number.isInteger(raw) ||
      raw < MIN_READY_COOLDOWN_SEC ||
      raw > MAX_READY_COOLDOWN_SEC
    ) {
      throw new EngineError(
        'เวลาเตรียมพร้อมต้องเป็นจำนวนเต็มมากกว่า 0 วินาที',
        'INVALID_DURATION',
      );
    }
    return raw;
  }

  private resetReadyCountdownLocked(room: ServerRoom, incrementEpoch = true): void {
    if (incrementEpoch) {
      room.preparationEpoch += 1;
    }
    const preservedDefault =
      typeof room.readyCountdown?.defaultDurationSec === 'number' &&
      Number.isInteger(room.readyCountdown.defaultDurationSec) &&
      room.readyCountdown.defaultDurationSec >= MIN_READY_COOLDOWN_SEC
        ? room.readyCountdown.defaultDurationSec
        : DEFAULT_READY_COOLDOWN_SEC;

    room.readyCountdown = {
      id: null,
      status: 'idle',
      defaultDurationSec: preservedDefault,
      activeDurationSec: null,
      roundNumber: room.roundNumber,
      preparationEpoch: room.preparationEpoch,
      startedAt: null,
      endsAt: null,
      expiredAt: null,
      invalidBoardPlayerNames: [],
    };
  }

  private transitionToFinishedLocked(room: ServerRoom): void {
    room.autoDrawEnabled = false;
    room.autoDrawNextAt = null;
    this.captureFinishedRoundSnapshot(room);
    room.status = 'finished';
    this.resetPlayersReadyLocked(room);
    this.resetReadyCountdownLocked(room, true);
  }

  private getRoundReadySummaryLocked(room: ServerRoom): {
    competingPlayers: ServerPlayer[];
    readyCount: number;
    notReadyPlayers: ServerPlayer[];
  } {
    const competingPlayers: ServerPlayer[] = [];
    const notReadyPlayers: ServerPlayer[] = [];
    let readyCount = 0;

    for (const p of room.players.values()) {
      if (p.id === room.hostId || p.role === 'spectator') continue;
      competingPlayers.push(p);
      if (p.isReady) {
        readyCount += 1;
      } else {
        notReadyPlayers.push(p);
      }
    }

    return { competingPlayers, readyCount, notReadyPlayers };
  }

  private assertAllPlayersReadyLocked(room: ServerRoom): void {
    const { competingPlayers, readyCount, notReadyPlayers } =
      this.getRoundReadySummaryLocked(room);

    if (competingPlayers.length === 0) {
      throw new EngineError(
        'ยังไม่มีผู้เล่นแข่งขันในห้อง จึงยังไม่สามารถเริ่มรอบได้ (ผู้ชมและผู้ควบคุมไม่ถูกนับ)',
        'NO_PLAYERS',
      );
    }

    const invalidBoardPlayers = competingPlayers.filter(
      (p) => !this.hasValidPlayerBoards(p),
    );
    if (invalidBoardPlayers.length > 0) {
      const names = invalidBoardPlayers.map((p) => p.name).join(', ');
      throw new EngineError(
        `พบผู้เล่นที่ยังไม่มีตาราง BINGO ที่ถูกต้อง: ${names}`,
        'INVALID_PLAYER_BOARD',
      );
    }

    if (notReadyPlayers.length > 0) {
      const missingNames = notReadyPlayers.map((p) => p.name).join(', ');
      throw new EngineError(
        `รอผู้เล่นพร้อม ${readyCount} / ${competingPlayers.length} คน (ยังไม่พร้อม: ${missingNames})`,
        'PLAYERS_NOT_READY',
      );
    }
  }

  private restartRoomLocked(room: ServerRoom): ServerRoom {
    const wasFinished = room.status === 'finished';
    const wasWaiting = room.status === 'waiting';
    if (wasFinished || wasWaiting) {
      this.assertAllPlayersReadyLocked(room);
    }

    if (room.winners.length > 0 && !room.finishedRoundSnapshot) {
      this.captureFinishedRoundSnapshot(room);
    }
    if (room.finishedRoundSnapshot) {
      if (!room.roundHistory) {
        room.roundHistory = [];
      }
      if (!room.roundHistory.some((h) => h.roundNumber === room.finishedRoundSnapshot?.roundNumber)) {
        room.roundHistory.push(room.finishedRoundSnapshot);
        if (room.roundHistory.length > MAX_ROUND_HISTORY) {
          room.roundHistory.splice(0, room.roundHistory.length - MAX_ROUND_HISTORY);
        }
      }
    }

    room.roundNumber += 1;
    room.drawnNumbers = [];
    room.currentNumber = null;
    room.winners = [];
    room.finishedRoundSnapshot = null;
    room.status = wasFinished || wasWaiting ? 'playing' : 'waiting';
    room.autoDrawEnabled = false;
    room.autoDrawNextAt = null;
    if (!wasFinished && !wasWaiting) {
      this.resetPlayersReadyLocked(room);
    }
    this.resetReadyCountdownLocked(room, true);

    const occupiedSignatures = new Set<string>();
    const preparedKeys = new Set<string>();

    // First reserve boards explicitly prepared in post-game or mid-round promotion
    for (const player of room.players.values()) {
      if (player.id === room.hostId || player.role === 'spectator') {
        player.boards = [];
        continue;
      }

      player.boards.forEach((b, idx) => {
        b.boardNumber = idx + 1;
        const sig = boardSignature(b.board);
        if (b.hasPreparedNextBoard && !occupiedSignatures.has(sig)) {
          occupiedSignatures.add(sig);
          preparedKeys.add(`${player.id}:${idx}`);
          b.roundNumber = room.roundNumber;
          b.marked = createInitialMarked();
          b.winningCells = [];
          b.hasPreparedNextBoard = false;
          b.oneAwayCleared = false;
        } else {
          occupiedSignatures.add(sig);
        }
      });
    }

    // Generate fresh unique boards for all competing players' non-prepared slots
    for (const player of room.players.values()) {
      if (player.id === room.hostId || player.role === 'spectator') {
        player.boards = [];
        continue;
      }
      const targetCount = Math.max(
        MIN_BOARDS_PER_PLAYER,
        Math.min(this.maxBoardsPerPlayer, player.boards.length || 1),
      );
      const nextBoards: PlayerBoard[] = [];
      for (let idx = 0; idx < targetCount; idx++) {
        if (preparedKeys.has(`${player.id}:${idx}`) && player.boards[idx]) {
          nextBoards.push({
            ...player.boards[idx],
            boardNumber: idx + 1,
            roundNumber: room.roundNumber,
            marked: createInitialMarked(),
            winningCells: [],
            hasPreparedNextBoard: false,
            oneAwayCleared: false,
          });
        } else {
          nextBoards.push(
            this.createBoardRecord(
              room.code,
              player.id,
              room.roundNumber,
              idx + 1,
              occupiedSignatures,
              false,
              false,
            ),
          );
        }
      }
      player.boards = nextBoards;
    }

    room.updatedAt = Date.now();
    this.saveSnapshotNow();
    return room;
  }

  public setMemberRole(
    roomCode: string,
    hostPlayerId: string,
    token: string,
    targetPlayerId: string,
    nextRole: 'player' | 'spectator',
  ): { room: ServerRoom; activationMode: 'immediate' | 'next_round' | 'spectator' } {
    const { room } = this.authenticatePlayer(roomCode, hostPlayerId, token);
    this.assertHost(room, hostPlayerId);

    return this.withRoomLock(room.code, () => {
      if (nextRole !== 'player' && nextRole !== 'spectator') {
        throw new EngineError('สถานะสมาชิกไม่ถูกต้อง', 'INVALID_ROLE');
      }

      const targetPlayer = room.players.get(targetPlayerId);
      if (!targetPlayer) {
        throw new EngineError('ไม่พบสมาชิกที่ต้องการเปลี่ยนสถานะ', 'PLAYER_NOT_FOUND');
      }

      if (targetPlayer.id === room.hostId) {
        throw new EngineError('ไม่สามารถเปลี่ยนสถานะของผู้ควบคุมเกมได้', 'HOST_ROLE_LOCKED');
      }

      if (targetPlayer.role === nextRole) {
        const mode =
          nextRole === 'spectator'
            ? 'spectator'
            : targetPlayer.boards.some((b) => b.hasPreparedNextBoard)
              ? 'next_round'
              : 'immediate';
        return { room, activationMode: mode };
      }

      if (room.status === 'finished') {
        this.captureFinishedRoundSnapshot(room);
      }

      if (nextRole === 'spectator') {
        const hasActiveMidRoundBoard =
          (room.status === 'playing' || room.status === 'paused') &&
          room.drawnNumbers.length > 0 &&
          targetPlayer.boards.some((b) => !b.hasPreparedNextBoard && b.roundNumber === room.roundNumber);

        if (hasActiveMidRoundBoard) {
          throw new EngineError(
            'ไม่สามารถย้ายผู้เล่นที่มีตารางในรอบนี้เป็นผู้ชมขณะกำลังเล่นได้ กรุณารอให้จบรอบก่อน',
            'INVALID_STATE',
          );
        }

        targetPlayer.role = 'spectator';
        targetPlayer.isReady = false;
        targetPlayer.boards = [];
        room.updatedAt = Date.now();
        this.saveSnapshotNow();
        return { room, activationMode: 'spectator' };
      }

      // Promoting Spectator -> Competing Player
      const occupiedSignatures = this.collectOccupiedSignatures(room);
      const isNextRoundPrepared =
        room.status === 'finished' ||
        ((room.status === 'playing' || room.status === 'paused') && room.drawnNumbers.length > 0);
      const targetRoundNumber = isNextRoundPrepared ? room.roundNumber + 1 : room.roundNumber;

      targetPlayer.role = 'player';
      targetPlayer.isReady = false;
      targetPlayer.boards = [
        this.createBoardRecord(
          room.code,
          targetPlayer.id,
          targetRoundNumber,
          1,
          occupiedSignatures,
          isNextRoundPrepared,
        ),
      ];

      room.updatedAt = Date.now();
      this.saveSnapshotNow();
      return {
        room,
        activationMode: isNextRoundPrepared ? 'next_round' : 'immediate',
      };
    });
  }

  public kickMember(
    roomCode: string,
    hostPlayerId: string,
    token: string,
    targetPlayerId: string,
  ): { room: ServerRoom; kickedPlayerName: string; kickedRole: MemberRole } {
    const { room } = this.authenticatePlayer(roomCode, hostPlayerId, token);
    this.assertHost(room, hostPlayerId);

    return this.withRoomLock(room.code, () => {
      const targetPlayer = room.players.get(targetPlayerId);
      if (!targetPlayer) {
        throw new EngineError('ไม่พบสมาชิกที่ต้องการนำออกจากห้อง', 'PLAYER_NOT_FOUND');
      }

      if (targetPlayer.id === room.hostId) {
        throw new EngineError('ไม่สามารถนำผู้ควบคุมเกมออกจากห้องได้', 'HOST_ROLE_LOCKED');
      }

      const kickedPlayerName = targetPlayer.name;
      const kickedRole = targetPlayer.role;

      // Immediately clear boards and remove player from room state
      targetPlayer.boards = [];
      room.players.delete(targetPlayerId);
      this.recordRemovedMemberId(room.code, targetPlayerId);
      this.syncMemberOrderLocked(room);

      // If the round is still active, exclude any live winners belonging to the removed player
      if (room.status !== 'finished') {
        room.winners = room.winners.filter((w) => w.playerId !== targetPlayerId);
      }

      room.updatedAt = Date.now();
      this.saveSnapshotNow();
      return { room, kickedPlayerName, kickedRole };
    });
  }

  public reorderMembers(
    roomCode: string,
    hostPlayerId: string,
    token: string,
    rawOrderedPlayerIds: unknown,
    rawMovingPlayerId?: unknown,
  ): ServerRoom {
    const { room } = this.authenticatePlayer(roomCode, hostPlayerId, token);
    this.assertHost(room, hostPlayerId);

    return this.withRoomLock(room.code, () => {
      if (!Array.isArray(rawOrderedPlayerIds)) {
        throw new EngineError('รูปแบบข้อมูลลำดับผู้เล่นไม่ถูกต้อง', 'INVALID_ORDER');
      }

      if (typeof rawMovingPlayerId === 'string' && rawMovingPlayerId.trim()) {
        const movingId = rawMovingPlayerId.trim();
        if (movingId === room.hostId || !room.players.has(movingId)) {
          throw new EngineError(
            'ผู้เล่นที่ต้องการย้ายออกจากห้องไปแล้ว ไม่สามารถจัดลำดับได้',
            'PLAYER_NOT_FOUND',
          );
        }
      }

      const currentOrder = this.syncMemberOrderLocked(room);
      const recentlyRemoved = this.recentRemovedMemberIds.get(room.code);
      const seen = new Set<string>();
      const nextOrder: string[] = [];

      for (const rawId of rawOrderedPlayerIds) {
        if (typeof rawId !== 'string' || !rawId.trim()) {
          throw new EngineError('รหัสผู้เล่นในลำดับไม่ถูกต้อง', 'INVALID_ORDER');
        }
        const id = rawId.trim();
        if (id === room.hostId || seen.has(id)) {
          throw new EngineError('พบข้อมูลลำดับผู้เล่นซ้ำหรือไม่ถูกต้อง', 'INVALID_ORDER');
        }
        seen.add(id);

        if (room.players.has(id)) {
          nextOrder.push(id);
        } else if (recentlyRemoved?.has(id)) {
          // Concurrent leave/kick while host was reordering: skip departed member safely
          continue;
        } else {
          throw new EngineError('พบรายชื่อผู้เล่นที่ไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง', 'INVALID_ORDER');
        }
      }

      // Preserve any newly joined members who entered concurrently while the host was reordering
      for (const id of currentOrder) {
        if (!seen.has(id) && id !== room.hostId && room.players.has(id)) {
          seen.add(id);
          nextOrder.push(id);
        }
      }

      room.memberOrder = nextOrder;
      room.updatedAt = Date.now();
      this.saveSnapshotNow();
      return room;
    });
  }

  public setPlayerReady(
    roomCode: string,
    actorPlayerId: string,
    token: string,
    targetPlayerId: string | undefined,
    isReady: boolean,
  ): { room: ServerRoom; targetPlayerId: string; isReady: boolean } {
    const { room, player: actor } = this.authenticatePlayer(roomCode, actorPlayerId, token);

    return this.withRoomLock(room.code, () => {
      if (typeof isReady !== 'boolean') {
        throw new EngineError('ค่าสถานะความพร้อมไม่ถูกต้อง', 'INVALID_READY_STATE');
      }

      const effectiveTargetId =
        typeof targetPlayerId === 'string' && targetPlayerId.trim()
          ? targetPlayerId.trim()
          : actor.id;

      if (effectiveTargetId !== actor.id && room.hostId !== actor.id) {
        throw new EngineError(
          'ผู้เล่นสามารถเปลี่ยนสถานะพร้อมได้เฉพาะของตัวเองเท่านั้น',
          'FORBIDDEN',
        );
      }

      if (room.hostId !== actor.id && !isReady) {
        throw new EngineError(
          'ผู้เล่นไม่สามารถยกเลิกสถานะพร้อมเองได้ กรุณาแจ้งผู้ควบคุมห้อง',
          'FORBIDDEN',
        );
      }

      const targetPlayer = room.players.get(effectiveTargetId);
      if (!targetPlayer) {
        throw new EngineError('ไม่พบผู้เล่นที่ต้องการเปลี่ยนสถานะพร้อม', 'PLAYER_NOT_FOUND');
      }

      if (targetPlayer.id === room.hostId) {
        throw new EngineError('ผู้ควบคุมเกมไม่ต้องตั้งสถานะพร้อม', 'HOST_ROLE_LOCKED');
      }

      if (targetPlayer.role === 'spectator') {
        throw new EngineError('ผู้ชมไม่ต้องตั้งสถานะพร้อม', 'SPECTATOR_NO_READY');
      }

      if (room.status !== 'waiting' && room.status !== 'finished') {
        throw new EngineError(
          'ไม่สามารถเปลี่ยนสถานะพร้อมได้หลังจากเกมเริ่มแล้ว',
          'GAME_ALREADY_STARTED',
        );
      }

      if (isReady && !this.hasValidPlayerBoards(targetPlayer)) {
        throw new EngineError(
          `ไม่สามารถตั้งสถานะพร้อมให้ ${targetPlayer.name} ได้ เนื่องจากยังไม่มีตาราง BINGO ที่ถูกต้อง`,
          'INVALID_PLAYER_BOARD',
        );
      }

      targetPlayer.isReady = isReady;
      if (isReady) {
        // Becoming ready clears one-away highlights on ALL of this player's boards permanently for this prep phase
        // (must not reappear even if the host later cancels Ready)
        for (const board of targetPlayer.boards) {
          board.oneAwayCleared = true;
        }
        if (room.readyCountdown.invalidBoardPlayerNames.length > 0) {
          room.readyCountdown.invalidBoardPlayerNames =
            room.readyCountdown.invalidBoardPlayerNames.filter(
              (name) => name !== targetPlayer.name,
            );
        }
      }
      room.updatedAt = Date.now();
      this.saveSnapshotNow();
      return {
        room,
        targetPlayerId: targetPlayer.id,
        isReady: targetPlayer.isReady,
      };
    });
  }

  public setReadyCountdownDuration(
    roomCode: string,
    hostPlayerId: string,
    token: string,
    rawDurationSec: unknown,
  ): { room: ServerRoom } {
    const { room } = this.authenticatePlayer(roomCode, hostPlayerId, token);
    this.assertHost(room, hostPlayerId);

    return this.withRoomLock(room.code, () => {
      if (room.status !== 'waiting' && room.status !== 'finished') {
        throw new EngineError(
          'ตั้งค่าเวลาเตรียมพร้อมได้เฉพาะช่วงเตรียมรอบเท่านั้น',
          'INVALID_STATE',
        );
      }

      const durationSec = this.validateReadyCooldownSec(rawDurationSec);
      room.readyCountdown.defaultDurationSec = durationSec;
      room.updatedAt = Date.now();
      this.saveSnapshotNow();
      return { room };
    });
  }

  public startReadyCountdown(
    roomCode: string,
    hostPlayerId: string,
    token: string,
    rawDurationSec?: unknown,
  ): { room: ServerRoom } {
    const { room } = this.authenticatePlayer(roomCode, hostPlayerId, token);
    this.assertHost(room, hostPlayerId);

    return this.withRoomLock(room.code, () => {
      if (room.status !== 'waiting' && room.status !== 'finished') {
        throw new EngineError(
          'เริ่มนับถอยหลังเตรียมพร้อมได้เฉพาะช่วงเตรียมรอบเท่านั้น',
          'INVALID_STATE',
        );
      }

      if (room.readyCountdown.status === 'running') {
        throw new EngineError(
          'กำลังนับถอยหลังเตรียมพร้อมอยู่แล้ว',
          'COUNTDOWN_ALREADY_RUNNING',
        );
      }

      const durationSec =
        rawDurationSec !== undefined
          ? this.validateReadyCooldownSec(rawDurationSec)
          : this.validateReadyCooldownSec(room.readyCountdown.defaultDurationSec);

      const now = Date.now();
      room.preparationEpoch += 1;
      room.readyCountdown = {
        id: crypto.randomUUID(),
        status: 'running',
        defaultDurationSec: durationSec,
        activeDurationSec: durationSec,
        roundNumber: room.roundNumber,
        preparationEpoch: room.preparationEpoch,
        startedAt: now,
        endsAt: now + durationSec * 1000,
        expiredAt: null,
        invalidBoardPlayerNames: [],
      };
      room.updatedAt = now;
      this.saveSnapshotNow();
      return { room };
    });
  }

  public expireReadyCountdown(
    roomCode: string,
    expectedCountdownId: string,
    expectedRoundNumber: number,
    expectedPreparationEpoch: number,
  ): {
    expired: boolean;
    rescheduleMs?: number;
    room?: ServerRoom;
    autoReadiedPlayerIds?: string[];
    invalidBoardPlayerNames?: string[];
  } {
    const room = this.rooms.get(sanitizeRoomCode(roomCode));
    if (!room) {
      return { expired: false };
    }

    return this.withRoomLock(room.code, () => {
      if (room.status !== 'waiting' && room.status !== 'finished') {
        return { expired: false };
      }

      const rc = room.readyCountdown;
      if (
        rc.status !== 'running' ||
        !rc.id ||
        rc.id !== expectedCountdownId ||
        rc.roundNumber !== expectedRoundNumber ||
        rc.preparationEpoch !== expectedPreparationEpoch ||
        room.roundNumber !== expectedRoundNumber ||
        room.preparationEpoch !== expectedPreparationEpoch ||
        rc.endsAt === null
      ) {
        return { expired: false };
      }

      const now = Date.now();
      if (now < rc.endsAt) {
        return {
          expired: false,
          rescheduleMs: rc.endsAt - now,
        };
      }

      rc.status = 'expired';
      rc.expiredAt = now;

      const autoReadiedPlayerIds: string[] = [];
      const invalidBoardPlayerNames: string[] = [];

      for (const p of room.players.values()) {
        if (p.id === room.hostId || p.role === 'spectator') continue;
        if (p.isReady) continue;

        if (!this.hasValidPlayerBoards(p)) {
          invalidBoardPlayerNames.push(p.name);
          continue;
        }

        // Auto-ready using the latest successfully saved boards without rerolling
        p.isReady = true;
        for (const board of p.boards) {
          board.oneAwayCleared = true;
        }
        autoReadiedPlayerIds.push(p.id);
      }

      rc.invalidBoardPlayerNames = invalidBoardPlayerNames;
      room.updatedAt = now;
      this.saveSnapshotNow();

      return {
        expired: true,
        room,
        autoReadiedPlayerIds,
        invalidBoardPlayerNames,
      };
    });
  }

  public expireReadyCountdownIfDue(roomCode: string): {
    expired: boolean;
    room?: ServerRoom;
    autoReadiedPlayerIds?: string[];
    invalidBoardPlayerNames?: string[];
  } {
    const room = this.rooms.get(sanitizeRoomCode(roomCode));
    if (!room) return { expired: false };
    const rc = room.readyCountdown;
    if (
      (room.status !== 'waiting' && room.status !== 'finished') ||
      rc.status !== 'running' ||
      !rc.id ||
      rc.endsAt === null ||
      Date.now() < rc.endsAt
    ) {
      return { expired: false };
    }
    return this.expireReadyCountdown(
      room.code,
      rc.id,
      rc.roundNumber,
      rc.preparationEpoch,
    );
  }

  public setPlayerBoardCount(
    roomCode: string,
    hostPlayerId: string,
    token: string,
    targetPlayerId: string,
    boardCount: number,
  ): ServerRoom {
    const { room } = this.authenticatePlayer(roomCode, hostPlayerId, token);
    this.assertHost(room, hostPlayerId);

    return this.withRoomLock(room.code, () => {
      if (room.status !== 'waiting' && room.status !== 'finished') {
        throw new EngineError(
          'ปรับจำนวนตารางได้เฉพาะก่อนเริ่มเกมหรือหลังจบเกมแล้วเท่านั้น',
          'INVALID_STATE',
        );
      }

      if (
        typeof boardCount !== 'number' ||
        !Number.isInteger(boardCount) ||
        boardCount < MIN_BOARDS_PER_PLAYER ||
        boardCount > this.maxBoardsPerPlayer
      ) {
        throw new EngineError(
          `จำนวนตารางต่อผู้เล่นต้องอยู่ระหว่าง ${MIN_BOARDS_PER_PLAYER} ถึง ${this.maxBoardsPerPlayer} ตาราง`,
          'INVALID_BOARD_COUNT',
        );
      }

      const targetPlayer = room.players.get(targetPlayerId);
      if (!targetPlayer) {
        throw new EngineError('ไม่พบผู้เล่นที่ต้องการปรับจำนวนตาราง', 'PLAYER_NOT_FOUND');
      }

      if (targetPlayer.id === room.hostId) {
        throw new EngineError('ผู้ควบคุมเกมไม่มีตารางสำหรับร่วมแข่งขัน', 'HOST_NO_BOARD');
      }

      if (targetPlayer.role === 'spectator') {
        throw new EngineError(
          'สมาชิกคนนี้อยู่ในโหมดผู้ชม กรุณาเปลี่ยนสถานะเป็นผู้เล่นแข่งขันก่อนปรับจำนวนตาราง',
          'SPECTATOR_NO_BOARD',
        );
      }

      // Freeze finished round results/boards BEFORE adjusting boards for the next round
      if (room.status === 'finished') {
        this.captureFinishedRoundSnapshot(room);
      }

      const currentCount = targetPlayer.boards.length;
      if (boardCount === currentCount) {
        return room;
      }

      if (boardCount > currentCount) {
        const occupiedSignatures = this.collectOccupiedSignatures(room);
        const targetRoundNumber =
          room.status === 'finished' ? room.roundNumber + 1 : room.roundNumber;
        const preparedFlag = room.status === 'finished';

        for (let boardNumber = currentCount + 1; boardNumber <= boardCount; boardNumber++) {
          targetPlayer.boards.push(
            this.createBoardRecord(
              room.code,
              targetPlayer.id,
              targetRoundNumber,
              boardNumber,
              occupiedSignatures,
              preparedFlag,
            ),
          );
        }
      } else {
        // Remove tail-end boards only, preserving earlier boards untouched
        targetPlayer.boards = targetPlayer.boards
          .slice(0, boardCount)
          .map((b, idx) => ({ ...b, boardNumber: idx + 1 }));
      }

      targetPlayer.isReady = false;
      room.updatedAt = Date.now();
      this.saveSnapshotNow();
      return room;
    });
  }

  public startGame(roomCode: string, playerId: string, token: string): ServerRoom {
    const { room } = this.authenticatePlayer(roomCode, playerId, token);
    this.assertHost(room, playerId);

    return this.withRoomLock(room.code, () => {
      if (room.status === 'playing') {
        throw new EngineError('เกมกำลังดำเนินอยู่แล้ว', 'ALREADY_PLAYING');
      }
      if (room.status === 'paused') {
        throw new EngineError('เกมถูกหยุดชั่วคราวอยู่ กรุณากดเล่นต่อ', 'INVALID_STATE');
      }
      if (room.status === 'finished') {
        return this.restartRoomLocked(room);
      }

      this.assertAllPlayersReadyLocked(room);

      room.status = 'playing';
      this.resetReadyCountdownLocked(room, true);
      if (room.autoDrawEnabled && room.drawnNumbers.length < 75) {
        room.autoDrawNextAt = Date.now() + room.autoDrawIntervalSec * 1000;
      } else {
        room.autoDrawNextAt = null;
      }
      for (const p of room.players.values()) {
        for (const b of p.boards) {
          b.hasPreparedNextBoard = false;
          b.oneAwayCleared = false;
        }
      }
      room.updatedAt = Date.now();
      this.saveSnapshotNow();
      return room;
    });
  }

  public pauseGame(roomCode: string, playerId: string, token: string): ServerRoom {
    const { room } = this.authenticatePlayer(roomCode, playerId, token);
    this.assertHost(room, playerId);

    return this.withRoomLock(room.code, () => {
      if (room.status !== 'playing') {
        throw new EngineError('สามารถหยุดชั่วคราวได้เฉพาะขณะกำลังเล่นเท่านั้น', 'INVALID_STATE');
      }

      room.status = 'paused';
      room.autoDrawNextAt = null;
      room.updatedAt = Date.now();
      this.saveSnapshotNow();
      return room;
    });
  }

  public resumeGame(roomCode: string, playerId: string, token: string): ServerRoom {
    const { room } = this.authenticatePlayer(roomCode, playerId, token);
    this.assertHost(room, playerId);

    return this.withRoomLock(room.code, () => {
      if (room.status !== 'paused') {
        throw new EngineError('เกมไม่ได้อยู่ในสถานะหยุดชั่วคราว', 'INVALID_STATE');
      }

      room.status = 'playing';
      if (room.autoDrawEnabled && room.drawnNumbers.length < 75) {
        room.autoDrawNextAt = Date.now() + room.autoDrawIntervalSec * 1000;
      } else {
        room.autoDrawNextAt = null;
      }
      room.updatedAt = Date.now();
      this.saveSnapshotNow();
      return room;
    });
  }

  public endGame(roomCode: string, playerId: string, token: string): ServerRoom {
    const { room } = this.authenticatePlayer(roomCode, playerId, token);
    this.assertHost(room, playerId);

    return this.withRoomLock(room.code, () => {
      if (room.status === 'waiting') {
        throw new EngineError('เกมยังไม่เริ่ม จึงไม่สามารถจบเกมได้', 'INVALID_STATE');
      }

      room.autoDrawEnabled = false;
      room.autoDrawNextAt = null;

      if (room.status !== 'finished') {
        this.transitionToFinishedLocked(room);
        room.updatedAt = Date.now();
        this.saveSnapshotNow();
      }
      return room;
    });
  }

  public restartGame(roomCode: string, playerId: string, token: string): ServerRoom {
    const { room } = this.authenticatePlayer(roomCode, playerId, token);
    this.assertHost(room, playerId);

    return this.withRoomLock(room.code, () => {
      return this.restartRoomLocked(room);
    });
  }

  public setAutoDraw(
    roomCode: string,
    playerId: string,
    token: string,
    options: { enabled?: boolean; intervalSec?: number },
  ): ServerRoom {
    const { room } = this.authenticatePlayer(roomCode, playerId, token);
    this.assertHost(room, playerId);

    return this.withRoomLock(room.code, () => {
      if (typeof options.intervalSec !== 'undefined') {
        if (typeof options.intervalSec !== 'number' || !Number.isFinite(options.intervalSec)) {
          throw new EngineError(
            `ช่วงเวลาสุ่มอัตโนมัติต้องอยู่ระหว่าง ${MIN_AUTO_DRAW_SEC} ถึง ${MAX_AUTO_DRAW_SEC} วินาที`,
            'INVALID_INTERVAL',
          );
        }
        room.autoDrawIntervalSec = clampAutoDrawInterval(options.intervalSec);
        if (room.autoDrawEnabled && room.status === 'playing' && room.drawnNumbers.length < 75) {
          room.autoDrawNextAt = Date.now() + room.autoDrawIntervalSec * 1000;
        }
      }

      if (typeof options.enabled === 'boolean') {
        if (options.enabled) {
          if (room.status === 'finished' || room.drawnNumbers.length >= 75) {
            throw new EngineError(
              'ไม่สามารถเปิดสุ่มอัตโนมัติได้ เนื่องจากเกมรอบนี้จบลงแล้ว',
              'INVALID_STATE',
            );
          }
          if (room.winners.length > 0 && room.settings.stopOnWin) {
            throw new EngineError(
              'มีผู้ชนะบิงโกแล้ว ไม่สามารถเปิดสุ่มอัตโนมัติได้',
              'GAME_ALREADY_WON',
            );
          }
          room.autoDrawEnabled = true;
          room.autoDrawNextAt =
            room.status === 'playing'
              ? Date.now() + room.autoDrawIntervalSec * 1000
              : null;
        } else {
          room.autoDrawEnabled = false;
          room.autoDrawNextAt = null;
        }
      }

      room.updatedAt = Date.now();
      this.saveSnapshotNow();
      return room;
    });
  }

  public rerollBoard(
    roomCode: string,
    playerId: string,
    token: string,
    boardId?: string,
  ): { room: ServerRoom; state: ClientGameState; rerolledBoardId: string } {
    const { room, player } = this.authenticatePlayer(roomCode, playerId, token);

    return this.withRoomLock(room.code, () => {
      if (room.hostId === player.id) {
        throw new EngineError(
          'ผู้สร้างห้องเป็นผู้ควบคุมเกม ไม่มีตารางส่วนตัวให้สุ่ม',
          'HOST_NO_BOARD',
        );
      }

      if (player.role === 'spectator') {
        throw new EngineError(
          'คุณอยู่ในโหมดผู้ชม ไม่มีตารางส่วนตัวให้สุ่ม',
          'SPECTATOR_NO_BOARD',
        );
      }

      if (room.status !== 'waiting' && room.status !== 'finished') {
        throw new EngineError(
          'ไม่สามารถสุ่มตารางใหม่ได้ เนื่องจากเกมเริ่มแล้ว',
          'GAME_ALREADY_STARTED',
        );
      }

      if (player.isReady) {
        throw new EngineError(
          'ยืนยันพร้อมแล้ว ไม่สามารถสุ่มตารางใหม่ได้ กรุณาแจ้งผู้ควบคุมห้อง',
          'PLAYER_READY_LOCKED',
        );
      }

      const targetIndex = boardId
        ? player.boards.findIndex((b) => b.id === boardId)
        : 0;
      if (targetIndex < 0 || !player.boards[targetIndex]) {
        throw new EngineError('ไม่พบตารางที่ต้องการสุ่มใหม่', 'BOARD_NOT_FOUND');
      }

      if (room.status === 'finished') {
        this.captureFinishedRoundSnapshot(room);
      }

      // Exclude all competing players' current/prepared boards AND finished-round boards
      // so the new board differs from everyone else's AND the player's own previous/sibling boards.
      const excludedSignatures = this.collectOccupiedSignatures(room);
      const targetBoard = player.boards[targetIndex];
      const nextLayout = this.generateUniqueBoardForRoom(excludedSignatures);

      const nextRoundNumber =
        room.status === 'finished' ? room.roundNumber + 1 : room.roundNumber;
      const nextBoardId =
        room.status === 'finished'
          ? createBoardId(room.code, nextRoundNumber)
          : targetBoard.id;

      player.boards[targetIndex] = {
        id: nextBoardId,
        boardNumber: targetIndex + 1,
        roomCode: room.code,
        playerId: player.id,
        roundNumber: nextRoundNumber,
        board: nextLayout,
        marked: createInitialMarked(),
        winningCells: [],
        hasPreparedNextBoard: room.status === 'finished',
        oneAwayCleared: true,
      };
      player.isReady = false;

      room.updatedAt = Date.now();
      this.saveSnapshotNow();

      return {
        room,
        state: this.toClientState(room, playerId),
        rerolledBoardId: nextBoardId,
      };
    });
  }

  public updateSettings(
    roomCode: string,
    playerId: string,
    token: string,
    partial: Partial<RoomSettings>,
  ): { room: ServerRoom; newWinners: WinnerInfo[] } {
    const { room } = this.authenticatePlayer(roomCode, playerId, token);
    this.assertHost(room, playerId);

    return this.withRoomLock(room.code, () => {
      const touchesPreGameRules =
        typeof partial.allowFourCorners === 'boolean' ||
        typeof partial.allowUnmark === 'boolean' ||
        typeof partial.stopOnWin === 'boolean';

      if (touchesPreGameRules && (room.status === 'playing' || room.status === 'paused')) {
        throw new EngineError('ไม่สามารถเปลี่ยนกติกาขณะกำลังเล่นได้', 'INVALID_STATE');
      }

      if (
        typeof partial.autoMarkEnabled !== 'undefined' &&
        typeof partial.autoMarkEnabled !== 'boolean'
      ) {
        throw new EngineError('ค่าการติ๊กอัตโนมัติไม่ถูกต้อง', 'INVALID_SETTINGS');
      }

      if (
        typeof partial.highlightOneAwayEnabled !== 'undefined' &&
        typeof partial.highlightOneAwayEnabled !== 'boolean'
      ) {
        throw new EngineError('ค่าการตั้งค่าไฮไลท์ช่องที่รอบิงโกไม่ถูกต้อง', 'INVALID_SETTINGS');
      }

      const nextAutoMark =
        typeof partial.autoMarkEnabled === 'boolean'
          ? partial.autoMarkEnabled
          : (room.settings.autoMarkEnabled ?? true);

      const nextHighlightOneAway =
        typeof partial.highlightOneAwayEnabled === 'boolean'
          ? partial.highlightOneAwayEnabled
          : (room.settings.highlightOneAwayEnabled ?? true);

      room.settings = {
        allowFourCorners:
          typeof partial.allowFourCorners === 'boolean'
            ? partial.allowFourCorners
            : room.settings.allowFourCorners,
        allowUnmark:
          typeof partial.allowUnmark === 'boolean'
            ? partial.allowUnmark
            : room.settings.allowUnmark,
        stopOnWin:
          typeof partial.stopOnWin === 'boolean' ? partial.stopOnWin : room.settings.stopOnWin,
        autoMarkEnabled: nextAutoMark,
        highlightOneAwayEnabled: nextHighlightOneAway,
        defaultJoinRole:
          partial.defaultJoinRole === 'spectator' || partial.defaultJoinRole === 'player'
            ? partial.defaultJoinRole
            : (room.settings.defaultJoinRole ?? 'player'),
      };

      let newWinners: WinnerInfo[] = [];
      // When auto-mark is enabled mid-round, backfill all drawn numbers across active boards
      if (nextAutoMark && (room.status === 'playing' || room.status === 'paused')) {
        newWinners = this.syncMarksAndEvaluateWinnersLocked(room);
        if (newWinners.length > 0 && room.settings.stopOnWin) {
          this.transitionToFinishedLocked(room);
        }
      }

      room.updatedAt = Date.now();
      this.saveSnapshotNow();
      return { room, newWinners };
    });
  }

  private syncMarksAndEvaluateWinnersLocked(room: ServerRoom): WinnerInfo[] {
    const drawnSet = new Set(room.drawnNumbers);
    const isAutoMark = room.settings.autoMarkEnabled !== false;
    const newWinners: WinnerInfo[] = [];

    for (const player of room.players.values()) {
      if (player.id === room.hostId || player.role === 'spectator' || player.boards.length === 0) {
        continue;
      }

      for (const boardItem of player.boards) {
        if (boardItem.roundNumber !== room.roundNumber || boardItem.hasPreparedNextBoard) {
          continue;
        }

        // Always keep center FREE marked; auto-mark drawn numbers only when autoMarkEnabled is ON
        if (boardItem.marked[2]) {
          boardItem.marked[2][2] = true;
        }
        if (isAutoMark) {
          for (let r = 0; r < 5; r++) {
            for (let c = 0; c < 5; c++) {
              if (r === 2 && c === 2) {
                boardItem.marked[r][c] = true;
              } else {
                const cellVal = boardItem.board[r][c];
                boardItem.marked[r][c] = typeof cellVal === 'number' && drawnSet.has(cellVal);
              }
            }
          }
        }
      }
    }

    // Evaluate BINGO across all competing players and all boards after marks update
    for (const player of room.players.values()) {
      if (player.id === room.hostId || player.role === 'spectator' || player.boards.length === 0) {
        continue;
      }

      for (const boardItem of player.boards) {
        if (boardItem.roundNumber !== room.roundNumber || boardItem.hasPreparedNextBoard) {
          continue;
        }

        const alreadyWonThisBoard = room.winners.some((w) => w.boardId === boardItem.id);
        if (alreadyWonThisBoard) continue;

        const winResult = evaluateBingoWin(
          boardItem.board,
          boardItem.marked,
          room.drawnNumbers,
          room.settings.allowFourCorners,
        );

        if (winResult) {
          boardItem.winningCells = winResult.winningCells.map(([r, c]) => [r, c] as [number, number]);
          const winnerInfo: WinnerInfo = {
            playerId: player.id,
            playerName: player.name,
            boardId: boardItem.id,
            boardNumber: boardItem.boardNumber,
            roundNumber: room.roundNumber,
            roomCode: room.code,
            patternType: winResult.patternType,
            patternLabel: winResult.patternLabel,
            winningLines: winResult.winningLines?.map((l) => ({ ...l })),
            winningCells: winResult.winningCells.map(([r, c]) => [r, c] as [number, number]),
            boardSnapshot: boardItem.board.map((row) => [...row]),
            markedSnapshot: boardItem.marked.map((row) => [...row]),
            drawnNumbersAtWin: [...room.drawnNumbers],
            winningNumber: room.currentNumber,
            wonAtDrawCount: room.drawnNumbers.length,
            wonAt: Date.now(),
          };
          room.winners.push(winnerInfo);
          newWinners.push(winnerInfo);
        }
      }
    }

    return newWinners;
  }

  private drawNextNumberLocked(room: ServerRoom): { drawnNumber: number; newWinners: WinnerInfo[] } {
    if (room.status !== 'playing') {
      throw new EngineError('กรุณาเริ่มเกมหรือกดเล่นต่อก่อนสุ่มตัวเลข', 'NOT_PLAYING');
    }

    if (room.winners.length > 0 && room.settings.stopOnWin) {
      room.autoDrawEnabled = false;
      room.autoDrawNextAt = null;
      throw new EngineError('มีผู้ชนะบิงโกแล้ว เกมหยุดการสุ่มตัวเลขแล้ว', 'GAME_ALREADY_WON');
    }

    const drawnSet = new Set(room.drawnNumbers);
    const remaining: number[] = [];
    for (let n = 1; n <= 75; n++) {
      if (!drawnSet.has(n)) remaining.push(n);
    }

    if (remaining.length === 0) {
      this.transitionToFinishedLocked(room);
      room.updatedAt = Date.now();
      this.saveSnapshotNow();
      throw new EngineError('สุ่มตัวเลขครบทั้ง 75 ตัวแล้ว', 'ALL_DRAWN');
    }

    const picked = remaining[crypto.randomInt(0, remaining.length)];
    room.drawnNumbers.push(picked);
    room.currentNumber = picked;

    const newWinners = this.syncMarksAndEvaluateWinnersLocked(room);

    if (newWinners.length > 0 && room.settings.stopOnWin) {
      this.transitionToFinishedLocked(room);
      room.updatedAt = Date.now();
      this.saveSnapshotNow();
    } else if (room.drawnNumbers.length >= 75) {
      // All 75 numbers have been drawn (0/75 left): stop auto-draw & mark round finished
      this.transitionToFinishedLocked(room);
      room.updatedAt = Date.now();
      this.saveSnapshotNow();
    } else if (room.autoDrawEnabled && room.status === 'playing') {
      // Reset countdown timer after every draw (manual or automatic)
      room.autoDrawNextAt = Date.now() + room.autoDrawIntervalSec * 1000;
      room.updatedAt = Date.now();
      this.schedulePersist();
    } else {
      room.autoDrawNextAt = null;
      room.updatedAt = Date.now();
      this.schedulePersist();
    }

    return { drawnNumber: picked, newWinners };
  }

  public drawNextNumber(
    roomCode: string,
    playerId: string,
    token: string,
  ): { room: ServerRoom; drawnNumber: number; newWinners: WinnerInfo[] } {
    const { room } = this.authenticatePlayer(roomCode, playerId, token);
    this.assertHost(room, playerId);

    return this.withRoomLock(room.code, () => {
      const { drawnNumber, newWinners } = this.drawNextNumberLocked(room);
      return { room, drawnNumber, newWinners };
    });
  }

  public drawNextNumberAuto(
    roomCode: string,
  ): { room: ServerRoom; drawnNumber: number | null; finishedAll: boolean; newWinners: WinnerInfo[] } {
    const room = this.rooms.get(sanitizeRoomCode(roomCode));
    if (!room) {
      return {
        room: undefined as unknown as ServerRoom,
        drawnNumber: null,
        finishedAll: true,
        newWinners: [],
      };
    }

    return this.withRoomLock(room.code, () => {
      if (room.status !== 'playing' || !room.autoDrawEnabled) {
        room.autoDrawNextAt = null;
        return {
          room,
          drawnNumber: null,
          finishedAll: room.status === 'finished',
          newWinners: [],
        };
      }

      if (room.drawnNumbers.length >= 75) {
        this.transitionToFinishedLocked(room);
        room.updatedAt = Date.now();
        this.saveSnapshotNow();
        return { room, drawnNumber: null, finishedAll: true, newWinners: [] };
      }

      try {
        const { drawnNumber, newWinners } = this.drawNextNumberLocked(room);
        return {
          room,
          drawnNumber,
          finishedAll: (room.status as GameStatus) === 'finished' || room.drawnNumbers.length >= 75,
          newWinners,
        };
      } catch {
        room.autoDrawEnabled = false;
        room.autoDrawNextAt = null;
        return {
          room,
          drawnNumber: null,
          finishedAll: (room.status as GameStatus) === 'finished' || room.drawnNumbers.length >= 75,
          newWinners: [],
        };
      }
    });
  }

  public toggleMark(
    roomCode: string,
    playerId: string,
    token: string,
    row: number,
    col: number,
    boardId?: string,
  ): { room: ServerRoom; newWinners: WinnerInfo[] } {
    const { room, player } = this.authenticatePlayer(roomCode, playerId, token);

    return this.withRoomLock(room.code, () => {
      if (room.hostId === player.id) {
        throw new EngineError(
          'ผู้สร้างห้องเป็นผู้ควบคุมเกม ไม่มีตารางส่วนตัวสำหรับทำเครื่องหมายหรือร่วมแข่งขัน',
          'HOST_NO_BOARD',
        );
      }

      if (player.role === 'spectator' || player.boards.length === 0) {
        throw new EngineError(
          'คุณอยู่ในโหมดผู้ชม ไม่มีตาราง BINGO ส่วนตัวและไม่สามารถประกาศ BINGO ได้',
          'SPECTATOR_NO_BOARD',
        );
      }

      if (room.status !== 'playing') {
        throw new EngineError('ทำเครื่องหมายได้เฉพาะขณะที่เกมกำลังเล่นอยู่', 'NOT_PLAYING');
      }

      const targetBoard = boardId
        ? player.boards.find((b) => b.id === boardId)
        : player.boards[0];
      if (!targetBoard) {
        throw new EngineError('ไม่พบตารางที่ต้องการทำเครื่องหมาย', 'BOARD_NOT_FOUND');
      }

      if (targetBoard.roundNumber !== room.roundNumber || targetBoard.hasPreparedNextBoard) {
        throw new EngineError('ตารางนี้จะเริ่มใช้งานในรอบถัดไป', 'BOARD_NOT_ACTIVE');
      }

      if (
        !Number.isInteger(row) ||
        !Number.isInteger(col) ||
        row < 0 ||
        row > 4 ||
        col < 0 ||
        col > 4
      ) {
        throw new EngineError('ตำแหน่งช่องในตารางไม่ถูกต้อง', 'INVALID_CELL');
      }

      if (row === 2 && col === 2) {
        throw new EngineError('ช่องตรงกลาง FREE ถูกเลือกไว้โดยอัตโนมัติแล้ว', 'FREE_SPACE');
      }

      const cellValue = targetBoard.board[row][col];
      const isCurrentlyMarked = targetBoard.marked[row][col];
      const isAutoMark = room.settings.autoMarkEnabled !== false;

      if (!isCurrentlyMarked) {
        if (typeof cellValue !== 'number' || !room.drawnNumbers.includes(cellValue)) {
          throw new EngineError(
            `เลข ${cellValue} ยังไม่ถูกสุ่มออก ไม่สามารถทำเครื่องหมายได้`,
            'NUMBER_NOT_DRAWN',
          );
        }
        targetBoard.marked[row][col] = true;
      } else if (isAutoMark) {
        throw new EngineError(
          'ระบบเปิดติ๊กอัตโนมัติอยู่ ไม่สามารถยกเลิกเครื่องหมายได้',
          'DRAWN_NUMBER_LOCKED',
        );
      } else {
        if (room.winners.some((w) => w.boardId === targetBoard.id)) {
          throw new EngineError(
            'ตารางนี้ชนะ BINGO แล้ว ไม่สามารถแก้ไขเครื่องหมายได้',
            'BOARD_ALREADY_WON',
          );
        }
        targetBoard.marked[row][col] = false;
      }

      const newWinners = this.syncMarksAndEvaluateWinnersLocked(room);

      let transitionedToFinished = false;
      if (newWinners.length > 0 && room.settings.stopOnWin) {
        this.transitionToFinishedLocked(room);
        transitionedToFinished = true;
      }

      room.updatedAt = Date.now();
      if (transitionedToFinished) {
        this.saveSnapshotNow();
      } else {
        this.schedulePersist();
      }

      return { room, newWinners };
    });
  }

  public buildSharedBroadcastContext(
    room: ServerRoom,
    includeHostPreviews = true,
  ): SharedBroadcastContext {
    const snapshot =
      room.status === 'finished' ? room.finishedRoundSnapshot ?? null : null;
    const winnerIds = new Set(room.winners.map((w) => w.playerId));
    const winnerBoardIds = new Set(room.winners.map((w) => w.boardId));
    const shouldAttachBoardPreview =
      includeHostPreviews &&
      (room.status === 'waiting' || room.status === 'finished');

    const hostPlayer = room.players.get(room.hostId);
    const orderedMemberIds = this.syncMemberOrderLocked(room);
    const sortedPlayers: ServerPlayer[] = [];
    if (hostPlayer) {
      sortedPlayers.push(hostPlayer);
    }
    for (const memberId of orderedMemberIds) {
      const member = room.players.get(memberId);
      if (member && member.id !== room.hostId) {
        sortedPlayers.push(member);
      }
    }

    const publicPlayers: PublicPlayer[] = [];
    const hostPublicPlayers: PublicPlayer[] = [];

    for (const p of sortedPlayers) {
      if (p.id === room.hostId) {
        const hostPublic: PublicPlayer = {
          id: p.id,
          name: p.name,
          role: 'host',
          isHost: true,
          connected: p.connected,
          boardCount: 0,
          markedCount: 0,
          hasBingo: false,
          isReady: false,
          hasPreparedNextBoard: false,
          boards: [],
          joinedAt: p.joinedAt,
        };
        publicPlayers.push(hostPublic);
        hostPublicPlayers.push(hostPublic);
        continue;
      }

      if (p.role === 'spectator') {
        const spectatorPublic: PublicPlayer = {
          id: p.id,
          name: p.name,
          role: 'spectator',
          isHost: false,
          connected: p.connected,
          boardCount: 0,
          markedCount: 0,
          hasBingo: false,
          isReady: false,
          hasPreparedNextBoard: false,
          boards: [],
          joinedAt: p.joinedAt,
        };
        publicPlayers.push(spectatorPublic);
        hostPublicPlayers.push(spectatorPublic);
        continue;
      }

      const snap = snapshot?.players[p.id];
      const snapBoardById = snap?.boards
        ? new Map(snap.boards.map((b) => [b.id, b]))
        : null;

      let bestMarkedCount = 0;
      let hasPreparedAny = false;
      let allMatchSnapshot = Boolean(snap);
      const baseBoardSummaries: PublicPlayerBoardSummary[] = [];
      const hostBoardSummaries: PublicPlayerBoardSummary[] = [];

      for (const b of p.boards) {
        if (b.hasPreparedNextBoard) {
          hasPreparedAny = true;
          allMatchSnapshot = false;
        }
        const snapBoard = snapBoardById?.get(b.id);
        const markedCount =
          snapBoard && !b.hasPreparedNextBoard
            ? snapBoard.markedCount
            : countMarkedCells(b.marked);
        if (markedCount > bestMarkedCount) {
          bestMarkedCount = markedCount;
        }
        const hasBingo = snapBoard ? snapBoard.hasBingo : winnerBoardIds.has(b.id);

        const summary: PublicPlayerBoardSummary = {
          id: b.id,
          boardNumber: b.boardNumber,
          markedCount,
          hasBingo,
        };
        baseBoardSummaries.push(summary);

        if (shouldAttachBoardPreview) {
          hostBoardSummaries.push({
            ...summary,
            boardPreview: b.board.map((row) => [...row]),
          });
        }
      }

      if (snap && allMatchSnapshot) {
        bestMarkedCount = snap.markedCount;
      }

      const hasBingoPlayer = snap ? snap.hasBingo : winnerIds.has(p.id);
      const basePlayer: PublicPlayer = {
        id: p.id,
        name: p.name,
        role: 'player',
        isHost: false,
        connected: p.connected,
        boardCount: p.boards.length,
        markedCount: bestMarkedCount,
        hasBingo: hasBingoPlayer,
        isReady: Boolean(p.isReady),
        hasPreparedNextBoard: hasPreparedAny,
        boards: baseBoardSummaries,
        joinedAt: p.joinedAt,
      };
      publicPlayers.push(basePlayer);

      if (shouldAttachBoardPreview) {
        hostPublicPlayers.push({
          ...basePlayer,
          boards: hostBoardSummaries,
        });
      } else {
        hostPublicPlayers.push(basePlayer);
      }
    }

    const now = Date.now();
    const remainingMs =
      room.autoDrawEnabled &&
      room.status === 'playing' &&
      room.autoDrawNextAt !== null &&
      room.drawnNumbers.length < 75
        ? Math.max(0, room.autoDrawNextAt - now)
        : null;

    const rc = room.readyCountdown;
    const isPrepStatus = room.status === 'waiting' || room.status === 'finished';
    const isCountdownRunning = isPrepStatus && rc.status === 'running' && rc.endsAt !== null;
    const readyCountdown: ReadyCountdownState = {
      id: isPrepStatus ? rc.id : null,
      status: isPrepStatus ? rc.status : 'idle',
      durationSec: rc.defaultDurationSec,
      activeDurationSec: isPrepStatus ? rc.activeDurationSec : null,
      roundNumber: rc.roundNumber,
      preparationEpoch: rc.preparationEpoch,
      startedAt: isCountdownRunning ? rc.startedAt : null,
      endsAt: isCountdownRunning ? rc.endsAt : null,
      remainingMs: isCountdownRunning && rc.endsAt !== null ? Math.max(0, rc.endsAt - now) : null,
      serverNow: now,
      invalidBoardPlayerNames: isPrepStatus ? [...rc.invalidBoardPlayerNames] : [],
    };

    const cloneWinner = (w: WinnerInfo): WinnerInfo => ({
      ...w,
      winningLines: w.winningLines?.map((l) => ({ ...l })),
      winningCells: w.winningCells.map(([r, c]) => [r, c] as [number, number]),
      boardSnapshot: w.boardSnapshot?.map((row) => [...row]),
      markedSnapshot: w.markedSnapshot?.map((row) => [...row]),
      drawnNumbersAtWin: w.drawnNumbersAtWin ? [...w.drawnNumbersAtWin] : undefined,
    });

    const pastRoundWinners: PastRoundWinnerSummary[] = (room.roundHistory ?? [])
      .filter((h) => h.roundNumber < room.roundNumber && h.winners.length > 0)
      .map((h) => ({
        roundNumber: h.roundNumber,
        drawnNumbers: [...h.drawnNumbers],
        winners: h.winners.map(cloneWinner),
      }));

    return {
      publicPlayers,
      hostPublicPlayers,
      drawnNumbers: [...room.drawnNumbers],
      winners: room.winners.map(cloneWinner),
      pastRoundWinners,
      settings: {
        ...room.settings,
        autoMarkEnabled: room.settings.autoMarkEnabled !== false,
        highlightOneAwayEnabled: room.settings.highlightOneAwayEnabled !== false,
        defaultJoinRole: room.settings.defaultJoinRole ?? 'player',
      },
      remainingMs,
      readyCountdown,
    };
  }

  public toClientStateFromShared(
    shared: SharedBroadcastContext,
    room: ServerRoom,
    targetPlayerId: string,
  ): ClientGameState {
    const targetPlayer = room.players.get(targetPlayerId);
    if (!targetPlayer) {
      throw new EngineError('ไม่พบข้อมูลผู้เล่นในห้องนี้', 'PLAYER_NOT_FOUND');
    }

    const targetIsHost = targetPlayer.id === room.hostId;
    const targetRole: MemberRole = targetIsHost
      ? 'host'
      : targetPlayer.role === 'spectator'
        ? 'spectator'
        : 'player';
    const myBoards: ClientPlayerBoard[] =
      targetRole !== 'player'
        ? []
        : targetPlayer.boards.map((b) => ({
            id: b.id,
            boardNumber: b.boardNumber,
            roomCode: b.roomCode,
            playerId: b.playerId,
            roundNumber: b.roundNumber,
            board: b.board.map((row) => [...row]),
            marked: b.marked.map((row) => [...row]),
            winningCells: b.winningCells.map(([r, c]) => [r, c] as [number, number]),
            hasPreparedNextBoard: Boolean(b.hasPreparedNextBoard),
            oneAwayCleared: Boolean(b.oneAwayCleared),
          }));

    return {
      roomCode: room.code,
      status: room.status,
      settings: shared.settings,
      hostId: room.hostId,
      drawnNumbers: shared.drawnNumbers,
      currentNumber: room.currentNumber,
      players: targetIsHost ? shared.hostPublicPlayers : shared.publicPlayers,
      winners: shared.winners,
      pastRoundWinners: shared.pastRoundWinners,
      me: {
        id: targetPlayer.id,
        name: targetPlayer.name,
        role: targetRole,
        isHost: targetIsHost,
        isReady: targetRole === 'player' ? Boolean(targetPlayer.isReady) : false,
        boards: myBoards,
        hasPreparedNextBoard:
          targetRole !== 'player'
            ? false
            : targetPlayer.boards.some((b) => Boolean(b.hasPreparedNextBoard)),
      },
      roundNumber: room.roundNumber,
      maxPlayers: this.maxPlayersLimit,
      maxBoardsPerPlayer: this.maxBoardsPerPlayer,
      autoDraw: {
        enabled: room.autoDrawEnabled,
        intervalSec: room.autoDrawIntervalSec,
        remainingMs: shared.remainingMs,
      },
      readyCountdown: {
        ...shared.readyCountdown,
        invalidBoardPlayerNames: targetIsHost ? shared.readyCountdown.invalidBoardPlayerNames : [],
      },
    };
  }

  public toClientState(room: ServerRoom, targetPlayerId: string): ClientGameState {
    const targetPlayer = room.players.get(targetPlayerId);
    if (!targetPlayer) {
      throw new EngineError('ไม่พบข้อมูลผู้เล่นในห้องนี้', 'PLAYER_NOT_FOUND');
    }
    const shared = this.buildSharedBroadcastContext(room, targetPlayer.id === room.hostId);
    return this.toClientStateFromShared(shared, room, targetPlayerId);
  }
}
