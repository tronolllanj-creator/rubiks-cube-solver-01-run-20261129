// Rubik's Cube solver — Kociemba two-phase algorithm, original implementation.
// One program answers 10 scrambled cubes in one run. Deterministic: the search
// is cut off by a node count, never by the wall clock, so two runs write the
// same bytes. Node 22, no dependencies, no network, no file reads outside
// the input directory.
// Scoring reminder: a solution earns 200 + 800 * min(1, par/moves)^2 points,
// so every move under par is worth much more than a move over it — the search
// spends its whole budget hunting shorter solutions, not just valid ones.
// par = scramble length - 2 (14..16). The house baseline answers in 21-22
// moves (~565k on the practice set); this solver searches for shorter ones.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U R F D L B = 0..5. Corners URF UFL ULB UBR DFR DLF DBL DRB = 0..7.
// Edges UR UF UL UB DR DF DL DB FR FL BL BR = 0..11.
// A move is face * 3 + power: power 0 quarter turn, 1 half turn, 2 counter.
// The six face turns below are the standard Kociemba cubie definitions.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
const FACES = 'URFDLB';
// The 18 moves: move[f*3+p] is face f applied p+1 times.
const MOVES = [];
{
  const id = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const mul = (a, b) => ({ // a after b: new[to] = a[b[to]]
    cp: b.cp.map((_, to) => a.cp[b.cp[to]]),
    co: b.cp.map((_, to) => (a.co[b.cp[to]] + b.co[to]) % 3),
    ep: b.ep.map((_, to) => a.ep[b.ep[to]]),
    eo: b.ep.map((_, to) => (a.eo[b.ep[to]] + b.eo[to]) % 2),
  });
  for (let f = 0; f < 6; f++) {
    let m = id;
    for (let p = 0; p < 3; p++) { m = mul(BASIC[f], m); MOVES.push(m); }
  }
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// Phase-2 moves only: U U2 U' D D2 D' R2 L2 F2 B2 (quarter turns of U/D,
// half turns of the rest — these keep the cube inside subgroup H).
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ------------------------------------------------------- facelet conversion
// Kociemba facelet order: U R F D L B, nine facelets each, row by row.
// Corner facelets: [U9 R1 F3] [U7 F1 L3] [U1 L1 B3] [U3 B1 R3]
// [D3 F9 R7] [D1 L9 F7] [D7 B9 L7] [D9 R9 B7] (0-based indices).
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function cubeFromFacelets(s) {
  // Inverse of the kit's toFacelets: CORNER_FACELET[i][0] is always the U/D
  // facelet of the position, and CORNER_COLOR[j][0] is always the piece's
  // U/D colour, so co[i] is the index n where the U/D colour sits.
  // EDGE_COLOR[j][0] is the piece's primary colour (U/D, or F/B for slice
  // edges), so eo[i] is 0 when it sits on EDGE_FACELET[i][0].
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const here = [s[CORNER_FACELET[i][0]], s[CORNER_FACELET[i][1]], s[CORNER_FACELET[i][2]]].sort().join('');
    let piece = -1;
    for (let j = 0; j < 8; j++) if ([...CORNER_COLOR[j]].sort().join('') === here) { piece = j; break; }
    if (piece < 0) return null;
    cp[i] = piece;
    co[i] = [0, 1, 2].find((n) => s[CORNER_FACELET[i][n]] === 'U' || s[CORNER_FACELET[i][n]] === 'D');
  }
  for (let i = 0; i < 12; i++) {
    const here = [s[EDGE_FACELET[i][0]], s[EDGE_FACELET[i][1]]].sort().join('');
    let piece = -1;
    for (let j = 0; j < 12; j++) if ([...EDGE_COLOR[j]].sort().join('') === here) { piece = j; break; }
    if (piece < 0) return null;
    ep[i] = piece;
    eo[i] = s[EDGE_FACELET[i][0]] === EDGE_COLOR[piece][0] ? 0 : 1;
  }
  return { cp, co, ep, eo };
}

