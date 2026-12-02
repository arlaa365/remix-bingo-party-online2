import { useEffect, useRef, useState, type FormEvent } from 'react';
import { PlusCircle, LogIn, Users, ShieldCheck, Sparkles, AlertCircle, Trophy, History } from 'lucide-react';
import { BINGO_LETTERS, DEFAULT_MAX_PLAYERS, type RoomSettings } from '../types/bingo';
import type { FirebaseMatchRecord } from './FirebaseProvider';

interface HomeLobbyProps {
  initialRoomCode?: string;
  initialName?: string;
  firebaseUserName?: string | null;
  matchRecords?: FirebaseMatchRecord[];
  loading: boolean;
  error: string | null;
  onClearError?: () => void;
  onCreateRoom: (playerName: string, settings: RoomSettings) => void;
  onJoinRoom: (roomCode: string, playerName: string, preferSpectator?: boolean) => void;
}

const TILE_COLORS = [
  'bg-blue-600 text-white',
  'bg-rose-600 text-white',
  'bg-amber-400 text-slate-950',
  'bg-emerald-600 text-white',
  'bg-violet-600 text-white',
];

export function HomeLobby({
  initialRoomCode = '',
  initialName = '',
  firebaseUserName = null,
  matchRecords = [],
  loading,
  error,
  onClearError,
  onCreateRoom,
  onJoinRoom,
}: HomeLobbyProps) {
  const [mode, setMode] = useState<'create' | 'join'>(
    initialRoomCode ? 'join' : 'create',
  );
  const [playerName, setPlayerName] = useState(initialName);
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [preferSpectator, setPreferSpectator] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [settings, setSettings] = useState<RoomSettings>({
    allowFourCorners: true,
    allowUnmark: true,
    stopOnWin: true,
    autoMarkEnabled: true,
    defaultJoinRole: 'spectator',
  });
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const prefilledNameRef = useRef<boolean>(Boolean(initialName));

  const displayedError = localError ?? error;
  const isNameError = Boolean(displayedError && displayedError.includes('ชื่อ'));

  useEffect(() => {
    if (error && error.includes('ชื่อ')) {
      nameInputRef.current?.focus();
    }
  }, [error]);

  useEffect(() => {
    if (!initialName) {
      prefilledNameRef.current = false;
      return;
    }
    if (!prefilledNameRef.current) {
      prefilledNameRef.current = true;
      setPlayerName((prev) => (prev.trim() ? prev : initialName.slice(0, 80)));
    }
  }, [initialName]);

  const clearErrors = () => {
    if (localError) setLocalError(null);
    if (error) onClearError?.();
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;

    const trimmedName = playerName.trim().replace(/\s+/g, ' ');
    if (!trimmedName) {
      setLocalError(
        mode === 'create'
          ? 'กรุณากรอกชื่อผู้เล่นก่อนสร้างห้อง'
          : 'กรุณากรอกชื่อผู้เล่นก่อนเข้าร่วมห้อง',
      );
      nameInputRef.current?.focus();
      return;
    }

    if (mode === 'join') {
      const cleanedCode = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!cleanedCode) {
        setLocalError('กรุณากรอกรหัสห้องก่อนเข้าร่วม');
        return;
      }
      setLocalError(null);
      onJoinRoom(cleanedCode, trimmedName, preferSpectator);
      return;
    }

    setLocalError(null);
    onCreateRoom(trimmedName, settings);
  };

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:py-12">
      {/* Hero Split */}
      <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12 lg:gap-12">
        {/* Left Column: Party Brand & Value */}
        <div className="flex flex-col justify-between lg:col-span-7">
          <div>
            {/* BINGO Party Tile Emblem */}
            <div className="mb-6 inline-flex items-center gap-2" aria-label="BINGO">
              {BINGO_LETTERS.map((letter, idx) => (
                <span
                  key={letter}
                  className={`font-display flex h-12 w-12 sm:h-14 sm:w-14 items-center justify-center rounded-2xl text-2xl sm:text-3xl font-extrabold shadow-sm ${TILE_COLORS[idx]}`}
                >
                  {letter}
                </span>
              ))}
            </div>

            <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-slate-900 leading-[1.15] text-balance mb-4">
              เล่น BINGO 5×5 กับเพื่อนออนไลน์พร้อมกันแบบ Real-time
            </h1>

            <p className="max-w-2xl text-base sm:text-lg text-slate-600 leading-relaxed mb-8">
              สร้างห้องได้ทันทีโดยไม่ต้องสมัครบัญชี รองรับผู้เล่นแข่งขันและผู้ชมออนไลน์พร้อมกันสูงสุด {DEFAULT_MAX_PLAYERS} คน
              แยกบทบาทชัดเจน สุ่มเลขตรงกันแบบสด ๆ พร้อมระบบตรวจสอบผู้ชนะจากเซิร์ฟเวอร์
            </p>
          </div>

          {/* 3-Column Feature Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-200 pt-6">
            <div>
              <div className="mb-1.5 flex items-center gap-2 text-sm font-bold text-slate-900">
                <Users className="h-4 w-4 text-blue-600" aria-hidden="true" />
                <span>รองรับสูงสุด {DEFAULT_MAX_PLAYERS} คน</span>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                แยกผู้เล่นแข่งขันกับผู้ชมได้อิสระ เข้าใช้งานได้ทั้งมือถือและคอมพิวเตอร์
              </p>
            </div>

            <div>
              <div className="mb-1.5 flex items-center gap-2 text-sm font-bold text-slate-900">
                <Sparkles className="h-4 w-4 text-rose-600" aria-hidden="true" />
                <span>ซิงก์สด Real-time</span>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                เลขที่สุ่มและสถานะการชนะอัปเดตถึงผู้เล่นทุกคนทันที
              </p>
            </div>

            <div>
              <div className="mb-1.5 flex items-center gap-2 text-sm font-bold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                <span>ตรวจผลแม่นยำ</span>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                ป้องกันการกดเลขที่ยังไม่ออก และตรวจผู้ชนะจากฐานข้อมูลจริง
              </p>
            </div>
          </div>
        </div>

        {/* Right Column: Room Entry Form */}
        <section
          id="room-entry"
          className="lg:col-span-5 rounded-3xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm"
        >
          {/* Mode Segmented Tabs */}
          <div
            role="tablist"
            aria-label="เลือกโหมดเข้าห้อง"
            className="mb-6 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'create'}
              onClick={() => {
                setMode('create');
                clearErrors();
              }}
              className={`flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'create'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PlusCircle className="h-4 w-4" aria-hidden="true" />
              <span>สร้างห้องใหม่</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'join'}
              onClick={() => {
                setMode('join');
                clearErrors();
              }}
              className={`flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'join'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>เข้าร่วมห้อง</span>
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="player-name"
                className="mb-1.5 block text-sm font-semibold text-slate-900"
              >
                ชื่อผู้เล่นของคุณ
              </label>
              <input
                ref={nameInputRef}
                id="player-name"
                type="text"
                required
                maxLength={24}
                value={playerName}
                aria-invalid={isNameError ? 'true' : undefined}
                aria-describedby={displayedError ? 'lobby-form-error' : undefined}
                onChange={(e) => {
                  setPlayerName(e.target.value);
                  clearErrors();
                }}
                placeholder="เช่น น้ำฝน, ต้นกล้า, Mint"
                className={`w-full rounded-xl border bg-white px-4 py-3 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                  isNameError
                    ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20'
                    : 'border-slate-300 focus:border-blue-600 focus:ring-blue-600/20'
                }`}
              />
            </div>

            {mode === 'join' ? (
              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="room-code"
                    className="mb-1.5 block text-sm font-semibold text-slate-900"
                  >
                    รหัสห้อง (Room Code)
                  </label>
                  <input
                    id="room-code"
                    type="text"
                    required
                    maxLength={8}
                    value={roomCode}
                    onChange={(e) => {
                      setRoomCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
                      clearErrors();
                    }}
                    placeholder="เช่น A7K9P2"
                    className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 font-mono text-lg font-bold tracking-[0.2em] text-slate-900 uppercase placeholder:tracking-normal placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={preferSpectator}
                    onChange={(e) => setPreferSpectator(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>
                    <strong className="block font-semibold text-slate-900">
                      เข้าห้องในฐานะผู้ชมเท่านั้น (Spectator)
                    </strong>
                    ดูเลขที่ออกและผลผู้ชนะแบบสด ๆ โดยไม่ขอรับตาราง BINGO ส่วนตัว
                  </span>
                </label>
              </div>
            ) : (
              <div className="space-y-2.5 rounded-2xl border border-slate-200/80 bg-slate-50 p-4 text-xs sm:text-sm text-slate-700">
                <p className="font-bold text-slate-900">กติกาในห้อง (ปรับเพิ่มได้ภายหลัง)</p>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.allowFourCorners}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, allowFourCorners: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>มุมทั้ง 4 ช่องชนะบิงโกได้ (กติกาเสริม)</span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.stopOnWin}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, stopOnWin: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>หยุดสุ่มตัวเลขทันทีเมื่อมีผู้ชนะ</span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.autoMarkEnabled !== false}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, autoMarkEnabled: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>ติ๊กอัตโนมัติเมื่อออกเลข (ปรับเปิด–ปิดได้ตลอดเกม)</span>
                </label>
                <label className="flex items-start gap-2.5 pt-1 border-t border-slate-200/80 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.defaultJoinRole === 'spectator'}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        defaultJoinRole: e.target.checked ? 'spectator' : 'player',
                      }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>
                    ให้สมาชิกใหม่เข้าเป็นผู้ชมก่อน (ผู้ควบคุมอนุมัติตารางทีหลัง)
                  </span>
                </label>
              </div>
            )}

            {displayedError && (
              <div
                id="lobby-form-error"
                role="alert"
                aria-live="assertive"
                className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{displayedError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className={`flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-base font-bold text-white shadow-sm transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                mode === 'create'
                  ? 'bg-blue-600 hover:bg-blue-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {mode === 'create' ? (
                <>
                  <PlusCircle className="h-5 w-5" aria-hidden="true" />
                  <span>{loading ? 'กำลังสร้างห้อง...' : 'สร้างห้องเกม BINGO'}</span>
                </>
              ) : (
                <>
                  <LogIn className="h-5 w-5" aria-hidden="true" />
                  <span>{loading ? 'กำลังเข้าห้อง...' : 'เข้าร่วมห้องเกม'}</span>
                </>
              )}
            </button>
          </form>
        </section>
      </div>

      {/* How to Play & Winning Patterns */}
      <div className="mt-14 grid grid-cols-1 gap-8 lg:grid-cols-2">
        <section
          id="how-to-play"
          className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8"
        >
          <h2 className="font-display text-xl font-bold text-slate-900 mb-4">
            วิธีการเล่น BINGO 5×5
          </h2>
          <ol className="space-y-3 text-sm text-slate-600">
            <li className="flex gap-3">
              <span className="font-mono font-bold text-blue-600 tabular-nums">01.</span>
              <span>ผู้สร้างห้องทำหน้าที่เป็นผู้ควบคุมเกม (Host) เพื่อรับรหัสห้องและควบคุมการสุ่มเลข</span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono font-bold text-rose-600 tabular-nums">02.</span>
              <span>ส่งรหัสหรือลิงก์ให้เพื่อนเข้าห้องได้สูงสุด {DEFAULT_MAX_PLAYERS} คน พร้อมแยกผู้เล่นแข่งขันและผู้ชมได้</span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono font-bold text-amber-600 tabular-nums">03.</span>
              <span>Host กดเริ่มเกมและสุ่มเลข 1–75 โดยช่องตรงกลาง FREE จะถูกเลือกให้อัตโนมัติ</span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono font-bold text-emerald-600 tabular-nums">04.</span>
              <span>เมื่อสุ่มได้ตัวเลข ระบบจะทำเครื่องหมายบนตารางให้โดยอัตโนมัติ — ใครครบแนวที่กำหนดก่อนชนะ BINGO!</span>
            </li>
          </ol>
        </section>

        <section
          id="win-patterns"
          className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8"
        >
          <h2 className="font-display text-xl font-bold text-slate-900 mb-4">
            เงื่อนไขการชนะ (ตรวจสอบอัตโนมัติ)
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              {
                title: 'แนวนอน',
                sub: 'ครบ 5 ช่อง',
                active: (r: number, _c: number) => r === 1,
                color: 'bg-blue-600',
              },
              {
                title: 'แนวตั้ง',
                sub: 'ครบ 5 ช่อง',
                active: (_r: number, c: number) => c === 2,
                color: 'bg-rose-600',
              },
              {
                title: 'แนวทแยงมุม',
                sub: 'ครบ 5 ช่อง',
                active: (r: number, c: number) => r === c,
                color: 'bg-emerald-600',
              },
              {
                title: 'มุมทั้ง 4 ช่อง',
                sub: 'กติกาเสริม',
                active: (r: number, c: number) =>
                  (r === 0 || r === 4) && (c === 0 || c === 4),
                color: 'bg-violet-600',
              },
            ].map((pattern) => (
              <div key={pattern.title} className="text-center">
                <div className="mx-auto mb-2 grid w-20 grid-cols-5 gap-1 rounded-xl bg-slate-100 p-1.5">
                  {Array.from({ length: 25 }, (_, idx) => {
                    const r = Math.floor(idx / 5);
                    const c = idx % 5;
                    const hit = pattern.active(r, c);
                    return (
                      <span
                        key={idx}
                        className={`aspect-square rounded-[2px] ${
                          hit ? pattern.color : 'bg-white'
                        }`}
                      />
                    );
                  })}
                </div>
                <p className="text-xs font-bold text-slate-900">{pattern.title}</p>
                <p className="text-[11px] text-slate-500">{pattern.sub}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      {firebaseUserName && matchRecords.length > 0 && (
        <section
          aria-label="ประวัติการเล่นล่าสุดของคุณ"
          className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-7"
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="h-5 w-5 text-blue-600" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold text-slate-900">
                ประวัติการเล่นล่าสุด ({firebaseUserName})
              </h2>
            </div>
            <span className="text-xs font-medium text-slate-500">
              ซิงก์จาก Firestore
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {matchRecords.slice(0, 6).map((rec) => (
              <div
                key={rec.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900">
                      {rec.roomCode}
                    </span>
                    <span className="text-xs text-slate-500">
                      รอบที่ {rec.roundNumber}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-slate-600">
                    {rec.playerName} · ออกเลข {rec.drawnCount} ครั้ง
                  </p>
                </div>
                {rec.isWinner ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-amber-100 px-2 py-1 text-xs font-bold text-amber-900">
                    <Trophy className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                    <span>ชนะ</span>
                  </span>
                ) : (
                  <span className="shrink-0 text-xs font-semibold text-slate-500">
                    {rec.role === 'host' ? 'ผู้ควบคุม' : rec.role === 'spectator' ? 'ผู้ชม' : 'ผู้เล่น'}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
