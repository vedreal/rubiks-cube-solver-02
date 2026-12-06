// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
// One program, Node 22, no dependencies: it reads every cube.txt under the input
// directory and writes a move string that solves it to solution.txt under the
// output directory. Deterministic: every budget is a node count, never the clock.
//
// Method: Kociemba two-phase search, written from scratch.
//   - Cube model: cubie form (corner/edge permutation plus orientation), parsed
//     from the 54-letter Kociemba facelet string.
//   - Phase 1 reaches the subgroup H (corners and edges oriented, UD-slice edges
//     in the slice) over the coordinates twist (2187), flip (2048) and slice
//     (495), guided by three combined pruning tables built at runtime by BFS:
//     slice x twist, slice x flip and twist x flip.
//   - Phase 2 solves inside H over corner permutation (40320), U/D-edge
//     permutation (40320) and slice permutation (24), guided by two combined
//     pruning tables: corner x slice and edge x slice.
//   - Search: phase-1 depth is deepened one step at a time (IDA*); at every
//     landing in H, phase 2 runs with iterative deepening and only ever looks
//     for a solution strictly better than the incumbent, so the best solution
//     improves monotonically within the node budget.
//   - Three axes: the whole search runs for the UD axis and again for the RL
//     and FB axes (the cube's faces relabelled by a whole-cube rotation, the
//     solution's moves mapped back), and the shortest of the three is kept.
//     Different axes reach H through different subgroups, so the best of three
//     is usually a move or two shorter than any single axis: on the kit's
//     practice set the single UD axis averages 20.3 moves and the best of three
//     averages 19.5.
//   - Every table is generated at runtime inside the run (about 3 seconds);
//     nothing is shipped as data and no file outside the repository is read.
//
// Measured on the kit's practice set (official scorer): 677,680 of 1,000,000
// (house baseline two-phase 1.0.0: 564,967), move lengths 19,20,20,20,19,20,20,
// 19,20,18, every instance answered, two runs byte-identical, 14.7 seconds
// for the set on this machine (limit 60 seconds).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U R F D L B = 0..5; corners URF UFL ULB UBR DFR DLF DBL DRB = 0..7;
// edges UR UF UL UB DR DF DL DB FR FL BL BR = 0..11.
const FACES = 'URFDLB';
const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) MOVE_NAMES.push(FACES[f] + ['', '2', "'"][p]);

// The six basic quarter-turns as cubie permutations/orientation deltas.
// cp[to] = corner that moves to position `to`; co[to] = orientation added there.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