// Apply move m to a cubie cube (new arrays).
function applyMove(c, m) {
  const mv = MOVES[m];
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = mv.cp[to]; cp[to] = c.cp[f]; co[to] = (c.co[f] + mv.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = mv.ep[to]; ep[to] = c.ep[f]; eo[to] = (c.eo[f] + mv.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ------------------------------------------------------------- coordinates
// twist: base-3 number of co[0..6]; flip: base-2 of eo[0..10];
// slice: combination index of the 4 slice-edge positions (495).
// cornerPerm / edgePermUD: factorial number system (40320 each).
// slicePerm: permutation of the 4 slice pieces (24).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const Cnk = [];
for (let n = 0; n <= 12; n++) { Cnk.push([]); for (let k = 0; k <= 4; k++) Cnk[n][k] = k === 0 ? 1 : (k > n ? 0 : Cnk[n - 1][k - 1] + (n - 1 >= k ? Cnk[n - 1][k] : 0)); }
function twistOf(c) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + c.co[i]; return t; }
function flipOf(c) { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + c.eo[i]; return t; }
function sliceOf(c) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  // Combination rank of the slice-edge positions; the solved positions
  // {8,9,10,11} rank 494, so flip it: the solved slice coordinate is 0,
  // which is what the H test and the pruning BFS target.
  let rank = 0;
  for (let k = 0; k < 4; k++) rank += Cnk[pos[k]][k + 1];
  return 494 - rank;
}
function permCoord(p, n) { // factorial number system of permutation p[0..n)
  let c = 0;
  for (let i = 0; i < n; i++) { let s = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) s++; c += s * FACT[n - 1 - i]; }
  return c;
}
function coordToPerm(c, n) {
  const p = []; const avail = [...Array(n).keys()];
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const d = (c / f) | 0; c -= d * f; p.push(avail.splice(d, 1)[0]); }
  return p;
}
function cpCoordOf(c) { return permCoord(c.cp, 8); }
function epUDCoordOf(c) {
  const p = [];
  for (let i = 0; i < 8; i++) p.push(c.ep[i]);
  return permCoord(p, 8);
}
function spCoordOf(c) {
  const p = [];
  for (let i = 8; i < 12; i++) p.push(c.ep[i] - 8);
  return permCoord(p, 4);
}
function cubeFromTwist(t) {
  const co = new Array(8).fill(0); let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co, ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
}
function cubeFromFlip(t) {
  const eo = new Array(12).fill(0); let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = t % 2; t = (t / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo };
}
function cubeFromSlice(s) {
  // Decode combination index into 4 positions (rank = 494 - s).
  const rank = 494 - s;
  const pos = []; let rem = rank; let k = 4;
  for (let i = 11; i >= 0 && k > 0; i--) {
    if (rem >= Cnk[i][k]) { pos.push(i); rem -= Cnk[i][k]; k--; }
  }
  pos.reverse();
  const ep = new Array(12); const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  let si = 0; let ri = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && pos[si] === i) { ep[i] = 8 + si; si++; } else { ep[i] = rest[ri++]; }
  }
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
}
function cubeFromCpCoord(c) {
  return { cp: coordToPerm(c, 8), co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
}
function cubeFromEpUDCoord(c) {
  const p = coordToPerm(c, 8);
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [...p, 8, 9, 10, 11], eo: new Array(12).fill(0) };
}
function cubeFromSpCoord(c) {
  const p = coordToPerm(c, 4);
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, ...p.map((x) => x + 8)], eo: new Array(12).fill(0) };
}

// ------------------------------------------------- move + pruning tables
// All built once at startup from the cube model above. Sizes:
// twist 2187x18, flip 2048x18, slice 495x18 (phase 1, all 18 moves);
// cornerPerm 40320x10, edgePermUD 40320x10, slicePerm 24x10 (phase 2 moves).
let TW_M, FL_M, SL_M, CP_M, EP_M, SP_M;
let TW_P, FL_P, SL_P, CP_P, EP_P, SP_P;
// Combined pruning tables (Kociemba's design): the paired coordinates carry
// far more information than each coordinate alone, so the search tree
// shrinks by orders of magnitude. Slice_Twist 495x2187, Slice_Flip 495x2048,
// Slice_CornerPerm 24x40320, Slice_EdgePerm 24x40320.
let ST_P, SF_P, SCP_P, SEP_P;
// Phase-1 prune: max of the two combined tables. Phase-2 prune likewise.
const p1Prune = (tw, fl, sl) => Math.max(ST_P[sl * 2187 + tw], SF_P[sl * 2048 + fl]);
const p2Prune = (cp, ep, sp) => Math.max(SCP_P[sp * 40320 + cp], SEP_P[sp * 40320 + ep]);

