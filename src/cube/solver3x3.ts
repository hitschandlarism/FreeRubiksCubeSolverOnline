import {
  applyMoves,
  cloneState,
  coordToFaceIndex,
  getCornerStickers,
  getEdgeStickers,
  isCornerSolved,
  isEdgeSolved,
  isSolved,
  rotateAlgorithmY,
  simplifyMoves,
  stateKey,
  tokenizeMoves,
} from './engine';
import {
  AlternativeAlgorithm,
  CubeState,
  FaceId,
  SolutionPlan,
  SolutionStep,
  StickerColor,
} from './types';

const COLOR_WORD_MAP: Record<StickerColor, string> = {
  W: 'White',
  Y: 'Yellow',
  G: 'Green',
  B: 'Blue',
  R: 'Red',
  O: 'Orange',
};

function remapCubeColors(state: CubeState, map: Record<StickerColor, StickerColor>): CubeState {
  return {
    size: state.size,
    faces: {
      U: state.faces.U.map((c) => map[c] ?? c),
      D: state.faces.D.map((c) => map[c] ?? c),
      F: state.faces.F.map((c) => map[c] ?? c),
      B: state.faces.B.map((c) => map[c] ?? c),
      R: state.faces.R.map((c) => map[c] ?? c),
      L: state.faces.L.map((c) => map[c] ?? c),
    },
  };
}

function remapColorWords(text: string, fromCanonical: Record<StickerColor, StickerColor>): string {
  const dict: Record<string, string> = {
    White: COLOR_WORD_MAP[fromCanonical.W],
    Yellow: COLOR_WORD_MAP[fromCanonical.Y],
    Green: COLOR_WORD_MAP[fromCanonical.G],
    Blue: COLOR_WORD_MAP[fromCanonical.B],
    Red: COLOR_WORD_MAP[fromCanonical.R],
    Orange: COLOR_WORD_MAP[fromCanonical.O],
  };
  return text.replace(/\b(White|Yellow|Green|Blue|Red|Orange)\b/g, (m) => dict[m] ?? m);
}

interface StepInput {
  layerIndex: number;
  layerName: string;
  title: string;
  moves: string[];
  why: string;
  tip?: string;
  alternatives?: AlternativeAlgorithm[];
  focusFace?: FaceId;
}

const ALL_3X3_MOVES = [
  'R', "R'", 'R2',
  'L', "L'", 'L2',
  'U', "U'", 'U2',
  'D', "D'", 'D2',
  'F', "F'", 'F2',
  'B', "B'", 'B2',
];

function buildLayersSummary(steps: SolutionStep[]) {
  const map = new Map<number, { index: number; name: string; moveCount: number; stepCount: number }>();
  for (const s of steps) {
    const cur = map.get(s.layerIndex) ?? {
      index: s.layerIndex,
      name: s.layerName,
      moveCount: 0,
      stepCount: 0,
    };
    cur.moveCount += s.moves.length;
    cur.stepCount += 1;
    map.set(s.layerIndex, cur);
  }
  return Array.from(map.values()).sort((a, b) => a.index - b.index);
}

/**
 * Compact BFS preserving already solved cross edges to solve the next White cross edge.
 * Depth up to 6 handles every single possible 3x3 cross edge insertion cleanly.
 */
function bfsPlaceCrossEdge(
  start: CubeState,
  solvedEdges: [FaceId, FaceId][],
  targetEdge: [FaceId, FaceId]
): string[] | null {
  const isGoal = (s: CubeState) =>
    solvedEdges.every((e) => isEdgeSolved(s, e)) && isEdgeSolved(s, targetEdge);

  if (isGoal(start)) return [];

  const queue: { state: CubeState; path: string[]; lastFace: string }[] = [
    { state: start, path: [], lastFace: '' },
  ];
  const visited = new Set<string>([stateKey(start)]);

  let head = 0;
  const maxNodes = 45000;
  while (head < queue.length && head < maxNodes) {
    const { state, path, lastFace } = queue[head++];
    if (path.length >= 6) continue;

    for (const m of ALL_3X3_MOVES) {
      const f = m[0];
      if (f === lastFace) continue;
      const next = applyMoves(state, [m]);
      const nextPath = [...path, m];
      if (isGoal(next)) return nextPath;
      const k = stateKey(next);
      if (!visited.has(k)) {
        visited.add(k);
        queue.push({ state: next, path: nextPath, lastFace: f });
      }
    }
  }
  return null;
}

