import type { BingoCellValue, GameStatus } from '../types/bingo';

const ROW_LINES: ReadonlyArray<ReadonlyArray<[number, number]>> = Array.from(
  { length: 5 },
  (_, r) => [0, 1, 2, 3, 4].map((c) => [r, c] as [number, number]),
);

const COL_LINES: ReadonlyArray<ReadonlyArray<[number, number]>> = Array.from(
  { length: 5 },
  (_, c) => [0, 1, 2, 3, 4].map((r) => [r, c] as [number, number]),
);

const MAIN_DIAG: ReadonlyArray<[number, number]> = [
  [0, 0],
  [1, 1],
  [2, 2],
  [3, 3],
  [4, 4],
];

const ANTI_DIAG: ReadonlyArray<[number, number]> = [
  [0, 4],
  [1, 3],
  [2, 2],
  [3, 1],
  [4, 0],
];

const FOUR_CORNERS: ReadonlyArray<[number, number]> = [
  [0, 0],
  [0, 4],
  [4, 0],
  [4, 4],
];

/**
 * Computes cell keys ("r-c") on a 5x5 board that are exactly ONE undrawn number
 * away from completing an active room winning pattern during active play.
 * Uses the room's drawnNumbers history (plus center FREE) rather than manual marks alone.
 */
export function getOneAwayWinningCellKeys(params: {
  board: BingoCellValue[][];
  drawnNumbers: number[];
  winningCells: Array<[number, number]>;
  status: GameStatus;
  allowFourCorners: boolean;
  enabled?: boolean;
  hasPreparedNextBoard?: boolean;
  oneAwayCleared?: boolean;
}): Set<string> {
  const {
    board,
    drawnNumbers,
    winningCells,
    status,
    allowFourCorners,
    enabled = true,
    hasPreparedNextBoard = false,
    oneAwayCleared = false,
  } = params;

  const result = new Set<string>();

  const isActiveOrPostRoundStatus =
    status === 'playing' || status === 'paused' || status === 'finished';

  if (
    !enabled ||
    !isActiveOrPostRoundStatus ||
    oneAwayCleared ||
    hasPreparedNextBoard ||
    winningCells.length > 0 ||
    !Array.isArray(board) ||
    board.length < 5
  ) {
    return result;
  }

  const drawnSet = new Set(drawnNumbers);

  const patterns: ReadonlyArray<ReadonlyArray<[number, number]>> = allowFourCorners
    ? [...ROW_LINES, ...COL_LINES, MAIN_DIAG, ANTI_DIAG, FOUR_CORNERS]
    : [...ROW_LINES, ...COL_LINES, MAIN_DIAG, ANTI_DIAG];

  for (const line of patterns) {
    let missingCell: [number, number] | null = null;
    let missingCount = 0;

    for (const [r, c] of line) {
      const val = board[r]?.[c];
      if (val === 'FREE') {
        continue;
      }
      if (typeof val === 'number' && drawnSet.has(val)) {
        continue;
      }
      if (typeof val === 'number') {
        missingCount += 1;
        missingCell = [r, c];
        if (missingCount > 1) {
          break;
        }
      } else {
        missingCount = 2;
        break;
      }
    }

    if (missingCount === 1 && missingCell) {
      result.add(`${missingCell[0]}-${missingCell[1]}`);
    }
  }

  return result;
}
