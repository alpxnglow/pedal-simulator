// Dense LU with partial pivoting, row-major Float64Array storage.
// Pedal circuits give matrices of roughly 5-40 rows, where dense beats sparse.

/** Factor A (n x n) in place as PA = LU. Returns false if singular. */
export function luFactor(A, n, perm) {
  for (let i = 0; i < n; i++) perm[i] = i;
  for (let k = 0; k < n; k++) {
    let p = k, max = Math.abs(A[k * n + k]);
    for (let r = k + 1; r < n; r++) {
      const m = Math.abs(A[r * n + k]);
      if (m > max) { max = m; p = r; }
    }
    if (!(max > 1e-30) || max === Infinity) return false;
    if (p !== k) {
      for (let c = 0; c < n; c++) {
        const t = A[k * n + c]; A[k * n + c] = A[p * n + c]; A[p * n + c] = t;
      }
      const t = perm[k]; perm[k] = perm[p]; perm[p] = t;
    }
    const inv = 1 / A[k * n + k];
    for (let r = k + 1; r < n; r++) {
      const f = A[r * n + k] * inv;
      if (f === 0) continue;
      A[r * n + k] = f;
      for (let c = k + 1; c < n; c++) A[r * n + c] -= f * A[k * n + c];
    }
  }
  return true;
}

/** Solve using luFactor output. b is read, x receives the solution. */
export function luSolve(LU, n, perm, b, x) {
  for (let i = 0; i < n; i++) {
    let s = b[perm[i]];
    for (let c = 0; c < i; c++) s -= LU[i * n + c] * x[c];
    x[i] = s;
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i];
    for (let c = i + 1; c < n; c++) s -= LU[i * n + c] * x[c];
    x[i] = s / LU[i * n + i];
  }
}

/** Solve A x = b, destroying both; the solution is left in b. For the small
 *  Newton systems solved every sample. Returns false if singular. */
export function solveInPlace(A, b, n) {
  for (let k = 0; k < n; k++) {
    let p = k, max = Math.abs(A[k * n + k]);
    for (let r = k + 1; r < n; r++) {
      const m = Math.abs(A[r * n + k]);
      if (m > max) { max = m; p = r; }
    }
    if (!(max > 1e-300)) return false;
    if (p !== k) {
      for (let c = k; c < n; c++) {
        const t = A[k * n + c]; A[k * n + c] = A[p * n + c]; A[p * n + c] = t;
      }
      const t = b[k]; b[k] = b[p]; b[p] = t;
    }
    const inv = 1 / A[k * n + k];
    for (let r = k + 1; r < n; r++) {
      const f = A[r * n + k] * inv;
      if (f === 0) continue;
      for (let c = k + 1; c < n; c++) A[r * n + c] -= f * A[k * n + c];
      b[r] -= f * b[k];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= A[i * n + c] * b[c];
    b[i] = s / A[i * n + i];
  }
  return true;
}
