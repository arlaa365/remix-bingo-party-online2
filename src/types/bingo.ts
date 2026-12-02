export type BingoLetter = 'B' | 'I' | 'N' | 'G' | 'O';

export type BingoCellValue = number | 'FREE';

export type GameStatus = 'waiting' | 'playing' | 'paused' | 'finished';

export type WinPatternType = 'row' | 'col' | 'diagonal' | 'four_corners';

export const MIN_AUTO_DRAW_SEC = 3;
export const MAX_AUTO_DRAW_SEC = 180;
export const DEFAULT_AUTO_DRAW_SEC = 5;

export function clampAutoDrawInterval(sec: number): number {
  if (!Number.isFinite(sec)) return DEFAULT_AUTO_DRAW_SEC;
  return Math.min(MAX_AUTO_DRAW_SEC, Math.max(MIN_AUTO_DRAW_SEC, Math.round(sec)));
}

export type MemberRole = 'host' | 'player' | 'spectator';

export const MIN_BOARDS_PER_PLAYER = 1;
export const DEFAULT_MAX_BOARDS_PER_PLAYER = 10;
export const DEFAULT_MAX_PLAYERS = 60;

export const MIN_READY_COOLDOWN_SEC = 1;
export const MAX_READY_COOLDOWN_SEC = 86400;
export const DEFAULT_READY_COOLDOWN_SEC = 30;

export type ReadyCountdownStatus = 'idle' | 'running' | 'expired';

export interface ReadyCountdownState {
  id: string | null;
  status: ReadyCountdownStatus;
  durationSec: number;
  activeDurationSec: number | null;
  roundNumber: number;
  preparationEpoch: number;
  startedAt: number | null;
  endsAt: number | null;
  remainingMs: number | null;
  serverNow: number;
  invalidBoardPlayerNames: string[];
}

export function formatCountdownTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export interface RoomSettings {
  allowFourCorners: boolean;
  allowUnmark: boolean;
  stopOnWin: boolean;
  autoMarkEnabled?: boolean;
  highlightOneAwayEnabled?: boolean;
  defaultJoinRole?: 'player' | 'spectator';
}

export interface AutoDrawState {
  enabled: boolean;
  intervalSec: number;
  remainingMs: number | null;
}

export interface PublicPlayerBoardSummary {
  id: string;
  boardNumber: number;
  markedCount: number;
  hasBingo: boolean;
  boardPreview?: BingoCellValue[][];
}

export interface PublicPlayer {
  id: string;
  name: string;
  role: MemberRole;
  isHost: boolean;
  connected: boolean;
  boardCount: number;
  markedCount: number;
  hasBingo: boolean;
  isReady: boolean;
  hasPreparedNextBoard?: boolean;
  boards?: PublicPlayerBoardSummary[];
  joinedAt: number;
}

export interface WinnerInfo {
  playerId: string;
  playerName: string;
  boardId: string;
  boardNumber: number;
  roundNumber?: number;
  roomCode?: string;
  patternType: WinPatternType;
  patternLabel: string;
  winningLines?: Array<{ patternType: WinPatternType; patternLabel: string }>;
  winningCells: Array<[number, number]>;
  boardSnapshot?: BingoCellValue[][];
  markedSnapshot?: boolean[][];
  drawnNumbersAtWin?: number[];
  winningNumber?: number | null;
  wonAtDrawCount: number;
  wonAt?: number;
}

export interface PastRoundWinnerSummary {
  roundNumber: number;
  drawnNumbers: number[];
  winners: WinnerInfo[];
}

export interface RoomRoundLog {
  id: string;
  roomCode: string;
  hostUid: string;
  roundNumber: number;
  playerCount: number;
  boardCount: number;
}

export interface ClientPlayerBoard {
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

export interface PlayerSelfState {
  id: string;
  name: string;
  role: MemberRole;
  isHost: boolean;
  isReady: boolean;
  boards: ClientPlayerBoard[];
  hasPreparedNextBoard?: boolean;
}

export interface ClientGameState {
  roomCode: string;
  status: GameStatus;
  settings: RoomSettings;
  hostId: string;
  drawnNumbers: number[];
  currentNumber: number | null;
  players: PublicPlayer[];
  winners: WinnerInfo[];
  pastRoundWinners?: PastRoundWinnerSummary[];
  me: PlayerSelfState;
  roundNumber: number;
  maxPlayers: number;
  maxBoardsPerPlayer: number;
  autoDraw: AutoDrawState;
  readyCountdown: ReadyCountdownState;
}

export type ClientWsMessage =
  | { type: 'auth'; roomCode: string; playerId: string; token: string }
  | { type: 'start_game' }
  | { type: 'pause_game' }
  | { type: 'resume_game' }
  | { type: 'draw_number' }
  | { type: 'set_auto_draw'; enabled?: boolean; intervalSec?: number }
  | { type: 'start_ready_countdown'; durationSec?: number }
  | { type: 'set_ready_countdown_duration'; durationSec: number }
  | { type: 'set_player_boards'; targetPlayerId: string; boardCount: number }
  | { type: 'set_member_role'; targetPlayerId: string; role: 'player' | 'spectator' }
  | { type: 'kick_member'; targetPlayerId: string }
  | { type: 'reorder_members'; orderedPlayerIds: string[]; movingPlayerId?: string }
  | { type: 'set_ready'; isReady: boolean; targetPlayerId?: string }
  | { type: 'toggle_mark'; boardId?: string; row: number; col: number }
  | { type: 'reroll_board'; boardId?: string }
  | { type: 'restart_game' }
  | { type: 'end_game' }
  | { type: 'update_settings'; settings: Partial<RoomSettings> }
  | { type: 'leave_room' }
  | { type: 'ping' };

export type ServerWsMessage =
  | { type: 'state_sync'; state: ClientGameState }
  | { type: 'board_rerolled'; state: ClientGameState }
  | {
      type: 'number_drawn';
      number: number;
      letter: BingoLetter;
      drawCount: number;
      roundNumber?: number;
      autoMarkEnabled?: boolean;
    }
  | {
      type: 'winner_announced';
      winners: WinnerInfo[];
      newWinners?: WinnerInfo[];
      drawCount: number;
      roundNumber?: number;
    }
  | {
      type: 'ready_countdown_warning';
      message: string;
      invalidPlayerNames: string[];
      roundNumber: number;
    }
  | { type: 'action_error'; message: string; code?: string }
  | { type: 'kicked'; message: string }
  | { type: 'room_closed'; message: string }
  | { type: 'pong' };

export const BINGO_LETTERS: BingoLetter[] = ['B', 'I', 'N', 'G', 'O'];

export function getBingoLetter(num: number): BingoLetter {
  if (num <= 15) return 'B';
  if (num <= 30) return 'I';
  if (num <= 45) return 'N';
  if (num <= 60) return 'G';
  return 'O';
}

export function formatBingoCall(num: number): string {
  return `${getBingoLetter(num)} ${num}`;
}