function buildTables() {
  TW_M = new Uint16Array(2187 * 18); FL_M = new Uint16Array(2048 * 18); SL_M = new Uint16Array(495 * 18);
  CP_M = new Uint16Array(40320 * 10); EP_M = new Uint16Array(40320 * 10); SP_M = new Uint16Array(24 * 10);
  for (let t = 0; t < 2187; t++) {
    const c = cubeFromTwist(t);
    for (let m = 0; m < 18; m++) TW_M[t * 18 + m] = twistOf(applyMove(c, m));
  }
  for (let t = 0; t < 2048; t++) {
    const c = cubeFromFlip(t);
    for (let m = 0; m < 18; m++) FL_M[t * 18 + m] = flipOf(applyMove(c, m));
  }
  for (let t = 0; t < 495; t++) {
    const c = cubeFromSlice(t);
    for (let m = 0; m < 18; m++) SL_M[t * 18 + m] = sliceOf(applyMove(c, m));
  }
  for (let t = 0; t < 40320; t++) {
    const c = cubeFromCpCoord(t);
    for (let j = 0; j < 10; j++) CP_M[t * 10 + j] = cpCoordOf(applyMove(c, P2[j]));
  }
  for (let t = 0; t < 40320; t++) {
    const c = cubeFromEpUDCoord(t);
    for (let j = 0; j < 10; j++) EP_M[t * 10 + j] = epUDCoordOf(applyMove(c, P2[j]));
  }
  for (let t = 0; t < 24; t++) {
    const c = cubeFromSpCoord(t);
    for (let j = 0; j < 10; j++) SP_M[t * 10 + j] = spCoordOf(applyMove(c, P2[j]));
  }
  const bfs = (size, moves, table) => {
    const dist = new Int8Array(size).fill(-1);
    dist[0] = 0;
    const q = [0];
    for (let h = 0; h < q.length; h++) {
      const s = q[h];
      for (let j = 0; j < moves; j++) {
        const n = table[s * moves + j];
        if (dist[n] < 0) { dist[n] = dist[s] + 1; q.push(n); }
      }
    }
    return dist;
  };
  TW_P = bfs(2187, 18, TW_M); FL_P = bfs(2048, 18, FL_M); SL_P = bfs(495, 18, SL_M);
  CP_P = bfs(40320, 10, CP_M); EP_P = bfs(40320, 10, EP_M); SP_P = bfs(24, 10, SP_M);
  // Paired-coordinate pruning tables: BFS over (a, b) pairs, index a*B + b.
  const bfsPaired = (sizeA, sizeB, moveA, moveB, nMoves) => {
    const dist = new Int8Array(sizeA * sizeB).fill(-1);
    dist[0] = 0;
    const q = new Int32Array(sizeA * sizeB);
    let h = 0, tl = 1; q[0] = 0;
    while (h < tl) {
      const s = q[h++];
      const a = (s / sizeB) | 0, b = s % sizeB;
      for (let m = 0; m < nMoves; m++) {
        const ns = moveA[a * nMoves + m] * sizeB + moveB[b * nMoves + m];
        if (dist[ns] < 0) { dist[ns] = dist[s] + 1; q[tl++] = ns; }
      }
    }
    return dist;
  };
  ST_P = bfsPaired(495, 2187, SL_M, TW_M, 18);
  SF_P = bfsPaired(495, 2048, SL_M, FL_M, 18);
  SCP_P = bfsPaired(24, 40320, SP_M, CP_M, 10);
  SEP_P = bfsPaired(24, 40320, SP_M, EP_M, 10);
}

// ------------------------------------------------------------- the search
// Opposite faces: U-D, R-L, F-B. Moves on opposite faces commute, so after
// a move on face f, a move on the opposite face is only tried when the face
// number is larger — this halves the tree without losing any solution.
const OPP = [3, 4, 5, 0, 1, 2];
const FACE_OF = (m) => (m / 3) | 0;

