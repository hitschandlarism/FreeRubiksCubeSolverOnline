import {
  COLOR_ORDER,
  CubeSize,
  CubeState,
  FACE_DEFAULT_COLOR,
  FACE_ORDER,
  FaceId,
  MoveInfo,
  StickerColor,
  ValidationResult,
} from './types';

type Vec3 = [number, number, number];

/**
 * Right-handed coordinate system:
 * +X = Right (R), -X = Left (L)
 * +Y = Up (U),    -Y = Down (D)
 * +Z = Front (F), -Z = Back (B)
 */
const FACE_NORMAL: Record<FaceId, Vec3> = {
  U: [0, 1, 0],
  D: [0, -1, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
  R: [1, 0, 0],
  L: [-1, 0, 0],
};

function normalToFace(n: Vec3): FaceId {
  const [x, y, z] = n;
  if (y === 1) return 'U';
  if (y === -1) return 'D';
  if (z === 1) return 'F';
  if (z === -1) return 'B';
  if (x === 1) return 'R';
  return 'L';
}

/**
 * Maps a 2D face sticker index (row-major left->right, top->bottom as viewed straight-on
 * in the standard unfolded cross net) to its 3D cubie coordinate (x, y, z) in [0..N-1].
 */
export function faceIndexToCoord(
  size: CubeSize,
  face: FaceId,
  idx: number
): Vec3 {
  const m = size - 1;
  const row = Math.floor(idx / size);
  const col = idx % size;
  switch (face) {
    case 'U':
      return [col, m, row];
    case 'D':
      return [col, 0, m - row];
    case 'F':
      return [col, m - row, m];
    case 'B':
      return [m - col, m - row, 0];
    case 'R':
      return [m, m - row, m - col];
    case 'L':
      return [0, m - row, col];
  }
}

export function coordToFaceIndex(
  size: CubeSize,
  face: FaceId,
  x: number,
  y: number,
  z: number
): number {
  const m = size - 1;
  let row = 0;
  let col = 0;
  switch (face) {
    case 'U':
      row = z;
      col = x;
      break;
    case 'D':
      row = m - z;
      col = x;
      break;
    case 'F':
      row = m - y;
      col = x;
      break;
    case 'B':
      row = m - y;
      col = m - x;
      break;
    case 'R':
      row = m - y;
      col = m - z;
      break;
    case 'L':
      row = m - y;
      col = z;
      break;
  }
  return row * size + col;
}

/**
 * Rotates a vector around a face normal by -90 degrees (clockwise when looking straight at that face).
 */
function rotateVecCW(v: Vec3, face: FaceId): Vec3 {
  const [x, y, z] = v;
  switch (face) {
    case 'U':
      return [-z, y, x]; // -90 around +Y
    case 'D':
      return [z, y, -x]; // +90 around +Y
    case 'R':
      return [x, z, -y]; // -90 around +X
    case 'L':
      return [x, -z, y]; // +90 around +X
    case 'F':
      return [y, -x, z]; // -90 around +Z
    case 'B':
      return [-y, x, z]; // +90 around +Z
  }
}

function rotateCoordCW(
  pos: Vec3,
  face: FaceId,
  size: CubeSize
): Vec3 {
  const half = (size - 1) / 2;
  const centered: Vec3 = [pos[0] - half, pos[1] - half, pos[2] - half];
  const rotated = rotateVecCW(centered, face);
  return [
    Math.round(rotated[0] + half),
    Math.round(rotated[1] + half),
    Math.round(rotated[2] + half),
  ];
}

function isInLayer(pos: Vec3, face: FaceId, size: CubeSize): boolean {
  const m = size - 1;
  switch (face) {
    case 'U':
      return pos[1] === m;
    case 'D':
      return pos[1] === 0;
    case 'F':
      return pos[2] === m;
    case 'B':
      return pos[2] === 0;
    case 'R':
      return pos[0] === m;
    case 'L':
      return pos[0] === 0;
  }
}

export function createSolvedState(size: CubeSize): CubeState {
  const count = size * size;
  const faces = {} as Record<FaceId, StickerColor[]>;
  for (const f of FACE_ORDER) {
    faces[f] = Array<StickerColor>(count).fill(FACE_DEFAULT_COLOR[f]);
  }
  return { size, faces };
}

export function cloneState(state: CubeState): CubeState {
  const faces = {} as Record<FaceId, StickerColor[]>;
  for (const f of FACE_ORDER) {
    faces[f] = state.faces[f].slice();
  }
  return { size: state.size, faces };
}

export function stateKey(state: CubeState): string {
  return FACE_ORDER.map((f) => state.faces[f].join('')).join('');
}

export function isSolved(state: CubeState): boolean {
  for (const f of FACE_ORDER) {
    const arr = state.faces[f];
    const first = arr[0];
    for (let i = 1; i < arr.length; i++) {
      if (arr[i] !== first) return false;
    }
    // For standard orientation check, allow solved cube regardless of whole-cube rotation?
    // For layer solvers we want centers matched too on 3x3; on 2x2 uniform faces = solved.
  }
  if (state.size === 3) {
    for (const f of FACE_ORDER) {
      if (state.faces[f][4] !== FACE_DEFAULT_COLOR[f]) return false;
    }
  }
  return true;
}

export function isSolvedAnyOrientation(state: CubeState): boolean {
  for (const f of FACE_ORDER) {
    const arr = state.faces[f];
    const first = arr[0];
    for (let i = 1; i < arr.length; i++) {
      if (arr[i] !== first) return false;
    }
  }
  return true;
}

/**
 * Precomputed facelet permutation cache for ultra-fast move execution inside solvers.
 * For each (size, face), map[newIndex] = oldIndex in flattened 6*N*N array.
 */
type PermEntry = { srcFace: FaceId; srcIdx: number; dstFace: FaceId; dstIdx: number };
const permCache = new Map<string, PermEntry[]>();

function getFacePerm(size: CubeSize, face: FaceId): PermEntry[] {
  const key = `${size}:${face}`;
  const cached = permCache.get(key);
  if (cached) return cached;

  const entries: PermEntry[] = [];
  for (const srcFace of FACE_ORDER) {
    const n = FACE_NORMAL[srcFace];
    for (let srcIdx = 0; srcIdx < size * size; srcIdx++) {
      const pos = faceIndexToCoord(size, srcFace, srcIdx);
      if (isInLayer(pos, face, size)) {
        const newPos = rotateCoordCW(pos, face, size);
        const newNormal = rotateVecCW(n, face);
        const dstFace = normalToFace(newNormal);
        const dstIdx = coordToFaceIndex(size, dstFace, newPos[0], newPos[1], newPos[2]);
        entries.push({ srcFace, srcIdx, dstFace, dstIdx });
      }
    }
  }
  permCache.set(key, entries);
  return entries;
}

export function parseMove(raw: string): MoveInfo {
  const s = raw.trim();
  if (!s) throw new Error('Empty move token');
  const face = s[0].toUpperCase() as FaceId;
  if (!FACE_ORDER.includes(face)) {
    throw new Error(`Unsupported move: ${raw}`);
  }
  const mod = s.slice(1);
  if (mod === '') return { move: face, face, turns: 1 };
  if (mod === '2') return { move: `${face}2`, face, turns: 2 };
  if (mod === "'" || mod === '’' || mod === '3') return { move: `${face}'`, face, turns: 3 };
  throw new Error(`Unsupported move modifier: ${raw}`);
}

export function tokenizeMoves(notation: string): string[] {
  return notation
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((m) => parseMove(m).move);
}

export function invertMove(move: string): string {
  const info = parseMove(move);
  if (info.turns === 1) return `${info.face}'`;
  if (info.turns === 3) return info.face;
  return `${info.face}2`;
}

export function invertAlgorithm(notation: string): string {
  const moves = tokenizeMoves(notation);
  return moves.reverse().map(invertMove).join(' ');
}

export function formatMoveTurns(face: FaceId, turns: number): string {
  const t = ((turns % 4) + 4) % 4;
  if (t === 1) return face;
  if (t === 2) return `${face}2`;
  if (t === 3) return `${face}'`;
  return '';
}

/**
 * Cancels adjacent same-face moves (e.g. R R' -> nothing, U U -> U2, R R2 -> R').
 */
export function simplifyMoves(moves: string[]): string[] {
  const out: MoveInfo[] = [];
  for (const raw of moves) {
    if (!raw.trim()) continue;
    const info = parseMove(raw);
    const last = out[out.length - 1];
    if (last && last.face === info.face) {
      const sum = (last.turns + info.turns) % 4;
      if (sum === 0) {
        out.pop();
      } else {
        out[out.length - 1] = {
          face: info.face,
          turns: sum as 1 | 2 | 3,
          move: formatMoveTurns(info.face, sum),
        };
      }
    } else {
      out.push(info);
    }
  }
  return out.map((m) => m.move);
}

export function applySingleCW(state: CubeState, face: FaceId): CubeState {
  const next = cloneState(state);
  const perm = getFacePerm(state.size, face);
  for (const p of perm) {
    next.faces[p.dstFace][p.dstIdx] = state.faces[p.srcFace][p.srcIdx];
  }
  return next;
}

export function applyMove(state: CubeState, move: string): CubeState {
  const info = parseMove(move);
  let cur = state;
  for (let i = 0; i < info.turns; i++) {
    cur = applySingleCW(cur, info.face);
  }
  return cur;
}

export function applyMoves(state: CubeState, moves: string | string[]): CubeState {
  const list = typeof moves === 'string' ? tokenizeMoves(moves) : moves;
  let cur = state;
  for (const m of list) {
    cur = applyMove(cur, m);
  }
  return cur;
}

/**
 * Generates a clean WCA-style scramble avoiding consecutive same-face
 * and redundant opposite-face triples.
 */
export function generateScramble(size: CubeSize, length?: number): string[] {
  const targetLen = length ?? (size === 2 ? 11 : 20);
  const allowedFaces: FaceId[] =
    size === 2 ? ['U', 'R', 'F', 'L', 'D', 'B'] : ['U', 'D', 'F', 'B', 'R', 'L'];
  const mods = ['', "'", '2'];
  const opp: Record<FaceId, FaceId> = {
    U: 'D',
    D: 'U',
    F: 'B',
    B: 'F',
    R: 'L',
    L: 'R',
  };
  const result: string[] = [];
  let prev: FaceId | null = null;
  let prev2: FaceId | null = null;

  for (let i = 0; i < targetLen; i++) {
    const candidates = allowedFaces.filter((f) => {
      if (f === prev) return false;
      if (prev && prev2 && f === prev2 && opp[f] === prev) return false;
      return true;
    });
    const face = candidates[Math.floor(Math.random() * candidates.length)];
    const mod = mods[Math.floor(Math.random() * mods.length)];
    result.push(`${face}${mod}`);
    prev2 = prev;
    prev = face;
  }
  return result;
}

/**
 * Maps a rotation of a sequence around the Y axis (viewing cube from a different front face).
 * shift = number of clockwise y rotations (0 = Front is F, 1 = Front is R, 2 = Front is B, 3 = Front is L).
 */
const Y_FACE_CYCLE: FaceId[] = ['F', 'R', 'B', 'L'];
export function rotateAlgorithmY(notation: string, shift: number): string {
  const s = ((shift % 4) + 4) % 4;
  if (s === 0) return tokenizeMoves(notation).join(' ');
  const mapFace = (f: FaceId): FaceId => {
    const idx = Y_FACE_CYCLE.indexOf(f);
    if (idx === -1) return f;
    return Y_FACE_CYCLE[(idx + s) % 4];
  };
  return tokenizeMoves(notation)
    .map((m) => {
      const info = parseMove(m);
      return formatMoveTurns(mapFace(info.face), info.turns);
    })
    .join(' ');
}

/**
 * Returns the 3 sticker colors of a corner piece at a given corner slot in solved reference order.
 */
export function getCornerStickers(
  state: CubeState,
  slot: [FaceId, FaceId, FaceId]
): StickerColor[] {
  const m = state.size - 1;
  const cx = slot.includes('R') ? m : 0;
  const cy = slot.includes('U') ? m : 0;
  const cz = slot.includes('F') ? m : 0;
  return slot.map((f) => state.faces[f][coordToFaceIndex(state.size, f, cx, cy, cz)]);
}

/**
 * Returns the 2 sticker colors of a 3x3 edge piece at a given edge slot.
 */
export function getEdgeStickers(
  state: CubeState,
  slot: [FaceId, FaceId]
): StickerColor[] {
  const cx = slot.includes('R') ? 2 : slot.includes('L') ? 0 : 1;
  const cy = slot.includes('U') ? 2 : slot.includes('D') ? 0 : 1;
  const cz = slot.includes('F') ? 2 : slot.includes('B') ? 0 : 1;
  return slot.map((f) => state.faces[f][coordToFaceIndex(state.size, f, cx, cy, cz)]);
}

export const CORNER_SLOTS: [FaceId, FaceId, FaceId][] = [
  ['U', 'F', 'R'],
  ['U', 'R', 'B'],
  ['U', 'B', 'L'],
  ['U', 'L', 'F'],
  ['D', 'R', 'F'],
  ['D', 'B', 'R'],
  ['D', 'L', 'B'],
  ['D', 'F', 'L'],
];

export const EDGE_SLOTS: [FaceId, FaceId][] = [
  ['U', 'F'],
  ['U', 'R'],
  ['U', 'B'],
  ['U', 'L'],
  ['D', 'F'],
  ['D', 'R'],
  ['D', 'B'],
  ['D', 'L'],
  ['F', 'R'],
  ['F', 'L'],
  ['B', 'R'],
  ['B', 'L'],
];

function colorSetKey(colors: StickerColor[]): string {
  return colors.slice().sort().join('');
}

/**
 * Returns the solved face color for each face (center sticker on 3x3, default on 2x2).
 */
export function getCenterColors(state: CubeState): Record<FaceId, StickerColor> {
  if (state.size === 3) {
    return {
      U: state.faces.U[4],
      D: state.faces.D[4],
      F: state.faces.F[4],
      B: state.faces.B[4],
      R: state.faces.R[4],
      L: state.faces.L[4],
    };
  }
  return { ...FACE_DEFAULT_COLOR };
}

/**
 * Comprehensive physical solvability validator for both 2x2 and 3x3 cubes.
 * Checks: color counts, center uniqueness, valid pieces, corner twist parity,
 * edge flip parity, and permutation parity.
 */
export function validateCubeState(state: CubeState): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const expected = state.size * state.size;
  const colorCounts: Record<StickerColor, number> = {
    W: 0,
    Y: 0,
    G: 0,
    B: 0,
    R: 0,
    O: 0,
  };

  for (const f of FACE_ORDER) {
    for (const c of state.faces[f]) {
      colorCounts[c]++;
    }
  }

  for (const c of COLOR_ORDER) {
    if (colorCounts[c] !== expected) {
      errors.push(
        `Color ${c} appears ${colorCounts[c]} times (expected ${expected}).`
      );
    }
  }

  const centers = getCenterColors(state);
  if (state.size === 3) {
    const centerSet = new Set(Object.values(centers));
    if (centerSet.size !== 6) {
      errors.push('All 6 center stickers must be different colors.');
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, colorCounts };
  }

  // Validate corners (applies to both 2x2 and 3x3), including cyclic handedness/chirality
  const solvedCornerColors = CORNER_SLOTS.map((slot) => slot.map((f) => centers[f]));
  const solvedCornerMap = new Map<string, number>();
  const validCyclicSet = new Set<string>();
  solvedCornerColors.forEach((cols, i) => {
    solvedCornerMap.set(colorSetKey(cols), i);
    validCyclicSet.add(`${cols[0]}${cols[1]}${cols[2]}`);
    validCyclicSet.add(`${cols[1]}${cols[2]}${cols[0]}`);
    validCyclicSet.add(`${cols[2]}${cols[0]}${cols[1]}`);
  });

  const cornerPerm: number[] = [];
  let twistSum = 0;

  for (let i = 0; i < CORNER_SLOTS.length; i++) {
    const slot = CORNER_SLOTS[i];
    const stickers = getCornerStickers(state, slot);
    const id = solvedCornerMap.get(colorSetKey(stickers));
    if (id === undefined) {
      errors.push(
        `Invalid corner piece at ${slot.join('')} with colors ${stickers.join('')}.`
      );
      continue;
    }
    if (!validCyclicSet.has(stickers.join(''))) {
      errors.push(
        `Mirrored corner at ${slot.join('')} (${stickers.join('')}) — stickers are reversed relative to a real Rubik's cube.`
      );
      continue;
    }
    if (cornerPerm.includes(id)) {
      errors.push(`Duplicate corner piece detected (${stickers.join('')}).`);
      continue;
    }
    cornerPerm.push(id);

    // Orientation: where is the U/D sticker relative to the U/D face of the slot?
    const udPos = stickers.findIndex((c) => c === centers.U || c === centers.D);
    if (udPos === -1) {
      errors.push(`Corner at ${slot.join('')} is missing a Yellow or White sticker.`);
    } else {
      twistSum += udPos;
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, colorCounts };
  }

  if (twistSum % 3 !== 0) {
    errors.push(
      'Corner twist parity error: one corner appears physically twisted on the cube.'
    );
  }

  // Validate 3x3 edges + parity
  if (state.size === 3) {
    const solvedEdgeColors = EDGE_SLOTS.map((slot) => slot.map((f) => centers[f]));
    const solvedEdgeMap = new Map<string, number>();
    solvedEdgeColors.forEach((cols, i) => {
      solvedEdgeMap.set(colorSetKey(cols), i);
    });

    const edgePerm: number[] = [];
    let flipSum = 0;

    for (let i = 0; i < EDGE_SLOTS.length; i++) {
      const slot = EDGE_SLOTS[i];
      const stickers = getEdgeStickers(state, slot);
      const id = solvedEdgeMap.get(colorSetKey(stickers));
      if (id === undefined) {
        errors.push(
          `Invalid edge piece at ${slot.join('')} with colors ${stickers.join('')}.`
        );
        continue;
      }
      if (edgePerm.includes(id)) {
        errors.push(`Duplicate edge piece detected (${stickers.join('')}).`);
        continue;
      }
      edgePerm.push(id);

      // Standard EO check:
      // Good if U/D color is on U/D face, OR (for middle-only edges) F/B color is on F/B face
      const [s0, s1] = stickers;
      const isUDSlot = slot[0] === 'U' || slot[0] === 'D';
      const hasUD = s0 === centers.U || s0 === centers.D || s1 === centers.U || s1 === centers.D;
      let flipped = false;
      if (isUDSlot) {
        if (hasUD) {
          flipped = !(s0 === centers.U || s0 === centers.D);
        } else {
          flipped = !(s1 === centers.F || s1 === centers.B);
        }
      } else {
        // Middle slot (F/B first, R/L second)
        if (hasUD) {
          flipped = !(s1 === centers.U || s1 === centers.D);
        } else {
          flipped = !(s0 === centers.F || s0 === centers.B);
        }
      }
      if (flipped) flipSum++;
    }

    if (errors.length > 0) {
      return { valid: false, errors, warnings, colorCounts };
    }

    if (flipSum % 2 !== 0) {
      errors.push(
        'Edge flip parity error: one edge appears physically flipped.'
      );
    }

    // Permutation parity must match between corners and edges
    const countInversions = (arr: number[]) => {
      let inv = 0;
      for (let i = 0; i < arr.length; i++) {
        for (let j = i + 1; j < arr.length; j++) {
          if (arr[i] > arr[j]) inv++;
        }
      }
      return inv % 2;
    };

    if (countInversions(cornerPerm) !== countInversions(edgePerm)) {
      errors.push(
        'Permutation parity error: two pieces appear swapped. Re-check your scanned or painted stickers.'
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    colorCounts,
  };
}

/**
 * Checks whether a given cubie slot is in its solved color position.
 */
export function isCornerSolved(state: CubeState, slot: [FaceId, FaceId, FaceId]): boolean {
  const centers = getCenterColors(state);
  const actual = getCornerStickers(state, slot);
  return actual.every((c, idx) => c === centers[slot[idx]]);
}

export function isEdgeSolved(state: CubeState, slot: [FaceId, FaceId]): boolean {
  const centers = getCenterColors(state);
  const actual = getEdgeStickers(state, slot);
  return actual.every((c, idx) => c === centers[slot[idx]]);
}

export function getMoveDescription(move: string, state?: CubeState): string {
  const info = parseMove(move);
  const colorLabel: Record<StickerColor, string> = {
    W: 'White',
    Y: 'Yellow',
    G: 'Green',
    B: 'Blue',
    R: 'Red',
    O: 'Orange',
  };
  const baseFace: Record<FaceId, string> = {
    U: 'Top',
    D: 'Bottom',
    F: 'Front',
    B: 'Back',
    R: 'Right',
    L: 'Left',
  };
  let faceText = `${baseFace[info.face]} layer`;
  if (state?.size === 3) {
    faceText = `${baseFace[info.face]} (${colorLabel[state.faces[info.face][4]]})`;
  } else if (!state) {
    faceText = baseFace[info.face];
  }
  if (info.turns === 1) return `Turn ${faceText} 90° clockwise`;
  if (info.turns === 3) return `Turn ${faceText} 90° counter-clockwise`;
  return `Turn ${faceText} 180°`;
}

/**
 * Unmistakable physical turn cue assuming you keep Front facing you and Top facing up.
 */
export function getHandCue(move: string): string {
  const info = parseMove(move);
  const f = info.face;
  if (info.turns === 2) {
    if (f === 'R') return 'Your right side half-turn (180°)';
    if (f === 'L') return 'Your left side half-turn (180°)';
    if (f === 'U') return 'Top layer half-turn (180°)';
    if (f === 'D') return 'Bottom layer half-turn (180°)';
    if (f === 'F') return 'Front face half-turn (180°)';
    return 'Back face half-turn (180°)';
  }
  const cw = info.turns === 1;
  switch (f) {
    case 'R': return cw ? 'Your right side UP (away from you)' : 'Your right side DOWN (toward you)';
    case 'L': return cw ? 'Your left side DOWN (toward you)' : 'Your left side UP (away from you)';
    case 'U': return cw ? 'Top layer to your LEFT (your right → left)' : 'Top layer to your RIGHT (your left → right)';
    case 'D': return cw ? 'Bottom layer to your RIGHT (your left → right)' : 'Bottom layer to your LEFT (your right → left)';
    case 'F': return cw ? 'Front face to your RIGHT (top → your right)' : 'Front face to your LEFT (top → your left)';
    case 'B': return cw ? 'Back face to your LEFT (top → your left)' : 'Back face to your RIGHT (top → your right)';
  }
}

/**
 * Serializes cube state into a compact 24-char or 54-char string (U R F D L B order).
 */
export function exportStateString(state: CubeState): string {
  return FACE_ORDER.map((f) => state.faces[f].join('')).join('');
}

export function importStateString(str: string, size: CubeSize): CubeState | null {
  const clean = str.toUpperCase().replace(/[^WYGBRO]/g, '');
  const expected = 6 * size * size;
  if (clean.length !== expected) return null;
  const faces = {} as Record<FaceId, StickerColor[]>;
  let offset = 0;
  for (const f of FACE_ORDER) {
    faces[f] = clean.slice(offset, offset + size * size).split('') as StickerColor[];
    offset += size * size;
  }
  return { size, faces };
}

/**
 * Calculates how many stickers currently match their solved face colors (excluding 3x3 centers if desired).
 */
export function getProgressPercent(state: CubeState): number {
  const centers = getCenterColors(state);
  let total = 0;
  let matching = 0;
  for (const f of FACE_ORDER) {
    for (const c of state.faces[f]) {
      total++;
      if (c === centers[f]) matching++;
    }
  }
  return Math.round((matching / total) * 100);
}

/**
 * Summarizes solved layers for the progress indicator.
 */
export function getLayerStatus(state: CubeState): { name: string; done: boolean }[] {
  const centers = getCenterColors(state);
  if (state.size === 2) {
    const firstLayerDone =
      state.faces.D.every((c) => c === centers.D) &&
      state.faces.F[2] === centers.F &&
      state.faces.F[3] === centers.F &&
      state.faces.R[2] === centers.R &&
      state.faces.R[3] === centers.R &&
      state.faces.B[2] === centers.B &&
      state.faces.B[3] === centers.B &&
      state.faces.L[2] === centers.L &&
      state.faces.L[3] === centers.L;
    const ollDone = state.faces.U.every((c) => c === centers.U);
    const solved = isSolvedAnyOrientation(state);
    return [
      { name: 'First Layer (White)', done: firstLayerDone },
      { name: 'Yellow Face (OLL)', done: ollDone },
      { name: 'Last Layer (PBL)', done: solved },
    ];
  }

  const whiteCrossDone =
    state.faces.D[1] === centers.D &&
    state.faces.D[3] === centers.D &&
    state.faces.D[5] === centers.D &&
    state.faces.D[7] === centers.D &&
    state.faces.F[7] === centers.F &&
    state.faces.R[7] === centers.R &&
    state.faces.B[7] === centers.B &&
    state.faces.L[7] === centers.L;

  const firstLayerDone =
    whiteCrossDone &&
    state.faces.D.every((c) => c === centers.D) &&
    state.faces.F.slice(6, 9).every((c) => c === centers.F) &&
    state.faces.R.slice(6, 9).every((c) => c === centers.R) &&
    state.faces.B.slice(6, 9).every((c) => c === centers.B) &&
    state.faces.L.slice(6, 9).every((c) => c === centers.L);

  const secondLayerDone =
    firstLayerDone &&
    state.faces.F.slice(3, 6).every((c) => c === centers.F) &&
    state.faces.R.slice(3, 6).every((c) => c === centers.R) &&
    state.faces.B.slice(3, 6).every((c) => c === centers.B) &&
    state.faces.L.slice(3, 6).every((c) => c === centers.L);

  const yellowCrossDone =
    secondLayerDone &&
    state.faces.U[1] === centers.U &&
    state.faces.U[3] === centers.U &&
    state.faces.U[5] === centers.U &&
    state.faces.U[7] === centers.U;

  const solved = isSolvedAnyOrientation(state);
  const colorName: Record<StickerColor, string> = {
    W: 'White',
    Y: 'Yellow',
    G: 'Green',
    B: 'Blue',
    R: 'Red',
    O: 'Orange',
  };
  const dName = colorName[centers.D];
  const uName = colorName[centers.U];

  return [
    { name: `${dName} Cross`, done: whiteCrossDone },
    { name: 'First Layer', done: firstLayerDone },
    { name: 'Second Layer', done: secondLayerDone },
    { name: `${uName} Cross`, done: yellowCrossDone },
    { name: `${uName} Layer`, done: solved },
  ];
}

export interface ScanFixSuggestion {
  label: string;
  reason: string;
  fixedState: CubeState;
}

function rotateFaceGridCW(face: StickerColor[], size: CubeSize, turns: number): StickerColor[] {
  let cur = face.slice();
  const n = ((turns % 4) + 4) % 4;
  for (let t = 0; t < n; t++) {
    const next = new Array<StickerColor>(cur.length);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        next[c * size + (size - 1 - r)] = cur[r * size + c];
      }
    }
    cur = next;
  }
  return cur;
}

