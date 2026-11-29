// Rubik's Cube solver: Kociemba's two-phase algorithm, written from the
// algorithm's design and from a geometric model of the cube.
//
// One program answers all 10 instances of a set in one run. Each instance is a
// scrambled 3x3x3 cube (cube.txt: a 54-letter facelet string); the program
// writes a move string that solves it, as short as it can find in the
// half-turn metric. It searches with a fixed node budget per view, never the
// clock, so two executions write the same bytes.
//
// How it works:
//   - The cube is modelled from 3D geometry: each of the 54 facelets has a
//     normal and a position, which derives the cubie groupings, the six face
//     turns, whole-cube rotations and the facelet/cubie conversions.
//   - Phase 1 reaches the subgroup <U, D, R2, F2, L2, B2> (twist, flip and
//     slice all zero), guided by two combined pruning tables built by
//     breadth-first search. Phase 2 solves inside the subgroup, guided by two
//     more pruning tables. Both phases are iterative-deepening search with
//     the standard move restrictions (no face twice running, opposite faces in
//     one order), and the search keeps the shortest solution it finds.
//   - Each cube is tried from six views: the three choices of phase-2 axis,
//     each on the cube and on its inverse. A view's solution is mapped back
//     to the original cube (faces renamed, or the move list inverted).
//
// Node 22 runs this file directly (plain JavaScript in a .ts file). Only the
// Node built-ins are used; nothing is installed and nothing is read except
// the instances under the input directory.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ geometry

const FACES = 'URFDLB';

// Outward normal of each face: U, R, F, D, L, B.
const NRM = [
  [0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1],
];
// Picture "down" (row direction) for each face.
const DWN = [
  [0, 0, 1], [0, -1, 0], [0, -1, 0], [0, 0, -1], [0, -1, 0], [0, -1, 0],
];
// Picture "right" (column direction) for each face.
const RGT = [
  [1, 0, 0], [0, 0, -1], [1, 0, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0],
];

const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vscale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const vkey = (a) => a[0] + ',' + a[1] + ',' + a[2];

// Facelet geometry: normal and position of each of the 54 facelets.
// Facelet index = face*9 + row*3 + col, rows top-to-bottom and columns
// left-to-right as the face is seen from outside (U up for the side faces;
// F at the bottom of U's picture, F at the top of D's).
const FL_NRM = new Array(54);
const FL_POS = new Array(54);
for (let f = 0; f < 6; f++) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const i = f * 9 + r * 3 + c;
      FL_NRM[i] = NRM[f];
      FL_POS[i] = vadd(vadd(NRM[f], vscale(DWN[f], r - 1)), vscale(RGT[f], c - 1));
    }
  }
}
const BY_NORM_POS = new Map();
for (let i = 0; i < 54; i++) BY_NORM_POS.set(vkey(FL_NRM[i]) + '|' + vkey(FL_POS[i]), i);

// Rotate vector v by k quarter turns about axis a (0=x, 1=y, 2=z), right-hand
// rule: one step is +90 degrees about the +axis.
function rotVec(v, a, k) {
  let [x, y, z] = v;
  k = ((k % 4) + 4) % 4;
  for (let i = 0; i < k; i++) {
    if (a === 0) [y, z] = [-z, y];
    else if (a === 1) [x, z] = [z, -x];
    else [x, y] = [-y, x];
  }
  return [x, y, z];
}

// Permutation of the 54 facelets for a rotation about axis a by k quarter
// turns: perm[i] = destination index of facelet i.
function rotationPerm(a, k) {
  const p = new Array(54);
  for (let i = 0; i < 54; i++) {
    const n2 = rotVec(FL_NRM[i], a, k);
    const q2 = rotVec(FL_POS[i], a, k);
    p[i] = BY_NORM_POS.get(vkey(n2) + '|' + vkey(q2));
  }
  return p;
}