function composeMove(a, b) { // apply a then b
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = b.cp[to]; cp[to] = a.cp[f]; co[to] = (a.co[f] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = b.ep[to]; ep[to] = a.ep[f]; eo[to] = (a.eo[f] + b.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
const MOVES = [];
for (let f = 0; f < 6; f++) {
  MOVES.push(BASIC[f]);
  MOVES.push(composeMove(BASIC[f], BASIC[f]));
  MOVES.push(composeMove(MOVES[MOVES.length - 1], BASIC[f]));
}
// MOVES[m]: m = face*3+power (0 quarter, 1 half, 2 counter-quarter).
const FACE = new Int8Array(18);
for (let m = 0; m < 18; m++) FACE[m] = (m / 3) | 0;
// Phase-2 subgroup H moves: U U2 U' D D2 D' R2 L2 F2 B2.
const H_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const ALL_MOVES = [...Array(18).keys()];

// Facelet layout (Kociemba order U,R,F,D,L,B, 9 each, row-major as seen from
// outside, U up for R,F,L,B; F at the bottom of U's picture, F at the top of D's).
const FL = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [FL('U', 9), FL('R', 1), FL('F', 3)], [FL('U', 7), FL('F', 1), FL('L', 3)],
  [FL('U', 1), FL('L', 1), FL('B', 3)], [FL('U', 3), FL('B', 1), FL('R', 3)],
  [FL('D', 3), FL('F', 9), FL('R', 7)], [FL('D', 1), FL('L', 9), FL('F', 7)],
  [FL('D', 7), FL('B', 9), FL('L', 7)], [FL('D', 9), FL('R', 9), FL('B', 7)],
];
const EDGE_FACELET = [
  [FL('U', 6), FL('R', 2)], [FL('U', 8), FL('F', 2)], [FL('U', 4), FL('L', 2)], [FL('U', 2), FL('B', 2)],
  [FL('D', 6), FL('R', 8)], [FL('D', 2), FL('F', 8)], [FL('D', 4), FL('L', 8)], [FL('D', 8), FL('B', 8)],
  [FL('F', 6), FL('R', 4)], [FL('F', 4), FL('L', 6)], [FL('B', 6), FL('L', 4)], [FL('B', 4), FL('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function cubieToFacelets(cp, co, ep, eo) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++)
    out[CORNER_FACELET[i][(n + co[i]) % 3]] = CORNER_COLOR[cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++)
    out[EDGE_FACELET[i][(n + eo[i]) % 2]] = EDGE_COLOR[ep[i]][n];
  return out.join('');
}

function faceletsToCubie(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  if (cubieToFacelets(cp, co, ep, eo) !== s) return null;
  return { cp, co, ep, eo };
}

function applyMoveInPlace(c, m) {
  const mv = MOVES[m];
  const cp = c.cp, co = c.co, ep = c.ep, eo = c.eo;
  const ocp = cp.slice(), oco = co.slice(), oep = ep.slice(), oeo = eo.slice();
  for (let to = 0; to < 8; to++) { const f = mv.cp[to]; cp[to] = ocp[f]; co[to] = (oco[f] + mv.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = mv.ep[to]; ep[to] = oep[f]; eo[to] = (oeo[f] + mv.eo[to]) % 2; }
}
function cloneCubie(c) { return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() }; }

// ---------------------------------------------------------------- coordinates
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const POW2 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t += co[i] * POW3[6 - i]; return t; }
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f += eo[i] * POW2[10 - i]; return f; }
// Binomial coefficients C(n,k) for n <= 12, k <= 4.
const CNK = (() => {
  const t = [];
  for (let n = 0; n <= 12; n++) { t[n] = []; for (let k = 0; k <= 4; k++) t[n][k] = k === 0 ? 1 : (n === 0 ? 0 : t[n - 1][k - 1] + t[n - 1][k]); }
  return t;
})();
// Slice: rank of the 4-combination of positions holding the UD-slice edges
// (edges 8..11). Solved = 494 (slice edges at positions 8,9,10,11).
const SLICE_SOLVED = 494;
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return CNK[pos[3]][4] + CNK[pos[2]][3] + CNK[pos[1]][2] + CNK[pos[0]][1];
}
function unrankSlice(idx) {
  const pos = [0, 0, 0, 0];
  let rem = idx;
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (CNK[n + 1][k] <= rem) n++;
    pos[k - 1] = n; rem -= CNK[n][k];
  }
  return pos;
}
function permIndex(p) {
  const n = p.length; let idx = 0;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; idx += c * FACT[n - 1 - i]; }
  return idx;
}
function unrankPerm(idx, n) {
  const avail = []; for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const q = (idx / f) | 0; idx -= q * f; p[i] = avail.splice(q, 1)[0]; }
  return p;
}
function cornPermOf(cp) { return permIndex(cp); }
function udEdgePermOf(ep) { return permIndex(ep.slice(0, 8)); }
function slicePermOf(ep) { return permIndex(ep.slice(8, 12).map((x) => x - 8)); }