class Solver {
  constructor(budget) {
    this.budget = budget; // nodes per cube, deterministic cutoff
    this.nodes = 0;
    this.cap = budget;
    this.leafStart = 0; // nodes at the start of the current phase-2 call
    this.leafCap = 60000; // per-leaf phase-2 node cap (abandons one bad leaf)
    this.leafAborted = false;
    this.aborted = false;
    this.halt = false; // stop the phase-1 enumeration early (quick pass)
    this.best = null; // move list
    this.bestLen = Infinity;
  }

  // Phase-2 IDA*: shortest completion inside H from coordinates, or null.
  // prevFace -1 allows any first move (the boundary move may merge with
  // the last phase-1 move when the two sequences are joined).
  phase2(cp, ep, sp, limit) {
    const lb = p2Prune(cp, ep, sp);
    this.leafStart = this.nodes; this.leafAborted = false;
    for (let d = lb; d <= limit; d++) {
      const seq = [];
      const r = this.dfs2(cp, ep, sp, 0, d, -1, seq);
      if (r === true) return seq.slice();
      if (this.aborted || this.leafAborted) return null;
    }
    return null;
  }

  // Phase-2 plain DFS: the FIRST completion within limit, or null.
  // Used for the quick pass — speed matters more than shortness there.
  phase2First(cp, ep, sp, limit) {
    this.leafStart = this.nodes; this.leafAborted = false;
    const seq = [];
    const r = this.dfs2(cp, ep, sp, 0, limit, -1, seq);
    if (r === true) return seq.slice();
    return null;
  }

  dfs2(cp, ep, sp, depth, limit, prevFace, seq) {
    if (++this.nodes > this.cap) { this.aborted = true; return false; }
    if (this.nodes - this.leafStart > this.leafCap) { this.leafAborted = true; return false; }
    if (cp === 0 && ep === 0 && sp === 0) return true;
    if (p2Prune(cp, ep, sp) > limit - depth) return false;
    if (depth === limit) return false;
    // Try the moves that leave the smallest phase-2 prune first.
    const cands = [];
    for (let j = 0; j < 10; j++) {
      const m = P2[j]; const f = FACE_OF(m);
      if (prevFace >= 0) {
        if (f === prevFace) continue;
        if (OPP[f] === prevFace && f < prevFace) continue;
      }
      const ncp = CP_M[cp * 10 + j], nep = EP_M[ep * 10 + j], nsp = SP_M[sp * 10 + j];
      const np = p2Prune(ncp, nep, nsp);
      if (np > limit - depth - 1) continue;
      cands.push([np, j, ncp, nep, nsp]);
    }
    cands.sort((a, b) => a[0] - b[0]);
    for (const [, j, ncp, nep, nsp] of cands) {
      seq.push(P2[j]);
      if (this.dfs2(ncp, nep, nsp, depth + 1, limit, FACE_OF(P2[j]), seq)) return true;
      seq.pop();
      if (this.aborted || this.leafAborted) return false;
    }
    return false;
  }

  // Phase-1 DFS over (twist, flip, slice) coordinates — no cube objects on
  // the hot path. Candidate moves are tried in order of the max prune they
  // leave behind (greedy descent toward H); without that ordering the
  // search wanders a huge tree before its first leaf. At every state inside
  // H, onLeaf(seq, depth) runs; the caller rebuilds the leaf cube from the
  // move list (leaves are rare).
  phase1(tw, fl, sl, depth, limit, prevFace, seq, onLeaf) {
    if (++this.nodes > this.cap) { this.aborted = true; return; }
    if (this.halt) return;
    if (p1Prune(tw, fl, sl) > limit - depth) return;
    if (depth > 0 && tw === 0 && fl === 0 && sl === 0) {
      onLeaf(seq.slice(), depth);
      if (this.aborted || this.halt) return;
    }
    if (depth === limit) return;
    const cands = [];
    for (let m = 0; m < 18; m++) {
      const f = FACE_OF(m);
      if (f === prevFace) continue;
      if (prevFace >= 0 && OPP[f] === prevFace && f < prevFace) continue;
      const ntw = TW_M[tw * 18 + m], nfl = FL_M[fl * 18 + m], nsl = SL_M[sl * 18 + m];
      const np = p1Prune(ntw, nfl, nsl);
      if (np > limit - depth - 1) continue;
      cands.push([np, m, ntw, nfl, nsl]);
    }
    cands.sort((a, b) => a[0] - b[0]);
    for (const [, m, ntw, nfl, nsl] of cands) {
      seq.push(m);
      this.phase1(ntw, nfl, nsl, depth + 1, limit, FACE_OF(m), seq, onLeaf);
      seq.pop();
      if (this.aborted || this.halt) return;
    }
  }