// Permutation for a clockwise quarter turn of face f as seen from outside:
// rotate the layer (facelets whose position has component 1 along the face
// normal) by -1 quarter turn about the face normal.
function faceTurnPerm(f) {
  const n = NRM[f];
  const axis = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2;
  const sign = n[axis];
  const k = -sign;
  const p = new Array(54);
  for (let i = 0; i < 54; i++) {
    const pos = FL_POS[i];
    const along = pos[axis] * sign;
    if (along === 1) {
      const n2 = rotVec(FL_NRM[i], axis, k);
      const q2 = rotVec(pos, axis, k);
      p[i] = BY_NORM_POS.get(vkey(n2) + '|' + vkey(q2));
    } else {
      p[i] = i;
    }
  }
  return p;
}

const FACE_TURN_PERM = [0, 1, 2, 3, 4, 5].map(faceTurnPerm);

// Apply a facelet permutation to a facelet string: perm[i] = destination of
// facelet i.
function applyFaceletPerm(s, perm) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = s[i];
  return out.join('');
}

// ---- cubie groupings, derived by grouping facelets by position ----

// Quadrant of (x, z): (1,1)->0, (-1,1)->1, (-1,-1)->2, (1,-1)->3, and the
// edge directions (1,0)->0, (0,1)->1, (-1,0)->2, (0,-1)->3.
function quad(x, z) {
  if (x === 1 && z === 1) return 0;
  if (x === -1 && z === 1) return 1;
  if (x === -1 && z === -1) return 2;
  if (x === 1 && z === -1) return 3;
  if (x === 1) return 0;
  if (z === 1) return 1;
  if (x === -1) return 2;
  return 3;
}

// Faces around the vertical axis in cyclic order R -> F -> L -> B.
const CYCLE = [1, 2, 4, 5];
function orderCornerFacelets(fls) {
  // First the U/D facelet, then the other two following the face cycle
  // (R,F,L,B) for U corners, reversed for D corners.
  const ud = fls.find((i) => FL_NRM[i][1] !== 0);
  const rest = fls.filter((i) => i !== ud);
  const isU = FL_NRM[ud][1] === 1;
  const cyc = isU ? CYCLE : [1, 5, 4, 2];
  const [a, b] = rest;
  const fa = (a / 9) | 0;
  const fb = (b / 9) | 0;
  const ia = cyc.indexOf(fa);
  const first = cyc[(ia + 1) % 4] === fb ? a : b;
  const second = first === a ? b : a;
  return [ud, first, second];
}

function orderEdgeFacelets(fls) {
  // First the U/D facelet if there is one, else the F/B facelet.
  const ud = fls.find((i) => FL_NRM[i][1] !== 0);
  if (ud !== undefined) return [ud, fls.find((i) => i !== ud)];
  const fb = fls.find((i) => FL_NRM[i][2] !== 0);
  return [fb, fls.find((i) => i !== fb)];
}

const cornerGroups = new Map();
const edgeGroups = new Map();
for (let i = 0; i < 54; i++) {
  const pos = FL_POS[i];
  const nz = (pos[0] !== 0 ? 1 : 0) + (pos[1] !== 0 ? 1 : 0) + (pos[2] !== 0 ? 1 : 0);
  if (nz === 3) {
    const k = groupKey(pos);
    if (!cornerGroups.has(k)) cornerGroups.set(k, []);
    cornerGroups.get(k).push(i);
  } else if (nz === 2) {
    const k = groupKey(pos);
    if (!edgeGroups.has(k)) edgeGroups.set(k, []);
    edgeGroups.get(k).push(i);
  }
}
function groupKey(pos) {
  return vkey(pos);
}
function layerOf(pos) {
  return pos[1] === 1 ? 0 : pos[1] === -1 ? 1 : 2;
}

// Corners sorted: U layer first, then D; within a layer by quadrant of (x, z).
// Edges sorted: U layer, D layer, middle layer; within a layer by quadrant.
const CORNER_FACELET = [...cornerGroups.entries()]
  .sort((a, b) => {
    const pa = a[0].split(',').map(Number);
    const pb = b[0].split(',').map(Number);
    return layerOf(pa) - layerOf(pb) || quad(pa[0], pa[2]) - quad(pb[0], pb[2]);
  })
  .map(([, fls]) => orderCornerFacelets(fls));
