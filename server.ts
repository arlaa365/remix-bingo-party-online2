import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  BingoRoomManager,
  EngineError,
  sanitizeRoomCode,
} from './server/bingoEngine.ts';
import {
  buildAllowedOrigins,
  checkOriginAccess,
  resolveRequestOrigin,
} from './server/originPolicy.ts';
import {
  getBingoLetter,
  type ClientWsMessage,
  type ServerWsMessage,
} from './src/types/bingo.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const parsedPort = Number(process.env.PORT);
const PORT =
  Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
    ? parsedPort
    : 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ALLOWED_ORIGINS = buildAllowedOrigins({
  allowedOriginsEnv: process.env.ALLOWED_ORIGINS,
  appUrlEnv: process.env.APP_URL,
  isProd: IS_PROD,
});

interface AuthenticatedSocket extends WebSocket {
  auth?: {
    roomCode: string;
    playerId: string;
    token: string;
  };
  isAlive?: boolean;
}

const roomManager = new BingoRoomManager();
const roomSockets = new Map<string, Set<AuthenticatedSocket>>();
const autoDrawTimers = new Map<string, ReturnType<typeof setTimeout>>();
const readyCountdownTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearAutoDrawTimer(roomCode: string): void {
  const existing = autoDrawTimers.get(roomCode);
  if (existing) {
    clearTimeout(existing);
    autoDrawTimers.delete(roomCode);
  }
}

function clearReadyCountdownTimer(roomCode: string): void {
  const existing = readyCountdownTimers.get(roomCode);
  if (existing) {
    clearTimeout(existing);
    readyCountdownTimers.delete(roomCode);
  }
}

function notifyHostCountdownWarning(
  roomCode: string,
  invalidBoardPlayerNames: string[],
  roundNumber: number,
): void {
  if (invalidBoardPlayerNames.length === 0) return;
  const room = roomManager.getRoom(roomCode);
  const sockets = roomSockets.get(roomCode);
  if (!room || !sockets || sockets.size === 0) return;

  const message = `หมดเวลาเตรียมพร้อมแล้ว แต่ไม่สามารถตั้งสถานะพร้อมให้ผู้เล่นต่อไปนี้เนื่องจากยังไม่มีตารางที่ถูกต้อง: ${invalidBoardPlayerNames.join(', ')}`;
  for (const client of sockets) {
    if (client.readyState === WebSocket.OPEN && client.auth?.playerId === room.hostId) {
      sendJson(client, {
        type: 'ready_countdown_warning',
        message,
        invalidPlayerNames: invalidBoardPlayerNames,
        roundNumber,
      });
    }
  }
}

function handleReadyCountdownTimeout(
  roomCode: string,
  countdownId: string,
  roundNumber: number,
  preparationEpoch: number,
): void {
  readyCountdownTimers.delete(roomCode);
  const result = roomManager.expireReadyCountdown(
    roomCode,
    countdownId,
    roundNumber,
    preparationEpoch,
  );
  if (typeof result.rescheduleMs === 'number' && result.rescheduleMs > 0) {
    syncReadyCountdownTimer(roomCode);
    return;
  }
  if (!result.expired || !result.room) return;

  if (result.invalidBoardPlayerNames && result.invalidBoardPlayerNames.length > 0) {
    notifyHostCountdownWarning(
      roomCode,
      result.invalidBoardPlayerNames,
      result.room.roundNumber,
    );
  }
  broadcastRoomState(roomCode);
}

function syncReadyCountdownTimer(roomCode: string): void {
  clearReadyCountdownTimer(roomCode);
  const room = roomManager.getRoom(roomCode);
  if (
    !room ||
    (room.status !== 'waiting' && room.status !== 'finished') ||
    room.readyCountdown.status !== 'running' ||
    !room.readyCountdown.id ||
    room.readyCountdown.endsAt === null
  ) {
    return;
  }

  const countdownId = room.readyCountdown.id;
  const roundNumber = room.readyCountdown.roundNumber;
  const preparationEpoch = room.readyCountdown.preparationEpoch;
  const delayMs = room.readyCountdown.endsAt - Date.now();

  if (delayMs <= 0) {
    handleReadyCountdownTimeout(roomCode, countdownId, roundNumber, preparationEpoch);
    return;
  }

  const timer = setTimeout(() => {
    handleReadyCountdownTimeout(roomCode, countdownId, roundNumber, preparationEpoch);
  }, delayMs);
  readyCountdownTimers.set(roomCode, timer);
}

function flushDueReadyCountdown(roomCode: string): void {
  const result = roomManager.expireReadyCountdownIfDue(roomCode);
  if (result.expired && result.room) {
    clearReadyCountdownTimer(roomCode);
    if (result.invalidBoardPlayerNames && result.invalidBoardPlayerNames.length > 0) {
      notifyHostCountdownWarning(
        roomCode,
        result.invalidBoardPlayerNames,
        result.room.roundNumber,
      );
    }
    broadcastRoomState(roomCode);
  }
}