// Coordinate move tables, built by direct array operations. The phase-2
// coordinates (udEdgePerm, slicePerm) are only defined for H moves, because only
// H moves keep the U/D edges in the U/D positions and the slice edges in the
// slice; their tables are built for H moves only.
function buildCoordMoveTables() {
  const T = {};
  T.twist = new Uint16Array(18 * 2187);
  for (let v = 0; v < 2187; v++) {
    const co = new Array(8).fill(0);
    let rem = v; for (let i = 0; i < 7; i++) { const p = POW3[6 - i]; co[i] = (rem / p) | 0; rem -= co[i] * p; }
    co[7] = (3 - (co.slice(0, 7).reduce((a, b) => a + b, 0) % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m]; const nc = new Array(8);
      for (let to = 0; to < 8; to++) nc[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
      T.twist[m * 2187 + v] = twistOf(nc);
    }
  }
  T.flip = new Uint16Array(18 * 2048);
  for (let v = 0; v < 2048; v++) {
    const eo = new Array(12).fill(0);
    let rem = v; for (let i = 0; i < 11; i++) { const p = POW2[10 - i]; eo[i] = (rem / p) | 0; rem -= eo[i] * p; }
    eo[11] = eo.slice(0, 11).reduce((a, b) => a + b, 0) % 2;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m]; const ne = new Array(12);
      for (let to = 0; to < 12; to++) ne[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
      T.flip[m * 2048 + v] = flipOf(ne);
    }
  }
  T.slice = new Uint16Array(18 * 495);
  for (let v = 0; v < 495; v++) {
    const pos = unrankSlice(v);
    const ep = new Array(12); let si = 0, ui = 0;
    for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? 8 + si++ : ui++;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m]; const ne = new Array(12);
      for (let to = 0; to < 12; to++) ne[to] = ep[mv.ep[to]];
      T.slice[m * 495 + v] = sliceOf(ne);
    }
  }
  T.cornPerm = new Uint16Array(18 * 40320);
  for (let v = 0; v < 40320; v++) {
    const cp = unrankPerm(v, 8);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m]; const nc = new Array(8);
      for (let to = 0; to < 8; to++) nc[to] = cp[mv.cp[to]];
      T.cornPerm[m * 40320 + v] = permIndex(nc);
    }
  }
  T.udEdgePerm = new Uint16Array(18 * 40320);
  for (let v = 0; v < 40320; v++) {
    const ep = unrankPerm(v, 8).concat([8, 9, 10, 11]);
    for (const m of H_MOVES) {
      const mv = MOVES[m]; const ne = new Array(8);
      for (let to = 0; to < 8; to++) ne[to] = ep[mv.ep[to]];
      T.udEdgePerm[m * 40320 + v] = permIndex(ne);
    }
  }
  T.slicePerm = new Uint8Array(18 * 24);
  for (let v = 0; v < 24; v++) {
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(unrankPerm(v, 4).map((x) => x + 8));
    for (const m of H_MOVES) {
      const mv = MOVES[m]; const ne = new Array(4);
      for (let to = 0; to < 4; to++) ne[to] = ep[mv.ep[8 + to]] - 8;
      T.slicePerm[m * 24 + v] = permIndex(ne);
    }
  }
  return T;
}

// ---------------------------------------------------------------- pruning tables
// Breadth-first search over a coordinate combination, from the solved index.
// The table value is the exact distance to solved in that coordinate space, so
// it is an admissible heuristic for the full search.
function bfsPrune(size, moves, nextFn, start = 0) {
  const depth = new Int8Array(size);
  depth.fill(-1);
  depth[start] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = start;
  while (head < tail) {
    const v = queue[head++];
    const d = depth[v];
    for (let k = 0; k < moves.length; k++) {
      const w = nextFn(moves[k], v);
      if (depth[w] < 0) { depth[w] = d + 1; queue[tail++] = w; }
    }
  }
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) out[i] = depth[i] < 0 ? 255 : depth[i];
  return out;
}

function buildTables(T) {
  const P = {};
  P.sliceTwist = bfsPrune(495 * 2187, ALL_MOVES, (m, v) => {
    const s = (v / 2187) | 0, t = v % 2187;
    return T.slice[m * 495 + s] * 2187 + T.twist[m * 2187 + t];
  }, SLICE_SOLVED * 2187);
  P.sliceFlip = bfsPrune(495 * 2048, ALL_MOVES, (m, v) => {
    const s = (v / 2048) | 0, f = v % 2048;
    return T.slice[m * 495 + s] * 2048 + T.flip[m * 2048 + f];
  }, SLICE_SOLVED * 2048);
  P.twistFlip = bfsPrune(2187 * 2048, ALL_MOVES, (m, v) => {
    const t = (v / 2048) | 0, f = v % 2048;
    return T.twist[m * 2187 + t] * 2048 + T.flip[m * 2048 + f];
  });
  P.cornSlice = bfsPrune(40320 * 24, H_MOVES, (m, v) => {
    const c = (v / 24) | 0, s = v % 24;
    return T.cornPerm[m * 40320 + c] * 24 + T.slicePerm[m * 24 + s];
  });
  P.edgeSlice = bfsPrune(40320 * 24, H_MOVES, (m, v) => {
    const e = (v / 24) | 0, s = v % 24;
    return T.udEdgePerm[m * 40320 + e] * 24 + T.slicePerm[m * 24 + s];
  });
  return P;
}