const EDGE_FACELET = [...edgeGroups.entries()]
  .sort((a, b) => {
    const pa = a[0].split(',').map(Number);
    const pb = b[0].split(',').map(Number);
    return layerOf(pa) - layerOf(pb) || quad(pa[0], pa[2]) - quad(pb[0], pb[2]);
  })
  .map(([, fls]) => orderEdgeFacelets(fls));

// A cubie's colour triple is the face letters of its home facelets, in order.
const CORNER_COLOR = CORNER_FACELET.map((fls) => fls.map((i) => FACES[(i / 9) | 0]).join(''));
const EDGE_COLOR = EDGE_FACELET.map((fls) => fls.map((i) => FACES[(i / 9) | 0]).join(''));

const SOLVED_FACELETS = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';

// ---- cubie state ----

function solvedCubie() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// Apply move-state m to state c (m is itself a cubie state: the state one
// move makes). The cubie now at position `to` is the one m took from m.cp[to]
// in c, twisted by m.co[to].
function multiply(c, m) {
  const cp = new Array(8);
  const co = new Array(8);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + m.co[to]) % 3;
  }
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + m.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
    }
  }
  return out.join('');
}

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  for (let i = 0; i < 8; i++) {
    const fls = CORNER_FACELET[i];
    let ori = -1;
    for (let n = 0; n < 3; n++) {
      const ch = s[fls[n]];
      if (ch === 'U' || ch === 'D') { ori = n; break; }
    }
    if (ori < 0) return null;
    const triple = s[fls[ori]] + s[fls[(ori + 1) % 3]] + s[fls[(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(triple);
    if (j < 0) return null;
    c.cp[i] = j;
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const fls = EDGE_FACELET[i];
    const a = s[fls[0]];
    const b = s[fls[1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      o = 1;
    }
    if (j < 0) return null;
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// The six basic quarter turns as cubie states, derived from the facelet turns.
const BASIC = [0, 1, 2, 3, 4, 5].map((f) => {
  const moved = applyFaceletPerm(SOLVED_FACELETS, FACE_TURN_PERM[f]);
  const c = fromFacelets(moved);
  if (c === null) throw new Error('basic move derivation failed for face ' + f);
  return c;
});

// Move number m: face (m/3|0), power m%3 (0 quarter, 1 half, 2 counter-quarter).
function applyMove(c, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  let out = c;
  for (let k = 0; k < times; k++) out = multiply(out, BASIC[face]);
  return out;
}

function applyMoves(c, moves) {
  let out = c;
  for (const m of moves) out = applyMove(out, m);
  return out;
}

function moveName(m) {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

function parseMoves(text) {
  const out = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const mm = /^([URFDLB])([2']?)$/.exec(tok);
    if (mm === null) return null;
    out.push(FACES.indexOf(mm[1]) * 3 + (mm[2] === '' ? 0 : mm[2] === '2' ? 1 : 2));
  }
  return out;
}

// Inverse of a cubie state.
function invert(c) {
  const cp = new Array(8);
  const co = new Array(8);
  for (let i = 0; i < 8; i++) {
    cp[c.cp[i]] = i;
    co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 12; i++) {
    ep[c.ep[i]] = i;
    eo[c.ep[i]] = (2 - c.eo[i]) % 2;
  }
  return { cp, co, ep, eo };
}

// Whole-cube rotations: rot(axis, k) for k quarter turns.
// perm[i] = destination index of facelet i.
// moveMap[newFace] = oldFace (a move on newFace in the rotated frame is a move
//   on oldFace in the original frame).
// faceMap[oldFace] = newFace (the face oldFace's stickers move to).
function rotation(a, k) {
  const perm = rotationPerm(a, k);
  const moveMap = new Array(6);
  const faceMap = new Array(6);
  for (let f = 0; f < 6; f++) {
    const dest = perm[f * 9 + 4];
    moveMap[(dest / 9) | 0] = f;
    faceMap[f] = (dest / 9) | 0;
  }
  return { perm, moveMap, faceMap };
}

// Relabel a cube state by a rotation: the rotated cube expressed in the
// canonical frame. Positions permute by perm and colours rename by faceMap.
function relabel(s, rot) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    out[rot.perm[i]] = FACES[rot.faceMap[FACES.indexOf(s[i])]];
  }
  return out.join('');
}

// ------------------------------------------------------------- combinatorics

function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) { s *= n - i; s /= i + 1; }
  return s;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// Rank of the sorted positions p[0..k-1] chosen from n (combinadic).
function combRank(pos, k) {
  let r = 0;
  for (let i = 0; i < k; i++) r += cnk(pos[i], i + 1);
  return r;
}

// Positions of the rank-th k-combination of n, in increasing order.
function combUnrank(rank, k, n) {
  const pos = new Array(k);
  let x = k;
  for (let p = n - 1; p >= 0 && x > 0; p--) {
    const c = cnk(p, x);
    if (rank >= c) { rank -= c; pos[--x] = p; }
  }
  return pos;
}

// Lehmer rank of a permutation (array of distinct values 0..n-1).
function lehmerRank(a) {
  const n = a.length;
  let r = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) smaller++;
    r = r * (n - i) + smaller;
  }
  return r;
}

// The rank-th permutation of 0..n-1.
function lehmerUnrank(rank, n) {
  const items = Array.from({ length: n }, (_, i) => i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rank / f) | 0;
    rank -= q * f;
    out[i] = items.splice(q, 1)[0];
  }
  return out;
}

// --------------------------------------------------------------- coordinates

// twist: corner orientation of the first 7 corners, base 3 -> 0..2186.
function twistGet(c) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}
function twistSet(v) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = v % 3; sum += co[i]; v = (v / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

// flip: edge orientation of the first 11 edges, base 2 -> 0..2047.
function flipGet(c) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}
function flipSet(v) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = v % 2; sum += eo[i]; v = (v / 2) | 0; }
  eo[11] = (2 - (sum % 2)) % 2;
  return eo;
}

