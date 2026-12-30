import {
  applyMoves,
  cloneState,
  createSolvedState,
  getCornerStickers,
  invertAlgorithm,
  isCornerSolved,
  isSolved,
  isSolvedAnyOrientation,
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
} from './types';

interface StepBuilderInput {
  layerIndex: number;
  layerName: string;
  title: string;
  moves: string[];
  why: string;
  tip?: string;
  alternatives?: AlternativeAlgorithm[];
  focusFace?: FaceId;
}

const ALL_2X2_MOVES = ['R', "R'", 'R2', 'U', "U'", 'U2', 'F', "F'", 'F2', 'L', "L'", 'L2', 'D', "D'", 'D2', 'B', "B'", 'B2'];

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
 * Shortest BFS to place target D-layer corners while preserving already solved D-layer corners.
 */
function bfsPlaceCorner2x2(
  start: CubeState,
  solvedSlots: [FaceId, FaceId, FaceId][],
  targetSlot: [FaceId, FaceId, FaceId]
): string[] | null {
  const isGoal = (s: CubeState) =>
    solvedSlots.every((sl) => isCornerSolved(s, sl)) && isCornerSolved(s, targetSlot);

  if (isGoal(start)) return [];

  // Keep allowed moves friendly (favor R, U, F, L, B, D)
  const queue: { state: CubeState; path: string[]; lastFace: string }[] = [
    { state: start, path: [], lastFace: '' },
  ];
  const visited = new Set<string>([stateKey(start)]);

  let head = 0;
  const maxNodes = 1600;
  while (head < queue.length && head < maxNodes) {
    const { state, path, lastFace } = queue[head++];
    if (path.length >= 4) continue;

    for (const m of ALL_2X2_MOVES) {
      const face = m[0];
      if (face === lastFace) continue;
      const next = applyMoves(state, [m]);
      const nextPath = [...path, m];
      if (isGoal(next)) return nextPath;
      if (queue.length >= maxNodes) continue;
      const k = stateKey(next);
      if (!visited.has(k)) {
        visited.add(k);
        queue.push({ state: next, path: nextPath, lastFace: face });
      }
    }
  }
  return null;
}

interface OLLPattern2x2 {
  name: string;
  notation: string;
  why: string;
  tip: string;
  alternatives: AlternativeAlgorithm[];
  mask: string; // computed automatically from inverse applied to solved cube
}

function getUYellowMask(state: CubeState): string {
  // Encode which of the 4 U stickers + 8 upper side stickers are Yellow ('Y')
  const u = state.faces.U.map((c) => (c === 'Y' ? '1' : '0')).join('');
  const f = state.faces.F.slice(0, 2).map((c) => (c === 'Y' ? '1' : '0')).join('');
  const r = state.faces.R.slice(0, 2).map((c) => (c === 'Y' ? '1' : '0')).join('');
  const b = state.faces.B.slice(0, 2).map((c) => (c === 'Y' ? '1' : '0')).join('');
  const l = state.faces.L.slice(0, 2).map((c) => (c === 'Y' ? '1' : '0')).join('');
  return `${u}|${f}${r}${b}${l}`;
}