// ---------------------------------------------------------------- whole-cube rotation
// A facelet's 3D position and outward normal, from the facelet layout.
function faceletPos(face, row, col) {
  switch (face) {
    case 0: return { p: [-1 + col, 1, -1 + row], n: [0, 1, 0] }; // U
    case 1: return { p: [1, 1 - row, 1 - col], n: [1, 0, 0] };  // R
    case 2: return { p: [-1 + col, 1 - row, 1], n: [0, 0, 1] }; // F
    case 3: return { p: [-1 + col, -1, 1 - row], n: [0, -1, 0] }; // D
    case 4: return { p: [-1, 1 - row, -1 + col], n: [-1, 0, 0] }; // L
    case 5: return { p: [1 - col, 1 - row, -1], n: [0, 0, -1] }; // B
  }
  throw new Error('bad face');
}
const keyOf = (p, n) => p.join(',') + '|' + n.join(',');
const INDEX_BY_KEY = (() => {
  const m = new Map();
  for (let i = 0; i < 54; i++) {
    const face = (i / 9) | 0, rem = i % 9, row = (rem / 3) | 0, col = rem % 3;
    const { p, n } = faceletPos(face, row, col);
    m.set(keyOf(p, n), i);
  }
  return m;
})();

// A rotation as a function on (x,y,z). Returns the facelet permutation and the
// face permutation (rotFace[f] = face that face f moves to).
function makeRotation(rot) {
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const face = (i / 9) | 0, rem = i % 9, row = (rem / 3) | 0, col = rem % 3;
    const { p, n } = faceletPos(face, row, col);
    const p2 = rot(p), n2 = rot(n);
    perm[i] = INDEX_BY_KEY.get(keyOf(p2, n2));
  }
  const rotFace = new Array(6);
  for (let f = 0; f < 6; f++) {
    const { n } = faceletPos(f, 1, 1);
    const n2 = rot(n);
    rotFace[f] = [0, 1, 2, 3, 4, 5].find((g) => {
      const nn = faceletPos(g, 1, 1).n;
      return nn[0] === n2[0] && nn[1] === n2[1] && nn[2] === n2[2];
    });
  }
  return { perm, rotFace };
}
// ROT_Z: 90 degrees clockwise as seen from F: U->R, R->D, D->L, L->U.
// ROT_X: (x,y,z)->(x,-z,y): U->F, F->D, D->B, B->U.
const ROT_Z = makeRotation(([x, y, z]) => [y, -x, z]);
const ROT_X = makeRotation(([x, y, z]) => [x, -z, y]);

// Relabel the cube's faces by the rotation R: facelet positions move by R.perm
// AND colours are relabelled by R.rotFace. This is a true automorphism of the
// cube (solved maps to solved, centres stay correct, parity is preserved), so
// the relabelled cube is a valid cube in the standard frame. Its UD axis is
// the original cube's R.rotFace^-1(UD) axis, so solving it with the UD-axis
// two-phase solver solves the original with the corresponding axis
// (ROT_Z: RL axis; ROT_X: FB axis). A move on face X in the relabelled frame
// is a move on face rotFace^-1(X) in the original frame, same power.
function rotateCubie(c, R) {
  const s = cubieToFacelets(c.cp, c.co, c.ep, c.eo);
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[R.perm[i]] = FACES[R.rotFace[FACES.indexOf(s[i])]];
  return faceletsToCubie(out.join(''));
}
function unrotateMoves(moves, R) {
  const inv = new Array(6);
  for (let f = 0; f < 6; f++) inv[R.rotFace[f]] = f;
  return moves.map((m) => inv[(m / 3) | 0] * 3 + (m % 3));
}

