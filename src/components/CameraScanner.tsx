import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Check,
  RefreshCw,
  RotateCcw,
  Upload,
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FlipHorizontal2,
  Hand,
  Mic,
  MicOff,
  SwitchCamera,
} from 'lucide-react';
import {
  COLOR_META,
  COLOR_ORDER,
  CubeSize,
  CubeState,
  FACE_DEFAULT_COLOR,
  FACE_META,
  FACE_ORDER,
  FaceId,
  StickerColor,
} from '../cube/types';
import { suggestScanFix, validateCubeState } from '../cube/engine';

interface SpeechRecognitionResultItem {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionResultItem;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionErrorEventLike {
  error: string;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface ScannerRGB {
  r: number;
  g: number;
  b: number;
}

export interface ScannerSessionState {
  size: CubeSize;
  scanDir: ScanDirection;
  activeFace: FaceId;
  draftFaces: Record<FaceId, (StickerColor | null)[]>;
  capturedRawFaces: Partial<Record<FaceId, ScannerRGB[]>>;
  capturedFaces: FaceId[];
  calibratedColors: Partial<Record<StickerColor, ScannerRGB>>;
  captureNotice: string | null;
  rawIsMirrored: boolean;
  mirrorPreview: boolean;
  mirrorCheckStatus: 'unverified' | 'verified';
  facingMode: 'environment' | 'user';
}

export function createInitialScannerSession(size: CubeSize): ScannerSessionState {
  return {
    size,
    scanDir: 'cw',
    activeFace: 'F',
    draftFaces: createEmptyDraft(size),
    capturedRawFaces: {},
    capturedFaces: [],
    calibratedColors: {},
    captureNotice: null,
    rawIsMirrored: false,
    mirrorPreview: false,
    mirrorCheckStatus: 'unverified',
    facingMode: 'environment',
  };
}

interface CameraScannerProps {
  size: CubeSize;
  session: ScannerSessionState;
  onUpdateSession: (updater: (prev: ScannerSessionState) => ScannerSessionState) => void;
  onSelectSize: (size: CubeSize) => void;
  onApplyState: (nextState: CubeState) => void;
  onOpenNetEditor: (draftState?: CubeState) => void;
  solveError?: string | null;
}

type ScanDirection = 'cw' | 'ccw';
type LightingPreset = 'daylight' | 'warm' | 'cool';

interface ScanStepGuide {
  stepNumber: number;
  face: FaceId;
  shortName: string;
  phase: 'Around the sides' | 'Top & bottom';
  instruction: string;
  orientationTip: string;
  topEdgeLabel: string;
  bottomEdgeLabel: string;
  transitionFromPrev: 'start' | 'turn-left' | 'turn-right' | 'tilt-down' | 'tilt-up';
  nextCue: string;
}

type RGB = ScannerRGB;

function getScanSequence(dir: ScanDirection): ScanStepGuide[] {
  if (dir === 'cw') {
    return [
      {
        stepNumber: 1,
        face: 'F',
        shortName: 'Front',
        phase: 'Around the sides',
        instruction: 'Start with ANY side facing the camera — pick whichever side you like.',
        orientationTip: 'Remember this first side (you will return to it for Top & Bottom).',
        topEdgeLabel: 'Top edge (keep same)',
        bottomEdgeLabel: 'Bottom edge (keep same)',
        transitionFromPrev: 'start',
        nextCue: 'Move the cube from your right → your left to show the Right Side.',
      },
      {
        stepNumber: 2,
        face: 'R',
        shortName: 'Right Side',
        phase: 'Around the sides',
        instruction: 'Turn from your right → your left 90° to show the Right Side.',
        orientationTip: 'Keep the same top and bottom edges.',
        topEdgeLabel: 'Same top edge',
        bottomEdgeLabel: 'Same bottom edge',
        transitionFromPrev: 'turn-left',
        nextCue: 'Keep turning from your right → your left 90° to show the Back.',
      },
      {
        stepNumber: 3,
        face: 'B',
        shortName: 'Back',
        phase: 'Around the sides',
        instruction: 'Turn from your right → your left 90° again to show the Back.',
        orientationTip: 'Keep the same top and bottom edges.',
        topEdgeLabel: 'Same top edge',
        bottomEdgeLabel: 'Same bottom edge',
        transitionFromPrev: 'turn-left',
        nextCue: 'Turn from your right → your left 90° once more for the Left Side.',
      },
      {
        stepNumber: 4,
        face: 'L',
        shortName: 'Left Side',
        phase: 'Around the sides',
        instruction: 'Turn from your right → your left 90° once more to show the Left Side.',
        orientationTip: 'Keep the same top and bottom edges.',
        topEdgeLabel: 'Same top edge',
        bottomEdgeLabel: 'Same bottom edge',
        transitionFromPrev: 'turn-left',
        nextCue: 'Back to your first side (Step 1), then tilt the TOP face down.',
      },
      {
        stepNumber: 5,
        face: 'U',
        shortName: 'Top',
        phase: 'Top & bottom',
        instruction: 'Back on your first side (Step 1), tilt the TOP face down toward the camera.',
        orientationTip: 'First side stays at the bottom edge of the frame.',
        topEdgeLabel: 'Back side edge',
        bottomEdgeLabel: 'Step 1 side edge',
        transitionFromPrev: 'tilt-down',
        nextCue: 'Return to Step 1, then tilt the BOTTOM face up toward the camera.',
      },
      {
        stepNumber: 6,
        face: 'D',
        shortName: 'Bottom',
        phase: 'Top & bottom',
        instruction: 'Back on your first side (Step 1), tilt the BOTTOM face up toward the camera.',
        orientationTip: 'First side stays at the top edge of the frame.',
        topEdgeLabel: 'Step 1 side edge',
        bottomEdgeLabel: 'Back side edge',
        transitionFromPrev: 'tilt-up',
        nextCue: 'All 6 faces captured — review stickers and click Apply & Solve.',
      },
    ];
  }

  return [
    {
      stepNumber: 1,
      face: 'F',
      shortName: 'Front',
      phase: 'Around the sides',
      instruction: 'Start with ANY side facing the camera — pick whichever side you like.',
      orientationTip: 'Remember this first side (you will return to it for Top & Bottom).',
      topEdgeLabel: 'Top edge (keep same)',
      bottomEdgeLabel: 'Bottom edge (keep same)',
      transitionFromPrev: 'start',
      nextCue: 'Move the cube from your left → your right to show the Left Side.',
    },
    {
      stepNumber: 2,
      face: 'L',
      shortName: 'Left Side',
      phase: 'Around the sides',
      instruction: 'Turn from your left → your right 90° to show the Left Side.',
      orientationTip: 'Keep the same top and bottom edges.',
      topEdgeLabel: 'Same top edge',
      bottomEdgeLabel: 'Same bottom edge',
      transitionFromPrev: 'turn-right',
      nextCue: 'Keep turning from your left → your right 90° to show the Back.',
    },
    {
      stepNumber: 3,
      face: 'B',
      shortName: 'Back',
      phase: 'Around the sides',
      instruction: 'Turn from your left → your right 90° again to show the Back.',
      orientationTip: 'Keep the same top and bottom edges.',
      topEdgeLabel: 'Same top edge',
      bottomEdgeLabel: 'Same bottom edge',
      transitionFromPrev: 'turn-right',
      nextCue: 'Turn from your left → your right 90° once more for the Right Side.',
    },
    {
      stepNumber: 4,
      face: 'R',
      shortName: 'Right Side',
      phase: 'Around the sides',
      instruction: 'Turn from your left → your right 90° once more to show the Right Side.',
      orientationTip: 'Keep the same top and bottom edges.',
      topEdgeLabel: 'Same top edge',
      bottomEdgeLabel: 'Same bottom edge',
      transitionFromPrev: 'turn-right',
      nextCue: 'Back to your first side (Step 1), then tilt the TOP face down.',
    },
    {
      stepNumber: 5,
      face: 'U',
      shortName: 'Top',
      phase: 'Top & bottom',
      instruction: 'Back on your first side (Step 1), tilt the TOP face down toward the camera.',
      orientationTip: 'First side stays at the bottom edge of the frame.',
      topEdgeLabel: 'Back side edge',
      bottomEdgeLabel: 'Step 1 side edge',
      transitionFromPrev: 'tilt-down',
      nextCue: 'Return to Step 1, then tilt the BOTTOM face up toward the camera.',
    },
    {
      stepNumber: 6,
      face: 'D',
      shortName: 'Bottom',
      phase: 'Top & bottom',
      instruction: 'Back on your first side (Step 1), tilt the BOTTOM face up toward the camera.',
      orientationTip: 'First side stays at the top edge of the frame.',
      topEdgeLabel: 'Step 1 side edge',
      bottomEdgeLabel: 'Back side edge',
      transitionFromPrev: 'tilt-up',
      nextCue: 'All 6 faces captured — review stickers and click Apply & Solve.',
    },
  ];
}

function RotationGuideIcon({
  transition,
}: {
  transition: ScanStepGuide['transitionFromPrev'];
}) {
  if (transition === 'turn-left') {
    return (
      <div
        className="w-11 h-11 rounded-full bg-[#1D4ED8]/10 border-2 border-[#1D4ED8]/25 text-[#1D4ED8] flex items-center justify-center shrink-0"
        aria-hidden="true"
        title="Rotate from your right → your left around the cube"
      >
        <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
          <path
            d="M22.5 17.5C20 10.5 8 10.5 5.5 17.5"
            stroke="#1D4ED8"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M10.5 16.4L5.2 17.9L5.9 12.4"
            stroke="#1D4ED8"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  }
  if (transition === 'turn-right') {
    return (
      <div
        className="w-11 h-11 rounded-full bg-[#1D4ED8]/10 border-2 border-[#1D4ED8]/25 text-[#1D4ED8] flex items-center justify-center shrink-0"
        aria-hidden="true"
        title="Rotate from your left → your right around the cube"
      >
        <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
          <path
            d="M5.5 17.5C8 10.5 20 10.5 22.5 17.5"
            stroke="#1D4ED8"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M17.5 16.4L22.8 17.9L22.1 12.4"
            stroke="#1D4ED8"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  }
  if (transition === 'tilt-down') {
    return (
      <div
        className="w-11 h-11 rounded-full bg-[#1D4ED8]/10 border-2 border-[#1D4ED8]/25 text-[#1D4ED8] flex items-center justify-center shrink-0"
        aria-hidden="true"
        title="Tilt top face down toward the camera"
      >
        <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
          <path
            d="M11 5.5C18 8 18 20 11 22.5"
            stroke="#1D4ED8"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M12.2 17.5L10.7 22.8L16.2 22.1"
            stroke="#1D4ED8"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  }
  if (transition === 'tilt-up') {
    return (
      <div
        className="w-11 h-11 rounded-full bg-[#1D4ED8]/10 border-2 border-[#1D4ED8]/25 text-[#1D4ED8] flex items-center justify-center shrink-0"
        aria-hidden="true"
        title="Tilt bottom face up toward the camera"
      >
        <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
          <path
            d="M11 22.5C18 20 18 8 11 5.5"
            stroke="#1D4ED8"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M12.2 10.5L10.7 5.2L16.2 5.9"
            stroke="#1D4ED8"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  }
  return (
    <div
      className="w-11 h-11 rounded-full bg-[#16A34A] text-white shadow-sm flex items-center justify-center shrink-0"
      aria-hidden="true"
    >
      <Camera className="w-5 h-5" />
    </div>
  );
}

type CameraArrowDirection = 'turn-left' | 'turn-right' | 'tilt-down' | 'tilt-up';

function CameraRingArrow({
  direction,
  size = 'md',
}: {
  direction: CameraArrowDirection;
  size?: 'sm' | 'md' | 'lg';
}) {
  const isHorizontal = direction === 'turn-left' || direction === 'turn-right';
  const dimClass =
    size === 'lg'
      ? isHorizontal
        ? 'w-32 h-16'
        : 'w-16 h-28'
      : size === 'sm'
      ? isHorizontal
        ? 'w-16 h-9'
        : 'w-9 h-16'
      : isHorizontal
      ? 'w-20 h-11 sm:w-24 sm:h-12'
      : 'w-11 h-20 sm:w-12 sm:h-24';

  const haloW = size === 'lg' ? 14 : 11;
  const edgeW = size === 'lg' ? 9 : 7.5;
  const coreW = size === 'lg' ? 5.5 : 4.5;

  if (direction === 'turn-left') {
    return (
      <svg className={dimClass} viewBox="0 0 96 48" fill="none" aria-hidden="true">
        {/* Soft translucent ring glow */}
        <path
          d="M84 31C68 9 28 9 13 31"
          stroke="#60A5FA"
          strokeOpacity="0.4"
          strokeWidth={haloW}
          strokeLinecap="round"
        />
        {/* Crisp white contrast outline */}
        <path
          d="M84 31C68 9 28 9 13 31"
          stroke="white"
          strokeWidth={edgeW}
          strokeLinecap="round"
        />
        <path
          d="M11 19L12 33L26 30"
          stroke="white"
          strokeWidth={edgeW}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Cobalt directional arc */}
        <path
          d="M84 31C68 9 28 9 13 31"
          stroke="#1D4ED8"
          strokeWidth={coreW}
          strokeLinecap="round"
        />
        <path
          d="M11 19L12 33L26 30"
          stroke="#1D4ED8"
          strokeWidth={coreW}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (direction === 'turn-right') {
    return (
      <svg className={dimClass} viewBox="0 0 96 48" fill="none" aria-hidden="true">
        <path
          d="M12 31C28 9 68 9 83 31"
          stroke="#60A5FA"
          strokeOpacity="0.4"
          strokeWidth={haloW}
          strokeLinecap="round"
        />
        <path
          d="M12 31C28 9 68 9 83 31"
          stroke="white"
          strokeWidth={edgeW}
          strokeLinecap="round"
        />
        <path
          d="M85 19L84 33L70 30"
          stroke="white"
          strokeWidth={edgeW}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M12 31C28 9 68 9 83 31"
          stroke="#1D4ED8"
          strokeWidth={coreW}
          strokeLinecap="round"
        />
        <path
          d="M85 19L84 33L70 30"
          stroke="#1D4ED8"
          strokeWidth={coreW}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (direction === 'tilt-down') {
    return (
      <svg className={dimClass} viewBox="0 0 48 96" fill="none" aria-hidden="true">
        <path
          d="M17 12C39 28 39 68 17 83"
          stroke="#60A5FA"
          strokeOpacity="0.4"
          strokeWidth={haloW}
          strokeLinecap="round"
        />
        <path
          d="M17 12C39 28 39 68 17 83"
          stroke="white"
          strokeWidth={edgeW}
          strokeLinecap="round"
        />
        <path
          d="M29 85L15 84L18 70"
          stroke="white"
          strokeWidth={edgeW}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M17 12C39 28 39 68 17 83"
          stroke="#1D4ED8"
          strokeWidth={coreW}
          strokeLinecap="round"
        />
        <path
          d="M29 85L15 84L18 70"
          stroke="#1D4ED8"
          strokeWidth={coreW}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg className={dimClass} viewBox="0 0 48 96" fill="none" aria-hidden="true">
      <path
        d="M17 84C39 68 39 28 17 13"
        stroke="#60A5FA"
        strokeOpacity="0.4"
        strokeWidth={haloW}
        strokeLinecap="round"
      />
      <path
        d="M17 84C39 68 39 28 17 13"
        stroke="white"
        strokeWidth={edgeW}
        strokeLinecap="round"
      />
      <path
        d="M29 11L15 12L18 26"
        stroke="white"
        strokeWidth={edgeW}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M17 84C39 68 39 28 17 13"
        stroke="#1D4ED8"
        strokeWidth={coreW}
        strokeLinecap="round"
      />
      <path
        d="M29 11L15 12L18 26"
        stroke="#1D4ED8"
        strokeWidth={coreW}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StepArrowBadge({
  transition,
}: {
  transition: ScanStepGuide['transitionFromPrev'];
}) {
  if (transition === 'start') return null;
  const Icon =
    transition === 'turn-left'
      ? ArrowLeft
      : transition === 'turn-right'
      ? ArrowRight
      : transition === 'tilt-down'
      ? ArrowDown
      : ArrowUp;
  return (
    <span
      className="inline-flex items-center justify-center w-4 h-4 rounded bg-[#1D4ED8] text-white shrink-0"
      aria-hidden="true"
    >
      <Icon className="w-3 h-3 stroke-[2.8]" />
    </span>
  );
}

const REFERENCE_RGB: Record<LightingPreset, Record<StickerColor, RGB>> = {
  daylight: {
    W: { r: 235, g: 238, b: 242 },
    Y: { r: 240, g: 215, b: 42 },
    G: { r: 26, g: 158, b: 74 },
    B: { r: 28, g: 92, b: 215 },
    R: { r: 192, g: 28, b: 36 },
    O: { r: 242, g: 118, b: 22 },
  },
  warm: {
    W: { r: 240, g: 228, b: 204 },
    Y: { r: 244, g: 204, b: 32 },
    G: { r: 40, g: 148, b: 64 },
    B: { r: 28, g: 76, b: 175 },
    R: { r: 200, g: 28, b: 28 },
    O: { r: 246, g: 116, b: 22 },
  },
  cool: {
    W: { r: 224, g: 234, b: 248 },
    Y: { r: 230, g: 218, b: 58 },
    G: { r: 20, g: 162, b: 92 },
    B: { r: 34, g: 104, b: 226 },
    R: { r: 186, g: 30, b: 52 },
    O: { r: 236, g: 118, b: 42 },
  },
};

function rgbToHsv(r: number, g: number, b: number) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

/**
 * Perceptual sRGB -> CIELAB conversion for accurate Red vs Orange separation
 * (especially after capturing physical center stickers from the user's cube).
 */
function rgbToLab(rgb: RGB): [number, number, number] {
  const toLinear = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const r = toLinear(rgb.r);
  const g = toLinear(rgb.g);
  const b = toLinear(rgb.b);

  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 1.0;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function deltaE(a: [number, number, number], b: [number, number, number]): number {
  const dL = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  // Weight chroma channels (a*, b*) slightly higher than lightness so lighting shadows don't flip Red/Orange
  return Math.sqrt(dL * dL * 0.45 + da * da * 1.15 + db * db * 1.35);
}

/**
 * Pure client-side HSV + perceptual CIELAB classifier with dedicated Red vs Orange separation.
 * When calibrated centers exist (from the user's own cube), compares directly against them!
 */
function classifyStickerRGB(
  rgb: RGB,
  preset: LightingPreset,
  calibrated: Partial<Record<StickerColor, RGB>>
): StickerColor {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  const lab = rgbToLab(rgb);

  // If BOTH Red and Orange have been calibrated from the user's real cube,
  // pure perceptual CIELAB distance gives the most faithful match across lighting.
  const hasFullRO = Boolean(calibrated.R && calibrated.O);
  if (hasFullRO || Object.keys(calibrated).length >= 5) {
    const palette = { ...REFERENCE_RGB[preset], ...calibrated };
    let best: StickerColor = 'W';
    let bestDist = Infinity;
    for (const col of COLOR_ORDER) {
      const d = deltaE(lab, rgbToLab(palette[col]));
      if (d < bestDist) {
        bestDist = d;
        best = col;
      }
    }
    return best;
  }

  // White stands out by very low saturation & moderate-to-high brightness
  if (hsv.s < 0.22 && hsv.v > 0.38) {
    return 'W';
  }

  // Distinct hue bands for Red vs Orange vs Yellow vs Green vs Blue
  if (hsv.s >= 0.24) {
    if (hsv.h >= 190 && hsv.h <= 265) return 'B';
    if (hsv.h >= 82 && hsv.h <= 172) return 'G';
    if (hsv.h >= 42 && hsv.h <= 76 && hsv.v >= 0.38) return 'Y';

    // Orange vs Red explicit separation:
    // Orange stickers sit around 13°–42° with a much higher G/R ratio than Red.
    const grRatio = rgb.g / Math.max(rgb.r, 1);
    if (hsv.h >= 12 && hsv.h < 42) {
      // Very deep crimson near 12–14° stays Red; anything with green presence is Orange
      if (hsv.h < 15 && grRatio < 0.24 && hsv.v < 0.72) return 'R';
      return 'O';
    }
    if (hsv.h >= 332 || hsv.h < 12) {
      // Bright webcam-clipped orange sometimes shifts down near 8–11°
      if (hsv.h >= 8 && hsv.h < 12 && grRatio > 0.29 && hsv.v > 0.52) return 'O';
      return 'R';
    }
  }

  // Perceptual CIELAB fallback against lighting preset palette
  const palette = { ...REFERENCE_RGB[preset], ...calibrated };
  let best: StickerColor = 'W';
  let bestDist = Infinity;
  for (const col of COLOR_ORDER) {
    const d = deltaE(lab, rgbToLab(palette[col]));
    if (d < bestDist) {
      bestDist = d;
      best = col;
    }
  }
  return best;
}

function sampleRawGridFromCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  size: CubeSize,
  mirrorX: boolean
): RGB[] {
  const boxSize = Math.min(w, h) * 0.56;
  const startX = (w - boxSize) / 2;
  const startY = (h - boxSize) / 2;
  const cell = boxSize / size;
  const results: RGB[] = [];

  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const sampleCol = mirrorX ? size - 1 - col : col;
      const cx = startX + (sampleCol + 0.5) * cell;
      const cy = startY + (row + 0.5) * cell;
      const rPx = Math.max(4, Math.floor(cell * 0.16));
      const x0 = Math.max(0, Math.floor(cx - rPx));
      const y0 = Math.max(0, Math.floor(cy - rPx));
      const sw = Math.min(w - x0, rPx * 2);
      const sh = Math.min(h - y0, rPx * 2);

      const data = ctx.getImageData(x0, y0, sw, sh).data;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      const count = sw * sh;
      for (let i = 0; i < data.length; i += 4) {
        rSum += data[i];
        gSum += data[i + 1];
        bSum += data[i + 2];
      }
      results.push({
        r: rSum / count,
        g: gSum / count,
        b: bSum / count,
      });
    }
  }
  return results;
}

function flipGridHorizontal<T>(grid: T[], size: CubeSize): T[] {
  const out = new Array<T>(grid.length);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      out[row * size + col] = grid[row * size + (size - 1 - col)];
    }
  }
  return out;
}

function createEmptyDraft(size: CubeSize): Record<FaceId, (StickerColor | null)[]> {
  const n = size * size;
  return {
    U: Array<StickerColor | null>(n).fill(null),
    D: Array<StickerColor | null>(n).fill(null),
    F: Array<StickerColor | null>(n).fill(null),
    B: Array<StickerColor | null>(n).fill(null),
    R: Array<StickerColor | null>(n).fill(null),
    L: Array<StickerColor | null>(n).fill(null),
  };
}

export function CameraScanner({
  size,
  session,
  onUpdateSession,
  onSelectSize,
  onApplyState,
  onOpenNetEditor,
  solveError = null,
}: CameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureRawRef = useRef<RGB[] | null>(null);
  const turnPromptTimerRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceActiveRef = useRef(false);
  const restartVoiceTimerRef = useRef<number | null>(null);
  const lastVoiceActionRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const handleVoiceCommandRef = useRef<(transcript: string) => void>(() => {});

  const {
    scanDir,
    activeFace,
    draftFaces,
    capturedRawFaces,
    calibratedColors,
    captureNotice,
    rawIsMirrored,
    mirrorPreview,
    mirrorCheckStatus,
    facingMode,
  } = session;

  const capturedFaces = useMemo(() => new Set<FaceId>(session.capturedFaces), [session.capturedFaces]);
  const sequence = useMemo(() => getScanSequence(scanDir), [scanDir]);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [lighting, setLighting] = useState<LightingPreset>('daylight');
  const [liveRaw, setLiveRaw] = useState<RGB[] | null>(null);
  const [activeBrush, setActiveBrush] = useState<StickerColor>('O');
  const [isApplying, setIsApplying] = useState(false);
  const [suggestFlipAfterCheck, setSuggestFlipAfterCheck] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [turnPrompt, setTurnPrompt] = useState<{
    direction: CameraArrowDirection;
    capturedLabel: string;
    actionLabel: string;
  } | null>(null);

  const clearTurnPrompt = useCallback(() => {
    if (turnPromptTimerRef.current !== null) {
      window.clearTimeout(turnPromptTimerRef.current);
      turnPromptTimerRef.current = null;
    }
    setTurnPrompt(null);
  }, []);

  const showTurnPrompt = useCallback(
    (direction: CameraArrowDirection, capturedLabel: string, actionLabel: string) => {
      if (turnPromptTimerRef.current !== null) {
        window.clearTimeout(turnPromptTimerRef.current);
      }
      setTurnPrompt({ direction, capturedLabel, actionLabel });
      turnPromptTimerRef.current = window.setTimeout(() => {
        setTurnPrompt(null);
        turnPromptTimerRef.current = null;
      }, 2400);
    },
    []
  );

  const setScanDir = (dir: ScanDirection) => {
    clearTurnPrompt();
    onUpdateSession((prev) => ({ ...prev, scanDir: dir, captureNotice: null }));
  };

  const setActiveFace = (face: FaceId) => {
    clearTurnPrompt();
    onUpdateSession((prev) => ({ ...prev, activeFace: face }));
  };

  const setCaptureNotice = (notice: string | null) =>
    onUpdateSession((prev) => ({ ...prev, captureNotice: notice }));

  const currentStep = useMemo(
    () => sequence.find((s) => s.face === activeFace) ?? sequence[0],
    [sequence, activeFace]
  );

  const nextArrowGuide = useMemo((): {
    direction: CameraArrowDirection;
    label: string;
    sublabel: string;
    flank: 'left' | 'right';
  } => {
    if (currentStep.stepNumber <= 3) {
      const nextStep = sequence[currentStep.stepNumber]; // stepNumber is 1-based, so index = next step
      if (scanDir === 'cw') {
        return {
          direction: 'turn-left',
          label: currentStep.stepNumber === 1 ? 'After capture' : 'Next turn',
          sublabel: `Your right → left (${nextStep.shortName})`,
          flank: 'right',
        };
      }
      return {
        direction: 'turn-right',
        label: currentStep.stepNumber === 1 ? 'After capture' : 'Next turn',
        sublabel: `Your left → right (${nextStep.shortName})`,
        flank: 'left',
      };
    }
    if (currentStep.stepNumber === 4) {
      return {
        direction: 'tilt-down',
        label: 'After capture',
        sublabel: 'Step 1 · Tilt Top ↓',
        flank: 'right',
      };
    }
    if (currentStep.stepNumber === 5) {
      return {
        direction: 'tilt-down',
        label: 'From Step 1',
        sublabel: 'Tilt Top ↓',
        flank: 'right',
      };
    }
    return {
      direction: 'tilt-up',
      label: 'From Step 1',
      sublabel: 'Tilt Bottom ↑',
      flank: 'right',
    };
  }, [currentStep, scanDir, sequence]);

  // Classify live preview dynamically whenever frame, preset, or calibration changes
  const livePreview: StickerColor[] = useMemo(() => {
    if (!liveRaw || liveRaw.length !== size * size) {
      return Array<StickerColor>(size * size).fill(FACE_DEFAULT_COLOR[activeFace]);
    }
    return liveRaw.map((rgb) => classifyStickerRGB(rgb, lighting, calibratedColors));
  }, [liveRaw, size, lighting, calibratedColors, activeFace]);

  // Clear temporary live sample if cube size switches (App resets session cleanly on size change)
  useEffect(() => {
    setLiveRaw(null);
    captureRawRef.current = null;
    setSuggestFlipAfterCheck(false);
    clearTurnPrompt();
  }, [size, clearTurnPrompt]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    clearTurnPrompt();
    setCameraActive(false);
  }, [clearTurnPrompt]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const startCamera = useCallback(
    async (modeOverride?: 'environment' | 'user') => {
      const targetMode = modeOverride ?? facingMode;
      setCameraError(null);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Camera access is not available in this browser. You can upload face photos or edit stickers manually.'
        );
        return;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraActive(true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Permission denied';
        setCameraError(
          `Could not start camera (${msg}). Allow camera permission in your browser, or upload a photo of each face below.`
        );
        setCameraActive(false);
      }
    },
    [facingMode]
  );

  const handleSwitchCamera = async () => {
    const nextMode: 'environment' | 'user' = facingMode === 'environment' ? 'user' : 'environment';
    onUpdateSession((prev) => ({
      ...prev,
      facingMode: nextMode,
      rawIsMirrored: false,
      mirrorPreview: false,
      mirrorCheckStatus: 'unverified',
      captureNotice: 'Camera switched — please run the quick left-hand check below.',
    }));
    setSuggestFlipAfterCheck(false);
    await startCamera(nextMode);
  };

  useEffect(() => {
    if (!cameraActive) return;
    const interval = window.setInterval(() => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (!w || !h) return;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, w, h);
      // Overlay badges sample under the exact pixel shown on the <video> element
      setLiveRaw(sampleRawGridFromCanvas(ctx, w, h, size, mirrorPreview));
      // Saved capture always corrects for camera hardware mirroring so true cube L/R matches the solver
      captureRawRef.current = sampleRawGridFromCanvas(ctx, w, h, size, rawIsMirrored);
    }, 200);
    return () => window.clearInterval(interval);
  }, [cameraActive, size, mirrorPreview, rawIsMirrored]);

  const goToStepOffset = (delta: number) => {
    clearTurnPrompt();
    const idx = sequence.findIndex((s) => s.face === activeFace);
    const nextIdx = Math.max(0, Math.min(sequence.length - 1, idx + delta));
    onUpdateSession((prev) => ({
      ...prev,
      activeFace: sequence[nextIdx].face,
      captureNotice: null,
    }));
  };

  const commitFaceCapture = (face: FaceId, rawColors: RGB[], sourceLabel: string) => {
    const curIdx = sequence.findIndex((s) => s.face === face);
    const justDone = sequence[curIdx];
    const nextSetPreview = new Set<FaceId>(session.capturedFaces);
    nextSetPreview.add(face);
    let nextStepForPrompt: ScanStepGuide | null = null;
    for (let offset = 1; offset <= sequence.length; offset++) {
      const cand = sequence[(curIdx + offset) % sequence.length];
      if (!nextSetPreview.has(cand.face)) {
        nextStepForPrompt = cand;
        break;
      }
    }

    onUpdateSession((prev) => {
      const nextRawMap: Partial<Record<FaceId, RGB[]>> = {
        ...prev.capturedRawFaces,
        [face]: rawColors,
      };

      const nextCalibrated: Partial<Record<StickerColor, RGB>> = { ...prev.calibratedColors };
      if (size === 3 && rawColors.length === 9) {
        const detectedCenter = classifyStickerRGB(rawColors[4], lighting, prev.calibratedColors);
        nextCalibrated[detectedCenter] = rawColors[4];
      }

      const shouldReclassifyAll = Boolean(nextCalibrated.R && nextCalibrated.O);
      const nextDraft = { ...prev.draftFaces };
      const facesToUpdate = shouldReclassifyAll
        ? (Object.keys(nextRawMap) as FaceId[])
        : [face];
      for (const f of facesToUpdate) {
        const raw = nextRawMap[f];
        if (!raw) continue;
        const classified = raw.map((rgb) => classifyStickerRGB(rgb, lighting, nextCalibrated));
        nextDraft[f] = classified;
      }

      const updatedSet = new Set<FaceId>(prev.capturedFaces);
      updatedSet.add(face);

      let nextActiveFace = prev.activeFace;
      for (let offset = 1; offset <= sequence.length; offset++) {
        const cand = sequence[(curIdx + offset) % sequence.length];
        if (!updatedSet.has(cand.face)) {
          nextActiveFace = cand.face;
          break;
        }
      }

      const justCalibratedBoth =
        shouldReclassifyAll && !(prev.calibratedColors.R && prev.calibratedColors.O);
      const reclassNote = justCalibratedBoth
        ? ' Red & Orange auto-calibrated from your cube.'
        : '';

      return {
        ...prev,
        capturedRawFaces: nextRawMap,
        calibratedColors: nextCalibrated,
        draftFaces: nextDraft,
        capturedFaces: Array.from(updatedSet),
        activeFace: nextActiveFace,
        captureNotice: `${justDone.shortName} ${sourceLabel}.${reclassNote} ${justDone.nextCue}`,
      };
    });

    if (sourceLabel === 'captured' && nextStepForPrompt && nextStepForPrompt.transitionFromPrev !== 'start') {
      const actionLabel =
        nextStepForPrompt.transitionFromPrev === 'turn-left'
          ? `Turn from your right → left for ${nextStepForPrompt.shortName}`
          : nextStepForPrompt.transitionFromPrev === 'turn-right'
          ? `Turn from your left → right for ${nextStepForPrompt.shortName}`
          : nextStepForPrompt.transitionFromPrev === 'tilt-down'
          ? 'Return to Step 1 · Tilt Top down'
          : 'Return to Step 1 · Tilt Bottom up';
      showTurnPrompt(nextStepForPrompt.transitionFromPrev, justDone.shortName, actionLabel);
    } else {
      clearTurnPrompt();
    }
  };

  const captureActiveFace = () => {
    const raw = captureRawRef.current ?? liveRaw;
    if (!raw || raw.length !== size * size) return;
    commitFaceCapture(activeFace, raw, 'captured');
  };

  const handleMirrorCheckAnswer = (leftHandAppearsOn: 'left' | 'right') => {
    const displayIsMirrored = leftHandAppearsOn === 'left';
    const nextRawIsMirrored = displayIsMirrored !== mirrorPreview;
    const hadCaptured = session.capturedFaces.length > 0;
    const changed = nextRawIsMirrored !== rawIsMirrored;
    onUpdateSession((prev) => ({
      ...prev,
      rawIsMirrored: nextRawIsMirrored,
      // Auto-align visual preview so left on screen matches left on the solver
      mirrorPreview: nextRawIsMirrored,
      mirrorCheckStatus: 'verified',
      captureNotice: displayIsMirrored
        ? 'Mirror detected and corrected — your preview and captures now match the solver left-to-right.'
        : 'Verified — your preview left and right already match the solver.',
    }));
    setSuggestFlipAfterCheck(hadCaptured && changed);
  };

  const handleFlipAllCapturedFaces = () => {
    onUpdateSession((prev) => {
      const nextDraft = { ...prev.draftFaces };
      const nextRaw = { ...prev.capturedRawFaces };
      for (const f of FACE_ORDER) {
        if (prev.draftFaces[f].some((c) => c !== null)) {
          nextDraft[f] = flipGridHorizontal(prev.draftFaces[f], size);
        }
        const r = prev.capturedRawFaces[f];
        if (r && r.length === size * size) {
          nextRaw[f] = flipGridHorizontal(r, size);
        }
      }
      return {
        ...prev,
        draftFaces: nextDraft,
        capturedRawFaces: nextRaw,
        captureNotice: 'Flipped all captured faces left ↔ right.',
      };
    });
    setSuggestFlipAfterCheck(false);
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const raw = sampleRawGridFromCanvas(ctx, img.width, img.height, size, false);
        setLiveRaw(raw);
        commitFaceCapture(activeFace, raw, 'uploaded');
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const paintDraftSticker = (face: FaceId, idx: number) => {
    onUpdateSession((prev) => {
      const arr = prev.draftFaces[face].slice();
      arr[idx] = activeBrush;
      return {
        ...prev,
        draftFaces: { ...prev.draftFaces, [face]: arr },
      };
    });
  };

  const handleReclassifyAll = () => {
    onUpdateSession((prev) => {
      const nextDraft = { ...prev.draftFaces };
      for (const f of FACE_ORDER) {
        const raw = prev.capturedRawFaces[f];
        if (!raw) continue;
        const classified = raw.map((rgb) =>
          classifyStickerRGB(rgb, lighting, prev.calibratedColors)
        );
        nextDraft[f] = classified;
      }
      return { ...prev, draftFaces: nextDraft };
    });
  };

  const resetAllScans = () => {
    clearTurnPrompt();
    onUpdateSession(() => createInitialScannerSession(size));
  };

  // Check if all 6 faces have every sticker filled (no nulls)
  const allFilled = useMemo(
    () => FACE_ORDER.every((f) => draftFaces[f].every((c) => c !== null)),
    [draftFaces]
  );

  const filledFaceCount = useMemo(
    () => FACE_ORDER.filter((f) => draftFaces[f].every((c) => c !== null)).length,
    [draftFaces]
  );

  const completeState: CubeState | null = useMemo(() => {
    if (!allFilled) return null;
    const faces = {} as Record<FaceId, StickerColor[]>;
    for (const f of FACE_ORDER) {
      faces[f] = draftFaces[f] as StickerColor[];
    }
    return { size, faces };
  }, [allFilled, draftFaces, size]);

  const validation = useMemo(
    () => (completeState ? validateCubeState(completeState) : null),
    [completeState]
  );
  const scanFix = useMemo(
    () => (completeState && validation && !validation.valid ? suggestScanFix(completeState) : null),
    [completeState, validation]
  );
  const calibratedCount = Object.keys(calibratedColors).length;

  const applySuggestedFix = () => {
    if (!scanFix) return;
    onUpdateSession((prev) => ({
      ...prev,
      draftFaces: {
        U: scanFix.fixedState.faces.U.slice(),
        D: scanFix.fixedState.faces.D.slice(),
        F: scanFix.fixedState.faces.F.slice(),
        B: scanFix.fixedState.faces.B.slice(),
        R: scanFix.fixedState.faces.R.slice(),
        L: scanFix.fixedState.faces.L.slice(),
      },
      captureNotice: `Applied fix: ${scanFix.label}. Ready to Apply & Solve!`,
    }));
  };

  const stopListening = useCallback(() => {
    voiceActiveRef.current = false;
    if (restartVoiceTimerRef.current !== null) {
      window.clearTimeout(restartVoiceTimerRef.current);
      restartVoiceTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore already-stopped recognition errors
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, []);

  const triggerApplyAndSolve = useCallback(() => {
    if (!completeState || !validation?.valid || isApplying) return false;
    setIsApplying(true);
    window.setTimeout(() => {
      try {
        onApplyState(completeState);
      } finally {
        setIsApplying(false);
      }
    }, 16);
    return true;
  }, [completeState, validation, isApplying, onApplyState]);

  const handleVoiceCommand = useCallback(
    (rawTranscript: string) => {
      const text = rawTranscript.toLowerCase().replace(/[^\w\s&]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!text) return;

      const now = Date.now();
      if (lastVoiceActionRef.current.text === text && now - lastVoiceActionRef.current.at < 900) {
        return;
      }
      lastVoiceActionRef.current = { text, at: now };

      const say = (action: string) => setVoiceFeedback(`Heard “${rawTranscript.trim()}” → ${action}`);

      // Stop listening command
      if (/\b(stop listening|mic off|turn off mic|mute)\b/.test(text)) {
        stopListening();
        setVoiceFeedback('Stopped listening.');
        return;
      }

      // Camera switch commands (checked before "back" / "front" face matching)
      if (/\b(front camera|selfie camera|front cam)\b/.test(text)) {
        if (facingMode !== 'user') {
          void handleSwitchCamera();
          say('Switched to front camera');
        } else {
          say('Already using front camera');
        }
        return;
      }
      if (/\b(back camera|rear camera|back cam)\b/.test(text)) {
        if (facingMode !== 'environment') {
          void handleSwitchCamera();
          say('Switched to back camera');
        } else {
          say('Already using back camera');
        }
        return;
      }
      if (/\bswitch camera\b/.test(text)) {
        void handleSwitchCamera();
        say('Switched camera');
        return;
      }

      // Mirror check answers while unverified
      if (cameraActive && mirrorCheckStatus === 'unverified') {
        if (/\bleft\b/.test(text) && !/\bright\b/.test(text)) {
          handleMirrorCheckAnswer('left');
          say('Mirror check: LEFT side');
          return;
        }
        if (/\bright\b/.test(text) && !/\bleft\b/.test(text)) {
          handleMirrorCheckAnswer('right');
          say('Mirror check: RIGHT side');
          return;
        }
        say('Say “left” or “right” to finish the mirror check');
        return;
      }

      // Apply & Solve
      if (/\b(apply and solve|apply & solve|click apply|apply|solve cube|solve)\b/.test(text)) {
        const started = triggerApplyAndSolve();
        say(started ? 'Clicked Apply & Solve' : 'Apply & Solve is locked until all 6 faces are valid');
        return;
      }

      // Quick fix suggestion
      if (/\b(quick fix|apply fix|fix it)\b/.test(text) && scanFix) {
        applySuggestedFix();
        say(`Applied fix: ${scanFix.label}`);
        return;
      }

      // Flip / Clear / Recheck / Full Net
      if (/\b(flip left right|flip captured|flip faces|flip)\b/.test(text)) {
        handleFlipAllCapturedFaces();
        say('Flipped captured faces L↔R');
        return;
      }
      if (/\b(clear all|reset all|start over|reset)\b/.test(text)) {
        resetAllScans();
        say('Cleared all faces');
        return;
      }
      if (/\b(recheck|mirror check)\b/.test(text)) {
        clearTurnPrompt();
        onUpdateSession((prev) => ({ ...prev, mirrorCheckStatus: 'unverified' }));
        say('Opened mirror check');
        return;
      }
      if (/\b(full net|net editor)\b/.test(text)) {
        onOpenNetEditor(completeState ?? undefined);
        say('Opened Full Net');
        return;
      }

      // Detect named face target
      const findFace = (): FaceId | null => {
        if (/\b(front|step 1|step one|first side)\b/.test(text)) return 'F';
        if (/\b(right side|right face|\bright\b)\b/.test(text)) return 'R';
        if (/\b(left side|left face|\bleft\b)\b/.test(text)) return 'L';
        if (/\b(back side|back face|\bback\b)\b/.test(text)) return 'B';
        if (/\b(top side|top face|\btop\b|\bup\b)\b/.test(text)) return 'U';
        if (/\b(bottom side|bottom face|\bbottom\b|\bdown\b)\b/.test(text)) return 'D';
        return null;
      };

      const targetFace = findFace();
      const wantsCapture = /\b(capture|snap|take photo|take picture|shoot|click capture|save face|save side)\b/.test(
        text
      );

      if (wantsCapture) {
        if (!cameraActive) {
          say('Start the camera first to capture');
          return;
        }
        const raw = captureRawRef.current ?? liveRaw;
        if (!raw || raw.length !== size * size) {
          say('Camera frame is not ready yet');
          return;
        }
        const faceToCapture = targetFace ?? activeFace;
        const label =
          sequence.find((s) => s.face === faceToCapture)?.shortName ?? faceToCapture;
        commitFaceCapture(faceToCapture, raw, 'captured');
        say(`Captured ${label}`);
        return;
      }

      // Step navigation (check "go back" before targetFace so it doesn't select the Back face)
      if (/\b(next side|next face|next step|\bnext\b)\b/.test(text)) {
        goToStepOffset(1);
        say('Moved to next face');
        return;
      }
      if (/\b(previous side|previous face|previous step|previous|prev|go back)\b/.test(text)) {
        goToStepOffset(-1);
        say('Moved to previous face');
        return;
      }

      // Jump to named face when user says e.g. "show front" / "left side"
      if (targetFace) {
        setActiveFace(targetFace);
        setCaptureNotice(null);
        const label = sequence.find((s) => s.face === targetFace)?.shortName ?? targetFace;
        say(`Selected ${label}`);
        return;
      }

      say('Try “capture front”, “capture right side”, “next”, or “apply and solve”');
    },
    [
      activeFace,
      cameraActive,
      clearTurnPrompt,
      completeState,
      facingMode,
      liveRaw,
      mirrorCheckStatus,
      onOpenNetEditor,
      onUpdateSession,
      scanFix,
      sequence,
      size,
      stopListening,
      triggerApplyAndSolve,
    ]
  );

  useEffect(() => {
    handleVoiceCommandRef.current = handleVoiceCommand;
  }, [handleVoiceCommand]);

  const startListening = useCallback(() => {
    setVoiceError(null);
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError(
        'Voice commands are not supported in this browser. Try Chrome, Edge, or Safari.'
      );
      return;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore
      }
      recognitionRef.current = null;
    }
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = 'en-US';

    recognition.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal && res[0]?.transcript) {
          handleVoiceCommandRef.current(res[0].transcript);
        }
      }
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        voiceActiveRef.current = false;
        setIsListening(false);
        setVoiceError(
          'Microphone permission denied. Allow microphone access in your browser to use voice commands.'
        );
      } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
        setVoiceFeedback(`Voice issue: ${event.error}`);
      }
    };

    recognition.onend = () => {
      if (voiceActiveRef.current) {
        if (restartVoiceTimerRef.current !== null) {
          window.clearTimeout(restartVoiceTimerRef.current);
        }
        restartVoiceTimerRef.current = window.setTimeout(() => {
          if (!voiceActiveRef.current) return;
          try {
            recognition.start();
          } catch {
            setIsListening(false);
            voiceActiveRef.current = false;
          }
        }, 250);
      } else {
        setIsListening(false);
      }
    };

    try {
      voiceActiveRef.current = true;
      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
      setVoiceFeedback('Listening… say “capture front”, “next”, or “apply and solve”.');
    } catch {
      voiceActiveRef.current = false;
      recognitionRef.current = null;
      setIsListening(false);
      setVoiceError('Could not start the microphone listener. Click Listen to try again.');
    }
  }, []);