function flipFaceGridH(face: StickerColor[], size: CubeSize): StickerColor[] {
  const next = new Array<StickerColor>(face.length);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      next[r * size + c] = face[r * size + (size - 1 - c)];
    }
  }
  return next;
}

/**
 * Checks common camera-scanning orientation mix-ups (swapped Left/Right faces,
 * horizontally mirrored faces, or rotated Top/Bottom captures) and returns the
 * simplest fix that produces a 100% valid, solvable physical cube state.
 */
export function suggestScanFix(state: CubeState): ScanFixSuggestion | null {
  const size = state.size;
  const f = state.faces;

  const candidates: { label: string; reason: string; faces: Record<FaceId, StickerColor[]> }[] = [
    {
      label: 'Swap Left & Right faces',
      reason: 'All stickers match a real cube when Right (step 2) and Left (step 4) are swapped.',
      faces: { ...f, R: f.L.slice(), L: f.R.slice() },
    },
    {
      label: 'Flip all faces left ↔ right',
      reason: 'All 6 faces appear horizontally mirrored (like a selfie preview).',
      faces: {
        F: flipFaceGridH(f.F, size),
        R: flipFaceGridH(f.R, size),
        B: flipFaceGridH(f.B, size),
        L: flipFaceGridH(f.L, size),
        U: flipFaceGridH(f.U, size),
        D: flipFaceGridH(f.D, size),
      },
    },
    {
      label: 'Swap L & R + flip all faces',
      reason: 'Faces appear mirrored and Left/Right were captured in opposite slots.',
      faces: {
        F: flipFaceGridH(f.F, size),
        R: flipFaceGridH(f.L, size),
        B: flipFaceGridH(f.B, size),
        L: flipFaceGridH(f.R, size),
        U: flipFaceGridH(f.U, size),
        D: flipFaceGridH(f.D, size),
      },
    },
  ];

  // Single U/D face rotations
  for (const turns of [1, 2, 3]) {
    const deg = turns * 90;
    candidates.push({
      label: `Rotate Top face ${deg}°`,
      reason: `Top (U) looks rotated ${deg}° clockwise from the expected tilt.`,
      faces: { ...f, U: rotateFaceGridCW(f.U, size, turns) },
    });
    candidates.push({
      label: `Rotate Bottom face ${deg}°`,
      reason: `Bottom (D) looks rotated ${deg}° clockwise from the expected tilt.`,
      faces: { ...f, D: rotateFaceGridCW(f.D, size, turns) },
    });
  }

  // Swapped L/R combined with a rotated Top or Bottom
  for (const turns of [1, 2, 3]) {
    const deg = turns * 90;
    candidates.push({
      label: `Swap L & R + rotate Top ${deg}°`,
      reason: `Right and Left appear swapped and Top (U) is rotated ${deg}°.`,
      faces: { ...f, R: f.L.slice(), L: f.R.slice(), U: rotateFaceGridCW(f.U, size, turns) },
    });
    candidates.push({
      label: `Swap L & R + rotate Bottom ${deg}°`,
      reason: `Right and Left appear swapped and Bottom (D) is rotated ${deg}°.`,
      faces: { ...f, R: f.L.slice(), L: f.R.slice(), D: rotateFaceGridCW(f.D, size, turns) },
    });
  }

  for (const cand of candidates) {
    const candidateState: CubeState = { size, faces: cand.faces };
    if (validateCubeState(candidateState).valid) {
      return {
        label: cand.label,
        reason: cand.reason,
        fixedState: candidateState,
      };
    }
  }

  return null;
}