// slice: which 4 of the 12 edge slots hold the slice edges (8..11) -> 0..494.
// Ranked by the positions of the eight non-slice edges, so the solved cube
// (non-slice edges in slots 0..7) has slice 0.
function sliceGet(c) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] < 8) pos.push(i);
  return combRank(pos, 8);
}

// slicePerm: order of the 4 slice edges within their slots -> 0..23.
function slicePermGet(c) {
  const seq = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) seq.push(c.ep[i] - 8);
  return lehmerRank(seq);
}

// cornerPerm: Lehmer code of the corner permutation -> 0..40319.
function cornerPermGet(c) {
  return lehmerRank(c.cp);
}

// udEdgePerm: Lehmer code of the 8 U/D edges (0..7) within slots 0..7
// -> 0..40319. Only meaningful while the slice edges sit in the slice slots.
function udEdgePermGet(c) {
  return lehmerRank(c.ep.slice(0, 8));
}

// -------------------------------------------------------------- move tables

// Phase-2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];

function buildMoveTables() {
  const T = {};
  // twist: apply a basic move's corner part to the orientation vector.
  T.twist = new Int32Array(2187 * 18);
  for (let v = 0; v < 2187; v++) {
    const co = twistSet(v);
    for (let m = 0; m < 18; m++) {
      const b = BASIC[(m / 3) | 0];
      const times = (m % 3) + 1;
      let cur = co;
      for (let k = 0; k < times; k++) {
        const next = new Array(8);
        for (let to = 0; to < 8; to++) next[to] = (cur[b.cp[to]] + b.co[to]) % 3;
        cur = next;
      }
      let w = 0;
      for (let i = 0; i < 7; i++) w = 3 * w + cur[i];
      T.twist[v * 18 + m] = w;
    }
  }
  // flip: same for edges.
  T.flip = new Int32Array(2048 * 18);
  for (let v = 0; v < 2048; v++) {
    const eo = flipSet(v);
    for (let m = 0; m < 18; m++) {
      const b = BASIC[(m / 3) | 0];
      const times = (m % 3) + 1;
      let cur = eo;
      for (let k = 0; k < times; k++) {
        const next = new Array(12);
        for (let to = 0; to < 12; to++) next[to] = (cur[b.ep[to]] + b.eo[to]) % 2;
        cur = next;
      }
      let w = 0;
      for (let i = 0; i < 11; i++) w = 2 * w + cur[i];
      T.flip[v * 18 + m] = w;
    }
  }
  // slice: track the 8 non-slice-edge slots through the edge permutation.
  // invEp[p] = the slot a cubie at p moves to under the move.
  T.slice = new Int32Array(495 * 18);
  const invEp = new Array(12);
  for (let m = 0; m < 18; m++) {
    const b = BASIC[(m / 3) | 0];
    const times = (m % 3) + 1;
    let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    for (let k = 0; k < times; k++) {
      const next = new Array(12);
      for (let to = 0; to < 12; to++) next[to] = ep[b.ep[to]];
      ep = next;
    }
    for (let to = 0; to < 12; to++) invEp[ep[to]] = to;
    for (let v = 0; v < 495; v++) {
      const pos = combUnrank(v, 8, 12);
      const np = pos.map((p) => invEp[p]).sort((a, b2) => a - b2);
      T.slice[v * 18 + m] = combRank(np, 8);
    }
  }
  // cornerPerm: Lehmer code transitions (corners never leave the corner slots).
  T.cornerPerm = new Int32Array(40320 * 18);
  for (let v = 0; v < 40320; v++) {
    const cp = lehmerUnrank(v, 8);
    for (let m = 0; m < 18; m++) {
      const b = BASIC[(m / 3) | 0];
      const times = (m % 3) + 1;
      let cur = cp;
      for (let k = 0; k < times; k++) {
        const next = new Array(8);
        for (let to = 0; to < 8; to++) next[to] = cur[b.cp[to]];
        cur = next;
      }
      T.cornerPerm[v * 18 + m] = lehmerRank(cur);
    }
  }
  // udEdgePerm: Lehmer code of the U/D edges within slots 0..7. This
  // coordinate only means something while the slice edges sit in the slice
  // slots, so its transitions are built for the phase-2 moves only (which
  // keep the partition). Built through the full 12-slot edge array so half
  // turns that swap a U/D edge with its D counterpart come out right.
  T.udEdgePerm = new Int32Array(40320 * 18);
  for (let v = 0; v < 40320; v++) {
    const ep8 = lehmerUnrank(v, 8);
    const ep12 = ep8.concat([8, 9, 10, 11]);
    for (const m of MOVES2) {
      const b = BASIC[(m / 3) | 0];
      const times = (m % 3) + 1;
      let cur = ep12;
      for (let k = 0; k < times; k++) {
        const next = new Array(12);
        for (let to = 0; to < 12; to++) next[to] = cur[b.ep[to]];
        cur = next;
      }
      T.udEdgePerm[v * 18 + m] = lehmerRank(cur.slice(0, 8));
    }
  }
  // slicePerm: order of the 4 slice edges within slots 8..11. Also only
  // defined while the partition holds, so built for the phase-2 moves only.
  T.slicePerm = new Int32Array(24 * 18);
  for (let v = 0; v < 24; v++) {
    const sp = lehmerUnrank(v, 4);
    for (const m of MOVES2) {
      const b = BASIC[(m / 3) | 0];
      const times = (m % 3) + 1;
      let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8 + sp[0], 8 + sp[1], 8 + sp[2], 8 + sp[3]];
      for (let k = 0; k < times; k++) {
        const next = new Array(12);
        for (let to = 0; to < 12; to++) next[to] = ep[b.ep[to]];
        ep = next;
      }
      const seq = [ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8];
      T.slicePerm[v * 18 + m] = lehmerRank(seq);
    }
  }
  return T;
}

