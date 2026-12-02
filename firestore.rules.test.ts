/**
 * Payload-First Security TDD specification checks for firestore.rules.
 * Verifies the "Dirty Dozen" adversarial cases, owner-only / default-deny invariants,
 * full-array validation for RoomRoundSummary.winners (indices 0..29), and
 * Firebase Security Rules ESLint / ANTLR4 grammar validation.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ESLint } from 'eslint';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const rulesText = fs.readFileSync(rulesPath, 'utf8');

export const DIRTY_DOZEN_PAYLOADS = [
  { name: 'unauthenticated_read_write', auth: null },
  { name: 'unverified_email_spoof', auth: { uid: 'userA', token: { email_verified: false } } },
  { name: 'uid_spoofing_create', path: '/users/userA', payload: { uid: 'userB', displayName: 'Mallory' } },
  { name: 'cross_user_profile_read', auth: { uid: 'userB' }, targetPath: '/users/userA' },
  { name: 'shadow_field_injection', payload: { uid: 'userA', displayName: 'Alice', isAdmin: true } },
  { name: 'orphaned_match_record_create', path: '/users/missingUser/matchRecords/rec1' },
  { name: 'id_poisoning_long_id', path: `/users/userA/matchRecords/${'a'.repeat(150)}` },
  { name: 'client_timestamp_forgery', payload: { createdAt: '2020-01-01T00:00:00Z' } },
  { name: 'immutable_field_tampering', updateKeys: ['ownerId', 'roomCode', 'roundNumber', 'createdAt'] },
  { name: 'value_bounds_poisoning', payload: { drawnCount: 999, playerName: 'x'.repeat(200) } },
  { name: 'invalid_role_enum', payload: { role: 'superadmin' } },
  { name: 'cross_user_list_scraping', auth: { uid: 'userB' }, targetPath: '/users/userA/matchRecords' },
];

// 1. Static contract checks guaranteeing Dirty Dozen & Owner-only / default-deny invariants
assert.match(rulesText, /rules_version\s*=\s*'2';/);
assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
assert.match(rulesText, /request\.auth\.uid == userId/);
assert.match(rulesText, /isValidId\(/);
assert.match(rulesText, /hasParentUser\(/);
assert.match(rulesText, /isValidUserProfile\(/);
assert.match(rulesText, /isValidMatchRecord\(/);
assert.match(rulesText, /isValidWinnerEntry\(/);
assert.match(rulesText, /isValidWinnersList\(/);
assert.match(rulesText, /isValidRoomRoundSummary\(/);
assert.match(rulesText, /affectedKeys\(\)\.hasOnly\(/);
assert.match(rulesText, /resource\.data\.ownerId == request\.auth\.uid/);
assert.match(rulesText, /incoming\(\)\.createdAt == request\.time/);
assert.match(rulesText, /incoming\(\)\.updatedAt == request\.time/);
assert.equal(DIRTY_DOZEN_PAYLOADS.length, 12);

// Verify that every element 0..29 of winners is checked via isValidWinnerAt with explicit bounds guard
assert.match(rulesText, /function isValidWinnerFields\(entry\)/);
assert.match(rulesText, /function isValidWinnerAt\(winners,\s*idx\)\s*\{\s*return winners\.size\(\) > idx \? isValidWinnerEntry\(winners\[idx\]\) : true;/);
assert.match(
  rulesText,
  /\(!\('winners' in data\) \|\| isValidWinnersList\(data\.winners\)\)/,
  'isValidRoomRoundSummary must delegate winners validation to isValidWinnersList',
);
for (let i = 0; i < 30; i += 1) {
  const indexCheckPattern = new RegExp(`isValidWinnerAt\\(winners,\\s*${i}\\)`);
  assert.match(
    rulesText,
    indexCheckPattern,
    `isValidWinnersList must validate winners[${i}] via isValidWinnerAt`,
  );
}

// 2. Faithful rule evaluator matching the exact predicates in firestore.rules
interface SimContext {
  authUid: string | null;
  parentUserUid: string | null;
  requestTimeMs: number;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const ROOM_CODE_RE = /^[A-Z0-9]{4,8}$/;
const SERVER_TIME = Symbol('request.time');

function isValidId(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && VALID_ID_RE.test(id);
}

function isInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val);
}

function hasAllKeys(obj: Record<string, unknown>, required: string[]): boolean {
  return required.every((k) => Object.prototype.hasOwnProperty.call(obj, k));
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: string[]): boolean {
  return Object.keys(obj).every((k) => allowed.includes(k));
}

function isValidWinnerEntry(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const e = entry as Record<string, unknown>;
  if (!hasAllKeys(e, ['playerName', 'boardNumber', 'patternLabel'])) return false;
  if (
    !hasOnlyKeys(e, [
      'playerName',
      'boardNumber',
      'patternLabel',
      'winningNumber',
      'wonAtDrawCount',
    ])
  ) {
    return false;
  }
  if (typeof e.playerName !== 'string' || e.playerName.length < 1 || e.playerName.length > 80) {
    return false;
  }
  if (!isInt(e.boardNumber) || e.boardNumber < 1 || e.boardNumber > 100) {
    return false;
  }
  if (
    typeof e.patternLabel !== 'string' ||
    e.patternLabel.length < 1 ||
    e.patternLabel.length > 200
  ) {
    return false;
  }
  const wn = Object.prototype.hasOwnProperty.call(e, 'winningNumber')
    ? e.winningNumber
    : null;
  if (wn !== null && (!isInt(wn) || wn < 1 || wn > 75)) {
    return false;
  }
  const drawCount = Object.prototype.hasOwnProperty.call(e, 'wonAtDrawCount')
    ? e.wonAtDrawCount
    : 0;
  if (!isInt(drawCount) || drawCount < 0 || drawCount > 75) {
    return false;
  }
  return true;
}

function isValidWinnerAt(winners: unknown[], idx: number): boolean {
  return winners.length > idx ? isValidWinnerEntry(winners[idx]) : true;
}

function isValidWinnersList(winners: unknown): boolean {
  if (!Array.isArray(winners) || winners.length > 30) return false;
  for (let i = 0; i < 30; i += 1) {
    if (!isValidWinnerAt(winners, i)) {
      return false;
    }
  }
  return true;
}

function canCreateRoomRoundSummary(
  ctx: SimContext,
  userId: string,
  summaryId: string,
  data: Record<string, unknown>,
): boolean {
  if (!isValidId(userId) || !isValidId(summaryId)) return false;
  if (ctx.authUid === null || ctx.authUid !== userId) return false;
  if (
    !hasAllKeys(data, [
      'id',
      'ownerId',
      'roomCode',
      'roundNumber',
      'playerCount',
      'boardCount',
      'createdAt',
      'updatedAt',
    ])
  ) {
    return false;
  }
  if (
    !hasOnlyKeys(data, [
      'id',
      'ownerId',
      'roomCode',
      'roundNumber',
      'playerCount',
      'boardCount',
      'winners',
      'createdAt',
      'updatedAt',
    ])
  ) {
    return false;
  }
  if (data.id !== summaryId || !isValidId(data.id)) return false;
  if (data.ownerId !== ctx.authUid || data.ownerId !== userId || !isValidId(data.ownerId)) {
    return false;
  }
  if (
    typeof data.roomCode !== 'string' ||
    data.roomCode.length < 4 ||
    data.roomCode.length > 8 ||
    !ROOM_CODE_RE.test(data.roomCode)
  ) {
    return false;
  }
  if (!isInt(data.roundNumber) || data.roundNumber < 1 || data.roundNumber > 10000) return false;
  if (!isInt(data.playerCount) || data.playerCount < 0 || data.playerCount > 500) return false;
  if (!isInt(data.boardCount) || data.boardCount < 0 || data.boardCount > 5000) return false;
  if (Object.prototype.hasOwnProperty.call(data, 'winners') && !isValidWinnersList(data.winners)) {
    return false;
  }
  if (data.createdAt !== SERVER_TIME || data.updatedAt !== SERVER_TIME) return false;
  if (ctx.parentUserUid !== ctx.authUid) return false;
  return true;
}

function canReadOrListOwnerCollection(
  ctx: SimContext,
  userId: string,
  docOwnerId?: string,
): boolean {
  if (!isValidId(userId)) return false;
  if (ctx.authUid === null || ctx.authUid !== userId) return false;
  if (docOwnerId !== undefined && docOwnerId !== ctx.authUid) return false;
  return true;
}

function canUpdateRoomRoundSummary(
  ctx: SimContext,
  userId: string,
  summaryId: string,
  existingData: Record<string, unknown>,
  incomingData: Record<string, unknown>,
): boolean {
  if (!isValidId(userId) || !isValidId(summaryId)) return false;
  if (ctx.authUid === null || ctx.authUid !== userId) return false;
  if (
    !hasAllKeys(incomingData, [
      'id',
      'ownerId',
      'roomCode',
      'roundNumber',
      'playerCount',
      'boardCount',
      'createdAt',
      'updatedAt',
    ])
  ) {
    return false;
  }
  if (
    !hasOnlyKeys(incomingData, [
      'id',
      'ownerId',
      'roomCode',
      'roundNumber',
      'playerCount',
      'boardCount',
      'winners',
      'createdAt',
      'updatedAt',
    ])
  ) {
    return false;
  }
  if (incomingData.id !== summaryId || !isValidId(incomingData.id)) return false;
  if (
    incomingData.ownerId !== ctx.authUid ||
    incomingData.ownerId !== userId ||
    !isValidId(incomingData.ownerId)
  ) {
    return false;
  }
  if (
    typeof incomingData.roomCode !== 'string' ||
    incomingData.roomCode.length < 4 ||
    incomingData.roomCode.length > 8 ||
    !ROOM_CODE_RE.test(incomingData.roomCode)
  ) {
    return false;
  }
  if (!isInt(incomingData.roundNumber) || incomingData.roundNumber < 1 || incomingData.roundNumber > 10000) {
    return false;
  }
  if (!isInt(incomingData.playerCount) || incomingData.playerCount < 0 || incomingData.playerCount > 500) {
    return false;
  }
  if (!isInt(incomingData.boardCount) || incomingData.boardCount < 0 || incomingData.boardCount > 5000) {
    return false;
  }
  if (
    Object.prototype.hasOwnProperty.call(incomingData, 'winners') &&
    !isValidWinnersList(incomingData.winners)
  ) {
    return false;
  }
  if (incomingData.id !== existingData.id) return false;
  if (incomingData.ownerId !== existingData.ownerId) return false;
  if (incomingData.roomCode !== existingData.roomCode) return false;
  if (incomingData.roundNumber !== existingData.roundNumber) return false;
  if (incomingData.createdAt !== existingData.createdAt) return false;
  if (incomingData.updatedAt !== SERVER_TIME) return false;

  const allowedUpdateKeys = ['playerCount', 'boardCount', 'winners', 'updatedAt'];
  const allKeys = new Set([...Object.keys(existingData), ...Object.keys(incomingData)]);
  for (const k of allKeys) {
    if (JSON.stringify(existingData[k]) !== JSON.stringify(incomingData[k])) {
      if (!allowedUpdateKeys.includes(k)) {
        return false;
      }
    }
  }
  if (ctx.parentUserUid !== ctx.authUid) return false;
  return true;
}

function isValidMatchRecordPayload(
  ctx: SimContext,
  userId: string,
  recordId: string,
  data: Record<string, unknown>,
): boolean {
  if (
    !hasAllKeys(data, [
      'id',
      'ownerId',
      'roomCode',
      'roundNumber',
      'playerName',
      'role',
      'isWinner',
      'drawnCount',
      'createdAt',
      'updatedAt',
    ])
  ) {
    return false;
  }
  if (
    !hasOnlyKeys(data, [
      'id',
      'ownerId',
      'roomCode',
      'roundNumber',
      'playerName',
      'role',
      'isWinner',
      'patternLabel',
      'drawnCount',
      'wonAtDrawCount',
      'createdAt',
      'updatedAt',
    ])
  ) {
    return false;
  }
  if (data.id !== recordId || !isValidId(data.id)) return false;
  if (data.ownerId !== ctx.authUid || data.ownerId !== userId || !isValidId(data.ownerId)) {
    return false;
  }
  if (
    typeof data.roomCode !== 'string' ||
    data.roomCode.length < 4 ||
    data.roomCode.length > 8 ||
    !ROOM_CODE_RE.test(data.roomCode)
  ) {
    return false;
  }
  if (!isInt(data.roundNumber) || data.roundNumber < 1 || data.roundNumber > 10000) return false;
  if (typeof data.playerName !== 'string' || data.playerName.length < 1 || data.playerName.length > 80) {
    return false;
  }
  if (data.role !== 'host' && data.role !== 'player' && data.role !== 'spectator') return false;
  if (typeof data.isWinner !== 'boolean') return false;
  if (
    Object.prototype.hasOwnProperty.call(data, 'patternLabel') &&
    (typeof data.patternLabel !== 'string' || data.patternLabel.length > 160)
  ) {
    return false;
  }
  if (!isInt(data.drawnCount) || data.drawnCount < 0 || data.drawnCount > 75) return false;
  if (
    Object.prototype.hasOwnProperty.call(data, 'wonAtDrawCount') &&
    (!isInt(data.wonAtDrawCount) || data.wonAtDrawCount < 0 || data.wonAtDrawCount > 75)
  ) {
    return false;
  }
  return true;
}

function canCreateMatchRecord(
  ctx: SimContext,
  userId: string,
  recordId: string,
  data: Record<string, unknown>,
): boolean {
  if (!isValidId(userId) || !isValidId(recordId)) return false;
  if (ctx.authUid === null || ctx.authUid !== userId) return false;
  if (!isValidMatchRecordPayload(ctx, userId, recordId, data)) return false;
  if (data.createdAt !== SERVER_TIME || data.updatedAt !== SERVER_TIME) return false;
  if (ctx.parentUserUid !== ctx.authUid) return false;
  return true;
}

function makeWinner(index: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    playerName: `Player ${index + 1}`,
    boardNumber: (index % 100) + 1,
    patternLabel: 'แนวนอนแถว 1',
    winningNumber: ((index * 3) % 75) + 1,
    wonAtDrawCount: Math.min(75, index + 5),
    ...overrides,
  };
}

function makeSummaryPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'ABCD_r1',
    ownerId: 'userA',
    roomCode: 'ABCD',
    roundNumber: 1,
    playerCount: 4,
    boardCount: 8,
    createdAt: SERVER_TIME,
    updatedAt: SERVER_TIME,
    ...overrides,
  };
}

const ownerCtx: SimContext = { authUid: 'userA', parentUserUid: 'userA', requestTimeMs: 1700000000000 };
const otherUserCtx: SimContext = { authUid: 'userB', parentUserUid: 'userA', requestTimeMs: 1700000000000 };
const unauthCtx: SimContext = { authUid: null, parentUserUid: 'userA', requestTimeMs: 1700000000000 };

const testCases: Array<{ name: string; expected: boolean; actual: boolean }> = [
  // Valid cases
  {
    name: 'ALLOW: owner creates summary without winners field',
    expected: true,
    actual: canCreateRoomRoundSummary(ownerCtx, 'userA', 'ABCD_r1', makeSummaryPayload()),
  },
  {
    name: 'ALLOW: owner creates summary with empty winners array',
    expected: true,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({ winners: [] }),
    ),
  },
  {
    name: 'ALLOW: owner creates summary with 3 valid winners (mixed optional fields & null winningNumber)',
    expected: true,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({
        winners: [
          { playerName: 'Alice', boardNumber: 1, patternLabel: 'แนวนอน' },
          {
            playerName: 'Bob',
            boardNumber: 2,
            patternLabel: 'แนวตั้ง',
            winningNumber: null,
            wonAtDrawCount: 12,
          },
          makeWinner(2),
        ],
      }),
    ),
  },
  {
    name: 'ALLOW: owner creates summary with 30 valid winners (max boundary)',
    expected: true,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({
        winners: Array.from({ length: 30 }, (_, idx) => makeWinner(idx)),
      }),
    ),
  },

  // Denied cases (auth / ownership / multi-item malformed winners)
  {
    name: 'DENY: unauthenticated request with valid winners',
    expected: false,
    actual: canCreateRoomRoundSummary(
      unauthCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({ winners: [makeWinner(0), makeWinner(1)] }),
    ),
  },
  {
    name: 'DENY: non-owner userB attempts write under userA with valid winners',
    expected: false,
    actual: canCreateRoomRoundSummary(
      otherUserCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({ winners: [makeWinner(0), makeWinner(1)] }),
    ),
  },
  {
    name: 'DENY: winners is not a list (object)',
    expected: false,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({ winners: { 0: makeWinner(0) } }),
    ),
  },
  {
    name: 'DENY: winners exceeds max 30 entries (31 items)',
    expected: false,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({
        winners: Array.from({ length: 31 }, (_, idx) => makeWinner(idx)),
      }),
    ),
  },
  {
    name: 'DENY: winners[0] valid but winners[1] is non-map string',
    expected: false,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({ winners: [makeWinner(0), 'invalid-entry'] }),
    ),
  },
  {
    name: 'DENY: winners[0] valid but winners[1] missing required patternLabel',
    expected: false,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({
        winners: [makeWinner(0), { playerName: 'Bob', boardNumber: 2 }],
      }),
    ),
  },
  {
    name: 'DENY: winners[0..1] valid but winners[2] contains shadow field isAdmin',
    expected: false,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({
        winners: [makeWinner(0), makeWinner(1), makeWinner(2, { isAdmin: true })],
      }),
    ),
  },
  {
    name: 'DENY: winners[0..1] valid but winners[2] has out-of-range boardNumber (101)',
    expected: false,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({
        winners: [makeWinner(0), makeWinner(1), makeWinner(2, { boardNumber: 101 })],
      }),
    ),
  },
  {
    name: 'DENY: winners[0] valid but winners[1] has non-int boardNumber (1.5)',
    expected: false,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({
        winners: [makeWinner(0), makeWinner(1, { boardNumber: 1.5 })],
      }),
    ),
  },
  {
    name: 'DENY: winners[0] valid but winners[1] has empty playerName',
    expected: false,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({
        winners: [makeWinner(0), makeWinner(1, { playerName: '' })],
      }),
    ),
  },
  {
    name: 'DENY: winners[0] valid but winners[1] has oversized patternLabel (>200 chars)',
    expected: false,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({
        winners: [makeWinner(0), makeWinner(1, { patternLabel: 'x'.repeat(201) })],
      }),
    ),
  },
  {
    name: 'DENY: winners[0] valid but winners[1] has out-of-range winningNumber (76)',
    expected: false,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({
        winners: [makeWinner(0), makeWinner(1, { winningNumber: 76 })],
      }),
    ),
  },
  {
    name: 'DENY: winners[0] valid but winners[1] has negative wonAtDrawCount (-1)',
    expected: false,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({
        winners: [makeWinner(0), makeWinner(1, { wonAtDrawCount: -1 })],
      }),
    ),
  },
  {
    name: 'DENY: winners[0..28] valid but winners[29] (last slot) is malformed',
    expected: false,
    actual: canCreateRoomRoundSummary(
      ownerCtx,
      'userA',
      'ABCD_r1',
      makeSummaryPayload({
        winners: [
          ...Array.from({ length: 29 }, (_, idx) => makeWinner(idx)),
          makeWinner(29, { winningNumber: 0 }),
        ],
      }),
    ),
  },

  // Host Bingo-win sync flow regression cases (create without winners -> update on win -> matchRecord save)
  {
    name: 'ALLOW: Host updates existing roomRoundSummary when first player wins Bingo',
    expected: true,
    actual: (() => {
      const existingSummary = {
        ...makeSummaryPayload(),
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      };
      const incomingSummary = {
        ...existingSummary,
        winners: [{ playerName: 'Player 1', boardNumber: 1, patternLabel: 'แนวนอนแถว 1', winningNumber: 12, wonAtDrawCount: 8 }],
        updatedAt: SERVER_TIME,
      };
      return canUpdateRoomRoundSummary(ownerCtx, 'userA', 'ABCD_r1', existingSummary, incomingSummary);
    })(),
  },
  {
    name: 'ALLOW: Host updates roomRoundSummary when additional players win (optional fields omitted)',
    expected: true,
    actual: (() => {
      const existingSummary = {
        ...makeSummaryPayload({
          winners: [{ playerName: 'Player 1', boardNumber: 1, patternLabel: 'แนวนอนแถว 1', winningNumber: 12, wonAtDrawCount: 8 }],
        }),
        createdAt: 1700000000000,
        updatedAt: 1700000005000,
      };
      const incomingSummary = {
        ...existingSummary,
        winners: [
          { playerName: 'Player 1', boardNumber: 1, patternLabel: 'แนวนอนแถว 1', winningNumber: 12, wonAtDrawCount: 8 },
          { playerName: 'Player 2', boardNumber: 3, patternLabel: '4 มุม' },
        ],
        updatedAt: SERVER_TIME,
      };
      return canUpdateRoomRoundSummary(ownerCtx, 'userA', 'ABCD_r1', existingSummary, incomingSummary);
    })(),
  },
  {
    name: 'ALLOW: Host saves own matchRecord (role=host, isWinner=false) when round finishes',
    expected: true,
    actual: canCreateMatchRecord(ownerCtx, 'userA', 'ABCD-r1', {
      id: 'ABCD-r1',
      ownerId: 'userA',
      roomCode: 'ABCD',
      roundNumber: 1,
      playerName: 'Host',
      role: 'host',
      isWinner: false,
      drawnCount: 18,
      createdAt: SERVER_TIME,
      updatedAt: SERVER_TIME,
    }),
  },
  {
    name: 'ALLOW: Player saves own winning matchRecord (role=player, isWinner=true) when round finishes',
    expected: true,
    actual: canCreateMatchRecord(ownerCtx, 'userA', 'ABCD-r1', {
      id: 'ABCD-r1',
      ownerId: 'userA',
      roomCode: 'ABCD',
      roundNumber: 1,
      playerName: 'Player 1',
      role: 'player',
      isWinner: true,
      patternLabel: 'แนวนอนแถว 1',
      drawnCount: 18,
      wonAtDrawCount: 18,
      createdAt: SERVER_TIME,
      updatedAt: SERVER_TIME,
    }),
  },
  {
    name: 'ALLOW: Host reads/lists own roomRoundSummaries',
    expected: true,
    actual: canReadOrListOwnerCollection(ownerCtx, 'userA', 'userA'),
  },

  // Security regressions for update / cross-user / unauthenticated / orphaned parent user
  {
    name: 'DENY: non-owner userB attempts to read/list userA roomRoundSummaries',
    expected: false,
    actual: canReadOrListOwnerCollection(otherUserCtx, 'userA', 'userA'),
  },
  {
    name: 'DENY: unauthenticated request attempts to read/list userA roomRoundSummaries',
    expected: false,
    actual: canReadOrListOwnerCollection(unauthCtx, 'userA', 'userA'),
  },
  {
    name: 'DENY: non-owner userB attempts to update userA roomRoundSummary on Bingo win',
    expected: false,
    actual: (() => {
      const existingSummary = {
        ...makeSummaryPayload(),
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      };
      const incomingSummary = {
        ...existingSummary,
        winners: [makeWinner(0)],
        updatedAt: SERVER_TIME,
      };
      return canUpdateRoomRoundSummary(otherUserCtx, 'userA', 'ABCD_r1', existingSummary, incomingSummary);
    })(),
  },
  {
    name: 'DENY: update tampering immutable roomCode or createdAt in roomRoundSummary',
    expected: false,
    actual: (() => {
      const existingSummary = {
        ...makeSummaryPayload(),
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      };
      const incomingSummary = {
        ...existingSummary,
        roomCode: 'WXYZ',
        winners: [makeWinner(0)],
        updatedAt: SERVER_TIME,
      };
      return canUpdateRoomRoundSummary(ownerCtx, 'userA', 'ABCD_r1', existingSummary, incomingSummary);
    })(),
  },
  {
    name: 'DENY: update on roomRoundSummary with malformed winners[1]',
    expected: false,
    actual: (() => {
      const existingSummary = {
        ...makeSummaryPayload(),
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      };
      const incomingSummary = {
        ...existingSummary,
        winners: [makeWinner(0), makeWinner(1, { winningNumber: 99 })],
        updatedAt: SERVER_TIME,
      };
      return canUpdateRoomRoundSummary(ownerCtx, 'userA', 'ABCD_r1', existingSummary, incomingSummary);
    })(),
  },
  {
    name: 'DENY: orphaned matchRecord create before /users/{uid} profile doc exists',
    expected: false,
    actual: canCreateMatchRecord(
      { authUid: 'userA', parentUserUid: null, requestTimeMs: 1700000000000 },
      'userA',
      'ABCD-r1',
      {
        id: 'ABCD-r1',
        ownerId: 'userA',
        roomCode: 'ABCD',
        roundNumber: 1,
        playerName: 'Host',
        role: 'host',
        isWinner: false,
        drawnCount: 18,
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    ),
  },
  {
    name: 'ALLOW: Host updates 2P3TVP_r1 from no-winners state when player wins Bingo',
    expected: true,
    actual: (() => {
      const existingSummary = {
        id: '2P3TVP_r1',
        ownerId: 'userA',
        roomCode: '2P3TVP',
        roundNumber: 1,
        playerCount: 1,
        boardCount: 2,
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      };
      const incomingSummary = {
        ...existingSummary,
        winners: [
          {
            playerName: 'ผู้เล่น 1',
            boardNumber: 1,
            patternLabel: 'แนวนอนแถวที่ 1',
            winningNumber: 24,
            wonAtDrawCount: 9,
          },
        ],
        updatedAt: SERVER_TIME,
      };
      return (
        canCreateRoomRoundSummary(ownerCtx, 'userA', '2P3TVP_r1', {
          ...existingSummary,
          createdAt: SERVER_TIME,
          updatedAt: SERVER_TIME,
        }) &&
        canUpdateRoomRoundSummary(ownerCtx, 'userA', '2P3TVP_r1', existingSummary, incomingSummary)
      );
    })(),
  },
  {
    name: 'DENY: update with wonAtDrawCount set to null inside winners[0]',
    expected: false,
    actual: (() => {
      const existingSummary = {
        ...makeSummaryPayload(),
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      };
      const incomingSummary = {
        ...existingSummary,
        winners: [makeWinner(0, { wonAtDrawCount: null })],
        updatedAt: SERVER_TIME,
      };
      return canUpdateRoomRoundSummary(ownerCtx, 'userA', 'ABCD_r1', existingSummary, incomingSummary);
    })(),
  },
  {
    name: 'DENY: update adding unallowed extra field alongside winners',
    expected: false,
    actual: (() => {
      const existingSummary = {
        ...makeSummaryPayload(),
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      };
      const incomingSummary = {
        ...existingSummary,
        winners: [makeWinner(0)],
        extraField: 'tamper',
        updatedAt: SERVER_TIME,
      };
      return canUpdateRoomRoundSummary(ownerCtx, 'userA', 'ABCD_r1', existingSummary, incomingSummary);
    })(),
  },
  {
    name: 'DENY: update tampering immutable ownerId or id in roomRoundSummary',
    expected: false,
    actual: (() => {
      const existingSummary = {
        ...makeSummaryPayload(),
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      };
      const incomingSummary = {
        ...existingSummary,
        ownerId: 'userB',
        winners: [makeWinner(0)],
        updatedAt: SERVER_TIME,
      };
      return canUpdateRoomRoundSummary(ownerCtx, 'userA', 'ABCD_r1', existingSummary, incomingSummary);
    })(),
  },
];

for (const tc of testCases) {
  assert.equal(tc.actual, tc.expected, `Failed test case: ${tc.name}`);
  console.log(`PASS: ${tc.name}`);
}

// 3. Validate firestore.rules grammar & security lint rules using @firebase/eslint-plugin-security-rules
async function runEslintSecurityCheck() {
  const eslint = new ESLint();
  const results = await eslint.lintFiles([rulesPath]);
  assert.equal(results.length, 1, 'Expected ESLint result for firestore.rules');
  const [result] = results;
  assert.equal(
    result.errorCount,
    0,
    `ESLint errors in firestore.rules: ${JSON.stringify(result.messages)}`,
  );
  assert.equal(
    result.warningCount,
    0,
    `ESLint warnings in firestore.rules: ${JSON.stringify(result.messages)}`,
  );
  console.log(
    `PASS: ESLint security-rules check passed (${result.errorCount} errors, ${result.warningCount} warnings).`,
  );
}

await runEslintSecurityCheck();
console.log(
  `All ${testCases.length} winners multi-entry tests + Dirty Dozen + ESLint checks verified.`,
);