/**
 * Direct intuitive solver for a single First Layer White corner (preserving cross + solved corners).
 */
function solveSingleFirstLayerCorner(
  state: CubeState,
  slot: [FaceId, FaceId, FaceId],
  targetColors: [StickerColor, StickerColor, StickerColor],
  shift: number
): string[] | null {
  if (isCornerSolved(state, slot)) return [];

  const keyTarget = targetColors.slice().sort().join('');
  const findCornerSlot = (s: CubeState): [FaceId, FaceId, FaceId] | null => {
    const slots: [FaceId, FaceId, FaceId][] = [
      ['U', 'F', 'R'],
      ['U', 'R', 'B'],
      ['U', 'B', 'L'],
      ['U', 'L', 'F'],
      ['D', 'R', 'F'],
      ['D', 'B', 'R'],
      ['D', 'L', 'B'],
      ['D', 'F', 'L'],
    ];
    for (const sl of slots) {
      const k = getCornerStickers(s, sl).sort().join('');
      if (k === keyTarget) return sl;
    }
    return null;
  };

  const moves: string[] = [];
  let sim = cloneState(state);

  const applySeq = (seq: string) => {
    const t = tokenizeMoves(seq);
    moves.push(...t);
    sim = applyMoves(sim, t);
  };

  let loc = findCornerSlot(sim);
  if (!loc) return null;

  // If corner is in D layer (wrong slot or twisted), pop it up to U layer using its own right-hand trigger
  if (loc.includes('D')) {
    const dShiftMap: Record<string, number> = {
      DFR: 0,
      BDR: 1,
      BDL: 2,
      DFL: 3,
    };
    const popShift = dShiftMap[loc.slice().sort().join('')] ?? 0;
    applySeq(rotateAlgorithmY("R U R' U'", popShift));
    loc = findCornerSlot(sim);
  }

  // Rotate U until corner is directly above target slot (UFR rotated by shift)
  const targetUSlot = ((): [FaceId, FaceId, FaceId] => {
    if (shift === 0) return ['U', 'F', 'R'];
    if (shift === 1) return ['U', 'R', 'B'];
    if (shift === 2) return ['U', 'B', 'L'];
    return ['U', 'L', 'F'];
  })();

  for (let i = 0; i < 4; i++) {
    loc = findCornerSlot(sim);
    if (loc && loc.slice().sort().join('') === targetUSlot.slice().sort().join('')) {
      break;
    }
    applySeq('U');
  }

  // Now repeat Sexy Move R U R' U' (rotated by shift) until solved (1, 3, or 5 times!)
  const trigger = rotateAlgorithmY("R U R' U'", shift);
  for (let i = 0; i < 6; i++) {
    if (isCornerSolved(sim, slot)) break;
    applySeq(trigger);
  }

  return isCornerSolved(sim, slot) ? simplifyMoves(moves) : null;
}

const MIDDLE_EDGES: {
  slot: [FaceId, FaceId]; // [F/B face, R/L face]
  frontFace: FaceId; // face at shift
  shift: number;
  label: string;
}[] = [
  { slot: ['F', 'R'], frontFace: 'F', shift: 0, label: 'Green–Orange' },
  { slot: ['R', 'B'], frontFace: 'R', shift: 1, label: 'Orange–Blue' },
  { slot: ['B', 'L'], frontFace: 'B', shift: 2, label: 'Blue–Red' },
  { slot: ['L', 'F'], frontFace: 'L', shift: 3, label: 'Red–Green' },
];

