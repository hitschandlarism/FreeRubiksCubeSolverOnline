import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  Paintbrush,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  AlertCircle,
} from 'lucide-react';
import {
  applyMove,
  applyMoves,
  cloneState,
  createSolvedState,
  generateScramble,
  getLayerStatus,
  getHandCue,
  getMoveDescription,
  getProgressPercent,
  invertMove,
  parseMove,
  validateCubeState,
} from './cube/engine';
import { solve2x2 } from './cube/solver2x2';
import { solve3x3 } from './cube/solver3x3';
import {
  AlgorithmEntry,
  COLOR_META,
  COLOR_ORDER,
  CubeSize,
  CubeState,
  FaceId,
  SolutionPlan,
  StickerColor,
} from './cube/types';
import { Cube3DHandle, Cube3DViewport } from './components/Cube3DViewport';
import { CubeNet } from './components/CubeNet';
import {
  CameraScanner,
  createInitialScannerSession,
  ScannerSessionState,
} from './components/CameraScanner';
import { NetEditorView } from './components/NetEditorView';
import { AlgorithmLibrary } from './components/AlgorithmLibrary';

type AppTab = 'solver' | 'scanner' | 'net' | 'algorithms';

const STORAGE_KEY = 'kubik_cube_state_v2';

interface SavedSession {
  size: CubeSize;
  cubeState: CubeState;
  showLabels: boolean;
}

function loadInitialSession(): SavedSession {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedSession;
      if (
        (parsed.size === 2 || parsed.size === 3) &&
        parsed.cubeState?.faces &&
        parsed.cubeState.size === parsed.size &&
        validateCubeState(parsed.cubeState).valid
      ) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage errors
  }
  // Start with a gently scrambled 3x3 cube so users immediately see the layer-by-layer solver in action
  const initialScramble = ['R', 'U', "R'", 'F', 'U2', 'L', "D'", 'B', "R'", 'U'];
  const startState = applyMoves(createSolvedState(3), initialScramble);
  return { size: 3, cubeState: startState, showLabels: false };
}

const QUICK_MOVES: string[] = ['U', "U'", 'R', "R'", 'F', "F'", 'L', "L'", 'D', "D'", 'B', "B'"];