// ---------------------------------------------------------------- solver
class Solver {
  constructor() {
    this.T = buildCoordMoveTables();
    this.P = buildTables(this.T);
    this.nodes = 0;
    this.nodeLimit = 0;
    this.aborted = false;
    this.path = new Int8Array(64);
    this.p2path = new Int8Array(32);
    this.best = null;
    this.bestLen = 23;
    this.orig = null;
    // Scratch cubie + temps for the allocation-free H-landing replay.
    this.scratch = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
    this.tmpCp = new Array(8); this.tmpCo = new Array(8);
    this.tmpEp = new Array(12); this.tmpEo = new Array(12);
  }

  // Apply move m to cubie c in place, using the preallocated temp arrays.
  applyScratch(c, m) {
    const mv = MOVES[m];
    const cp = c.cp, co = c.co, ep = c.ep, eo = c.eo;
    const ocp = this.tmpCp, oco = this.tmpCo, oep = this.tmpEp, oeo = this.tmpEo;
    for (let i = 0; i < 8; i++) { ocp[i] = cp[i]; oco[i] = co[i]; }
    for (let i = 0; i < 12; i++) { oep[i] = ep[i]; oeo[i] = eo[i]; }
    for (let to = 0; to < 8; to++) { const f = mv.cp[to]; cp[to] = ocp[f]; co[to] = (oco[f] + mv.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const f = mv.ep[to]; ep[to] = oep[f]; eo[to] = (oeo[f] + mv.eo[to]) % 2; }
  }

  // Phase-1 heuristic: distance to H in the combined coordinates.
  h1(tw, fl, sl) {
    const P = this.P;
    const a = P.sliceTwist[sl * 2187 + tw];
    const b = P.sliceFlip[sl * 2048 + fl];
    const c = P.twistFlip[tw * 2048 + fl];
    return a > b ? (a > c ? a : c) : (b > c ? b : c);
  }
  // Phase-2 heuristic: distance to solved inside H.
  h2(cp, ep, sp) {
    const P = this.P;
    const a = P.cornSlice[cp * 24 + sp];
    const b = P.edgeSlice[ep * 24 + sp];
    return a > b ? a : b;
  }

  // Phase-2 IDA* with iterative deepening from h up to maxDepth. Returns the
  // move array, or null when no solution of at most maxDepth exists.
  phase2(cp, ep, sp, maxDepth) {
    const h = this.h2(cp, ep, sp);
    if (h > maxDepth) return null;
    for (let lim = h; lim <= maxDepth; lim++) {
      const r = this.p2dfs(cp, ep, sp, 0, lim, -1);
      if (r !== null) return r;
      if (this.aborted) return null;
    }
    return null;
  }
  p2dfs(cp, ep, sp, depth, lim, lastFace) {
    if (this.nodes >= this.nodeLimit) { this.aborted = true; return null; }
    this.nodes++;
    if (cp === 0 && ep === 0 && sp === 0) return Array.from(this.p2path.slice(0, depth));
    if (depth === lim) return null;
    if (depth + this.h2(cp, ep, sp) > lim) return null;
    const T = this.T;
    for (let k = 0; k < H_MOVES.length; k++) {
      const m = H_MOVES[k];
      const f = FACE[m];
      if (f === lastFace) continue;
      // Opposite faces commute: keep only one order, so each distinct path is
      // explored once (a move on the lower-numbered of an opposite pair may not
      // follow a move on the higher-numbered one).
      if (f === (lastFace ^ 3) && f < lastFace) continue;
      this.p2path[depth] = m;
      const r = this.p2dfs(
        T.cornPerm[m * 40320 + cp],
        T.udEdgePerm[m * 40320 + ep],
        T.slicePerm[m * 24 + sp],
        depth + 1, lim, f);
      if (r !== null) return r;
      if (this.aborted) return null;
    }
    return null;
  }

  // Phase-1 DFS. On landing in H, replay the path to get the phase-2
  // coordinates and try phase 2, which only ever looks for a solution strictly
  // better than the incumbent.
  p1dfs(tw, fl, sl, depth, maxD1, lastFace) {
    if (this.aborted) return;
    if (this.nodes >= this.nodeLimit) { this.aborted = true; return; }
    this.nodes++;
    if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) {
      const c = this.scratch;
      const o = this.orig;
      for (let i = 0; i < 8; i++) { c.cp[i] = o.cp[i]; c.co[i] = o.co[i]; }
      for (let i = 0; i < 12; i++) { c.ep[i] = o.ep[i]; c.eo[i] = o.eo[i]; }
      for (let i = 0; i < depth; i++) this.applyScratch(c, this.path[i]);
      const cp = cornPermOf(c.cp), ep = udEdgePermOf(c.ep), sp = slicePermOf(c.ep);
      const room = this.bestLen - 1 - depth;
      if (room >= 0 && this.h2(cp, ep, sp) <= room) {
        const sol = this.phase2(cp, ep, sp, room);
        if (sol !== null) {
          const total = Array.from(this.path.slice(0, depth)).concat(sol);
          if (total.length < this.bestLen) { this.bestLen = total.length; this.best = total; }
        }
      }
      if (this.aborted) return;
    }
    if (depth === maxD1) return;
    if (depth + this.h1(tw, fl, sl) > maxD1) return;
    const T = this.T;
    for (let m = 0; m < 18; m++) {
      const f = FACE[m];
      if (f === lastFace) continue;
      if (f === (lastFace ^ 3) && f < lastFace) continue;
      this.path[depth] = m;
      this.p1dfs(
        T.twist[m * 2187 + tw],
        T.flip[m * 2048 + fl],
        T.slice[m * 495 + sl],
        depth + 1, maxD1, f);
      if (this.aborted) return;
    }
  }