//Wait: check coordinate helper for ['R', 'B'] and ['L', 'F']:
// getEdgeStickers checks slot.includes('R') / 'L' / 'F' / 'B', so any order works!
function solveMiddleEdge(
  state: CubeState,
  target: typeof MIDDLE_EDGES[number]
): { moves: string[]; method: 'right' | 'left' | 'pop-and-insert' } | null {
  const centers: Record<FaceId, StickerColor> = {
    U: state.faces.U[4],
    D: state.faces.D[4],
    F: state.faces.F[4],
    B: state.faces.B[4],
    R: state.faces.R[4],
    L: state.faces.L[4],
  };

  if (isEdgeSolved(state, target.slot)) return null;

  const targetColors = target.slot.map((f) => centers[f]);
  const targetKey = targetColors.slice().sort().join('');
  const allEdgeSlots: [FaceId, FaceId][] = [
    ['U', 'F'], ['U', 'R'], ['U', 'B'], ['U', 'L'],
    ['F', 'R'], ['R', 'B'], ['B', 'L'], ['L', 'F'],
  ];

  const findEdge = (s: CubeState): [FaceId, FaceId] | null => {
    for (const sl of allEdgeSlots) {
      if (getEdgeStickers(s, sl).slice().sort().join('') === targetKey) {
        return sl;
      }
    }
    return null;
  };

  let sim = cloneState(state);
  const moves: string[] = [];
  let method: 'right' | 'left' | 'pop-and-insert' = 'right';

  const applySeq = (seq: string) => {
    const t = tokenizeMoves(seq);
    moves.push(...t);
    sim = applyMoves(sim, t);
  };

  let loc = findEdge(sim);
  if (!loc) return null;

  // If stuck in a middle slot, pop it out to the top layer with right insertion
  if (!loc.includes('U')) {
    method = 'pop-and-insert';
    const slotKey = loc.slice().sort().join('');
    const popShift =
      slotKey === 'FR' ? 0 : slotKey === 'BR' ? 1 : slotKey === 'BL' ? 2 : 3;
    applySeq(rotateAlgorithmY("U R U' R' U' F' U F", popShift));
    loc = findEdge(sim);
  }

  // Bring the edge to the top slot directly matching its SIDE color to its center
  const sideColor = ((): StickerColor => {
    const s = getEdgeStickers(sim, loc!);
    return s[1]; // loc[0] is 'U', loc[1] is side face
  })();

  const sideFaces: FaceId[] = ['F', 'R', 'B', 'L'];
  const matchingFace = sideFaces.find((f) => centers[f] === sideColor)!;
  const matchingShift = sideFaces.indexOf(matchingFace);
  const currentShift = sideFaces.indexOf(loc![1]);
  const uNeeded = ((matchingShift - currentShift) % 4 + 4) % 4;
  // Wait: CW U moves F -> L (index -1), so to move currentShift -> matchingShift:
  const cwU = ((currentShift - matchingShift) % 4 + 4) % 4;
  if (cwU === 1) applySeq('U');
  else if (cwU === 2) applySeq('U2');
  else if (cwU === 3) applySeq("U'");
  void uNeeded;

  // Now check the TOP sticker color (on U face above matchingFace)
  const topColor = getEdgeStickers(sim, ['U', matchingFace])[0];
  const rightFace = sideFaces[(matchingShift + 1) % 4];
  const leftFace = sideFaces[(matchingShift + 3) % 4];

  if (topColor === centers[rightFace]) {
    if (method !== 'pop-and-insert') method = 'right';
    applySeq(rotateAlgorithmY("U R U' R' U' F' U F", matchingShift));
  } else if (topColor === centers[leftFace]) {
    if (method !== 'pop-and-insert') method = 'left';
    applySeq(rotateAlgorithmY("U' L' U L U F U' F'", matchingShift));
  } else {
    return null;
  }

  return isEdgeSolved(sim, target.slot) ? { moves: simplifyMoves(moves), method } : null;
}

function getYellowCrossShape(state: CubeState): 'cross' | 'line' | 'L' | 'dot' {
  const y = state.faces.U[4]; // 'Y'
  const u1 = state.faces.U[1] === y; // back
  const u3 = state.faces.U[3] === y; // left
  const u5 = state.faces.U[5] === y; // right
  const u7 = state.faces.U[7] === y; // front
  const count = [u1, u3, u5, u7].filter(Boolean).length;
  if (count === 4) return 'cross';
  if (count === 0) return 'dot';
  if ((u1 && u7) || (u3 && u5)) return 'line';
  return 'L';
}

function countAlignedTopEdges(state: CubeState): { count: number; matchingFaces: FaceId[] } {
  const faces: FaceId[] = ['F', 'R', 'B', 'L'];
  const matchingFaces = faces.filter((f) => state.faces[f][1] === state.faces[f][4]);
  return { count: matchingFaces.length, matchingFaces };
}

function isCornerInRightPosition(state: CubeState, slot: [FaceId, FaceId, FaceId]): boolean {
  const centers: Record<FaceId, StickerColor> = {
    U: state.faces.U[4],
    D: state.faces.D[4],
    F: state.faces.F[4],
    B: state.faces.B[4],
    R: state.faces.R[4],
    L: state.faces.L[4],
  };
  const actual = getCornerStickers(state, slot).slice().sort().join('');
  const expected = slot.map((f) => centers[f]).sort().join('');
  return actual === expected;
}

