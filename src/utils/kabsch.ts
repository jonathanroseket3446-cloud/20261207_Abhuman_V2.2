/**
 * Framework-Anchored Kabsch 3D Rigid-Body Superposition for Antibody PDBs.
 *
 * Aligns a candidate antibody PDB (Chain A = VH, Chain B = VL) onto the Parental Murine
 * template PDB using conserved non-CDR Framework C-alpha atoms so that CDR loop shifts
 * and back-mutation sidechain orientations are directly comparable in 3D space.
 */

export interface CdrInterval {
  name: string;
  start: number;
  end: number;
}

export interface KabschResult {
  alignedCandidatePdb: string;
  frameworkCaRmsd: number;
  allCaRmsd: number;
  cdrCaRmsd: number | null;
  matchedFrameworkAtoms: number;
  perCdrCaRmsd: Array<{ chain: 'VH' | 'VL'; name: string; rmsd: number }>;
  perResidueCaShift: Record<string, number>; // key: "A:72" -> Euclidean C-alpha shift (Å)
}

type Vec3 = [number, number, number];
type Mat3 = [Vec3, Vec3, Vec3];

interface CaAtom {
  key: string; // e.g. "A:97"
  chain: string;
  resSeq: number;
  coord: Vec3;
}

function extractCaAtoms(pdbText: string): Map<string, CaAtom> {
  const map = new Map<string, CaAtom>();
  const lines = pdbText.split(/\r?\n/);
  for (const line of lines) {
    if (!line.startsWith('ATOM  ')) continue;
    const atomName = line.slice(12, 16).trim();
    if (atomName !== 'CA') continue;
    const altLoc = line[16];
    if (altLoc && altLoc !== ' ' && altLoc !== 'A') continue;
    const chain = (line[21] || 'A').trim() || 'A';
    const resSeq = parseInt(line.slice(22, 26).trim(), 10);
    const x = parseFloat(line.slice(30, 38));
    const y = parseFloat(line.slice(38, 46));
    const z = parseFloat(line.slice(46, 54));
    if (!Number.isFinite(resSeq) || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      continue;
    }
    const key = `${chain}:${resSeq}`;
    if (!map.has(key)) {
      map.set(key, { key, chain, resSeq, coord: [x, y, z] });
    }
  }
  return map;
}

function mat3Mul(A: Mat3, B: Mat3): Mat3 {
  const C: Mat3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      C[i][j] = A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j];
    }
  }
  return C;
}

function mat3Transpose(A: Mat3): Mat3 {
  return [
    [A[0][0], A[1][0], A[2][0]],
    [A[0][1], A[1][1], A[2][1]],
    [A[0][2], A[1][2], A[2][2]],
  ];
}

function mat3Det(M: Mat3): number {
  return (
    M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) -
    M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) +
    M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0])
  );
}

function mat3VecMul(M: Mat3, v: Vec3): Vec3 {
  return [
    M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
    M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
    M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
  ];
}

/**
 * Symmetric 3x3 eigendecomposition via Jacobi rotations.
 * Returns eigenvalues sorted descending and orthonormal eigenvectors as columns of V.
 */
