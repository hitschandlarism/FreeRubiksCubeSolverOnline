export type CubeSize = 2 | 3;

export type FaceId = 'U' | 'D' | 'F' | 'B' | 'R' | 'L';

/**
 * Standard Western (BOY) solving orientation:
 * U = Yellow (Top)
 * D = White (Bottom)
 * F = Green (Front)
 * B = Blue (Back)
 * R = Orange (Right)
 * L = Red (Left)
 */
export type StickerColor = 'Y' | 'W' | 'G' | 'B' | 'R' | 'O';

export type CubeState = {
  size: CubeSize;
  faces: Record<FaceId, StickerColor[]>;
};

export interface MoveInfo {
  move: string; // e.g. "R", "U'", "F2"
  face: FaceId;
  turns: 1 | 2 | 3; // 1 = CW 90, 2 = 180, 3 = CCW 90
}

export interface AlternativeAlgorithm {
  name: string;
  notation: string;
  note: string;
}

export interface SolutionStep {
  id: string;
  layerIndex: number; // 1-based layer number
  layerName: string; // e.g. "White Cross"
  title: string; // e.g. "Insert White–Green Edge"
  algorithm: string; // exact notation sequence (e.g. "U R U' R' U' F' U F")
  moves: string[]; // tokenized moves applied in this step
  why: string; // clear human explanation of why to apply it
  tip?: string; // optional recognition or finger-trick hint
  alternatives: AlternativeAlgorithm[];
  stateBefore: CubeState;
  stateAfter: CubeState;
  focusFace?: FaceId;
}

export interface SolutionPlan {
  size: CubeSize;
  alreadySolved: boolean;
  steps: SolutionStep[];
  allMoves: string[];
  totalMoves: number;
  layersSummary: { index: number; name: string; moveCount: number; stepCount: number }[];
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  colorCounts: Record<StickerColor, number>;
}

export interface AlgorithmEntry {
  id: string;
  cubeSize: CubeSize;
  category: string;
  name: string;
  notation: string;
  moveCount: number;
  why: string;
  recognition: string;
  alternatives: AlternativeAlgorithm[];
  /** Moves applied to a solved cube to generate this exact case for practice */
  setupMoves: string;
  /** Compact 3x3 or 2x2 top-face sticker highlight pattern for SVG preview */
  topMask: number[];
  /** Optional side markers [frontLeft, frontMid, frontRight, rightLeft, rightMid, rightRight, backLeft, backMid, backRight, leftLeft, leftMid, leftRight] */
  sideHighlights?: string;
}

export const FACE_ORDER: FaceId[] = ['U', 'R', 'F', 'D', 'L', 'B'];

export const COLOR_ORDER: StickerColor[] = ['W', 'Y', 'G', 'B', 'R', 'O'];

export const FACE_DEFAULT_COLOR: Record<FaceId, StickerColor> = {
  U: 'Y',
  D: 'W',
  F: 'G',
  B: 'B',
  R: 'O',
  L: 'R',
};

export const COLOR_META: Record<
  StickerColor,
  { name: string; hex: string; borderHex: string; textHex: string; label: string }
> = {
  Y: {
    name: 'Yellow',
    hex: '#FACC15',
    borderHex: '#CA8A04',
    textHex: '#422006',
    label: 'Y',
  },
  W: {
    name: 'White',
    hex: '#F8FAFC',
    borderHex: '#CBD5E1',
    textHex: '#334155',
    label: 'W',
  },
  G: {
    name: 'Green',
    hex: '#16A34A',
    borderHex: '#15803D',
    textHex: '#FFFFFF',
    label: 'G',
  },
  B: {
    name: 'Blue',
    hex: '#2563EB',
    borderHex: '#1D4ED8',
    textHex: '#FFFFFF',
    label: 'B',
  },
  R: {
    name: 'Red',
    hex: '#DC2626',
    borderHex: '#B91C1C',
    textHex: '#FFFFFF',
    label: 'R',
  },
  O: {
    name: 'Orange',
    hex: '#EA580C',
    borderHex: '#C2410C',
    textHex: '#FFFFFF',
    label: 'O',
  },
};

export const FACE_META: Record<
  FaceId,
  { label: string; shortLabel: string; color: StickerColor; hint: string }
> = {
  U: { label: 'Up (Yellow)', shortLabel: 'U', color: 'Y', hint: 'Top face — hold Yellow up' },
  F: { label: 'Front (Green)', shortLabel: 'F', color: 'G', hint: 'Facing you — Yellow on top' },
  R: { label: 'Right (Orange)', shortLabel: 'R', color: 'O', hint: 'Right side — Yellow on top' },
  B: { label: 'Back (Blue)', shortLabel: 'B', color: 'B', hint: 'Back side — Yellow on top' },
  L: { label: 'Left (Red)', shortLabel: 'L', color: 'R', hint: 'Left side — Yellow on top' },
  D: { label: 'Down (White)', shortLabel: 'D', color: 'W', hint: 'Bottom face — Green facing top of net' },
};

export const MOVE_DESCRIPTIONS: Record<FaceId, string> = {
  U: 'Top (Yellow) layer',
  D: 'Bottom (White) layer',
  F: 'Front (Green) layer',
  B: 'Back (Blue) layer',
  R: 'Right (Orange) layer',
  L: 'Left (Red) layer',
};