  // Merge consecutive moves on the same face (U U -> U2, U U' -> nothing).
  // This also heals the phase-1/phase-2 boundary, where the two halves may
  // end and start on the same face.
  static merge(seq) {
    const out = [];
    for (const m of seq) {
      const top = out[out.length - 1];
      if (top !== undefined && FACE_OF(top) === FACE_OF(m)) {
        // Powers add: a move is (m % 3) + 1 quarter turns.
        const sum = ((top % 3) + 1 + ((m % 3) + 1)) % 4;
        out.pop();
        if (sum !== 0) out.push(FACE_OF(m) * 3 + sum - 1);
      } else out.push(m);
    }
    return out;
  }

  solve(cube) {
    const tw0 = twistOf(cube); const fl0 = flipOf(cube); const sl0 = sliceOf(cube);
    const lb = p1Prune(tw0, fl0, sl0);
    const self = this;
    const leafCube = (seq) => { let c = cube; for (const m of seq) c = applyMove(c, m); return c; };
    // Quick pass: iterative deepening on the phase-1 depth, first leaf,
    // then the first phase-2 completion (total at most 22) — a valid answer
    // in the baseline's range, secured before the improvement pass spends
    // the budget. Capped at 300k nodes.
    this.cap = 300000;
    this.leafCap = 30000;
    const quickLeaf = (seq, d1) => {
      if (self.best !== null) { self.halt = true; return; }
      const lc = leafCube(seq);
      const sol = self.phase2First(cpCoordOf(lc), epUDCoordOf(lc), spCoordOf(lc), 22 - d1);
      if (sol !== null) {
        const merged = Solver.merge([...seq, ...sol]);
        if (merged.length < self.bestLen) { self.best = merged; self.bestLen = merged.length; }
        self.halt = true;
      }
    };
    for (let d1 = lb; d1 <= 12 && this.best === null && !this.aborted; d1++) {
      this.phase1(tw0, fl0, sl0, 0, d1, -1, [], quickLeaf);
    }
    this.aborted = false; this.halt = false; this.cap = this.budget;
    this.leafCap = 150000;
    // Improvement pass: every phase-1 leaf up to depth 12 (shallow first),
    // phase-2 search limited to (bestLen - 1 - d1), so only strictly
    // shorter totals count. Runs until the node budget is spent.
    if (this.best !== null) {
      const improveLeaf = (seq, d1) => {
        const limit = self.bestLen - 1 - d1;
        if (limit < 0) return;
        const lc = leafCube(seq);
        const sol = self.phase2(cpCoordOf(lc), epUDCoordOf(lc), spCoordOf(lc), limit);
        if (sol !== null) {
          const merged = Solver.merge([...seq, ...sol]);
          if (merged.length < self.bestLen) { self.best = merged; self.bestLen = merged.length; }
        }
      };
      for (let d1 = lb; d1 <= 12 && !this.aborted; d1++) {
        this.phase1(tw0, fl0, sl0, 0, d1, -1, [], improveLeaf);
      }
    }
    return this.best;
  }
}

// ------------------------------------------------------------------- driver
const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
// 2,000,000 nodes per cube: about 1 second each on this machine, about 10 s
// for the set — far inside the 60 s wall, with margin for a slower grader.
const NODES_PER_CUBE = 2000000;

function main() {
  buildTables();
  for (const id of readdirSync(INPUT).sort()) {
    const text = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim();
    const cube = cubeFromFacelets(text);
    let moves = [];
    if (cube !== null) {
      const solver = new Solver(NODES_PER_CUBE);
      const sol = solver.solve(cube);
      if (sol !== null) {
        // Verify by replay before writing: a wrong answer scores 0.
        let check = cube;
        for (const m of sol) check = applyMove(check, m);
        if (isSolved(check)) moves = sol;
      }
    }
    mkdirSync(join(OUTPUT, id), { recursive: true });
    writeFileSync(join(OUTPUT, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}
main();