function jacobiEigen3x3(S: Mat3): { values: Vec3; vectors: Mat3 } {
  const A: Mat3 = [
    [S[0][0], S[0][1], S[0][2]],
    [S[1][0], S[1][1], S[1][2]],
    [S[2][0], S[2][1], S[2][2]],
  ];
  const V: Mat3 = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];

  for (let iter = 0; iter < 50; iter += 1) {
    // Find largest off-diagonal element
    let p = 0;
    let q = 1;
    let maxVal = Math.abs(A[0][1]);
    if (Math.abs(A[0][2]) > maxVal) {
      maxVal = Math.abs(A[0][2]);
      p = 0;
      q = 2;
    }
    if (Math.abs(A[1][2]) > maxVal) {
      maxVal = Math.abs(A[1][2]);
      p = 1;
      q = 2;
    }
    if (maxVal < 1e-12) break;

    const app = A[p][p];
    const aqq = A[q][q];
    const apq = A[p][q];
    const phi = 0.5 * Math.atan2(2 * apq, aqq - app);
    const c = Math.cos(phi);
    const s = Math.sin(phi);

    for (let i = 0; i < 3; i += 1) {
      if (i !== p && i !== q) {
        const aip = A[i][p];
        const aiq = A[i][q];
        A[i][p] = c * aip - s * aiq;
        A[p][i] = A[i][p];
        A[i][q] = s * aip + c * aiq;
        A[q][i] = A[i][q];
      }
    }

    A[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    A[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    A[p][q] = 0;
    A[q][p] = 0;

    for (let i = 0; i < 3; i += 1) {
      const vip = V[i][p];
      const viq = V[i][q];
      V[i][p] = c * vip - s * viq;
      V[i][q] = s * vip + c * viq;
    }
  }

  // Sort eigenvalues descending
  const order = [0, 1, 2].sort((i, j) => A[j][j] - A[i][i]);
  const values: Vec3 = [A[order[0]][order[0]], A[order[1]][order[1]], A[order[2]][order[2]]];
  const vectors: Mat3 = [
    [V[0][order[0]], V[0][order[1]], V[0][order[2]]],
    [V[1][order[0]], V[1][order[1]], V[1][order[2]]],
    [V[2][order[0]], V[2][order[1]], V[2][order[2]]],
  ];
  return { values, vectors };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm(v: Vec3): number {
  return Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
}

function normalize(v: Vec3): Vec3 {
  const n = norm(v);
  return n > 1e-12 ? [v[0] / n, v[1] / n, v[2] / n] : [1, 0, 0];
}

/**
 * Computes optimal rigid-body rotation R and translation t such that
 * R * mobile[i] + t ≈ target[i] minimizing sum of squared distances.
 */
function computeKabschTransform(
  mobile: Vec3[],
  target: Vec3[]
): { R: Mat3; t: Vec3 } {
  const n = mobile.length;
  if (n < 3) {
    return {
      R: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      t: [0, 0, 0],
    };
  }

  const cM: Vec3 = [0, 0, 0];
  const cT: Vec3 = [0, 0, 0];
  for (let i = 0; i < n; i += 1) {
    cM[0] += mobile[i][0];
    cM[1] += mobile[i][1];
    cM[2] += mobile[i][2];
    cT[0] += target[i][0];
    cT[1] += target[i][1];
    cT[2] += target[i][2];
  }
  cM[0] /= n;
  cM[1] /= n;
  cM[2] /= n;
  cT[0] /= n;
  cT[1] /= n;
  cT[2] /= n;

  // Covariance matrix H = sum( (m_i - cM) * (t_i - cT)^T ) -> H_ab = sum(P_ia * Q_ib)
  // We want R maximizing tr(R * H) -> R = V * U^T where H = U * S * V^T
  // Equivalently for M = Q^T * P (target * mobile^T): M = U_m * S * V_m^T, R = U_m * diag(1,1,d) * V_m^T
  const M: Mat3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < n; i += 1) {
    const px = mobile[i][0] - cM[0];
    const py = mobile[i][1] - cM[1];
    const pz = mobile[i][2] - cM[2];
    const qx = target[i][0] - cT[0];
    const qy = target[i][1] - cT[1];
    const qz = target[i][2] - cT[2];

    M[0][0] += qx * px;
    M[0][1] += qx * py;
    M[0][2] += qx * pz;
    M[1][0] += qy * px;
    M[1][1] += qy * py;
    M[1][2] += qy * pz;
    M[2][0] += qz * px;
    M[2][1] += qz * py;
    M[2][2] += qz * pz;
  }

  // SVD via symmetric M^T * M = V * Sigma^2 * V^T
  const MtM = mat3Mul(mat3Transpose(M), M);
  const { values, vectors: V } = jacobiEigen3x3(MtM);

  // Ensure V is right-handed
  if (mat3Det(V) < 0) {
    V[0][2] = -V[0][2];
    V[1][2] = -V[1][2];
    V[2][2] = -V[2][2];
  }

  const v0: Vec3 = [V[0][0], V[1][0], V[2][0]];
  const v1: Vec3 = [V[0][1], V[1][1], V[2][1]];
  const v2: Vec3 = [V[0][2], V[1][2], V[2][2]];

  const u0 = normalize(mat3VecMul(M, v0));
  let u1: Vec3;
  if (values[1] > 1e-10) {
    const rawU1 = mat3VecMul(M, v1);
    // Gram-Schmidt orthogonalize against u0
    const dot01 = rawU1[0] * u0[0] + rawU1[1] * u0[1] + rawU1[2] * u0[2];
    u1 = normalize([rawU1[0] - dot01 * u0[0], rawU1[1] - dot01 * u0[1], rawU1[2] - dot01 * u0[2]]);
  } else {
    const arb: Vec3 = Math.abs(u0[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    u1 = normalize(cross(u0, arb));
  }
  const u2 = normalize(cross(u0, u1));

  const U: Mat3 = [
    [u0[0], u1[0], u2[0]],
    [u0[1], u1[1], u2[1]],
    [u0[2], u1[2], u2[2]],
  ];

  // Since U has det=+1 (u2 = u0 x u1) and V has det=+1, R = U * V^T is guaranteed proper rotation det=+1
  // and matches U_svd * diag(1, 1, det(U_svd * V^T)) * V^T identically.
  const R = mat3Mul(U, mat3Transpose(V));

  const rcM = mat3VecMul(R, cM);
  const t: Vec3 = [cT[0] - rcM[0], cT[1] - rcM[1], cT[2] - rcM[2]];

  return { R, t };
}

function formatCoord8(val: number): string {
  const s = val.toFixed(3);
  return s.length >= 8 ? s.slice(0, 8) : s.padStart(8, ' ');
}

function transformPdbCoordinates(pdbText: string, R: Mat3, t: Vec3): string {
  const lines = pdbText.split(/\r?\n/);
  const out: string[] = new Array(lines.length);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if ((line.startsWith('ATOM  ') || line.startsWith('HETATM')) && line.length >= 54) {
      const x = parseFloat(line.slice(30, 38));
      const y = parseFloat(line.slice(38, 46));
      const z = parseFloat(line.slice(46, 54));
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        const [nx, ny, nz] = mat3VecMul(R, [x, y, z]);
        out[i] =
          line.slice(0, 30) +
          formatCoord8(nx + t[0]) +
          formatCoord8(ny + t[1]) +
          formatCoord8(nz + t[2]) +
          line.slice(54);
        continue;
      }
    }
    out[i] = line;
  }
  return out.join('\n');
}

function computeRmsdPairs(
  pairs: Array<{ mobile: Vec3; target: Vec3 }>,
  R: Mat3,
  t: Vec3
): number {
  if (pairs.length === 0) return 0;
  let sumSq = 0;
  for (const { mobile, target } of pairs) {
    const r = mat3VecMul(R, mobile);
    const dx = r[0] + t[0] - target[0];
    const dy = r[1] + t[1] - target[1];
    const dz = r[2] + t[2] - target[2];
    sumSq += dx * dx + dy * dy + dz * dz;
  }
  return Math.sqrt(sumSq / pairs.length);
}

/**
 * Superposes `candidatePdb` onto `parentalPdb` anchored on conserved Framework C-alpha atoms.
 */
export function superposeCandidateOntoParental(
  parentalPdb: string,
  candidatePdb: string,
  cdrs: { vh: CdrInterval[]; vl: CdrInterval[] }
): KabschResult {
  const parCa = extractCaAtoms(parentalPdb);
  const candCa = extractCaAtoms(candidatePdb);

  const isCdrPos = (chain: string, resSeq: number): boolean => {
    const list = chain === 'A' ? cdrs.vh : chain === 'B' ? cdrs.vl : [];
    return list.some((c) => resSeq >= c.start && resSeq <= c.end);
  };

  const frameworkPairs: Array<{ mobile: Vec3; target: Vec3 }> = [];
  const allPairs: Array<{ mobile: Vec3; target: Vec3 }> = [];
  const cdrPairs: Array<{ mobile: Vec3; target: Vec3 }> = [];

  for (const [key, pAtom] of parCa.entries()) {
    const cAtom = candCa.get(key);
    if (!cAtom) continue;
    const pair = { mobile: cAtom.coord, target: pAtom.coord };
    allPairs.push(pair);
    if (isCdrPos(pAtom.chain, pAtom.resSeq)) {
      cdrPairs.push(pair);
    } else {
      frameworkPairs.push(pair);
    }
  }

  const fitPairs = frameworkPairs.length >= 12 ? frameworkPairs : allPairs;
  const { R, t } = computeKabschTransform(
    fitPairs.map((p) => p.mobile),
    fitPairs.map((p) => p.target)
  );

  const alignedCandidatePdb = transformPdbCoordinates(candidatePdb, R, t);
  const frameworkCaRmsd = computeRmsdPairs(fitPairs, R, t);
  const allCaRmsd = computeRmsdPairs(allPairs, R, t);
  const cdrCaRmsd = cdrPairs.length > 0 ? computeRmsdPairs(cdrPairs, R, t) : null;

  const perCdrCaRmsd: Array<{ chain: 'VH' | 'VL'; name: string; rmsd: number }> = [];
  for (const [chainType, chainId, intervals] of [
    ['VH', 'A', cdrs.vh] as const,
    ['VL', 'B', cdrs.vl] as const,
  ]) {
    for (const c of intervals) {
      const segPairs: Array<{ mobile: Vec3; target: Vec3 }> = [];
      for (let pos = c.start; pos <= c.end; pos += 1) {
        const key = `${chainId}:${pos}`;
        const pAtom = parCa.get(key);
        const cAtom = candCa.get(key);
        if (pAtom && cAtom) {
          segPairs.push({ mobile: cAtom.coord, target: pAtom.coord });
        }
      }
      if (segPairs.length > 0) {
        perCdrCaRmsd.push({
          chain: chainType,
          name: `${chainType}-${c.name}`,
          rmsd: computeRmsdPairs(segPairs, R, t),
        });
      }
    }
  }

  const perResidueCaShift: Record<string, number> = {};
  for (const [key, pAtom] of parCa.entries()) {
    const cAtom = candCa.get(key);
    if (!cAtom) continue;
    const rot = mat3VecMul(R, cAtom.coord);
    const dx = rot[0] + t[0] - pAtom.coord[0];
    const dy = rot[1] + t[1] - pAtom.coord[1];
    const dz = rot[2] + t[2] - pAtom.coord[2];
    perResidueCaShift[key] = Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  return {
    alignedCandidatePdb,
    frameworkCaRmsd,
    allCaRmsd,
    cdrCaRmsd,
    matchedFrameworkAtoms: fitPairs.length,
    perCdrCaRmsd,
    perResidueCaShift,
  };
}