  const toggleListening = () => {
    if (isListening) {
      stopListening();
      setVoiceFeedback(null);
    } else {
      startListening();
    }
  };

  useEffect(() => {
    return () => {
      stopListening();
    };
  }, [stopListening]);

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Guided 6-Step Sequence Bar */}
      <div className="bg-white border border-[#E2E5EB] rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h1 className="text-base font-semibold text-[#111318]">
              Guided Face Scan Order
            </h1>
            <p className="text-xs text-[#5B6270] mt-0.5">
              Start on any side — rotate from your right → your left for all 4 sides, then return to Step 1 for Top &amp; Bottom.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="flex items-center gap-1 p-1 bg-[#F1F3F7] rounded-lg"
              role="group"
              aria-label="Horizontal rotation direction"
            >
              <button
                type="button"
                onClick={() => {
                  setScanDir('cw');
                  setCaptureNotice(null);
                }}
                aria-pressed={scanDir === 'cw'}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1 ${
                  scanDir === 'cw'
                    ? 'bg-[#1D4ED8] text-white shadow-sm'
                    : 'text-[#5B6270] hover:text-[#111318] hover:bg-white/70'
                }`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Your Right → Left
              </button>
              <button
                type="button"
                onClick={() => {
                  setScanDir('ccw');
                  setCaptureNotice(null);
                }}
                aria-pressed={scanDir === 'ccw'}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1 ${
                  scanDir === 'ccw'
                    ? 'bg-[#1D4ED8] text-white shadow-sm'
                    : 'text-[#5B6270] hover:text-[#111318] hover:bg-white/70'
                }`}
              >
                Your Left → Right
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {sequence.map((s) => {
            const isActive = activeFace === s.face;
            const isDone = capturedFaces.has(s.face);
            const detectedCenter =
              size === 3 && isDone && draftFaces[s.face][4] ? draftFaces[s.face][4] : null;
            return (
              <button
                key={s.face}
                type="button"
                onClick={() => {
                  setActiveFace(s.face);
                  setCaptureNotice(null);
                }}
                className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                  isActive
                    ? 'border-[#1D4ED8] bg-[#1D4ED8]/[0.08] ring-1 ring-[#1D4ED8]/30'
                    : isDone
                    ? 'border-[#16A34A]/35 bg-[#16A34A]/[0.04]'
                    : 'border-[#E2E5EB] hover:border-[#CBD5E1] bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-[11px] text-[#5B6270]">
                  <span className="tabular-nums font-medium inline-flex items-center gap-1">
                    <StepArrowBadge transition={s.transitionFromPrev} />
                    Step {s.stepNumber}
                  </span>
                  {isDone ? (
                    <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                  ) : null}
                </div>
                <div className={`text-xs font-semibold mt-0.5 truncate flex items-center gap-1.5 ${isActive ? 'text-[#1D4ED8]' : 'text-[#111318]'}`}>
                  {detectedCenter && (
                    <span
                      className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                      style={{
                        backgroundColor: COLOR_META[detectedCenter].hex,
                        boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.18)',
                      }}
                    />
                  )}
                  <span className="truncate">{s.shortName}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main 2-column scanner workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Live Camera / Photo Feed */}
        <div className="lg:col-span-7 bg-white border border-[#E2E5EB] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E5EB] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {cameraActive && mirrorCheckStatus === 'unverified' ? (
                <div
                  className="w-11 h-11 rounded-full bg-amber-100 border-2 border-amber-300 text-amber-700 flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <Hand className="w-5 h-5" />
                </div>
              ) : (
                <RotationGuideIcon transition={currentStep.transitionFromPrev} />
              )}
              <div className="min-w-0">
                <div className="text-[11px] text-[#5B6270]">
                  {cameraActive && mirrorCheckStatus === 'unverified' ? (
                    <span>First step · Camera setup</span>
                  ) : (
                    <>
                      <span>Step {currentStep.stepNumber} of 6</span>
                      <span aria-hidden="true"> · </span>
                      <span>{currentStep.phase}</span>
                    </>
                  )}
                </div>
                <h2 className="text-base sm:text-lg font-semibold text-[#111318]">
                  {cameraActive && mirrorCheckStatus === 'unverified'
                    ? 'Quick left/right mirror check'
                    : `Show ${currentStep.shortName}`}
                </h2>
                <p className="text-xs text-[#3C424E] mt-0.5 leading-snug">
                  {cameraActive && mirrorCheckStatus === 'unverified'
                    ? 'Answer this once so left and right on screen match your hands before capturing.'
                    : `${currentStep.instruction} ${currentStep.orientationTip}`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="flex items-center gap-1 p-1 bg-[#F1F3F7] rounded-lg" role="group" aria-label="Cube size">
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
              <div className="flex items-center gap-1 p-1 bg-[#F1F3F7] rounded-lg" role="group" aria-label="Lighting preset">
                {(['daylight', 'warm', 'cool'] as LightingPreset[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setLighting(p)}
                    aria-pressed={lighting === p}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      lighting === p
                        ? 'bg-[#1D4ED8] text-white shadow-sm'
                        : 'text-[#5B6270] hover:text-[#111318] hover:bg-white/70'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {captureNotice && (
            <div className="px-5 py-2.5 bg-[#EFF6FF] border-b border-[#BFDBFE] text-xs text-[#1E3A8A] font-medium flex items-center gap-2">
              <Check className="w-4 h-4 text-[#1D4ED8] shrink-0" />
              <span>{captureNotice}</span>
            </div>
          )}

          {/* Camera viewport */}
          <div className="relative aspect-[16/10] bg-[#111318] overflow-hidden flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'} ${
                mirrorPreview ? 'scale-x-[-1]' : ''
              }`}
            />
            <canvas ref={canvasRef} className="hidden" />

            {cameraActive && mirrorCheckStatus === 'unverified' && (
              <div className="absolute inset-0 z-20 flex flex-col justify-between">
                {/* Vertical split divider so the left and right halves of the video are unmistakable */}
                <div
                  className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 border-l-2 border-dashed border-white/75"
                  aria-hidden="true"
                />

                <div className="pointer-events-none flex items-center justify-between px-4 pt-3.5">
                  <span className="px-2.5 py-1 rounded-md bg-black/75 border border-white/25 text-[11px] font-semibold tracking-wide text-white uppercase">
                    Left half of screen
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-black/75 border border-white/25 text-[11px] font-semibold tracking-wide text-white uppercase">
                    Right half of screen
                  </span>
                </div>

                <div className="p-3 sm:p-4 bg-gradient-to-t from-black/85 via-black/65 to-transparent">
                  <div className="mx-auto max-w-lg rounded-xl bg-white border border-amber-200 shadow-xl p-3.5 sm:p-4 text-center">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 uppercase tracking-wide mb-1">
                      <Hand className="w-3.5 h-3.5" />
                      Quick left/right mirror check
                    </div>
                    <p className="text-xs sm:text-sm text-[#111318] leading-snug">
                      Raise <strong>your LEFT hand</strong> (or hold an item in your left hand). Which side of the video does it appear on?
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => handleMirrorCheckAnswer('left')}
                        className="px-3 py-2.5 text-xs sm:text-sm font-semibold bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg transition-colors cursor-pointer"
                      >
                        LEFT side of screen
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMirrorCheckAnswer('right')}
                        className="px-3 py-2.5 text-xs sm:text-sm font-semibold bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg transition-colors cursor-pointer"
                      >
                        RIGHT side of screen
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {cameraActive && mirrorCheckStatus === 'verified' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 pointer-events-none">
                {/* Directional blue ring arrow placed in the spacious side zone so it never clips or covers the reticle */}
                <div
                  className={`absolute top-1/2 -translate-y-1/2 flex flex-col items-center gap-1 z-10 ${
                    nextArrowGuide.flank === 'left'
                      ? 'left-2 sm:left-5'
                      : 'right-2 sm:right-5'
                  }`}
                >
                  <CameraRingArrow direction={nextArrowGuide.direction} size="md" />
                  <div className="px-2 py-1 rounded-md bg-[#1D4ED8]/95 border border-white/40 text-white shadow-md text-center leading-tight max-w-[106px] sm:max-w-[140px]">
                    <div className="text-[9px] uppercase tracking-wider text-blue-100 font-medium">
                      {nextArrowGuide.label}
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-semibold">
                      {nextArrowGuide.sublabel}
                    </div>
                  </div>
                </div>

                {/* Brief post-capture directional turn prompt */}
                {turnPrompt && (
                  <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0B1220]/55">
                    <div className="px-6 py-4 rounded-2xl bg-[#111827]/92 border-2 border-[#60A5FA]/80 shadow-2xl flex flex-col items-center gap-2 max-w-[88%] text-center">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                        <Check className="w-3.5 h-3.5 stroke-[2.8]" />
                        Captured {turnPrompt.capturedLabel}
                      </span>
                      <CameraRingArrow direction={turnPrompt.direction} size="lg" />
                      <span className="text-sm font-semibold text-white leading-snug">
                        {turnPrompt.actionLabel}
                      </span>
                    </div>
                  </div>
                )}

                <span className="px-2.5 py-1 rounded bg-black/70 text-[11px] font-medium text-white">
                  {currentStep.topEdgeLabel}
                </span>

                <div className="flex items-center gap-2.5">
                  <span className="px-1.5 py-0.5 rounded bg-black/65 font-mono text-[10px] font-semibold text-white/90">
                    {mirrorPreview !== rawIsMirrored ? 'R' : 'L'}
                  </span>
                  <div
                    className={`grid gap-2 p-2 border-2 border-white/85 rounded-xl shadow-[0_0_0_9999px_rgba(0,0,0,0.42)] ${
                      size === 2 ? 'grid-cols-2 w-40 h-40 sm:w-52 sm:h-52' : 'grid-cols-3 w-44 h-44 sm:w-60 sm:h-60'
                    }`}
                  >
                    {livePreview.map((col, idx) => (
                      <div
                        key={idx}
                        className="relative rounded-md border-2 border-white/85 flex items-center justify-center"
                        style={{ backgroundColor: 'rgba(255,255,255,0.06)' }}
                      >
                        <span
                          className="w-6 h-6 rounded-sm border border-black/30 shadow-sm flex items-center justify-center font-mono text-[10px] font-bold"
                          style={{
                            backgroundColor: COLOR_META[col].hex,
                            color: COLOR_META[col].textHex,
                          }}
                        >
                          {COLOR_META[col].label}
                        </span>
                      </div>
                    ))}
                  </div>
                  <span className="px-1.5 py-0.5 rounded bg-black/65 font-mono text-[10px] font-semibold text-white/90">
                    {mirrorPreview !== rawIsMirrored ? 'L' : 'R'}
                  </span>
                </div>

                <span className="px-2.5 py-1 rounded bg-black/70 text-[11px] font-medium text-white">
                  {currentStep.bottomEdgeLabel}
                </span>

                <span className="px-2.5 py-1 rounded-md bg-[#1D4ED8] text-[11px] font-semibold text-white shadow-sm flex items-center gap-1.5">
                  {currentStep.transitionFromPrev === 'start' && (
                    <>
                      <span>Step 1 · Any side</span>
                      <span aria-hidden="true" className="text-blue-200">·</span>
                      <span>Next: {scanDir === 'cw' ? 'your right → left' : 'your left → right'}</span>
                      {scanDir === 'cw' ? (
                        <ArrowLeft className="w-3.5 h-3.5 stroke-[2.6]" />
                      ) : (
                        <ArrowRight className="w-3.5 h-3.5 stroke-[2.6]" />
                      )}
                    </>
                  )}
                  {currentStep.transitionFromPrev === 'turn-left' && (
                    <>
                      <ArrowLeft className="w-3.5 h-3.5 stroke-[2.6]" />
                      Turn your right → left ({currentStep.shortName})
                    </>
                  )}
                  {currentStep.transitionFromPrev === 'turn-right' && (
                    <>
                      Turn your left → right ({currentStep.shortName})
                      <ArrowRight className="w-3.5 h-3.5 stroke-[2.6]" />
                    </>
                  )}
                  {currentStep.transitionFromPrev === 'tilt-down' && (
                    <>
                      <ArrowDown className="w-3.5 h-3.5 stroke-[2.6]" />
                      Back to Step 1 · Tilt Top down
                    </>
                  )}
                  {currentStep.transitionFromPrev === 'tilt-up' && (
                    <>
                      <ArrowUp className="w-3.5 h-3.5 stroke-[2.6]" />
                      Back to Step 1 · Tilt Bottom up
                    </>
                  )}
                </span>

                {mirrorPreview !== rawIsMirrored && (
                  <span className="px-2.5 py-0.5 rounded bg-amber-500/90 text-[10px] font-semibold text-white">
                    Mirrored preview · Auto-corrected on capture
                  </span>
                )}
              </div>
            )}

            {!cameraActive && (
              <div className="px-6 py-8 text-center max-w-md">
                <div className="w-12 h-12 mx-auto rounded-full bg-white/10 text-white flex items-center justify-center mb-4">
                  <Camera className="w-6 h-6" />
                </div>
                <h3 className="text-base font-semibold text-white">
                  Scan all 6 faces step by step
                </h3>
                <p className="text-sm text-white/70 mt-1.5 leading-relaxed">
                  Each face starts empty and fills in only after you capture it. On 3×3 cubes, scanning Red and Orange centers automatically calibrates both colors to your exact lighting.
                </p>
                {cameraError && (
                  <div className="mt-4 p-3 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-100 text-xs text-left flex gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{cameraError}</span>
                  </div>
                )}
                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => void startCamera()}
                    className="px-4 py-2 text-sm font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    Allow Camera
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-2 text-sm font-medium bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    Upload Face Photo
                  </button>
                </div>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoUpload}
              className="hidden"
            />
          </div>

          {/* Camera toolbar */}
          <div className="px-5 py-3.5 border-t border-[#E2E5EB] bg-[#FAFAFB] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => goToStepOffset(-1)}
                disabled={currentStep.stepNumber === 1}
                className="p-2 text-xs bg-white border border-[#E2E5EB] hover:bg-[#F5F6F8] disabled:opacity-40 rounded-lg transition-colors"
                aria-label="Previous face"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {cameraActive ? (
                mirrorCheckStatus === 'verified' ? (
                  <button
                    type="button"
                    onClick={captureActiveFace}
                    disabled={!liveRaw}
                    className="px-4 py-2 text-sm font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    Capture {currentStep.shortName}
                  </button>
                ) : (
                  <span className="px-3 py-2 text-xs font-medium bg-amber-50 border border-amber-200 text-amber-900 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap">
                    <Hand className="w-3.5 h-3.5 text-amber-700" />
                    Verify your left hand above to start capturing
                  </span>
                )
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3.5 py-2 text-xs font-medium bg-white border border-[#E2E5EB] hover:bg-[#F5F6F8] text-[#111318] rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload {currentStep.shortName}
                </button>
              )}

              <button
                type="button"
                onClick={() => goToStepOffset(1)}
                disabled={currentStep.stepNumber === 6}
                className="p-2 text-xs bg-white border border-[#E2E5EB] hover:bg-[#F5F6F8] disabled:opacity-40 rounded-lg transition-colors"
                aria-label="Next face"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              {cameraActive && (
                <>
                  {mirrorCheckStatus === 'verified' && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSession((prev) => ({ ...prev, mirrorPreview: !prev.mirrorPreview }))
                      }
                      className="px-3 py-2 text-xs font-medium bg-white border border-[#E2E5EB] hover:bg-[#F5F6F8] text-[#111318] rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
                      title="Flips only the visual video preview — saved cube orientation stays accurate"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      {mirrorPreview ? 'Preview: Mirrored' : 'Preview: Normal'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleSwitchCamera()}
                    className="px-3 py-2 text-xs font-medium bg-white border border-[#E2E5EB] hover:bg-[#F5F6F8] text-[#111318] rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
                    title="Switch between front and back camera"
                  >
                    <SwitchCamera className="w-3.5 h-3.5" />
                    {facingMode === 'environment' ? 'Front Cam' : 'Back Cam'}
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-3 py-2 text-xs font-medium bg-white border border-[#E2E5EB] hover:bg-[#F5F6F8] text-[#5B6270] rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
                  >
                    <CameraOff className="w-3.5 h-3.5" />
                    Stop
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={toggleListening}
                aria-pressed={isListening}
                title="Listen for hands-free commands like 'capture front', 'capture right side', 'next', or 'apply and solve'"
                className={`px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer border ${
                  isListening
                    ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white shadow-sm'
                    : 'bg-white border-[#E2E5EB] hover:bg-[#F5F6F8] text-[#111318]'
                }`}
              >
                {isListening ? (
                  <>
                    <MicOff className="w-3.5 h-3.5" />
                    Listening…
                  </>
                ) : (
                  <>
                    <Mic className="w-3.5 h-3.5" />
                    Listen
                  </>
                )}
              </button>
            </div>
            <span className="text-xs text-[#5B6270] tabular-nums">
              {filledFaceCount} / 6 captured
            </span>
          </div>

          {(isListening || voiceFeedback || voiceError) && (
            <div
              className={`px-5 py-2 border-t text-xs flex flex-wrap items-center justify-between gap-2 ${
                voiceError
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {voiceError ? (
                  <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                ) : (
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isListening ? 'bg-[#1D4ED8] animate-pulse' : 'bg-[#64748B]'
                    }`}
                    aria-hidden="true"
                  />
                )}
                <span className="leading-snug">
                  {voiceError ?? voiceFeedback ?? 'Listening for commands…'}
                </span>
              </div>
              {isListening && !voiceError && (
                <span className="text-[11px] text-[#1D4ED8]/85 whitespace-nowrap">
                  Say: “capture front” · “next” · “apply and solve”
                </span>
              )}
            </div>
          )}

          {cameraActive && mirrorCheckStatus === 'verified' && (
            <div className="px-5 py-2.5 bg-[#F8FAFC] border-t border-[#E2E5EB] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-[#3C424E]">
                <Check className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                <span>
                  Your left/right verified ({rawIsMirrored ? 'mirrored camera corrected' : 'standard camera view'}).
                </span>
              </div>
              <div className="flex items-center gap-3">
                {suggestFlipAfterCheck && (
                  <button
                    type="button"
                    onClick={handleFlipAllCapturedFaces}
                    className="text-amber-700 font-semibold hover:underline whitespace-nowrap cursor-pointer flex items-center gap-1"
                  >
                    <FlipHorizontal2 className="w-3.5 h-3.5" />
                    Flip already-captured faces L↔R
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    clearTurnPrompt();
                    onUpdateSession((prev) => ({ ...prev, mirrorCheckStatus: 'unverified' }));
                  }}
                  className="text-[#1D4ED8] font-medium hover:underline whitespace-nowrap cursor-pointer"
                >
                  Recheck
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right: Captured Faces — Blank Until Captured */}
        <div className="lg:col-span-5 bg-white border border-[#E2E5EB] rounded-xl p-5 flex flex-col gap-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[#111318]">
                Captured Faces
              </h3>
              <p className="text-xs text-[#5B6270] mt-0.5">
                Blank slots fill in one face at a time as you capture them.
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              {capturedFaces.size > 0 && (
                <button
                  type="button"
                  onClick={handleFlipAllCapturedFaces}
                  title="Swap left and right columns on all captured faces if scanned mirrored"
                  className="text-xs font-medium text-[#1D4ED8] hover:underline flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" />
                  Flip L↔R
                </button>
              )}
              <button
                type="button"
                onClick={resetAllScans}
                className="text-xs font-medium text-[#5B6270] hover:text-[#111318] flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear All
              </button>
            </div>
          </div>

          {/* Calibration note + re-match control */}
          {Object.keys(capturedRawFaces).length > 0 && (
            <div className="flex items-center justify-between gap-2 text-xs bg-[#F5F6F8] border border-[#E2E5EB] rounded-lg px-3 py-2">
              <div className="flex items-center gap-2 text-[#3C424E] min-w-0">
                <Crosshair className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                <span className="truncate tabular-nums">
                  {calibratedCount >= 2
                    ? `${calibratedCount}/6 colors calibrated from your cube`
                    : 'CIELAB + HSV Red/Orange filter active'}
                </span>
              </div>
              <button
                type="button"
                onClick={handleReclassifyAll}
                className="text-[#1D4ED8] font-medium hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Re-match
              </button>
            </div>
          )}

          {/* Color brush + live per-color counts for fast misread fixes */}
          <div className="space-y-2.5 pb-4 border-b border-[#E2E5EB]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#5B6270]">Fix brush</span>
              <span className="text-[11px] text-[#5B6270] tabular-nums">
                Target: {size * size} of each color
              </span>
            </div>
            <div className="grid grid-cols-6 gap-1.5">
              {COLOR_ORDER.map((c) => {
                const meta = COLOR_META[c];
                const active = activeBrush === c;
                const count = FACE_ORDER.reduce(
                  (acc, f) => acc + draftFaces[f].filter((s) => s === c).length,
                  0
                );
                const expected = size * size;
                const isOver = allFilled && count > expected;
                const isUnder = allFilled && count < expected;
                const isMatch = allFilled && count === expected;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setActiveBrush(c)}
                    title={`${meta.name}: ${count}/${expected}`}
                    className={`flex flex-col items-center gap-1 p-1.5 rounded-lg border transition-all cursor-pointer ${
                      active
                        ? 'border-[#1D4ED8] bg-[#1D4ED8]/[0.06]'
                        : isOver
                        ? 'border-red-300 bg-red-50'
                        : isUnder
                        ? 'border-amber-300 bg-amber-50'
                        : 'border-[#E2E5EB] hover:border-[#CBD5E1] bg-white'
                    }`}
                  >
                    <span
                      className="w-6 h-6 rounded-[4px] font-mono text-[10px] font-bold flex items-center justify-center"
                      style={{
                        backgroundColor: meta.hex,
                        color: meta.textHex,
                        boxShadow: `inset 0 0 0 1px ${c === 'W' ? '#CBD5E1' : 'rgba(0,0,0,0.12)'}`,
                      }}
                    >
                      {meta.label}
                    </span>
                    <span
                      className={`font-mono text-[10px] font-semibold tabular-nums leading-none ${
                        isOver
                          ? 'text-red-700'
                          : isUnder
                          ? 'text-amber-700'
                          : isMatch
                          ? 'text-[#16A34A]'
                          : 'text-[#5B6270]'
                      }`}
                    >
                      {count}/{expected}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Verification reminder so users always check against the same Front-facing-you grip */}
          <div className="flex items-start gap-2 text-xs bg-[#EFF6FF] border border-[#BFDBFE] text-[#1E3A8A] rounded-lg px-3 py-2.5 leading-snug">
            <Hand className="w-4 h-4 text-[#1D4ED8] shrink-0 mt-0.5" />
            <p>
              <span className="font-semibold">How to verify:</span> Hold your cube with the{' '}
              <span className="font-semibold">Front face facing you</span> (same top edge up), then turn or tilt from Front to check each card below.
            </p>
          </div>

          {/* 6 face cards — empty dashed cells until captured */}
          <div className="grid grid-cols-3 gap-3">
            {sequence.map((s) => {
              const isSelected = activeFace === s.face;
              const faceStickers = draftFaces[s.face];
              const isFaceFilled = faceStickers.every((c) => c !== null);
              const isCaptured = capturedFaces.has(s.face);
              const verifyHint =
                s.face === 'F'
                  ? 'Facing you'
                  : s.face === 'R'
                  ? 'Right of Front'
                  : s.face === 'L'
                  ? 'Left of Front'
                  : s.face === 'B'
                  ? 'Opposite Front'
                  : s.face === 'U'
                  ? 'Front at bottom'
                  : 'Front at top';
              return (
                <div
                  key={s.face}
                  onClick={() => {
                    setActiveFace(s.face);
                    setCaptureNotice(null);
                  }}
                  className={`p-2.5 rounded-lg border cursor-pointer transition-colors ${
                    isSelected
                      ? 'border-[#1D4ED8] bg-[#1D4ED8]/[0.03]'
                      : isFaceFilled
                      ? 'border-[#16A34A]/40 bg-white'
                      : 'border-[#E2E5EB] hover:border-[#CBD5E1] bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold text-[#111318] truncate">
                      {s.stepNumber}. {s.shortName}
                    </span>
                    {isFaceFilled && (
                      <Check className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                    )}
                  </div>
                  <div
                    className={`grid gap-1 p-1 rounded ${
                      isCaptured || faceStickers.some((c) => c !== null)
                        ? 'bg-[#181B22]'
                        : 'bg-[#F5F6F8] border border-dashed border-[#CBD5E1]'
                    } ${size === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}
                  >
                    {faceStickers.map((col, idx) => {
                      const isEmpty = col === null;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            paintDraftSticker(s.face, idx);
                          }}
                          className={`aspect-square rounded-[3px] transition-transform hover:scale-105 cursor-pointer flex items-center justify-center font-mono text-[8px] font-bold ${
                            isEmpty
                              ? 'bg-white border border-dashed border-[#CBD5E1] text-[#94A3B8]'
                              : ''
                          }`}
                          style={
                            isEmpty
                              ? undefined
                              : {
                                  backgroundColor: COLOR_META[col].hex,
                                  color: COLOR_META[col].textHex,
                                  boxShadow: `inset 0 0 0 1px ${col === 'W' ? '#CBD5E1' : 'rgba(0,0,0,0.1)'}`,
                                }
                          }
                          aria-label={
                            isEmpty
                              ? `${s.face} sticker ${idx + 1} empty`
                              : `${s.face} sticker ${idx + 1} ${COLOR_META[col].name}`
                          }
                        >
                          {isEmpty ? '' : COLOR_META[col].label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-1.5 text-[10px] font-medium text-[#5B6270] text-center truncate">
                    {verifyHint}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Status / validation notice */}
          {!allFilled ? (
            <div className="p-3 rounded-lg text-xs border bg-[#F5F6F8] border-[#E2E5EB] text-[#3C424E]">
              <p className="font-medium tabular-nums">
                {filledFaceCount} of 6 faces captured.
              </p>
              <p className="text-[#5B6270] mt-0.5 leading-relaxed">
                Capture the remaining {6 - filledFaceCount} face{6 - filledFaceCount === 1 ? '' : 's'} to verify parity and unlock Apply &amp; Solve.
              </p>
            </div>
          ) : validation?.valid ? (
            <div className="p-3 rounded-lg text-xs border bg-[#16A34A]/[0.06] border-[#16A34A]/25 text-[#14532D]">
              <p className="font-medium">
                Valid {size}×{size} cube state — click <span className="font-semibold">Apply &amp; Solve</span> below.
              </p>
            </div>
          ) : (
            <div className="p-3 rounded-lg text-xs border bg-amber-50 border-amber-200 text-amber-900 space-y-2">
              {scanFix && (
                <div className="p-2.5 rounded-md bg-white border border-[#1D4ED8]/30 space-y-2">
                  <p className="font-semibold text-[#111318]">
                    Quick fix found: {scanFix.label}
                  </p>
                  <p className="text-[#3C424E] leading-relaxed">
                    {scanFix.reason}
                  </p>
                  <button
                    type="button"
                    onClick={applySuggestedFix}
                    className="w-full px-3 py-1.5 text-xs font-semibold bg-[#1D4ED8] hover:bg-[#1E40AF] text-white rounded-md transition-colors cursor-pointer"
                  >
                    {scanFix.label}
                  </button>
                </div>
              )}
              <div className="space-y-1">
                <p className="font-semibold">
                  Why Apply &amp; Solve is locked — fix these stickers first:
                </p>
                <ul className="list-disc pl-4 space-y-0.5 text-amber-800 leading-relaxed">
                  {validation?.errors.slice(0, 4).map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
                <p className="text-[11px] text-amber-900/80 pt-1">
                  Pick the correct color in <span className="font-semibold">Fix brush</span> above and click any misread sticker, or click <span className="font-semibold">Full Net</span> to inspect all 6 sides enlarged.
                </p>
              </div>
            </div>
          )}

          {solveError && (
            <div className="p-3 rounded-lg text-xs border bg-red-50 border-red-200 text-red-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{solveError}</span>
            </div>
          )}

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={!validation?.valid || !completeState || isApplying}
              onClick={() => {
                triggerApplyAndSolve();
              }}
              className="flex-1 px-4 py-2.5 text-sm font-medium bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#CBD5E1] disabled:text-[#475569] disabled:cursor-not-allowed text-white rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isApplying ? 'Solving…' : 'Apply & Solve'}
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onOpenNetEditor(completeState ?? undefined)}
              className="px-4 py-2.5 text-sm font-medium bg-white border border-[#E2E5EB] hover:bg-[#F5F6F8] text-[#111318] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Full Net
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