function handleAutoDrawTick(roomCode: string): void {
  autoDrawTimers.delete(roomCode);
  const { room, drawnNumber, newWinners } = roomManager.drawNextNumberAuto(roomCode);
  if (!room) return;

  if (drawnNumber !== null) {
    broadcastRoomEvent(roomCode, {
      type: 'number_drawn',
      number: drawnNumber,
      letter: getBingoLetter(drawnNumber),
      drawCount: room.drawnNumbers.length,
      roundNumber: room.roundNumber,
      autoMarkEnabled: room.settings.autoMarkEnabled !== false,
    });
    if (newWinners.length > 0) {
      broadcastRoomEvent(roomCode, {
        type: 'winner_announced',
        winners: room.winners,
        newWinners,
        drawCount: room.drawnNumbers.length,
        roundNumber: room.roundNumber,
      });
    }
    syncReadyCountdownTimer(roomCode);
    broadcastRoomState(roomCode);
  } else {
    syncReadyCountdownTimer(roomCode);
    broadcastRoomState(roomCode);
  }

  syncAutoDrawTimer(roomCode);
}

function syncAutoDrawTimer(roomCode: string): void {
  clearAutoDrawTimer(roomCode);
  const room = roomManager.getRoom(roomCode);
  if (
    !room ||
    room.status !== 'playing' ||
    !room.autoDrawEnabled ||
    room.drawnNumbers.length >= 75
  ) {
    return;
  }

  const targetAt = room.autoDrawNextAt ?? Date.now() + room.autoDrawIntervalSec * 1000;
  room.autoDrawNextAt = targetAt;
  const delayMs = Math.max(50, targetAt - Date.now());

  const timer = setTimeout(() => {
    handleAutoDrawTick(roomCode);
  }, delayMs);
  autoDrawTimers.set(roomCode, timer);
}

function sendJson(ws: WebSocket, payload: ServerWsMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoomState(roomCode: string): void {
  const room = roomManager.getRoom(roomCode);
  const sockets = roomSockets.get(roomCode);
  if (!room || !sockets || sockets.size === 0) return;

  let hasHostSocket = false;
  for (const client of sockets) {
    if (client.readyState === WebSocket.OPEN && client.auth?.playerId === room.hostId) {
      hasHostSocket = true;
      break;
    }
  }

  const shared = roomManager.buildSharedBroadcastContext(room, hasHostSocket);

  for (const client of sockets) {
    if (!client.auth || client.readyState !== WebSocket.OPEN) continue;
    try {
      const state = roomManager.toClientStateFromShared(shared, room, client.auth.playerId);
      client.send(JSON.stringify({ type: 'state_sync', state } satisfies ServerWsMessage));
    } catch {
      // Skip invalid or removed player sockets
    }
  }
}

function broadcastRoomEvent(roomCode: string, event: ServerWsMessage): void {
  const sockets = roomSockets.get(roomCode);
  if (!sockets || sockets.size === 0) return;
  const serialized = JSON.stringify(event);
  for (const client of sockets) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(serialized);
    }
  }
}

function disconnectKickedPlayerSockets(
  roomCode: string,
  targetPlayerId: string,
  message: string,
): void {
  const sockets = roomSockets.get(roomCode);
  if (!sockets || sockets.size === 0) return;

  for (const client of Array.from(sockets)) {
    if (client.auth?.playerId !== targetPlayerId) continue;
    client.auth = undefined;
    sockets.delete(client);
    sendJson(client, { type: 'kicked', message });
    try {
      client.close(4003, 'Kicked by host');
    } catch {
      client.terminate();
    }
  }

  if (sockets.size === 0) {
    roomSockets.delete(roomCode);
  }
}

function registerSocket(roomCode: string, ws: AuthenticatedSocket): void {
  let set = roomSockets.get(roomCode);
  if (!set) {
    set = new Set();
    roomSockets.set(roomCode, set);
  }
  set.add(ws);
}