// ----------------------------------------------------------- pruning tables

// Breadth-first search over a coordinate pair; table[i] is the fewest moves
// from the solved pair to i. `next(i, m)` is the pair after move m.
function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0, done = 1;
  queue[tail++] = 0;
  let depth = 0;
  while (done < size) {
    depth++;
    const levelEnd = tail;
    while (head < levelEnd) {
      const i = queue[head++];
      for (let mi = 0; mi < moves.length; mi++) {
        const j = next(i, moves[mi]);
        if (table[j] === 255) {
          table[j] = depth;
          queue[tail++] = j;
          done++;
        }
      }
    }
    if (depth > 30) throw new Error('pruning BFS did not converge');
  }
  return table;
}

function buildPruningTables(T) {
  const P = {};
  const all18 = Array.from({ length: 18 }, (_, i) => i);
  // Phase 1: (twist, slice) and (flip, slice).
  P.sliceTwist = pruningTable(495 * 2187, all18, (i, m) => {
    const slice = i % 495;
    const twist = (i / 495) | 0;
    return T.twist[twist * 18 + m] * 495 + T.slice[slice * 18 + m];
  });
  P.sliceFlip = pruningTable(495 * 2048, all18, (i, m) => {
    const slice = i % 495;
    const flip = (i / 495) | 0;
    return T.flip[flip * 18 + m] * 495 + T.slice[slice * 18 + m];
  });
  // Phase 2: (cornerPerm, slicePerm) and (udEdgePerm, slicePerm), 10 moves.
  P.cornerSlice = pruningTable(40320 * 24, MOVES2, (i, m) => {
    const sp = i % 24;
    const cp = (i / 24) | 0;
    return T.cornerPerm[cp * 18 + m] * 24 + T.slicePerm[sp * 18 + m];
  });
  P.udEdgeSlice = pruningTable(40320 * 24, MOVES2, (i, m) => {
    const sp = i % 24;
    const ep = (i / 24) | 0;
    return T.udEdgePerm[ep * 18 + m] * 24 + T.slicePerm[sp * 18 + m];
  });
  return P;
}