function getYellowUSticker(state: CubeState, face: FaceId, x: number, y: number, z: number): StickerColor {
  return state.faces[face][coordToFaceIndex(3, face, x, y, z)];
}

export function solve3x3(inputState: CubeState): SolutionPlan {
  if (inputState.size !== 3) {
    throw new Error('solve3x3 requires a 3x3 cube state');
  }

  // Support any starting orientation (any side facing front, any color on top)
  const uC = inputState.faces.U[4];
  const dC = inputState.faces.D[4];
  const fC = inputState.faces.F[4];
  const bC = inputState.faces.B[4];
  const rC = inputState.faces.R[4];
  const lC = inputState.faces.L[4];
  const isCanonical =
    uC === 'Y' && dC === 'W' && fC === 'G' && bC === 'B' && rC === 'O' && lC === 'R';
  const hasDistinctCenters = new Set([uC, dC, fC, bC, rC, lC]).size === 6;

  if (!isCanonical && hasDistinctCenters) {
    const toCanonical = {
      [uC]: 'Y',
      [dC]: 'W',
      [fC]: 'G',
      [bC]: 'B',
      [rC]: 'O',
      [lC]: 'R',
    } as Record<StickerColor, StickerColor>;
    const fromCanonical: Record<StickerColor, StickerColor> = {
      Y: uC,
      W: dC,
      G: fC,
      B: bC,
      O: rC,
      R: lC,
    };
    const canonicalPlan = solve3x3(remapCubeColors(inputState, toCanonical));
    const remappedSteps = canonicalPlan.steps.map((st) => ({
      ...st,
      layerName: remapColorWords(st.layerName, fromCanonical),
      title: remapColorWords(st.title, fromCanonical),
      why: remapColorWords(st.why, fromCanonical),
      tip: st.tip ? remapColorWords(st.tip, fromCanonical) : undefined,
      stateBefore: remapCubeColors(st.stateBefore, fromCanonical),
      stateAfter: remapCubeColors(st.stateAfter, fromCanonical),
    }));
    return {
      ...canonicalPlan,
      steps: remappedSteps,
      layersSummary: buildLayersSummary(remappedSteps),
    };
  }

  let state = cloneState(inputState);
  const steps: SolutionStep[] = [];
  let stepCounter = 1;

  const pushStep = (input: StepInput) => {
    const cleaned = simplifyMoves(input.moves);
    if (cleaned.length === 0) return;
    const stateBefore = cloneState(state);
    state = applyMoves(state, cleaned);
    const stateAfter = cloneState(state);
    steps.push({
      id: `3x3-step-${stepCounter++}`,
      layerIndex: input.layerIndex,
      layerName: input.layerName,
      title: input.title,
      algorithm: cleaned.join(' '),
      moves: cleaned,
      why: input.why,
      tip: input.tip,
      alternatives: input.alternatives ?? [],
      stateBefore,
      stateAfter,
      focusFace: input.focusFace,
    });
  };

  if (isSolved(state)) {
    return {
      size: 3,
      alreadySolved: true,
      steps: [],
      allMoves: [],
      totalMoves: 0,
      layersSummary: [],
    };
  }

  // ========================================================================
  // LAYER 1: White Cross (D layer)
  // ========================================================================
  const crossEdges: { slot: [FaceId, FaceId]; label: string; focus: FaceId }[] = [
    { slot: ['D', 'F'], label: 'White–Green', focus: 'F' },
    { slot: ['D', 'R'], label: 'White–Orange', focus: 'R' },
    { slot: ['D', 'B'], label: 'White–Blue', focus: 'B' },
    { slot: ['D', 'L'], label: 'White–Red', focus: 'L' },
  ];

  const solvedCross: [FaceId, FaceId][] = [];
  for (let i = 0; i < crossEdges.length; i++) {
    const target = crossEdges[i];
    if (isEdgeSolved(state, target.slot)) {
      solvedCross.push(target.slot);
      continue;
    }
    const moves = bfsPlaceCrossEdge(state, solvedCross, target.slot);
    if (moves && moves.length > 0) {
      pushStep({
        layerIndex: 1,
        layerName: 'White Cross',
        title: `Solve ${target.label} cross edge`,
        moves,
        why:
          i === 0
            ? `Brings the ${target.label} edge to the bottom layer so its White sticker faces down and its side sticker matches the ${target.focus} center.`
            : `Places the ${target.label} edge cleanly into the White cross while preserving the ${solvedCross.length} cross edge${solvedCross.length > 1 ? 's' : ''} already aligned.`,
        tip: 'Solving the White cross directly on the bottom (D) lets you transition straight into F2L without flipping the cube.',
        alternatives: [
          {
            name: 'Daisy Method',
            notation: 'F2 / R2 / B2 / L2',
            note: 'Place all 4 White edges around the Yellow center first, match each side color to its center, then double-turn it down.',
          },
        ],
        focusFace: target.focus,
      });
    }
    solvedCross.push(target.slot);
  }

  // ========================================================================
  // LAYER 2: First Layer Corners (Complete White Face)
  // ========================================================================
  const firstCorners: {
    slot: [FaceId, FaceId, FaceId];
    colors: [StickerColor, StickerColor, StickerColor];
    shift: number;
    label: string;
    focus: FaceId;
  }[] = [
    { slot: ['D', 'F', 'R'], colors: ['W', 'G', 'O'], shift: 0, label: 'White–Green–Orange', focus: 'R' },
    { slot: ['D', 'R', 'B'], colors: ['W', 'O', 'B'], shift: 1, label: 'White–Orange–Blue', focus: 'B' },
    { slot: ['D', 'B', 'L'], colors: ['W', 'B', 'R'], shift: 2, label: 'White–Blue–Red', focus: 'L' },
    { slot: ['D', 'L', 'F'], colors: ['W', 'R', 'G'], shift: 3, label: 'White–Red–Green', focus: 'F' },
  ];

  for (const c of firstCorners) {
    if (isCornerSolved(state, c.slot)) continue;
    const moves = solveSingleFirstLayerCorner(state, c.slot, c.colors, c.shift);
    if (moves && moves.length > 0) {
      pushStep({
        layerIndex: 2,
        layerName: 'First Layer Corners',
        title: `Insert ${c.label} corner`,
        moves,
        why: `Positions the ${c.label} corner directly above its slot and repeats the 4-move right-hand trigger (Sexy Move) until White faces down and both side colors match.`,
        tip: 'The trigger is completely self-contained — it never disturbs your White cross or previously solved corners.',
        alternatives: [
          {
            name: 'Direct Right-Facing Insert',
            notation: rotateAlgorithmY("R U R'", c.shift),
            note: '3-move shortcut when White faces the Right side.',
          },
          {
            name: 'Direct Front-Facing Insert',
            notation: rotateAlgorithmY("F' U' F", c.shift),
            note: '3-move shortcut when White faces the Front side.',
          },
        ],
        focusFace: c.focus,
      });
    }
  }

  // ========================================================================
  // LAYER 3: Second Layer Edges (Middle Layer)
  // ========================================================================
  for (let pass = 0; pass < 2; pass++) {
    for (const edge of MIDDLE_EDGES) {
      if (isEdgeSolved(state, edge.slot)) continue;
      const result = solveMiddleEdge(state, edge);
      if (result && result.moves.length > 0) {
        const isRight = result.method === 'right';
        pushStep({
          layerIndex: 3,
          layerName: 'Second Layer Edges',
          title:
            result.method === 'pop-and-insert'
              ? `Re-insert ${edge.label} middle edge`
              : `Insert ${edge.label} edge (${isRight ? 'Right' : 'Left'})`,
          moves: result.moves,
          why:
            result.method === 'pop-and-insert'
              ? `The ${edge.label} edge was trapped in the wrong middle slot (or flipped). Running the insertion algorithm pops it up to the Yellow layer so we can drop it in correctly.`
              : isRight
              ? `Moves the matched ${edge.label} edge to the Right middle slot: push away from target (U), take out the corner (R U′ R′), and re-insert corner+edge as a pair (U′ F′ U F).`
              : `Moves the matched ${edge.label} edge to the Left middle slot: push away (U′), take out the corner (L′ U L), and re-insert the pair (U F U′ F′).`,
          tip: 'Notice the pair logic: every middle-layer algorithm simply pairs the edge with the White corner below it and inserts both together.',
          alternatives: isRight
            ? [
                {
                  name: 'Left-Mirror Alternative (after y)',
                  notation: "U' L' U L U F U' F'",
                  note: 'Same pairing concept mirrored to the left hand.',
                },
                {
                  name: 'Keyhole Shortcut',
                  notation: "d' L' U L d",
                  note: 'Speedcubing trick when another corner slot is still open.',
                },
              ]
            : [
                {
                  name: 'Right-Mirror Alternative (after y′)',
                  notation: "U R U' R' U' F' U F",
                  note: 'Use your dominant right hand by rotating the cube once.',
                },
              ],
          focusFace: edge.frontFace,
        });
      }
    }
  }

  // ========================================================================
  // LAYER 4: Yellow Cross (OLL Edges)
  // ========================================================================
  let crossGuard = 0;
  while (getYellowCrossShape(state) !== 'cross' && crossGuard < 4) {
    crossGuard++;
    const shape = getYellowCrossShape(state);
    if (shape === 'dot') {
      pushStep({
        layerIndex: 4,
        layerName: 'Yellow Cross',
        title: 'Dot → L-Shape (Yellow Cross)',
        moves: tokenizeMoves("F R U R' U' F'"),
        why: 'Zero Yellow edge stickers are facing up. Running F (Sexy Move) F′ flips the front and right edges upward, creating an L-shape you can solve next.',
        tip: 'Hold the cube from any angle for the Dot case.',
        alternatives: [
          {
            name: 'Direct Dot to Cross',
            notation: "F R U R' U' F' U2 F R U R' U' R U R' U' F'",
            note: 'Chains the Dot and L-shape cases seamlessly without pausing.',
          },
        ],
        focusFace: 'U',
      });
    } else if (shape === 'L') {
      const y = state.faces.U[4];
      // Align L-shape so Yellow edges are at Back (U1) and Left (U3)
      let adj = '';
      for (const cand of ['', 'U', "U'", 'U2']) {
        const t = cand ? applyMoves(state, [cand]) : state;
        if (t.faces.U[1] === y && t.faces.U[3] === y) {
          adj = cand;
          break;
        }
      }
      const moves = adj
        ? [adj, ...tokenizeMoves("F R U R' U' F'")]
        : tokenizeMoves("F R U R' U' F'");
      pushStep({
        layerIndex: 4,
        layerName: 'Yellow Cross',
        title: 'L-Shape → Line (Yellow Cross)',
        moves,
        why: 'Holds the two Yellow edge stickers at Back and Left (like a 9 o′clock hand) and runs F (R U R′ U′) F′ to flip the remaining edges into a horizontal Line.',
        tip: 'Shortcut tip: speedcubers run a double Sexy Move F (R U R′ U′)2 F′ to jump straight from L-shape to full cross!',
        alternatives: [
          {
            name: 'Direct L → Cross (Skip Line)',
            notation: "F R U R' U' R U R' U' F'",
            note: 'Two Sexy Moves inside F...F′ finishes the cross immediately.',
          },
        ],
        focusFace: 'U',
      });
    } else if (shape === 'line') {
      const y = state.faces.U[4];
      // Align Line horizontally (U3 Left & U5 Right)
      const needsU = !(state.faces.U[3] === y && state.faces.U[5] === y);
      const moves = needsU
        ? ['U', ...tokenizeMoves("F R U R' U' F'")]
        : tokenizeMoves("F R U R' U' F'");
      pushStep({
        layerIndex: 4,
        layerName: 'Yellow Cross',
        title: 'Line → Full Yellow Cross',
        moves,
        why: 'Always hold the Yellow line horizontally (left-to-right, never front-to-back). One F (R U R′ U′) F′ flips both front and back edges Yellow-side up.',
        tip: 'Memorize F R U R′ U′ F′ — it is the single most useful algorithm in all of cubing.',
        alternatives: [
          {
            name: 'Inverse Line Cross',
            notation: "F U R U' R' F'",
            note: 'Works on the L-shape directly in 6 moves when oriented at Front-Right.',
          },
        ],
        focusFace: 'U',
      });
    }
  }

  // ========================================================================
  // LAYER 5: Align Yellow Cross (Permute Top Edges)
  // ========================================================================
  const findBestUForEdges = (s: CubeState): { u: string; info: ReturnType<typeof countAlignedTopEdges> } => {
    const cands = ['', 'U', "U'", 'U2'];
    let best = { u: '', info: countAlignedTopEdges(s) };
    for (const u of cands) {
      const t = u ? applyMoves(s, [u]) : s;
      const info = countAlignedTopEdges(t);
      if (info.count > best.info.count) best = { u, info };
    }
    return best;
  };

  let edgeGuard = 0;
  while (edgeGuard < 6) {
    edgeGuard++;
    const best = findBestUForEdges(state);
    if (best.info.count === 4) {
      if (best.u) {
        pushStep({
          layerIndex: 5,
          layerName: 'Align Yellow Cross',
          title: `Align top edges (${best.u})`,
          moves: [best.u],
          why: 'All 4 cross edges are already in the correct cyclic order — just turn the top layer to line each edge up with its matching side center.',
          focusFace: 'U',
        });
      }
      break;
    }

    const faces = best.info.matchingFaces;
    const isAdjacent =
      best.info.count === 2 &&
      !(
        (faces.includes('F') && faces.includes('B')) ||
        (faces.includes('R') && faces.includes('L'))
      );

    if (isAdjacent) {
      // Base Sune+U (R U R' U R U2 R' U) preserves Back (B) and Right (R) while swapping Front and Left.
      // Y_FACE_CYCLE = ['F', 'R', 'B', 'L'] -> shift maps B->..., R->...
      let rotShift = 0;
      const has = (f: FaceId) => faces.includes(f);
      if (has('B') && has('R')) rotShift = 0;
      else if (has('L') && has('B')) rotShift = 1;
      else if (has('F') && has('L')) rotShift = 2;
      else if (has('R') && has('F')) rotShift = 3;

      const suneMoves = tokenizeMoves(rotateAlgorithmY("R U R' U R U2 R' U", rotShift));
      const allMoves = best.u ? [best.u, ...suneMoves] : suneMoves;
      pushStep({
        layerIndex: 5,
        layerName: 'Align Yellow Cross',
        title: 'Cycle Yellow Cross Edges (Sune)',
        moves: allMoves,
        why: 'Two adjacent edges match their centers. Holding those two at Back and Right lets Sune + U (R U R′ U R U2 R′ U) swap the remaining two edges so all four match simultaneously.',
        tip: 'Sune preserves the entire Yellow cross and White two layers while cycling only the Front, Left, and Right cross edges.',
        alternatives: [
          {
            name: 'Anti-Sune Mirror',
            notation: "R U2 R' U' R U' R'",
            note: 'Cycles the same three edges in the opposite direction.',
          },
          {
            name: 'U-Perm (CFOP)',
            notation: "R U' R U R U R U' R' U' R2",
            note: 'Speedcubing algorithm that cycles 3 edges without changing corner orientation.',
          },
        ],
        focusFace: 'U',
      });
    } else {
      // Opposite pair matched -> run Sune from any angle to convert to adjacent case
      const suneMoves = tokenizeMoves("R U R' U R U2 R'");
      const allMoves = best.u ? [best.u, ...suneMoves] : suneMoves;
      pushStep({
        layerIndex: 5,
        layerName: 'Align Yellow Cross',
        title: 'Opposite Edges → Adjacent (Sune)',
        moves: allMoves,
        why: 'Two opposite edges match their centers. Running Sune once shifts them into an adjacent matching pair so the next Sune finishes all four edges.',
        alternatives: [
          {
            name: 'Anti-Sune',
            notation: "R U2 R' U' R U' R'",
            note: 'Reaches an adjacent pair equally fast.',
          },
        ],
        focusFace: 'U',
      });
    }
  }

  // ========================================================================
  // LAYER 6: Position Yellow Corners (Niklas)
  // ========================================================================
  const topCornerSlots: { slot: [FaceId, FaceId, FaceId]; shift: number }[] = [
    { slot: ['U', 'F', 'R'], shift: 0 },
    { slot: ['U', 'R', 'B'], shift: 1 },
    { slot: ['U', 'B', 'L'], shift: 2 },
    { slot: ['U', 'L', 'F'], shift: 3 },
  ];

  let cornerPosGuard = 0;
  while (cornerPosGuard < 4) {
    cornerPosGuard++;
    const correct = topCornerSlots.filter((c) => isCornerInRightPosition(state, c.slot));
    if (correct.length === 4) break;

    const anchorShift = correct.length > 0 ? correct[0].shift : 0;
    const niklas = tokenizeMoves(rotateAlgorithmY("U R U' L' U R' U' L", anchorShift));

    pushStep({
      layerIndex: 6,
      layerName: 'Position Yellow Corners',
      title:
        correct.length === 0
          ? 'Find First Correct Corner (Niklas)'
          : 'Cycle Remaining 3 Corners (Niklas)',
      moves: niklas,
      why:
        correct.length === 0
          ? 'No corner sits in its home spot yet. Niklas (U R U′ L′ U R′ U′ L) cycles three corners while leaving the fourth untouched, creating at least one correctly positioned corner.'
          : 'Keeps the correctly placed corner anchored at Front-Right and cycles the other three corners around the top face until every corner matches its three neighboring centers.',
      tip: 'Colors do not need to be twisted the right way yet — just make sure each corner contains the 3 colors of its surrounding faces.',
      alternatives: [
        {
          name: 'Inverse Niklas (Opposite Cycle)',
          notation: rotateAlgorithmY("U' L' U R U' L U R'", anchorShift),
          note: 'Cycles the same three corners counter-clockwise — saves a repetition when needed.',
        },
        {
          name: 'A-Perm (Speedcubing)',
          notation: "R' F R' B2 R F' R' B2 R2",
          note: 'CFOP corner 3-cycle that preserves Yellow orientation.',
        },
      ],
      focusFace: 'U',
    });
  }

  // ========================================================================
  // LAYER 7: Orient Yellow Corners (Final Twist with R' D' R D)
  // Guaranteed invariant: total twist = 0 mod 3, so total R'D'RD count is multiple of 6,
  // preserving the lower 2 layers automatically!
  // ========================================================================
  const twistedCount = [
    getYellowUSticker(state, 'U', 2, 2, 2),
    getYellowUSticker(state, 'U', 2, 2, 0),
    getYellowUSticker(state, 'U', 0, 2, 0),
    getYellowUSticker(state, 'U', 0, 2, 2),
  ].filter((c) => c !== 'Y').length;

  if (twistedCount > 0) {
    let twistsPerformed = 0;
    const uTurnCount = 4;

    for (let i = 0; i < uTurnCount; i++) {
      // Check UFR corner (x=2, y=2, z=2)
      const uSticker = state.faces.U[8];
      const fSticker = state.faces.F[2];
      const rSticker = state.faces.R[0];

      if (uSticker !== 'Y') {
        const reps = rSticker === 'Y' ? 2 : 4;
        const seq: string[] = [];
        for (let r = 0; r < reps; r++) {
          seq.push("R'", "D'", 'R', 'D');
        }
        twistsPerformed += reps;
        pushStep({
          layerIndex: 7,
          layerName: 'Orient Yellow Corners',
          title: `Twist Corner Upright (${reps}× R′ D′ R D)`,
          moves: seq,
          why:
            rSticker === 'Y'
              ? 'Yellow faces the Right side on the front-right corner, so 2 repetitions of R′ D′ R D twist it upright with Yellow on top. The bottom layers look temporarily scrambled — keep going and they snap back automatically!'
              : 'Yellow faces the Front side on the front-right corner, so 4 repetitions of R′ D′ R D twist it upright with Yellow on top. Stay anchored on the same front face until all corners are done.',
          tip: 'Critical rule: NEVER rotate the whole cube during this step. Always turn ONLY the U layer to bring the next twisted corner to Front-Right, and always finish the final D move.',
          alternatives: [
            {
              name: 'Double Sune (Preserves Bottom)',
              notation: "R U R' U R U2 R' L' U' L U' L' U2 L",
              note: 'Twists two adjacent corners without ever disturbing the bottom two layers.',
            },
          ],
          focusFace: 'R',
        });
      }

      // If any other top corner is still untwisted, turn U to bring next corner to UFR
      const remaining = [state.faces.U[0], state.faces.U[2], state.faces.U[6], state.faces.U[8]].some(
        (c) => c !== 'Y'
      );
      if (remaining && i < 3) {
        pushStep({
          layerIndex: 7,
          layerName: 'Orient Yellow Corners',
          title: 'Bring Next Corner to Front-Right (U)',
          moves: ['U'],
          why: 'Rotates ONLY the top layer to bring the next unsolved Yellow corner into the Front-Right working slot without disturbing your orientation.',
          focusFace: 'U',
        });
      } else {
        break;
      }
      void fSticker;
    }
    void twistsPerformed;
  }

  // Final AUF alignment
  if (!isSolved(state)) {
    for (const auf of ['U', "U'", 'U2']) {
      if (isSolved(applyMoves(state, [auf]))) {
        pushStep({
          layerIndex: 7,
          layerName: 'Orient Yellow Corners',
          title: `Final Top Alignment (${auf})`,
          moves: [auf],
          why: 'Turns the completed Yellow layer to align every side color with its matching center — cube solved!',
          focusFace: 'U',
        });
        break;
      }
    }
  }

  const allMoves = steps.flatMap((s) => s.moves);

  return {
    size: 3,
    alreadySolved: steps.length === 0,
    steps,
    allMoves,
    totalMoves: allMoves.length,
    layersSummary: buildLayersSummary(steps),
  };
}