function unregisterSocket(ws: AuthenticatedSocket): void {
  if (!ws.auth) return;
  const { roomCode, playerId } = ws.auth;
  const set = roomSockets.get(roomCode);
  if (set) {
    set.delete(ws);
    if (set.size === 0) {
      roomSockets.delete(roomCode);
    }
  }
  // Only mark disconnected if player has no other active socket in this room
  const stillConnected = Array.from(set ?? []).some(
    (s) => s.auth?.playerId === playerId && s.readyState === WebSocket.OPEN,
  );
  if (!stillConnected) {
    const changed = roomManager.setPlayerDisconnected(roomCode, playerId);
    if (changed) {
      broadcastRoomState(roomCode);
    }
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.use('/api', (req, res, next) => {
    const requestOrigin = resolveRequestOrigin(req.headers, req.protocol);
    const { allowed, normalizedOrigin } = checkOriginAccess(req.headers.origin, {
      allowedOrigins: ALLOWED_ORIGINS,
      requestOrigin,
      requireOriginHeader: false,
    });

    if (!allowed) {
      res.status(403).json({
        message: 'Origin ไม่ได้รับอนุญาตให้เรียกใช้งาน API',
        code: 'CORS_FORBIDDEN',
      });
      return;
    }

    if (normalizedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', normalizedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/rooms/:code/exists', (req, res) => {
    const code = sanitizeRoomCode(req.params.code);
    const room = roomManager.getRoom(code);
    if (!room) {
      res.status(404).json({ exists: false, message: 'ไม่พบห้องนี้' });
      return;
    }
    let memberCount = 0;
    let competingCount = 0;
    let spectatorCount = 0;
    for (const p of room.players.values()) {
      if (p.id === room.hostId) continue;
      memberCount++;
      if (p.role === 'spectator') {
        spectatorCount++;
      } else {
        competingCount++;
      }
    }
    res.json({
      exists: true,
      roomCode: room.code,
      playerCount: memberCount,
      competingCount,
      spectatorCount,
      maxPlayers: roomManager.maxPlayers,
      defaultJoinRole: room.settings.defaultJoinRole ?? 'player',
      status: room.status,
    });
  });

  app.post('/api/rooms', (req, res) => {
    try {
      const { playerName, settings } = req.body ?? {};
      const result = roomManager.createRoom(playerName, settings);
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof EngineError) {
        res.status(400).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'ไม่สามารถสร้างห้องได้ในขณะนี้' });
    }
  });

  app.post('/api/rooms/:code/join', (req, res) => {
    try {
      const sanitizedCode = sanitizeRoomCode(req.params.code);
      if (sanitizedCode) {
        flushDueReadyCountdown(sanitizedCode);
      }
      const { playerName, token, preferSpectator } = req.body ?? {};
      const result = roomManager.joinRoom(req.params.code, playerName, token, {
        preferSpectator: Boolean(preferSpectator),
      });
      broadcastRoomState(result.roomCode);
      res.json(result);
    } catch (err) {
      if (err instanceof EngineError) {
        const statusCode =
          err.code === 'ROOM_NOT_FOUND'
            ? 404
            : err.code === 'DUPLICATE_NAME'
              ? 409
              : 400;
        res.status(statusCode).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'ไม่สามารถเข้าร่วมห้องได้ในขณะนี้' });
    }
  });

  app.post('/api/rooms/:code/reconnect', (req, res) => {
    try {
      const { playerId, token } = req.body ?? {};
      if (typeof playerId !== 'string' || typeof token !== 'string' || !playerId || !token) {
        res.status(401).json({ message: 'ข้อมูลยืนยันตัวตนไม่ครบถ้วน', code: 'UNAUTHORIZED' });
        return;
      }
      const sanitizedCode = sanitizeRoomCode(req.params.code);
      if (sanitizedCode) {
        flushDueReadyCountdown(sanitizedCode);
      }
      const state = roomManager.getPlayerState(req.params.code, playerId, token);
      res.json({ state });
    } catch (err) {
      if (err instanceof EngineError) {
        const statusCode =
          err.code === 'ROOM_NOT_FOUND' ? 404 : err.code === 'UNAUTHORIZED' ? 401 : 400;
        res.status(statusCode).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'ไม่สามารถโหลดข้อมูลห้องได้' });
    }
  });

  app.post('/api/rooms/:code/reroll', (req, res) => {
    try {
      const { playerId, token, boardId } = req.body ?? {};
      if (typeof playerId !== 'string' || typeof token !== 'string' || !playerId || !token) {
        res.status(401).json({ message: 'สิทธิ์การเข้าถึงห้องไม่ถูกต้อง', code: 'UNAUTHORIZED' });
        return;
      }
      const { room, state, rerolledBoardId } = roomManager.rerollBoard(
        req.params.code,
        playerId,
        token,
        typeof boardId === 'string' && boardId ? boardId : undefined,
      );
      broadcastRoomState(room.code);
      res.json({ state, rerolledBoardId });
    } catch (err) {
      if (err instanceof EngineError) {
        const statusCode =
          err.code === 'ROOM_NOT_FOUND' || err.code === 'BOARD_NOT_FOUND'
            ? 404
            : err.code === 'UNAUTHORIZED'
              ? 401
              : err.code === 'HOST_NO_BOARD' || err.code === 'SPECTATOR_NO_BOARD'
                ? 403
                : err.code === 'GAME_ALREADY_STARTED' ||
                    err.code === 'PLAYER_READY_LOCKED' ||
                    err.code === 'ROOM_BUSY'
                  ? 409
                  : 400;
        res.status(statusCode).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'สุ่มตารางใหม่ไม่สำเร็จ กรุณาลองอีกครั้ง' });
    }
  });

  app.post('/api/rooms/:code/player-boards', (req, res) => {
    try {
      const { playerId, token, targetPlayerId, boardCount } = req.body ?? {};
      if (typeof playerId !== 'string' || typeof token !== 'string' || !playerId || !token) {
        res.status(401).json({ message: 'สิทธิ์การเข้าถึงห้องไม่ถูกต้อง', code: 'UNAUTHORIZED' });
        return;
      }
      if (typeof targetPlayerId !== 'string' || !targetPlayerId) {
        res.status(400).json({ message: 'กรุณาระบุผู้เล่นที่ต้องการปรับจำนวนตาราง', code: 'INVALID_PLAYER' });
        return;
      }
      const room = roomManager.setPlayerBoardCount(
        req.params.code,
        playerId,
        token,
        targetPlayerId,
        boardCount,
      );
      broadcastRoomState(room.code);
      res.json({ state: roomManager.toClientState(room, playerId) });
    } catch (err) {
      if (err instanceof EngineError) {
        const statusCode =
          err.code === 'ROOM_NOT_FOUND' || err.code === 'PLAYER_NOT_FOUND'
            ? 404
            : err.code === 'UNAUTHORIZED'
              ? 401
              : err.code === 'HOST_ONLY' || err.code === 'HOST_NO_BOARD'
                ? 403
                : err.code === 'INVALID_STATE' || err.code === 'ROOM_BUSY'
                  ? 409
                  : 400;
        res.status(statusCode).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'ไม่สามารถปรับจำนวนตารางผู้เล่นได้' });
    }
  });

  app.post('/api/rooms/:code/member-role', (req, res) => {
    try {
      const { playerId, token, targetPlayerId, role } = req.body ?? {};
      if (typeof playerId !== 'string' || typeof token !== 'string' || !playerId || !token) {
        res.status(401).json({ message: 'สิทธิ์การเข้าถึงห้องไม่ถูกต้อง', code: 'UNAUTHORIZED' });
        return;
      }
      if (typeof targetPlayerId !== 'string' || !targetPlayerId) {
        res.status(400).json({ message: 'กรุณาระบุสมาชิกที่ต้องการเปลี่ยนสถานะ', code: 'INVALID_PLAYER' });
        return;
      }
      const { room, activationMode } = roomManager.setMemberRole(
        req.params.code,
        playerId,
        token,
        targetPlayerId,
        role,
      );
      broadcastRoomState(room.code);
      res.json({
        state: roomManager.toClientState(room, playerId),
        activationMode,
      });
    } catch (err) {
      if (err instanceof EngineError) {
        const statusCode =
          err.code === 'ROOM_NOT_FOUND' || err.code === 'PLAYER_NOT_FOUND'
            ? 404
            : err.code === 'UNAUTHORIZED'
              ? 401
              : err.code === 'HOST_ONLY' || err.code === 'HOST_ROLE_LOCKED'
                ? 403
                : err.code === 'INVALID_STATE' || err.code === 'ROOM_BUSY'
                  ? 409
                  : 400;
        res.status(statusCode).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'ไม่สามารถเปลี่ยนสถานะสมาชิกได้' });
    }
  });

  app.post('/api/rooms/:code/kick-member', (req, res) => {
    try {
      const { playerId, token, targetPlayerId } = req.body ?? {};
      if (typeof playerId !== 'string' || typeof token !== 'string' || !playerId || !token) {
        res.status(401).json({ message: 'สิทธิ์การเข้าถึงห้องไม่ถูกต้อง', code: 'UNAUTHORIZED' });
        return;
      }
      if (typeof targetPlayerId !== 'string' || !targetPlayerId) {
        res.status(400).json({ message: 'กรุณาระบุสมาชิกที่ต้องการนำออกจากห้อง', code: 'INVALID_PLAYER' });
        return;
      }
      const { room, kickedPlayerName, kickedRole } = roomManager.kickMember(
        req.params.code,
        playerId,
        token,
        targetPlayerId,
      );
      disconnectKickedPlayerSockets(
        room.code,
        targetPlayerId,
        'คุณถูกผู้ควบคุมนำออกจากห้องแล้ว',
      );
      broadcastRoomState(room.code);
      res.json({
        state: roomManager.toClientState(room, playerId),
        kickedPlayerName,
        kickedRole,
      });
    } catch (err) {
      if (err instanceof EngineError) {
        const statusCode =
          err.code === 'ROOM_NOT_FOUND' || err.code === 'PLAYER_NOT_FOUND'
            ? 404
            : err.code === 'UNAUTHORIZED'
              ? 401
              : err.code === 'HOST_ONLY' || err.code === 'HOST_ROLE_LOCKED'
                ? 403
                : err.code === 'ROOM_BUSY'
                  ? 409
                  : 400;
        res.status(statusCode).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'ไม่สามารถนำสมาชิกออกจากห้องได้' });
    }
  });

  app.post('/api/rooms/:code/reorder-members', (req, res) => {
    try {
      const { playerId, token, orderedPlayerIds, movingPlayerId } = req.body ?? {};
      if (typeof playerId !== 'string' || typeof token !== 'string' || !playerId || !token) {
        res.status(401).json({ message: 'สิทธิ์การเข้าถึงห้องไม่ถูกต้อง', code: 'UNAUTHORIZED' });
        return;
      }
      const room = roomManager.reorderMembers(
        req.params.code,
        playerId,
        token,
        orderedPlayerIds,
        movingPlayerId,
      );
      broadcastRoomState(room.code);
      res.json({
        state: roomManager.toClientState(room, playerId),
      });
    } catch (err) {
      if (err instanceof EngineError) {
        const statusCode =
          err.code === 'ROOM_NOT_FOUND' || err.code === 'PLAYER_NOT_FOUND'
            ? 404
            : err.code === 'UNAUTHORIZED'
              ? 401
              : err.code === 'HOST_ONLY'
                ? 403
                : err.code === 'ROOM_BUSY'
                  ? 409
                  : 400;
        res.status(statusCode).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'ไม่สามารถจัดลำดับผู้เล่นได้' });
    }
  });

  app.post('/api/rooms/:code/ready', (req, res) => {
    try {
      const { playerId, token, targetPlayerId, isReady } = req.body ?? {};
      if (typeof playerId !== 'string' || typeof token !== 'string' || !playerId || !token) {
        res.status(401).json({ message: 'สิทธิ์การเข้าถึงห้องไม่ถูกต้อง', code: 'UNAUTHORIZED' });
        return;
      }
      if (typeof isReady !== 'boolean') {
        res.status(400).json({ message: 'ค่าสถานะความพร้อมไม่ถูกต้อง', code: 'INVALID_READY_STATE' });
        return;
      }
      const { room } = roomManager.setPlayerReady(
        req.params.code,
        playerId,
        token,
        typeof targetPlayerId === 'string' && targetPlayerId ? targetPlayerId : undefined,
        isReady,
      );
      broadcastRoomState(room.code);
      res.json({
        state: roomManager.toClientState(room, playerId),
      });
    } catch (err) {
      if (err instanceof EngineError) {
        const statusCode =
          err.code === 'ROOM_NOT_FOUND' || err.code === 'PLAYER_NOT_FOUND'
            ? 404
            : err.code === 'UNAUTHORIZED'
              ? 401
              : err.code === 'FORBIDDEN' || err.code === 'HOST_ONLY' || err.code === 'HOST_ROLE_LOCKED'
                ? 403
                : err.code === 'GAME_ALREADY_STARTED' ||
                    err.code === 'INVALID_STATE' ||
                    err.code === 'INVALID_PLAYER_BOARD' ||
                    err.code === 'ROOM_BUSY'
                  ? 409
                  : 400;
        res.status(statusCode).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'ไม่สามารถอัปเดตสถานะความพร้อมได้' });
    }
  });

  app.post('/api/rooms/:code/ready-countdown/start', (req, res) => {
    try {
      const { playerId, token, durationSec } = req.body ?? {};
      if (typeof playerId !== 'string' || typeof token !== 'string' || !playerId || !token) {
        res.status(401).json({ message: 'สิทธิ์การเข้าถึงห้องไม่ถูกต้อง', code: 'UNAUTHORIZED' });
        return;
      }
      const { room } = roomManager.startReadyCountdown(
        req.params.code,
        playerId,
        token,
        durationSec,
      );
      syncReadyCountdownTimer(room.code);
      broadcastRoomState(room.code);
      res.json({ state: roomManager.toClientState(room, playerId) });
    } catch (err) {
      if (err instanceof EngineError) {
        const statusCode =
          err.code === 'ROOM_NOT_FOUND'
            ? 404
            : err.code === 'UNAUTHORIZED'
              ? 401
              : err.code === 'HOST_ONLY'
                ? 403
                : err.code === 'COUNTDOWN_ALREADY_RUNNING' ||
                    err.code === 'INVALID_STATE' ||
                    err.code === 'ROOM_BUSY'
                  ? 409
                  : 400;
        res.status(statusCode).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'ไม่สามารถเริ่มนับถอยหลังเตรียมพร้อมได้' });
    }
  });

  app.post('/api/rooms/:code/ready-countdown/duration', (req, res) => {
    try {
      const { playerId, token, durationSec } = req.body ?? {};
      if (typeof playerId !== 'string' || typeof token !== 'string' || !playerId || !token) {
        res.status(401).json({ message: 'สิทธิ์การเข้าถึงห้องไม่ถูกต้อง', code: 'UNAUTHORIZED' });
        return;
      }
      const { room } = roomManager.setReadyCountdownDuration(
        req.params.code,
        playerId,
        token,
        durationSec,
      );
      broadcastRoomState(room.code);
      res.json({ state: roomManager.toClientState(room, playerId) });
    } catch (err) {
      if (err instanceof EngineError) {
        const statusCode =
          err.code === 'ROOM_NOT_FOUND'
            ? 404
            : err.code === 'UNAUTHORIZED'
              ? 401
              : err.code === 'HOST_ONLY'
                ? 403
                : err.code === 'INVALID_STATE' || err.code === 'ROOM_BUSY'
                  ? 409
                  : 400;
        res.status(statusCode).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'ไม่สามารถบันทึกเวลาเตรียมพร้อมได้' });
    }
  });

  app.post('/api/rooms/:code/auto-draw', (req, res) => {
    try {
      const { playerId, token, enabled, intervalSec } = req.body ?? {};
      if (typeof playerId !== 'string' || typeof token !== 'string' || !playerId || !token) {
        res.status(401).json({ message: 'สิทธิ์การเข้าถึงห้องไม่ถูกต้อง', code: 'UNAUTHORIZED' });
        return;
      }
      const room = roomManager.setAutoDraw(req.params.code, playerId, token, {
        enabled: typeof enabled === 'boolean' ? enabled : undefined,
        intervalSec: typeof intervalSec === 'number' ? intervalSec : undefined,
      });
      syncAutoDrawTimer(room.code);
      broadcastRoomState(room.code);
      res.json({ state: roomManager.toClientState(room, playerId) });
    } catch (err) {
      if (err instanceof EngineError) {
        const statusCode =
          err.code === 'ROOM_NOT_FOUND'
            ? 404
            : err.code === 'UNAUTHORIZED'
              ? 401
              : err.code === 'HOST_ONLY'
                ? 403
                : err.code === 'INVALID_STATE' || err.code === 'GAME_ALREADY_WON'
                  ? 409
                  : 400;
        res.status(statusCode).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'ไม่สามารถตั้งค่าสุ่มอัตโนมัติได้' });
    }
  });

  app.post('/api/rooms/:code/settings', (req, res) => {
    try {
      const { playerId, token, settings } = req.body ?? {};
      if (typeof playerId !== 'string' || typeof token !== 'string' || !playerId || !token) {
        res.status(401).json({ message: 'สิทธิ์การเข้าถึงห้องไม่ถูกต้อง', code: 'UNAUTHORIZED' });
        return;
      }
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
        res.status(400).json({ message: 'รูปแบบการตั้งค่าไม่ถูกต้อง', code: 'INVALID_SETTINGS' });
        return;
      }
      const { room, newWinners } = roomManager.updateSettings(
        req.params.code,
        playerId,
        token,
        settings,
      );
      syncAutoDrawTimer(room.code);
      syncReadyCountdownTimer(room.code);
      if (newWinners.length > 0) {
        broadcastRoomEvent(room.code, {
          type: 'winner_announced',
          winners: room.winners,
          newWinners,
          drawCount: room.drawnNumbers.length,
          roundNumber: room.roundNumber,
        });
      }
      broadcastRoomState(room.code);
      res.json({ state: roomManager.toClientState(room, playerId) });
    } catch (err) {
      if (err instanceof EngineError) {
        const statusCode =
          err.code === 'ROOM_NOT_FOUND'
            ? 404
            : err.code === 'UNAUTHORIZED'
              ? 401
              : err.code === 'HOST_ONLY'
                ? 403
                : err.code === 'INVALID_STATE' || err.code === 'ROOM_BUSY'
                  ? 409
                  : 400;
        res.status(statusCode).json({ message: err.message, code: err.code });
        return;
      }
      res.status(500).json({ message: 'ไม่สามารถบันทึกการตั้งค่าห้องได้' });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ message: 'ไม่พบปลายทาง API ที่ระบุ', code: 'NOT_FOUND' });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distPath, 'index.html');
    if (!fs.existsSync(indexHtmlPath)) {
      console.warn(
        `Warning: production build not found at ${indexHtmlPath}. Run "npm run build" before starting in production.`,
      );
    }
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(503).send('Frontend build not found');
        return;
      }
      res.sendFile(indexHtmlPath);
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: 256 * 1024,
  });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    const requestOrigin = resolveRequestOrigin(request.headers, 'http');
    const { allowed } = checkOriginAccess(request.headers.origin, {
      allowedOrigins: ALLOWED_ORIGINS,
      requestOrigin,
      requireOriginHeader: IS_PROD,
    });
    if (!allowed) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (rawWs: WebSocket) => {
    const ws = rawWs as AuthenticatedSocket;
    ws.isAlive = true;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (rawData) => {
      let msg: ClientWsMessage;
      try {
        msg = JSON.parse(rawData.toString()) as ClientWsMessage;
      } catch {
        sendJson(ws, { type: 'action_error', message: 'รูปแบบคำสั่งไม่ถูกต้อง' });
        return;
      }

      if (msg.type === 'ping') {
        sendJson(ws, { type: 'pong' });
        return;
      }

      if (msg.type === 'auth') {
        try {
          const { room, player } = roomManager.authenticatePlayer(
            msg.roomCode,
            msg.playerId,
            msg.token,
          );
          if (ws.auth) {
            unregisterSocket(ws);
          }
          ws.auth = {
            roomCode: room.code,
            playerId: player.id,
            token: player.token,
          };
          registerSocket(room.code, ws);
          flushDueReadyCountdown(room.code);
          broadcastRoomState(room.code);
        } catch (err) {
          const message =
            err instanceof EngineError ? err.message : 'ยืนยันตัวตนไม่สำเร็จ';
          const code = err instanceof EngineError ? err.code : 'UNAUTHORIZED';
          sendJson(ws, { type: 'action_error', message, code });
        }
        return;
      }

      if (!ws.auth) {
        sendJson(ws, {
          type: 'action_error',
          message: 'กรุณาเชื่อมต่อเข้าสู่ห้องก่อนดำเนินการ',
          code: 'UNAUTHORIZED',
        });
        return;
      }

      const { roomCode, playerId, token } = ws.auth;

      try {
        switch (msg.type) {
          case 'start_game': {
            roomManager.startGame(roomCode, playerId, token);
            syncReadyCountdownTimer(roomCode);
            syncAutoDrawTimer(roomCode);
            broadcastRoomState(roomCode);
            break;
          }
          case 'pause_game': {
            roomManager.pauseGame(roomCode, playerId, token);
            syncAutoDrawTimer(roomCode);
            broadcastRoomState(roomCode);
            break;
          }
          case 'resume_game': {
            roomManager.resumeGame(roomCode, playerId, token);
            syncAutoDrawTimer(roomCode);
            broadcastRoomState(roomCode);
            break;
          }
          case 'end_game': {
            roomManager.endGame(roomCode, playerId, token);
            syncReadyCountdownTimer(roomCode);
            syncAutoDrawTimer(roomCode);
            broadcastRoomState(roomCode);
            break;
          }
          case 'restart_game': {
            roomManager.restartGame(roomCode, playerId, token);
            syncReadyCountdownTimer(roomCode);
            syncAutoDrawTimer(roomCode);
            broadcastRoomState(roomCode);
            break;
          }
          case 'set_auto_draw': {
            roomManager.setAutoDraw(roomCode, playerId, token, {
              enabled: msg.enabled,
              intervalSec: msg.intervalSec,
            });
            syncAutoDrawTimer(roomCode);
            broadcastRoomState(roomCode);
            break;
          }
          case 'start_ready_countdown': {
            roomManager.startReadyCountdown(roomCode, playerId, token, msg.durationSec);
            syncReadyCountdownTimer(roomCode);
            broadcastRoomState(roomCode);
            break;
          }
          case 'set_ready_countdown_duration': {
            roomManager.setReadyCountdownDuration(roomCode, playerId, token, msg.durationSec);
            broadcastRoomState(roomCode);
            break;
          }
          case 'update_settings': {
            const { room, newWinners } = roomManager.updateSettings(
              roomCode,
              playerId,
              token,
              msg.settings ?? {},
            );
            syncReadyCountdownTimer(roomCode);
            syncAutoDrawTimer(roomCode);
            if (newWinners.length > 0) {
              broadcastRoomEvent(roomCode, {
                type: 'winner_announced',
                winners: room.winners,
                newWinners,
                drawCount: room.drawnNumbers.length,
                roundNumber: room.roundNumber,
              });
            }
            broadcastRoomState(roomCode);
            break;
          }
          case 'draw_number': {
            const { room, drawnNumber, newWinners } = roomManager.drawNextNumber(
              roomCode,
              playerId,
              token,
            );
            // Reset auto-draw timer after manual draw so next auto draw waits full interval
            syncAutoDrawTimer(roomCode);
            syncReadyCountdownTimer(roomCode);
            broadcastRoomEvent(roomCode, {
              type: 'number_drawn',
              number: drawnNumber,
              letter: getBingoLetter(drawnNumber),
              drawCount: room.drawnNumbers.length,
              roundNumber: room.roundNumber,
              autoMarkEnabled: room.settings.autoMarkEnabled !== false,
            });
            if (newWinners.length > 0) {
              broadcastRoomEvent(roomCode, {
                type: 'winner_announced',
                winners: room.winners,
                newWinners,
                drawCount: room.drawnNumbers.length,
                roundNumber: room.roundNumber,
              });
            }
            broadcastRoomState(roomCode);
            break;
          }
          case 'set_player_boards': {
            roomManager.setPlayerBoardCount(
              roomCode,
              playerId,
              token,
              msg.targetPlayerId,
              msg.boardCount,
            );
            broadcastRoomState(roomCode);
            break;
          }
          case 'set_member_role': {
            roomManager.setMemberRole(
              roomCode,
              playerId,
              token,
              msg.targetPlayerId,
              msg.role,
            );
            broadcastRoomState(roomCode);
            break;
          }
          case 'kick_member': {
            const { room } = roomManager.kickMember(
              roomCode,
              playerId,
              token,
              msg.targetPlayerId,
            );
            disconnectKickedPlayerSockets(
              room.code,
              msg.targetPlayerId,
              'คุณถูกผู้ควบคุมนำออกจากห้องแล้ว',
            );
            broadcastRoomState(room.code);
            break;
          }
          case 'reorder_members': {
            roomManager.reorderMembers(
              roomCode,
              playerId,
              token,
              msg.orderedPlayerIds,
              msg.movingPlayerId,
            );
            broadcastRoomState(roomCode);
            break;
          }
          case 'set_ready': {
            roomManager.setPlayerReady(
              roomCode,
              playerId,
              token,
              typeof msg.targetPlayerId === 'string' && msg.targetPlayerId ? msg.targetPlayerId : undefined,
              msg.isReady,
            );
            broadcastRoomState(roomCode);
            break;
          }
          case 'reroll_board': {
            const { state } = roomManager.rerollBoard(
              roomCode,
              playerId,
              token,
              typeof msg.boardId === 'string' && msg.boardId ? msg.boardId : undefined,
            );
            sendJson(ws, { type: 'board_rerolled', state });
            broadcastRoomState(roomCode);
            break;
          }
          case 'toggle_mark': {
            const { room, newWinners } = roomManager.toggleMark(
              roomCode,
              playerId,
              token,
              msg.row,
              msg.col,
              typeof msg.boardId === 'string' && msg.boardId ? msg.boardId : undefined,
            );
            syncAutoDrawTimer(roomCode);
            syncReadyCountdownTimer(roomCode);
            if (newWinners.length > 0) {
              broadcastRoomEvent(roomCode, {
                type: 'winner_announced',
                winners: room.winners,
                newWinners,
                drawCount: room.drawnNumbers.length,
                roundNumber: room.roundNumber,
              });
            }
            broadcastRoomState(roomCode);
            break;
          }
          case 'leave_room': {
            const { roomDeleted } = roomManager.leaveRoom(roomCode, playerId, token);
            ws.auth = undefined;
            const set = roomSockets.get(roomCode);
            if (set) set.delete(ws);
            if (roomDeleted) {
              clearAutoDrawTimer(roomCode);
              clearReadyCountdownTimer(roomCode);
            } else {
              broadcastRoomState(roomCode);
            }
            break;
          }
          default:
            sendJson(ws, { type: 'action_error', message: 'ไม่รู้จักคำสั่งนี้' });
        }
      } catch (err) {
        if (err instanceof EngineError) {
          sendJson(ws, {
            type: 'action_error',
            message: err.message,
            code: err.code,
          });
        } else {
          sendJson(ws, { type: 'action_error', message: 'เกิดข้อผิดพลาดในการประมวลผล' });
        }
      }
    });

    ws.on('close', () => {
      unregisterSocket(ws);
    });
  });

  // Heartbeat to prune dead sockets
  const heartbeatInterval = setInterval(() => {
    for (const client of wss.clients) {
      const ws = client as AuthenticatedSocket;
      if (ws.isAlive === false) {
        unregisterSocket(ws);
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 25000);
  heartbeatInterval.unref?.();

  // Periodically prune expired rooms & lingering timers/socket sets
  const cleanupInterval = setInterval(() => {
    const expiredCodes = roomManager.pruneExpiredRooms();
    for (const code of expiredCodes) {
      clearAutoDrawTimer(code);
      clearReadyCountdownTimer(code);
      roomSockets.delete(code);
    }
  }, 15 * 60 * 1000);
  cleanupInterval.unref?.();

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
    clearInterval(cleanupInterval);
  });

  // Restore any active ready countdown timers from persisted room snapshots
  for (const code of roomManager.getAllRoomCodes()) {
    syncReadyCountdownTimer(code);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`BINGO Party server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    roomManager.saveSnapshotNow();
    for (const timer of autoDrawTimers.values()) {
      clearTimeout(timer);
    }
    autoDrawTimers.clear();
    for (const timer of readyCountdownTimers.values()) {
      clearTimeout(timer);
    }
    readyCountdownTimers.clear();
    wss.close(() => {
      server.close(() => {
        process.exit(0);
      });
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

startServer();