// ------------------------------------------------------------------ search

const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move on face `last` (6 = none): no face twice running,
// opposite faces only in the order U-then-D, R-then-L, F-then-B.
function nextMoves(last, moves2) {
  const out = [];
  const pool = moves2 ? MOVES2 : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  for (const m of pool) {
    const f = (m / 3) | 0;
    if (last === 6) { out.push(m); continue; }
    if (f === last) continue;
    if (f === last - 3) continue;
    out.push(m);
  }
  return out;
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => nextMoves(last, false));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(last, true));

let T = null;
let P = null;

function initTables() {
  if (T !== null) return;
  T = buildMoveTables();
  P = buildPruningTables(T);
}

// Solve one cube state. Returns { moves, nodes }; moves is null when the node
// budget ran out before any solution of at most maxLength was found.
function solveCube(cube, { maxLength = 22, nodes = 2000000 } = {}) {
  initTables();
  const twist0 = twistGet(cube);
  const flip0 = flipGet(cube);
  const slice0 = sliceGet(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (twist, flip, slice) => {
    const a = P.sliceTwist[twist * 495 + slice];
    const b = P.sliceFlip[flip * 495 + slice];
    return a > b ? a : b;
  };
  const dist2 = (cp, ep, sp) => {
    const a = P.cornerSlice[cp * 24 + sp];
    const b = P.udEdgeSlice[ep * 24 + sp];
    return a > b ? a : b;
  };

  function phase2(depth, togo, cp, ep, sp, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return dist2(cp, ep, sp) === 0;
    if (dist2(cp, ep, sp) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.cornerPerm[cp * 18 + m], T.udEdgePerm[ep * 18 + m], T.slicePerm[sp * 18 + m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    // Replay the phase-1 path on the whole cube to get the phase-2
    // coordinates (the U/D-edge and slice-permutation coordinates only mean
    // something once the cube is in the subgroup, so they are read off the
    // replayed state).
    const after = applyMoves(cube, Array.from(path.subarray(0, d1)));
    const cp = cornerPermGet(after);
    const ep = udEdgePermGet(after);
    const sp = slicePermGet(after);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(cp, ep, sp);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, cp, ep, sp, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, twist, flip, slice, last) {
    if (++spent > nodes) { stop = true; return; }
    if (togo === 0) {
      if (dist1(twist, flip, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(twist, flip, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.twist[twist * 18 + m], T.flip[flip * 18 + m], T.slice[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) {
    phase1(0, d1, twist0, flip0, slice0, 6);
  }
  return { moves: best, nodes: spent };
}

// Whole-cube rotations that change the phase-2 axis: identity (U/D axis),
// rotate about the F axis (R/L becomes the U/D axis), rotate about the R
// axis (F/B axis).
const AXIS_ROTS = [
  { rot: null },
  { rot: rotation(2, 1) },
  { rot: rotation(0, 1) },
];

// Solve a cube by trying the views in order: each axis, the cube and its
// inverse. Each view gets its own node budget; the shortest solution over all
// views wins. Early exit when a solution of at most exitAt moves is found.
function solveMultiView(cube, { perViewNodes = 3000000, maxLength = 22, exitAt = 16 } = {}) {
  let best = null;
  let bestLen = maxLength + 1;
  let totalNodes = 0;
  const facelets = toFacelets(cube);
  for (const { rot } of AXIS_ROTS) {
    const viewFacelets = rot === null ? facelets : relabel(facelets, rot);
    const viewCube = fromFacelets(viewFacelets);
    for (const inv of [false, true]) {
      const target = inv ? invert(viewCube) : viewCube;
      const r = solveCube(target, { maxLength, nodes: perViewNodes });
      totalNodes += r.nodes;
      if (r.moves !== null && r.moves.length < bestLen) {
        // Map the solution back: inverse views invert the move list,
        // rotations rename the faces.
        let mapped = r.moves;
        if (inv) {
          mapped = mapped.slice().reverse().map((m) => {
            const f = (m / 3) | 0;
            const p = m % 3;
            return f * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
          });
        }
        if (rot !== null) {
          mapped = mapped.map((m) => rot.moveMap[(m / 3) | 0] * 3 + (m % 3));
        }
        best = mapped;
        bestLen = mapped.length;
        if (bestLen <= exitAt) return { moves: best, nodes: totalNodes };
      }
      if (bestLen <= exitAt) return { moves: best, nodes: totalNodes };
    }
  }
  return { moves: best, nodes: totalNodes };
}

// ------------------------------------------------------------------ driver

const PER_VIEW_NODES = 3000000;
const EXIT_AT = 16;
const MAX_LENGTH = 22;
const FALLBACK_NODES = 5000000;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(I).sort()) {
  let text = '\n';
  try {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(facelets);
    if (cube !== null) {
      let r = solveMultiView(cube, { perViewNodes: PER_VIEW_NODES, maxLength: MAX_LENGTH, exitAt: EXIT_AT });
      if (r.moves === null || !isSolved(applyMoves(cube, r.moves))) {
        const f = solveCube(cube, { maxLength: MAX_LENGTH, nodes: FALLBACK_NODES });
        if (f.moves !== null && isSolved(applyMoves(cube, f.moves))) r = f;
        else r = { moves: null };
      }
      if (r.moves !== null) text = r.moves.map(moveName).join(' ') + '\n';
    }
  } catch (e) {
    // Leave the empty, well-formed answer: this instance scores 0 but the
    // run still answers every instance in the stated format.
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), text);
}