function createOLLPatterns2x2(): OLLPattern2x2[] {
  const defs: Omit<OLLPattern2x2, 'mask'>[] = [
    {
      name: 'Sune',
      notation: "R U R' U R U2 R'",
      why: 'Twists three corners clockwise while keeping the front-left Yellow sticker anchored in place.',
      tip: 'Hold the single Yellow sticker on top at the front-left (UFL) with a Yellow sticker facing you on the front-right.',
      alternatives: [
        {
          name: 'Left-Hand Anti-Sune',
          notation: "L' U2 L U L' U L",
          note: 'Mirrored version if your left hand is faster.',
        },
        {
          name: 'Back Sune',
          notation: "R' U2 R U R' U R",
          note: 'Useful after a U2 adjustment to avoid regripping.',
        },
      ],
    },
    {
      name: 'Anti-Sune',
      notation: "R U2 R' U' R U' R'",
      why: 'The exact inverse of Sune — twists three Yellow corners counter-clockwise to finish orientation in one trigger.',
      tip: 'Put the single Yellow corner at back-right (UBR) and Yellow facing you at front-right.',
      alternatives: [
        {
          name: 'Left-Hand Sune',
          notation: "L' U' L U' L' U2 L",
          note: 'Comfortable mirror for left-dominant cubers.',
        },
        {
          name: 'U2 + Back Anti-Sune',
          notation: "U2 R' U' R U' R' U2 R",
          note: 'Starts with an index push into a fast wrist flick.',
        },
      ],
    },
    {
      name: 'H Case',
      notation: 'R2 U2 R U2 R2',
      why: 'No Yellow stickers on top, paired headlights on Front and Back. Two half-turns pair both sides and flip all four corners at once.',
      tip: 'Place the paired Yellow stickers facing Front and Back (not Left and Right).',
      alternatives: [
        {
          name: 'Triple Sexy Move',
          notation: "F R U R' U' R U R' U' R U R' U' F'",
          note: 'Longer but intuitive if you already know the Sexy Move.',
        },
      ],
    },
    {
      name: 'Pi Case',
      notation: "F R U R' U' R U R' U' F'",
      why: 'Wraps two back-to-back Sexy Moves inside an F setup to flip four corners simultaneously with zero bottom-layer disruption.',
      tip: 'Hold the two Yellow headlights facing Left, and the two split Yellow stickers pointing Front and Back.',
      alternatives: [
        {
          name: 'Speedcubing Pi (CLL/EG)',
          notation: "R U2 R2 U' R2 U' R2 U2 R",
          note: 'MU-friendly fast algorithm used by sub-2 2×2 solvers.',
        },
      ],
    },
    {
      name: 'Headlights (U Case)',
      notation: "F R U R' U' F'",
      why: 'The shortest OLL trigger: opens the front face, runs one Sexy Move to swap two corners orientation, and closes the front face.',
      tip: 'Hold the two Yellow stickers facing you (Front headlights) and the solved Yellow bar at Back.',
      alternatives: [
        {
          name: 'Alternative U-Case',
          notation: "R2 D R' U2 R D' R' U2 R'",
          note: 'Preserves corner permutation better for 3×3 transition.',
        },
      ],
    },
    {
      name: 'T-Shape',
      notation: "R U R' U' R' F R F'",
      why: 'Pairs the Sexy Move with a Sledgehammer (R′ F R F′) to twist the two front corners upward cleanly.',
      tip: 'Keep the two Yellow top stickers on the Right side, with one Yellow sticker facing Front and one facing Back on the left.',
      alternatives: [
        {
          name: 'Reverse Trigger',
          notation: "F R' F' R U R U' R'",
          note: 'Runs the Sledgehammer first, then the Sexy Move.',
        },
      ],
    },
    {
      name: 'Bowtie (L Case)',
      notation: "F R' F' R U R U' R'",
      why: 'Diagonal Yellow stickers on top. Reversing the T-Shape trigger flips the opposite pair of corners upright in 8 moves.',
      tip: 'Hold one Yellow sticker at back-right (UBR) and the other at front-left (UFL), with Yellow facing you on the front-right.',
      alternatives: [
        {
          name: 'Alternate L-Case',
          notation: "F' R U R' U' R' F R",
          note: 'Starts with an F′ pinch for smooth right-hand flow.',
        },
      ],
    },
  ];

  const solved = createSolvedState(2);
  return defs.map((def) => {
    const setup = invertAlgorithm(def.notation);
    const caseState = applyMoves(solved, setup);
    return { ...def, mask: getUYellowMask(caseState) };
  });
}

const OLL_PATTERNS_2X2 = createOLLPatterns2x2();

function isTopLayerPermuted(state: CubeState): boolean {
  const sameSide = (f: FaceId) => state.faces[f][0] === state.faces[f][1];
  return sameSide('F') && sameSide('R') && sameSide('B') && sameSide('L');
}

function getAdjacentBarFace(state: CubeState): FaceId | null {
  const faces: FaceId[] = ['F', 'R', 'B', 'L'];
  for (const f of faces) {
    if (state.faces[f][0] === state.faces[f][1]) return f;
  }
  return null;
}

