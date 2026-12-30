import { useState } from 'react';
import { ArrowRight, Check, Copy, RotateCcw, Shuffle, AlertCircle } from 'lucide-react';
import {
  COLOR_META,
  COLOR_ORDER,
  CubeSize,
  CubeState,
  FaceId,
  StickerColor,
} from '../cube/types';
import {
  exportStateString,
  importStateString,
  tokenizeMoves,
  validateCubeState,
} from '../cube/engine';
import { CubeNet } from './CubeNet';

interface NetEditorViewProps {
  state: CubeState;
  size: CubeSize;
  showLabels: boolean;
  onSelectSize: (size: CubeSize) => void;
  onToggleLabels: () => void;
  onStickerPaint: (face: FaceId, idx: number, color: StickerColor) => void;
  onApplyState: (nextState: CubeState) => void;
  onApplyNotation: (moves: string[]) => void;
  onScramble: () => void;
  onReset: () => void;
  onSolveAndView: () => void;
}

export function NetEditorView({
  state,
  size,
  showLabels,
  onSelectSize,
  onToggleLabels,
  onStickerPaint,
  onApplyState,
  onApplyNotation,
  onScramble,
  onReset,
  onSolveAndView,
}: NetEditorViewProps) {
  const [brush, setBrush] = useState<StickerColor>('W');
  const [notationInput, setNotationInput] = useState('');
  const [notationError, setNotationError] = useState<string | null>(null);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [copiedState, setCopiedState] = useState(false);

  const validation = validateCubeState(state);
  const expectedCount = size * size;
  const serialized = exportStateString(state);

  const handleRunNotation = () => {
    setNotationError(null);
    if (!notationInput.trim()) return;
    try {
      const tokens = tokenizeMoves(notationInput);
      onApplyNotation(tokens);
      setNotationInput('');
    } catch (err) {
      setNotationError(err instanceof Error ? err.message : 'Invalid notation');
    }
  };

  const handleImportState = () => {
    setImportError(null);
    const parsed = importStateString(importText, size);
    if (!parsed) {
      setImportError(`Expected ${6 * size * size} letters using W, Y, G, B, R, O.`);
      return;
    }
    onApplyState(parsed);
    setImportText('');
  };

  const handleCopySerialized = async () => {
    try {
      await navigator.clipboard.writeText(serialized);
      setCopiedState(true);
      window.setTimeout(() => setCopiedState(false), 1500);
    } catch {
      // Ignore if clipboard blocked
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Full 2D Unfolded Cube Net */}
      <div className="lg:col-span-8 bg-white border border-[#E2E5EB] rounded-xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E2E5EB]">
          <div>
            <h1 className="text-xl font-semibold text-[#111318]">
              All 6 Sides — {size}×{size} Unfolded Net
            </h1>
            <p className="text-xs text-[#5B6270] mt-0.5">
              Select a color brush below, then click any sticker to match your physical cube.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-0.5 bg-[#E9ECF2] rounded-lg" role="group" aria-label="Cube size">
              {([2, 3] as CubeSize[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onSelectSize(s)}
                  aria-pressed={size === s}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
              onClick={onToggleLabels}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                showLabels
                  ? 'bg-[#111318] text-white border-[#111318]'
                  : 'bg-white text-[#111318] border-[#E2E5EB] hover:bg-[#F5F6F8]'
              }`}
            >
              {showLabels ? 'Labels On' : 'Show Labels'}
            </button>
            <button
              type="button"
              onClick={onScramble}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-[#E2E5EB] hover:bg-[#F5F6F8] text-[#111318] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Shuffle className="w-3.5 h-3.5" />
              Scramble
            </button>
            <button
              type="button"
              onClick={onReset}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-[#E2E5EB] hover:bg-[#F5F6F8] text-[#5B6270] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
          </div>
        </div>

        {/* Brush palette */}
        <div className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[#5B6270] mr-1">Active brush</span>
            {COLOR_ORDER.map((c) => {
              const meta = COLOR_META[c];
              const count = validation.colorCounts[c];
              const ok = count === expectedCount;
              const active = brush === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setBrush(c)}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs transition-all whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#1D4ED8] bg-[#1D4ED8]/[0.05] text-[#111318] font-semibold'
                      : 'border-[#E2E5EB] bg-white text-[#5B6270] hover:border-[#CBD5E1]'
                  }`}
                >
                  <span
                    className="w-4 h-4 rounded-[3px] shrink-0"
                    style={{
                      backgroundColor: meta.hex,
                      boxShadow: `inset 0 0 0 1px ${c === 'W' ? '#CBD5E1' : 'rgba(0,0,0,0.1)'}`,
                    }}
                  />
                  <span>{meta.name}</span>
                  <span className={`font-mono tabular-nums text-[11px] ${ok ? 'text-[#16A34A]' : 'text-amber-600'}`}>
                    {count}/{expectedCount}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Centered unfolded cross net */}
        <div className="py-6 flex items-center justify-center overflow-x-auto bg-[#F8F9FB] rounded-lg border border-[#ECEEF2]">
          <CubeNet
            state={state}
            showLabels={showLabels}
            interactive
            activeColor={brush}
            onStickerClick={(face, idx) => onStickerPaint(face, idx, brush)}
          />
        </div>

        {/* Validation banner */}
        <div className="mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div
            className={`flex items-start gap-2.5 text-sm ${
              validation.valid ? 'text-[#15803D]' : 'text-amber-800'
            }`}
          >
            {validation.valid ? (
              <Check className="w-4 h-4 mt-0.5 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            )}
            <div>
              {validation.valid ? (
                <span className="font-medium">
                  Valid cube configuration — mathematically solvable.
                </span>
              ) : (
                <div className="space-y-0.5">
                  {validation.errors.map((err, i) => (
                    <p key={i} className="text-xs sm:text-sm font-medium">
                      {err}
                    </p>
                  ))}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={!validation.valid}
            onClick={onSolveAndView}
            className="px-4 py-2.5 text-sm font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#CBD5E1] disabled:cursor-not-allowed text-white rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            Solve This Cube
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Right: Notation & Import/Export */}
      <div className="lg:col-span-4 space-y-4">
        <div className="bg-white border border-[#E2E5EB] rounded-xl p-5 space-y-3">
          <h2 className="text-base font-semibold text-[#111318]">Apply Move Sequence</h2>
          <p className="text-xs text-[#5B6270] leading-relaxed">
            Paste a scramble or algorithm using standard notation (U, D, R, L, F, B with &apos; or 2).
          </p>
          <textarea
            value={notationInput}
            onChange={(e) => setNotationInput(e.target.value)}
            placeholder="e.g. R U R' U' F2 L' D"
            rows={3}
            className="w-full px-3 py-2 font-mono text-xs bg-[#F5F6F8] border border-[#E2E5EB] rounded-lg text-[#111318] placeholder:text-[#8A92A0] resize-none"
          />
          {notationError && <p className="text-xs text-red-600">{notationError}</p>}
          <button
            type="button"
            onClick={handleRunNotation}
            className="w-full px-3.5 py-2 text-xs font-medium bg-[#111318] hover:bg-[#232732] text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Apply Moves
          </button>
        </div>

        <div className="bg-white border border-[#E2E5EB] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#111318]">Export / Import State</h2>
            <button
              type="button"
              onClick={handleCopySerialized}
              className="text-xs font-medium text-[#1D4ED8] hover:underline flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              {copiedState ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedState ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="text-xs text-[#5B6270]">
            Current {6 * size * size}-sticker code (order: U, R, F, D, L, B):
          </p>
          <div className="p-2.5 bg-[#F5F6F8] border border-[#E2E5EB] rounded-lg font-mono text-[11px] break-all text-[#3C424E]">
            {serialized}
          </div>
          <input
            type="text"
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder={`Paste ${6 * size * size}-char state string`}
            className="w-full px-3 py-2 font-mono text-xs bg-white border border-[#E2E5EB] rounded-lg text-[#111318]"
          />
          {importError && <p className="text-xs text-red-600">{importError}</p>}
          <button
            type="button"
            onClick={handleImportState}
            className="w-full px-3.5 py-2 text-xs font-medium bg-white border border-[#E2E5EB] hover:bg-[#F5F6F8] text-[#111318] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Load State String
          </button>
        </div>

        <div className="bg-white border border-[#E2E5EB] rounded-xl p-5 space-y-2 text-xs text-[#5B6270]">
          <h3 className="text-sm font-semibold text-[#111318]">Standard Orientation</h3>
          <p className="leading-relaxed">
            Hold <strong className="text-[#111318]">Yellow on Top (U)</strong>,{' '}
            <strong className="text-[#111318]">Green Facing You (F)</strong>, and{' '}
            <strong className="text-[#111318]">White on Bottom (D)</strong>. Orange will sit on the Right, Red on the Left, and Blue on the Back.
          </p>
        </div>
      </div>
    </div>
  );
}