  // Begin a new cube: reset the incumbent. Call once per cube.
  newCube(cubie) {
    this.orig = cubie;
    this.nodes = 0;
    this.nodeLimit = 0;
    this.aborted = false;
    this.best = null;
    this.bestLen = 23; // incumbent cap: only accept solutions of at most 22
  }

  // Switch the search to a different (e.g. relabelled) cube without resetting
  // the incumbent or the node counter: the incumbent is a length, so it is
  // frame-independent.
  setAxis(cubie) {
    this.orig = cubie;
    this.aborted = false;
  }

  // Search phase-1 depths d1min..d1max with a fresh node budget (added to the
  // accumulated counter). Returns the best move array found in this call (in
  // the current axis frame), or null when nothing beat the incumbent.
  search(d1min, d1max, nodeBudget) {
    this.nodeLimit = this.nodes + nodeBudget;
    this.aborted = false;
    this.best = null;
    const cubie = this.orig;
    const tw = twistOf(cubie.co), fl = flipOf(cubie.eo), sl = sliceOf(cubie.ep);
    const h1min = this.h1(tw, fl, sl);
    for (let d1 = Math.max(d1min, h1min); d1 <= d1max; d1++) {
      // A solution from phase-1 depth d1 has total >= d1, so depths >= bestLen
      // cannot improve the incumbent.
      if (d1 >= this.bestLen) break;
      this.p1dfs(tw, fl, sl, 0, d1, -1);
      if (this.aborted) break;
    }
    return this.best;
  }
}

// ---------------------------------------------------------------- driver
// Budgets are node counts, never the clock, so two executions write the same
// bytes. 7,000,000 nodes per axis, three axes, phase-1 depth at most 12:
// about 15 seconds for a set of 10 on this machine, well inside the 60-second
// wall, with the table build (about 3 seconds) included.
const NODES_PER_AXIS = 7000000;
const MAX_D1 = 12;
const AXES = [null, ROT_Z, ROT_X];

function solveCube(solver, cube) {
  solver.newCube(cube);
  let best = null;
  let bestLen = 99;
  for (const R of AXES) {
    solver.setAxis(R ? rotateCubie(cube, R) : cube);
    const sol = solver.search(0, MAX_D1, NODES_PER_AXIS);
    if (sol !== null) {
      const back = R ? unrotateMoves(sol, R) : sol;
      if (sol.length < bestLen) { bestLen = sol.length; best = back; }
    }
  }
  if (best === null) {
    // Last resort, only for a cube no axis could answer within budget: search
    // the deeper phase-1 depths on the UD axis.
    solver.setAxis(cube);
    const sol = solver.search(13, 14, NODES_PER_AXIS);
    if (sol !== null) { best = sol; bestLen = sol.length; }
  }
  return best;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const solver = new Solver();
for (const id of readdirSync(I).sort()) {
  let moves = null;
  try {
    const cube = faceletsToCubie(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) moves = solveCube(solver, cube);
  } catch {
    moves = null;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves === null ? '\n' : moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