export function solve2x2(inputState: CubeState): SolutionPlan {
  if (inputState.size !== 2) {
    throw new Error('solve2x2 requires a 2x2 cube state');
  }

  let state = cloneState(inputState);
  const steps: SolutionStep[] = [];
  let stepCounter = 1;

  const pushStep = (input: StepBuilderInput) => {
    const cleaned = simplifyMoves(input.moves);
    if (cleaned.length === 0) return;
    const stateBefore = cloneState(state);
    state = applyMoves(state, cleaned);
    const stateAfter = cloneState(state);
    steps.push({
      id: `2x2-step-${stepCounter++}`,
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

  if (isSolved(state) || isSolvedAnyOrientation(state)) {
    return {
      size: 2,
      alreadySolved: true,
      steps: [],
      allMoves: [],
      totalMoves: 0,
      layersSummary: [],
    };
  }

  // Layer 1: Solve the 4 White (D-layer) corners into their canonical slots
  const bottomCorners: { slot: [FaceId, FaceId, FaceId]; label: string; focus: FaceId }[] = [
    { slot: ['D', 'F', 'L'], label: 'White–Green–Red', focus: 'F' },
    { slot: ['D', 'R', 'F'], label: 'White–Green–Orange', focus: 'R' },
    { slot: ['D', 'B', 'R'], label: 'White–Blue–Orange', focus: 'B' },
    { slot: ['D', 'L', 'B'], label: 'White–Blue–Red', focus: 'L' },
  ];

  const solvedBottom: [FaceId, FaceId, FaceId][] = [];
  for (let i = 0; i < bottomCorners.length; i++) {
    const target = bottomCorners[i];
    if (isCornerSolved(state, target.slot)) {
      solvedBottom.push(target.slot);
      continue;
    }

    let moves = bfsPlaceCorner2x2(state, solvedBottom, target.slot);
    if (!moves) {
      // Deterministic intuitive fallback (pop to U, rotate above slot, repeat R U R' U' / L' U' L U)
      const allSlots: [FaceId, FaceId, FaceId][] = [
        ['U', 'F', 'R'], ['U', 'R', 'B'], ['U', 'B', 'L'], ['U', 'L', 'F'],
        ['D', 'R', 'F'], ['D', 'B', 'R'], ['D', 'L', 'B'], ['D', 'F', 'L'],
      ];
      const targetColorsKey = getCornerStickers(createSolvedState(2), target.slot).sort().join('');
      const findSlot = (s: CubeState): [FaceId, FaceId, FaceId] | null =>
        allSlots.find((sl) => getCornerStickers(s, sl).sort().join('') === targetColorsKey) ?? null;
      const slotAbove: Record<string, [FaceId, FaceId, FaceId]> = {
        'DFL': ['U', 'L', 'F'],
        'DFR': ['U', 'F', 'R'],
        'DBR': ['U', 'R', 'B'],
        'DBL': ['U', 'B', 'L'],
      };
      const slotShift: Record<string, number> = {
        'DFL': 3,
        'DFR': 0,
        'DBR': 1,
        'DBL': 2,
      };
      const rotateY = (seq: string[], shift: number) => {
        const cycle: FaceId[] = ['F', 'R', 'B', 'L'];
        return seq.map((m) => {
          const f = m[0] as FaceId;
          const idx = cycle.indexOf(f);
          if (idx === -1) return m;
          return `${cycle[(idx + shift) % 4]}${m.slice(1)}`;
        });
      };
      const fallback: string[] = [];
      let sim = cloneState(state);
      let loc = findSlot(sim);
      if (loc && loc.includes('D')) {
        const k = loc.slice().sort().join('');
        const popKey = k === 'DFL' ? 'DFL' : k === 'DFR' ? 'DFR' : k === 'BDR' ? 'DBR' : 'DBL';
        const popSeq = rotateY(['R', 'U', "R'", "U'"], slotShift[popKey] ?? 0);
        fallback.push(...popSeq);
        sim = applyMoves(sim, popSeq);
        loc = findSlot(sim);
      }
      const normalizedTarget = target.slot.includes('F')
        ? (target.slot.includes('L') ? 'DFL' : 'DFR')
        : (target.slot.includes('R') ? 'DBR' : 'DBL');
      const wantedAbove = slotAbove[normalizedTarget].slice().sort().join('');
      for (let t = 0; t < 4; t++) {
        loc = findSlot(sim);
        if (!loc || loc.slice().sort().join('') === wantedAbove) break;
        fallback.push('U');
        sim = applyMoves(sim, ['U']);
      }
      const trig = rotateY(['R', 'U', "R'", "U'"], slotShift[normalizedTarget]);
      for (let r = 0; r < 6; r++) {
        if (isCornerSolved(sim, target.slot)) break;
        fallback.push(...trig);
        sim = applyMoves(sim, trig);
      }
      moves = isCornerSolved(sim, target.slot) ? simplifyMoves(fallback) : null;
    }

    if (moves && moves.length > 0) {
      const currentStickers = getCornerStickers(state, target.slot).join('');
      pushStep({
        layerIndex: 1,
        layerName: 'First Layer (White)',
        title: `Place ${target.label} corner`,
        moves,
        why:
          i === 0
            ? `Anchors your first White corner (${target.label}) in the bottom-left-front slot. All remaining corners will align relative to these side colors.`
            : `Inserts the ${target.label} corner into its solved bottom slot while preserving the ${solvedBottom.length} corner${solvedBottom.length > 1 ? 's' : ''} already solved.`,
        tip:
          currentStickers.includes('W')
            ? 'This corner was already on the bottom face but misplaced or twisted — pulling it out via U lets it drop in correctly.'
            : 'Bring the corner directly above its target slot, then insert using right-hand triggers (R U R′ U′).',
        alternatives: [
          {
            name: 'Sexy Move Loop',
            notation: "R U R' U'",
            note: 'Place the corner above its target slot and repeat R U R′ U′ (1, 3, or 5 times) until White faces down.',
          },
          {
            name: 'Left Trigger Insertion',
            notation: "L' U' L U",
            note: 'Mirrored insertion when holding the target slot at front-left.',
          },
        ],
        focusFace: target.focus,
      });
    }
    solvedBottom.push(target.slot);
  }

  // Layer 2: Orient Last Layer (Yellow OLL)
  const uAdjustments = ['', 'U', "U'", 'U2'];
  let ollMatched = false;

  if (!state.faces.U.every((c) => c === 'Y')) {
    for (const adj of uAdjustments) {
      const testState = adj ? applyMoves(state, [adj]) : state;
      const mask = getUYellowMask(testState);
      const pattern = OLL_PATTERNS_2X2.find((p) => p.mask === mask);
      if (pattern) {
        const algMoves = adj
          ? [adj, ...tokenizeMoves(pattern.notation)]
          : tokenizeMoves(pattern.notation);
        pushStep({
          layerIndex: 2,
          layerName: 'Yellow Face (OLL)',
          title: `Orient Yellow Face — ${pattern.name}`,
          moves: algMoves,
          why: pattern.why,
          tip: adj ? `First align top layer with ${adj}. ${pattern.tip}` : pattern.tip,
          alternatives: pattern.alternatives,
          focusFace: 'U',
        });
        ollMatched = true;
        break;
      }
    }

    // Fallback safety (should never trigger on valid 2x2): repeated Sune until all Yellow on top
    let safety = 0;
    while (!ollMatched && !state.faces.U.every((c) => c === 'Y') && safety < 6) {
      safety++;
      pushStep({
        layerIndex: 2,
        layerName: 'Yellow Face (OLL)',
        title: 'Orient Yellow Corners (Sune)',
        moves: tokenizeMoves("R U R' U R U2 R'"),
        why: 'When no direct 1-look pattern matches, applying Sune reduces the remaining corner twists into one of the 7 standard OLL cases.',
        tip: 'Check the top face after each Sune — usually 1 or 2 Sunes finish the entire Yellow face.',
        alternatives: [
          {
            name: 'Anti-Sune',
            notation: "R U2 R' U' R U' R'",
            note: 'Twists corners the opposite direction.',
          },
        ],
        focusFace: 'U',
      });
      for (const adj of uAdjustments) {
        const testState = adj ? applyMoves(state, [adj]) : state;
        const pattern = OLL_PATTERNS_2X2.find((p) => p.mask === getUYellowMask(testState));
        if (pattern) {
          pushStep({
            layerIndex: 2,
            layerName: 'Yellow Face (OLL)',
            title: `Finish Yellow Face — ${pattern.name}`,
            moves: adj
              ? [adj, ...tokenizeMoves(pattern.notation)]
              : tokenizeMoves(pattern.notation),
            why: pattern.why,
            tip: pattern.tip,
            alternatives: pattern.alternatives,
            focusFace: 'U',
          });
          ollMatched = true;
          break;
        }
      }
    }
  }

  // Layer 3: Permute Last Layer (PLL / PBL)
  if (!isTopLayerPermuted(state)) {
    const barFace = getAdjacentBarFace(state);
    if (barFace) {
      // Align solved bar to the Left (L) face for T-Perm
      const alignToLeft: Record<FaceId, string> = {
        L: '',
        F: 'U',
        R: 'U2',
        B: "U'",
        U: '',
        D: '',
      };
      const adj = alignToLeft[barFace];
      const tPerm = "R U R' U' R' F R2 U' R' U' R U R' F'";
      pushStep({
        layerIndex: 3,
        layerName: 'Last Layer (PLL / PBL)',
        title: 'Adjacent Corner Swap (T-Perm)',
        moves: adj ? [adj, ...tokenizeMoves(tPerm)] : tokenizeMoves(tPerm),
        why: 'You have one solved matching pair (headlights/bar). Placing that bar on the Left and running T-Perm swaps the two unmatched corners on the Right without breaking Yellow or White.',
        tip: adj
          ? `Turn ${adj} to move the matching pair to the Left face before starting T-Perm.`
          : 'The matching bar is already on the Left face — run T-Perm directly.',
        alternatives: [
          {
            name: 'Ortega Adjacent Swap',
            notation: "R2 U' B2 U2 R2 U' R2",
            note: '7-move shortcut for 2×2 — much faster than T-Perm (place bar on Back for Ortega, or on Left for T-Perm).',
          },
          {
            name: 'Jb-Perm',
            notation: "R U R' F' R U R' U' R' F R2 U' R' U'",
            note: 'Popular ergonomic alternative using mostly right-hand flicks.',
          },
        ],
        focusFace: 'R',
      });
    } else {
      // No matching bar on top -> diagonal swap (Y-Perm)
      const yPerm = "F R U' R' U' R U R' F' R U R' U' R' F R F'";
      pushStep({
        layerIndex: 3,
        layerName: 'Last Layer (PLL / PBL)',
        title: 'Diagonal Corner Swap (Y-Perm)',
        moves: tokenizeMoves(yPerm),
        why: 'No two adjacent corners share a matching side color on the top layer, which means two opposite corners need to swap diagonally. Y-Perm exchanges the front-left and back-right corners in one sequence.',
        tip: 'Y-Perm is symmetric — you can run it from any top-layer angle.',
        alternatives: [
          {
            name: 'Ortega Double Diagonal',
            notation: 'R2 F2 R2',
            note: 'Only 3 moves when both top and bottom layers need diagonal swaps.',
          },
          {
            name: 'Two T-Perms',
            notation: "R U R' U' R' F R2 U' R' U' R U R' F' U2 R U R' U' R' F R2 U' R' U' R U R' F'",
            note: 'Avoids memorizing Y-Perm if you already know T-Perm.',
          },
        ],
        focusFace: 'F',
      });
    }
  }

  // Final AUF (Adjust U Face)
  if (!isSolved(state)) {
    for (const auf of ['U', "U'", 'U2']) {
      const test = applyMoves(state, [auf]);
      if (isSolved(test) || isSolvedAnyOrientation(test)) {
        pushStep({
          layerIndex: 3,
          layerName: 'Last Layer (PLL / PBL)',
          title: `Final Alignment (${auf})`,
          moves: [auf],
          why: 'Rotates the solved top layer into alignment with the bottom layer sides to finish the cube.',
          alternatives: [],
          focusFace: 'U',
        });
        break;
      }
    }
  }

  const allMoves = steps.flatMap((s) => s.moves);

  return {
    size: 2,
    alreadySolved: steps.length === 0,
    steps,
    allMoves,
    totalMoves: allMoves.length,
    layersSummary: buildLayersSummary(steps),
  };
}