export default function App() {
  const initial = useMemo(() => loadInitialSession(), []);

  const [tab, setTab] = useState<AppTab>('scanner');
  const [size, setSize] = useState<CubeSize>(initial.size);
  const [cubeState, setCubeState] = useState<CubeState>(initial.cubeState);
  const [showLabels, setShowLabels] = useState<boolean>(initial.showLabels);
  const [paintMode, setPaintMode] = useState(false);
  const [activeBrush, setActiveBrush] = useState<StickerColor>('W');

  const [solution, setSolution] = useState<SolutionPlan | null>(null);
  const [baseSolveState, setBaseSolveState] = useState<CubeState | null>(null);
  const [moveCursor, setMoveCursor] = useState(0); // number of moves applied from solution.allMoves
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [solveError, setSolveError] = useState<string | null>(null);
  const [copiedAlg, setCopiedAlg] = useState<string | null>(null);
  const [lastScrambleText, setLastScrambleText] = useState<string | null>(null);
  const [scannerSession, setScannerSession] = useState<ScannerSessionState>(() =>
    createInitialScannerSession(initial.size)
  );

  const cube3dRef = useRef<Cube3DHandle | null>(null);
  const isAnimatingRef = useRef(false);

  // Persist user's cube & preference locally (zero backend required)
  useEffect(() => {
    try {
      const payload: SavedSession = { size, cubeState, showLabels };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors
    }
  }, [size, cubeState, showLabels]);

  // Compute initial solution on first load so the guided right panel is immediately alive
  useEffect(() => {
    const v = validateCubeState(initial.cubeState);
    if (v.valid) {
      try {
        const plan = initial.size === 2 ? solve2x2(initial.cubeState) : solve3x3(initial.cubeState);
        if (!plan.alreadySolved) {
          setSolution(plan);
          setBaseSolveState(cloneState(initial.cubeState));
          setMoveCursor(0);
        }
      } catch {
        // Ignore
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Build move-to-step index mapping for fast active layer lookup
  const stepBounds = useMemo(() => {
    if (!solution) return [];
    let offset = 0;
    return solution.steps.map((step, idx) => {
      const start = offset;
      const end = offset + step.moves.length;
      offset = end;
      return { idx, start, end, step };
    });
  }, [solution]);

  const activeStepInfo = useMemo(() => {
    if (!stepBounds.length) return null;
    if (moveCursor >= (solution?.allMoves.length ?? 0)) {
      return stepBounds[stepBounds.length - 1];
    }
    return stepBounds.find((b) => moveCursor >= b.start && moveCursor < b.end) ?? stepBounds[0];
  }, [stepBounds, moveCursor, solution]);

  const activeMoveToken =
    solution && moveCursor < solution.allMoves.length ? solution.allMoves[moveCursor] : null;

  const progressPct = useMemo(() => getProgressPercent(cubeState), [cubeState]);
  const layerStatus = useMemo(() => getLayerStatus(cubeState), [cubeState]);
  const validation = useMemo(() => validateCubeState(cubeState), [cubeState]);

  const clearSolution = useCallback(() => {
    setIsPlaying(false);
    setSolution(null);
    setBaseSolveState(null);
    setMoveCursor(0);
    setSolveError(null);
  }, []);

  const runSolver = useCallback(
    (targetState: CubeState = cubeState) => {
      setSolveError(null);
      setIsPlaying(false);
      setPaintMode(false);
      const check = validateCubeState(targetState);
      if (!check.valid) {
        setSolveError(check.errors[0]);
        setSolution(null);
        return;
      }
      try {
        const plan = targetState.size === 2 ? solve2x2(targetState) : solve3x3(targetState);
        setBaseSolveState(cloneState(targetState));
        setSolution(plan);
        setMoveCursor(0);
        setTab('solver');
      } catch (err) {
        setSolveError(err instanceof Error ? err.message : 'Unable to solve this configuration.');
      }
    },
    [cubeState]
  );

  const handleSizeChange = (nextSize: CubeSize) => {
    if (nextSize === size) return;
    setSize(nextSize);
    setScannerSession(createInitialScannerSession(nextSize));
    setIsPlaying(false);
    setPaintMode(false);
    const scr = generateScramble(nextSize, nextSize === 2 ? 9 : 14);
    const nextState = applyMoves(createSolvedState(nextSize), scr);
    setCubeState(nextState);
    setLastScrambleText(scr.join(' '));
    setSolveError(null);
    try {
      const plan = nextSize === 2 ? solve2x2(nextState) : solve3x3(nextState);
      setSolution(plan);
      setBaseSolveState(cloneState(nextState));
      setMoveCursor(0);
    } catch {
      clearSolution();
    }
    cube3dRef.current?.resetCamera();
  };

  const handleScramble = useCallback(() => {
    setIsPlaying(false);
    setPaintMode(false);
    const scr = generateScramble(size, size === 2 ? 10 : 18);
    const nextState = applyMoves(createSolvedState(size), scr);
    setCubeState(nextState);
    setLastScrambleText(scr.join(' '));
    setSolveError(null);
    const plan = size === 2 ? solve2x2(nextState) : solve3x3(nextState);
    setSolution(plan);
    setBaseSolveState(cloneState(nextState));
    setMoveCursor(0);
  }, [size]);

  const handleReset = useCallback(() => {
    setIsPlaying(false);
    setPaintMode(false);
    setLastScrambleText(null);
    const solved = createSolvedState(size);
    setCubeState(solved);
    clearSolution();
    cube3dRef.current?.resetCamera();
  }, [size, clearSolution]);

  const handleManualMove = useCallback(
    async (move: string) => {
      if (isAnimatingRef.current) return;
      isAnimatingRef.current = true;
      setIsPlaying(false);
      setSolution(null);
      setBaseSolveState(null);
      setMoveCursor(0);
      setSolveError(null);
      setLastScrambleText(null);
      const next = applyMove(cubeState, move);
      if (tab === 'solver' && cube3dRef.current) {
        await cube3dRef.current.animateMove(move, 200);
      }
      setCubeState(next);
      isAnimatingRef.current = false;
    },
    [cubeState, tab]
  );

  const handleStickerPaint = useCallback(
    (face: FaceId, idx: number, color: StickerColor) => {
      if (size === 3 && idx === 4 && tab === 'solver') return;
      setIsPlaying(false);
      setSolution(null);
      setBaseSolveState(null);
      setMoveCursor(0);
      setSolveError(null);
      setLastScrambleText(null);
      setCubeState((prev) => {
        const arr = prev.faces[face].slice();
        arr[idx] = color;
        return { ...prev, faces: { ...prev.faces, [face]: arr } };
      });
    },
    [size, tab]
  );

  const handleApplyExternalState = useCallback(
    (nextState: CubeState) => {
      setSize(nextState.size);
      setCubeState(nextState);
      setLastScrambleText(null);
      runSolver(nextState);
    },
    [runSolver]
  );

  const handleApplyNotationSequence = useCallback(
    (moves: string[]) => {
      setCubeState((prev) => applyMoves(prev, moves));
      clearSolution();
      setLastScrambleText(moves.join(' '));
    },
    [clearSolution]
  );

  const handlePracticeAlgorithm = useCallback((entry: AlgorithmEntry) => {
    setSize(entry.cubeSize);
    setTab('solver');
    setPaintMode(false);
    setIsPlaying(false);
    const setupState = applyMoves(createSolvedState(entry.cubeSize), entry.setupMoves);
    setCubeState(setupState);
    setLastScrambleText(`Practice: ${entry.name}`);
    const plan = entry.cubeSize === 2 ? solve2x2(setupState) : solve3x3(setupState);
    setSolution(plan);
    setBaseSolveState(cloneState(setupState));
    setMoveCursor(0);
    cube3dRef.current?.focusFace('U');
  }, []);

  const stepForward = useCallback(async () => {
    if (!solution || !baseSolveState || isAnimatingRef.current) return;
    if (moveCursor >= solution.allMoves.length) {
      setIsPlaying(false);
      return;
    }
    isAnimatingRef.current = true;
    const move = solution.allMoves[moveCursor];
    const duration = speed === 2 ? 120 : speed === 1 ? 220 : 420;
    const nextCursor = moveCursor + 1;
    const nextState = applyMove(cubeState, move);
    if (cube3dRef.current && tab === 'solver') {
      await cube3dRef.current.animateMove(move, duration);
    }
    setCubeState(nextState);
    setMoveCursor(nextCursor);
    isAnimatingRef.current = false;
  }, [solution, baseSolveState, moveCursor, speed, cubeState, tab]);

  const stepBackward = useCallback(async () => {
    if (!solution || !baseSolveState || isAnimatingRef.current) return;
    if (moveCursor <= 0) return;
    isAnimatingRef.current = true;
    setIsPlaying(false);
    const prevMove = solution.allMoves[moveCursor - 1];
    const inv = invertMove(prevMove);
    const duration = speed === 2 ? 120 : speed === 1 ? 210 : 380;
    const nextCursor = moveCursor - 1;
    const nextState = applyMove(cubeState, inv);
    if (cube3dRef.current && tab === 'solver') {
      await cube3dRef.current.animateMove(inv, duration);
    }
    setCubeState(nextState);
    setMoveCursor(nextCursor);
    isAnimatingRef.current = false;
  }, [solution, baseSolveState, moveCursor, speed, cubeState, tab]);

  const jumpToCursor = useCallback(
    (targetCursor: number) => {
      if (!solution || !baseSolveState) return;
      setIsPlaying(false);
      const clamped = Math.max(0, Math.min(targetCursor, solution.allMoves.length));
      const nextState = applyMoves(baseSolveState, solution.allMoves.slice(0, clamped));
      setCubeState(nextState);
      setMoveCursor(clamped);
    },
    [solution, baseSolveState]
  );

  // Auto-playback timer
  useEffect(() => {
    if (!isPlaying || !solution) return;
    if (moveCursor >= solution.allMoves.length) {
      setIsPlaying(false);
      return;
    }
    const delay = speed === 2 ? 200 : speed === 1 ? 420 : 800;
    const timer = window.setTimeout(() => {
      void stepForward();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [isPlaying, solution, moveCursor, speed, stepForward]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tab !== 'solver') return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        void stepForward();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        void stepBackward();
      } else if (e.key === ' ') {
        if (solution && solution.allMoves.length > 0) {
          e.preventDefault();
          setIsPlaying((p) => !p);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stepForward, stepBackward, solution, tab]);

  const copyAlgorithm = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAlg(key);
      window.setTimeout(() => setCopiedAlg((p) => (p === key ? null : p)), 1500);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const navItems: { id: AppTab; label: string }[] = [
    { id: 'scanner', label: 'Scanner' },
    { id: 'solver', label: 'Solver' },
    { id: 'net', label: 'Cube Net' },
    { id: 'algorithms', label: 'Algorithms' },
  ];

  const isDoneSolving = solution !== null && moveCursor >= solution.allMoves.length;

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F6F8] text-[#111318]">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-[#E2E5EB]">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single wordmark */}
          <button
            type="button"
            onClick={() => setTab('solver')}
            className="font-display text-xl font-bold tracking-tight text-[#111318] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Kubik
          </button>

          {/* Zone 2: Clean single-line text nav links */}
          <nav className="flex items-center gap-5 sm:gap-7 overflow-x-auto" aria-label="Primary navigation">
            {navItems.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`relative py-5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-[#111318]' : 'text-[#5B6270] hover:text-[#111318]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#1D4ED8]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary CTA */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => runSolver(cubeState)}
              className="px-4 py-2 text-sm font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Solve Cube
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {tab === 'solver' && (
          <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-5 lg:py-6">
            {/* Compact unboxed summary line */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4 text-xs text-[#5B6270]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#111318]">
                  {size}×{size} Rubik&apos;s Cube
                </span>
                <span aria-hidden="true">·</span>
                <span>Layer-by-Layer Solver</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{progressPct}% matched</span>
                {solution && !solution.alreadySolved && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {solution.steps.length} steps, {solution.totalMoves} moves
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                {lastScrambleText && (
                  <span className="hidden md:inline font-mono text-[11px] truncate max-w-[340px]">
                    {lastScrambleText}
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* LEFT: 3D Cube Stage + Controls + Playback */}
              <section className="lg:col-span-7 flex flex-col gap-3">
                <div className="bg-white border border-[#E2E5EB] rounded-xl overflow-hidden">
                  {/* 3D Viewport */}
                  <div className="relative h-[380px] sm:h-[460px] lg:h-[510px]">
                    <Cube3DViewport
                      ref={cube3dRef}
                      state={cubeState}
                      size={size}
                      showLabels={showLabels}
                      paintMode={paintMode}
                      activePaintColor={activeBrush}
                      onStickerPaint={handleStickerPaint}
                      highlightMove={activeMoveToken}
                    />

                    {/* Subtle top-left helper (solid surface, zero backdrop-blur over WebGL) */}
                    <div className="absolute top-3.5 left-3.5 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => cube3dRef.current?.resetCamera()}
                        className="px-2.5 py-1.5 text-xs font-medium bg-white/95 border border-[#E2E5EB] hover:bg-white text-[#111318] rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
                        title="Reset 3D camera angle"
                      >
                        <RotateCw className="w-3.5 h-3.5 text-[#5B6270]" />
                        Reset View
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowLabels((v) => !v)}
                        className={`px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                          showLabels
                            ? 'bg-[#111318] border-[#111318] text-white'
                            : 'bg-white/95 border-[#E2E5EB] hover:bg-white text-[#111318]'
                        }`}
                        title="Toggle colorblind-friendly letter labels"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Labels
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaintMode((p) => !p)}
                        className={`px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                          paintMode
                            ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                            : 'bg-white/95 border-[#E2E5EB] hover:bg-white text-[#111318]'
                        }`}
                        title="Click stickers directly on the 3D cube to paint"
                      >
                        <Paintbrush className="w-3.5 h-3.5" />
                        {paintMode ? 'Painting' : 'Paint'}
                      </button>
                    </div>

                    {/* Active move callout (solid light card, no blur) */}
                    {activeMoveToken && !paintMode && (() => {
                      const moveInfo = parseMove(activeMoveToken);
                      const isHiddenFace =
                        moveInfo.face === 'B' || moveInfo.face === 'L' || moveInfo.face === 'D';
                      const fCenter = size === 3 ? COLOR_META[cubeState.faces.F[4]] : null;
                      const uCenter = size === 3 ? COLOR_META[cubeState.faces.U[4]] : null;
                      return (
                        <div className="absolute bottom-3.5 left-3.5 right-3.5 sm:right-auto max-w-md bg-white/95 border border-[#E2E5EB] rounded-lg px-3.5 py-2.5 flex items-center gap-3">
                          <span className="font-mono text-xl font-bold text-[#1D4ED8] tabular-nums shrink-0 min-w-[2.2rem] text-center">
                            {activeMoveToken}
                          </span>
                          <div className="text-xs leading-snug min-w-0">
                            <p className="font-semibold text-[#111318]">
                              {getHandCue(activeMoveToken)}
                            </p>
                            <p className="text-[#5B6270] tabular-nums mt-0.5">
                              {getMoveDescription(activeMoveToken, cubeState)} · {moveCursor + 1}/{solution?.allMoves.length}
                            </p>
                            <p className="text-[11px] text-[#5B6270] mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="inline-flex items-center gap-1">
                                Hold:
                                {fCenter && (
                                  <span
                                    className="w-2 h-2 rounded-[2px] inline-block"
                                    style={{
                                      backgroundColor: fCenter.hex,
                                      boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.2)',
                                    }}
                                  />
                                )}
                                <strong className="text-[#111318]">Front</strong>
                                {fCenter ? ` (${fCenter.name})` : ''}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                {uCenter && (
                                  <span
                                    className="w-2 h-2 rounded-[2px] inline-block"
                                    style={{
                                      backgroundColor: uCenter.hex,
                                      boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.2)',
                                    }}
                                  />
                                )}
                                <strong className="text-[#111318]">Top</strong>
                                {uCenter ? ` (${uCenter.name})` : ''}
                              </span>
                            </p>
                          </div>
                          {isHiddenFace && (
                            <button
                              type="button"
                              onClick={() => cube3dRef.current?.focusFace(moveInfo.face)}
                              className="ml-auto px-2.5 py-1.5 text-[11px] font-semibold bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] border border-[#BFDBFE] rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                              title="Rotate the 3D view to inspect this face"
                            >
                              Show {moveInfo.face}
                            </button>
                          )}
                        </div>
                      );
                    })()}

                    {/* Direct 3D Paint Brush Palette when Paint Mode is active */}
                    {paintMode && (
                      <div className="absolute bottom-3.5 left-3.5 right-3.5 sm:right-auto bg-white/95 border border-[#E2E5EB] rounded-lg px-3 py-2 flex items-center gap-2">
                        <span className="text-xs font-medium text-[#5B6270] whitespace-nowrap">
                          Click sticker to paint:
                        </span>
                        <div className="flex items-center gap-1.5">
                          {COLOR_ORDER.map((c) => {
                            const m = COLOR_META[c];
                            return (
                              <button
                                key={c}
                                type="button"
                                onClick={() => setActiveBrush(c)}
                                title={m.name}
                                className={`w-6 h-6 rounded-[4px] font-mono text-[10px] font-bold transition-transform ${
                                  activeBrush === c
                                    ? 'ring-2 ring-[#1D4ED8] ring-offset-1 scale-110'
                                    : 'hover:scale-105'
                                }`}
                                style={{
                                  backgroundColor: m.hex,
                                  color: m.textHex,
                                  boxShadow: `inset 0 0 0 1px ${c === 'W' ? '#CBD5E1' : 'rgba(0,0,0,0.12)'}`,
                                }}
                              >
                                {m.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Cube Type + Action Toolbar */}
                  <div className="px-4 py-3 border-t border-[#E2E5EB] bg-[#FAFAFB] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="flex items-center gap-1 p-0.5 bg-[#E9ECF2] rounded-lg">
                        {([2, 3] as CubeSize[]).map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => handleSizeChange(s)}
                            aria-pressed={size === s}
                            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              size === s
                                ? 'bg-[#1D4ED8] text-white shadow-sm'
                                : 'text-[#5B6270] hover:text-[#111318] hover:bg-white/70'
                            }`}
                          >
                            {s}×{s}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={handleScramble}
                        className="px-3 py-1.5 text-xs font-medium bg-white border border-[#E2E5EB] hover:bg-[#F1F3F7] text-[#111318] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Shuffle className="w-3.5 h-3.5" />
                        Scramble
                      </button>

                      <button
                        type="button"
                        onClick={handleReset}
                        className="px-3 py-1.5 text-xs font-medium bg-white border border-[#E2E5EB] hover:bg-[#F1F3F7] text-[#5B6270] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset
                      </button>

                      <button
                        type="button"
                        onClick={() => setTab('scanner')}
                        className="px-3 py-1.5 text-xs font-medium bg-white border border-[#E2E5EB] hover:bg-[#F1F3F7] text-[#111318] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        Scan Cube
                      </button>
                    </div>
                  </div>

                  {/* Step-by-Step Playback Controls */}
                  {solution && !solution.alreadySolved && (
                    <div className="px-4 py-3 border-t border-[#E2E5EB] bg-white flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => jumpToCursor(0)}
                          disabled={moveCursor === 0}
                          className="p-2 rounded-lg border border-[#E2E5EB] hover:bg-[#F5F6F8] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                          title="Jump to start"
                          aria-label="Jump to start"
                        >
                          <SkipBack className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void stepBackward()}
                          disabled={moveCursor === 0}
                          className="px-3 py-2 text-xs font-medium rounded-lg border border-[#E2E5EB] hover:bg-[#F5F6F8] disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
                        >
                          <ChevronLeft className="w-4 h-4" />
                          Prev
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isDoneSolving) {
                              jumpToCursor(0);
                              setIsPlaying(true);
                            } else {
                              setIsPlaying((p) => !p);
                            }
                          }}
                          className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          {isPlaying ? (
                            <>
                              <Pause className="w-3.5 h-3.5" />
                              Pause
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5" />
                              {isDoneSolving ? 'Replay' : 'Play'}
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsPlaying(false);
                            void stepForward();
                          }}
                          disabled={isDoneSolving}
                          className="px-3 py-2 text-xs font-medium rounded-lg border border-[#E2E5EB] hover:bg-[#F5F6F8] disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
                        >
                          Next
                          <ChevronRight className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => jumpToCursor(solution.allMoves.length)}
                          disabled={isDoneSolving}
                          className="p-2 rounded-lg border border-[#E2E5EB] hover:bg-[#F5F6F8] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                          title="Jump to solved state"
                          aria-label="Jump to solved state"
                        >
                          <SkipForward className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="text-xs text-[#5B6270] tabular-nums">
                          {moveCursor} / {solution.allMoves.length}
                        </span>
                        <div className="flex items-center gap-0.5 p-0.5 bg-[#F1F3F7] rounded-md">
                          {([0.5, 1, 2] as const).map((sp) => (
                            <button
                              key={sp}
                              type="button"
                              onClick={() => setSpeed(sp)}
                              aria-pressed={speed === sp}
                              className={`px-2 py-1 text-[11px] font-mono font-semibold rounded transition-colors cursor-pointer ${
                                speed === sp
                                  ? 'bg-[#1D4ED8] text-white shadow-sm'
                                  : 'text-[#5B6270] hover:text-[#111318] hover:bg-white/70'
                              }`}
                            >
                              {sp}×
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Compact manual move keys */}
                <div className="bg-white border border-[#E2E5EB] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#5B6270] whitespace-nowrap">
                    Manual turns
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {QUICK_MOVES.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => void handleManualMove(m)}
                        className="w-9 h-8 font-mono text-xs font-semibold bg-[#F5F6F8] hover:bg-[#E9ECF2] text-[#111318] border border-[#E2E5EB] rounded-md transition-colors cursor-pointer"
                        title={getMoveDescription(m, cubeState)}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              {/* RIGHT: All 6 Sides Progress Net + Layer-by-Layer Algorithms & Why */}
              <aside className="lg:col-span-5 flex flex-col gap-4">
                {/* All 6 Sides Live Progress State */}
                <div className="bg-white border border-[#E2E5EB] rounded-xl p-5">
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div>
                      <h2 className="text-base font-semibold text-[#111318]">
                        Current State — All 6 Sides
                      </h2>
                      <p className="text-xs text-[#5B6270] mt-0.5 tabular-nums">
                        {progressPct}% solved · {validation.valid ? 'Valid parity' : 'Needs color fix'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('net')}
                      className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                    >
                      Edit net
                    </button>
                  </div>

                  <div className="flex flex-col sm:flex-row items-center gap-5">
                    <div className="shrink-0">
                      <CubeNet
                        state={cubeState}
                        compact
                        highlightedFace={activeStepInfo?.step.focusFace ?? null}
                        onFaceClick={(f) => cube3dRef.current?.focusFace(f)}
                      />
                    </div>
                    <div className="flex-1 w-full space-y-2">
                      {layerStatus.map((layer, idx) => (
                        <div key={layer.name} className="flex items-center justify-between text-xs">
                          <span className="text-[#3C424E]">
                            {idx + 1}. {layer.name}
                          </span>
                          <span
                            className={`font-medium whitespace-nowrap ${
                              layer.done ? 'text-[#16A34A]' : 'text-[#8A92A0]'
                            }`}
                          >
                            {layer.done ? 'Done' : 'Pending'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Validation / Solve error */}
                {solveError && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 flex gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-semibold">Cannot solve current state</p>
                      <p className="leading-relaxed">{solveError}</p>
                      <button
                        type="button"
                        onClick={() => setTab('net')}
                        className="font-medium underline text-amber-950"
                      >
                        Open Cube Net to fix stickers
                      </button>
                    </div>
                  </div>
                )}

                {/* Active Layer Step + Exact Algorithm + Why + Alternatives */}
                {solution && !solution.alreadySolved && activeStepInfo ? (
                  <div className="bg-white border border-[#E2E5EB] rounded-xl overflow-hidden flex flex-col">
                    <div className="p-5 space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-xs text-[#5B6270] tabular-nums">
                            Layer {activeStepInfo.step.layerIndex} · {activeStepInfo.step.layerName} · Step{' '}
                            {activeStepInfo.idx + 1} of {solution.steps.length}
                          </div>
                          <h3 className="text-lg font-semibold text-[#111318] mt-1">
                            {isDoneSolving ? 'Cube Solved' : activeStepInfo.step.title}
                          </h3>
                        </div>
                      </div>

                      {isDoneSolving ? (
                        <div className="p-4 rounded-lg bg-[#16A34A]/[0.07] border border-[#16A34A]/25 text-sm text-[#14532D] space-y-2">
                          <p className="font-semibold">
                            All 6 faces are solved in {solution.totalMoves} moves.
                          </p>
                          <p className="text-xs leading-relaxed">
                            Scramble again to practice another layer-by-layer solve, or open the Algorithms library to explore faster speedcubing alternatives.
                          </p>
                        </div>
                      ) : (
                        <>
                          {/* Algorithm Tape */}
                          <div className="bg-[#F5F6F8] border border-[#E2E5EB] rounded-lg p-3.5 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-[#5B6270]">
                                Exact algorithm ({activeStepInfo.step.moves.length} moves)
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  copyAlgorithm(activeStepInfo.step.id, activeStepInfo.step.algorithm)
                                }
                                className="text-[11px] font-medium text-[#1D4ED8] hover:underline flex items-center gap-1"
                              >
                                {copiedAlg === activeStepInfo.step.id ? (
                                  <>
                                    <Check className="w-3 h-3" />
                                    Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    Copy
                                  </>
                                )}
                              </button>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {activeStepInfo.step.moves.map((m, mIdx) => {
                                const absIdx = activeStepInfo.start + mIdx;
                                const isCurrent = absIdx === moveCursor;
                                const isCompleted = absIdx < moveCursor;
                                return (
                                  <button
                                    key={`${activeStepInfo.step.id}-m-${mIdx}`}
                                    type="button"
                                    onClick={() => jumpToCursor(absIdx)}
                                    title={getMoveDescription(m, cubeState)}
                                    className={`px-2 py-1 rounded font-mono text-xs font-semibold transition-colors cursor-pointer ${
                                      isCurrent
                                        ? 'bg-[#1D4ED8] text-white'
                                        : isCompleted
                                        ? 'bg-[#16A34A]/15 text-[#15803D]'
                                        : 'bg-white border border-[#E2E5EB] text-[#111318] hover:border-[#1D4ED8]'
                                    }`}
                                  >
                                    {m}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Why to apply this */}
                          <div className="space-y-1.5">
                            <h4 className="text-xs font-semibold text-[#111318]">
                              Why apply this algorithm
                            </h4>
                            <p className="text-sm text-[#3C424E] leading-relaxed">
                              {activeStepInfo.step.why}
                            </p>
                            {activeStepInfo.step.tip && (
                              <p className="text-xs text-[#5B6270] leading-relaxed pt-1">
                                Tip: {activeStepInfo.step.tip}
                              </p>
                            )}
                          </div>

                          {/* Alternatives */}
                          {activeStepInfo.step.alternatives.length > 0 && (
                            <div className="pt-3 border-t border-[#E2E5EB] space-y-2">
                              <h4 className="text-xs font-semibold text-[#111318]">
                                Alternative algorithms
                              </h4>
                              <div className="space-y-2.5">
                                {activeStepInfo.step.alternatives.map((alt, i) => (
                                  <div key={i} className="text-xs space-y-0.5">
                                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                                      <span className="font-medium text-[#111318]">{alt.name}</span>
                                      <code className="font-mono text-[11px] text-[#1D4ED8]">
                                        {alt.notation}
                                      </code>
                                    </div>
                                    <p className="text-[#5B6270] leading-relaxed">{alt.note}</p>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    {/* Clickable Layer-by-Layer Roadmap */}
                    <div className="border-t border-[#E2E5EB] bg-[#FAFAFB]">
                      <div className="px-5 py-2.5 border-b border-[#E2E5EB] flex items-center justify-between text-xs text-[#5B6270]">
                        <span className="font-semibold text-[#111318]">All Layer Steps</span>
                        <span className="tabular-nums">{solution.steps.length} steps</span>
                      </div>
                      <div className="max-h-60 overflow-y-auto kubik-scroll divide-y divide-[#ECEEF2]">
                        {stepBounds.map((b) => {
                          const isActive = activeStepInfo.idx === b.idx && !isDoneSolving;
                          const isStepDone = moveCursor >= b.end;
                          return (
                            <button
                              key={b.step.id}
                              type="button"
                              onClick={() => jumpToCursor(b.start)}
                              className={`w-full px-5 py-2.5 text-left transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                                isActive
                                  ? 'bg-[#1D4ED8]/[0.07]'
                                  : 'hover:bg-white'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-[11px] text-[#5B6270]">
                                  L{b.step.layerIndex} · {b.step.layerName}
                                </div>
                                <div
                                  className={`text-xs font-medium truncate ${
                                    isActive ? 'text-[#1D4ED8]' : 'text-[#111318]'
                                  }`}
                                >
                                  {b.step.title}
                                </div>
                              </div>
                              <div className="text-[11px] font-mono tabular-nums shrink-0 text-[#5B6270]">
                                {isStepDone ? (
                                  <span className="text-[#16A34A] font-sans font-medium">Done</span>
                                ) : (
                                  `${b.step.moves.length}m`
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white border border-[#E2E5EB] rounded-xl p-6 text-center space-y-3">
                    <h3 className="text-base font-semibold text-[#111318]">
                      {progressPct === 100
                        ? `Your ${size}×${size} cube is solved`
                        : 'Ready to solve layer by layer'}
                    </h3>
                    <p className="text-xs text-[#5B6270] leading-relaxed max-w-sm mx-auto">
                      {progressPct === 100
                        ? 'Scramble to practice a fresh solve, scan a real physical cube with your camera, or explore the algorithm library.'
                        : 'Click Solve Cube to generate exact layer-by-layer steps, algorithms, explanations, and alternatives.'}
                    </p>
                    <div className="pt-1 flex items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleScramble}
                        className="px-4 py-2 text-xs font-medium bg-white border border-[#E2E5EB] hover:bg-[#F5F6F8] text-[#111318] rounded-lg transition-colors"
                      >
                        Scramble Cube
                      </button>
                      <button
                        type="button"
                        onClick={() => runSolver(cubeState)}
                        className="px-4 py-2 text-xs font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg transition-colors"
                      >
                        Solve Cube
                      </button>
                    </div>
                  </div>
                )}
              </aside>
            </div>
          </div>
        )}

        {tab === 'scanner' && (
          <CameraScanner
            size={size}
            session={scannerSession}
            onUpdateSession={setScannerSession}
            onSelectSize={handleSizeChange}
            onApplyState={handleApplyExternalState}
            solveError={solveError}
            onOpenNetEditor={(draft) => {
              if (draft) {
                setSize(draft.size);
                setCubeState(draft);
                clearSolution();
              }
              setTab('net');
            }}
          />
        )}

        {tab === 'net' && (
          <NetEditorView
            state={cubeState}
            size={size}
            showLabels={showLabels}
            onSelectSize={handleSizeChange}
            onToggleLabels={() => setShowLabels((v) => !v)}
            onStickerPaint={handleStickerPaint}
            onApplyState={(next) => {
              setCubeState(next);
              clearSolution();
            }}
            onApplyNotation={handleApplyNotationSequence}
            onScramble={handleScramble}
            onReset={handleReset}
            onSolveAndView={() => runSolver(cubeState)}
          />
        )}

        {tab === 'algorithms' && (
          <AlgorithmLibrary
            cubeSize={size}
            onSelectSize={(s) => handleSizeChange(s)}
            onPracticeCase={handlePracticeAlgorithm}
          />
        )}
      </main>

      {/* Quiet Open-Source Footer */}
      <footer className="border-t border-[#E2E5EB] bg-white mt-8">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#5B6270]">
          <span>Kubik · Free &amp; Open Source (Apache-2.0)</span>
          <span>100% local in your browser · Zero AI, accounts, or billing required</span>
        </div>
      </footer>
    </div>
  );
}
