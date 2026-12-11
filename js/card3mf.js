/**
 * Client-side bi-colored Card-to-3MF vector compiler.
 * Works in Browser (<script>), Web Worker (importScripts), and Node.js (require).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    const earcutMod = require('./earcut.min.js');
    module.exports = factory(earcutMod.default || earcutMod);
  } else {
    const earcutFn = (root.earcut && root.earcut.default) || root.earcut;
    root.Card3MF = factory(earcutFn);
  }
})(typeof globalThis !== 'undefined' ? globalThis : self, function (earcut) {
  'use strict';

  // Standard Poker / MTG Card Dimensions in mm
  const CARD_WIDTH_MM = 63.0;
  const CARD_HEIGHT_MM = 88.0;
  const CARD_THICKNESS_MM = 0.40;
  const CORNER_RADIUS_MM = 3.0;
  const TARGET_ART_DEPTH_MM = 0.24;

  // High-res vector tracing grid (20 px per mm -> 1260 x 1760)
  const SCALE_PX_PER_MM = 20.0;
  const WORK_W = Math.round(CARD_WIDTH_MM * SCALE_PX_PER_MM);
  const WORK_H = Math.round(CARD_HEIGHT_MM * SCALE_PX_PER_MM);

  const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

  function clampNum(val, fallback, lo, hi) {
    const n = Number(val);
    return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : fallback;
  }

  function sanitizeHexColor(value, fallback) {
    if (typeof value === 'string' && HEX_COLOR_RE.test(value.trim())) {
      return value.trim().toUpperCase();
    }
    return fallback;
  }

  function round4(v) {
    return Math.round(v * 10000) / 10000;
  }

  function snapCardLayers(firstLayerMm, layerHeightMm, targetTotalMm = CARD_THICKNESS_MM, faceDown = true) {
    const nAfterFirst = Math.max(1, Math.floor((targetTotalMm - firstLayerMm) / layerHeightMm + 0.5 + 1e-9));
    const totalLayers = 1 + nAfterFirst;
    const totalMm = round4(firstLayerMm + nAfterFirst * layerHeightMm);

    let desiredEngrave;
    if (faceDown) {
      const extraArt = Math.max(0, Math.ceil((TARGET_ART_DEPTH_MM - firstLayerMm) / layerHeightMm - 1e-9));
      desiredEngrave = 1 + extraArt;
    } else {
      desiredEngrave = Math.max(1, Math.ceil(TARGET_ART_DEPTH_MM / layerHeightMm - 1e-9));
    }

    const engraveLayers = Math.max(1, Math.min(totalLayers - 1, desiredEngrave));
    const baseLayers = totalLayers - engraveLayers;

    let engraveDepthMm;
    let zSplit;
    if (faceDown) {
      engraveDepthMm = round4(firstLayerMm + (engraveLayers - 1) * layerHeightMm);
      zSplit = engraveDepthMm;
    } else {
      engraveDepthMm = round4(engraveLayers * layerHeightMm);
      zSplit = round4(totalMm - engraveDepthMm);
    }

    return {
      totalMm,
      totalLayers,
      engraveLayers,
      baseLayers,
      engraveDepthMm,
      zSplit
    };
  }

  function createRoundedCardMask(w, h, radiusPx, marginPx = 0) {
    const mask = new Uint8Array(w * h);
    const m = Math.max(0, Math.round(marginPx));
    const x0 = m;
    const y0 = m;
    const x1 = w - 1 - m;
    const y1 = h - 1 - m;

    if (x1 < x0 || y1 < y0) return mask;

    const maxR = Math.min(Math.floor((x1 - x0) / 2), Math.floor((y1 - y0) / 2));
    const r = Math.min(Math.max(0, Math.round(radiusPx) - m), maxR);
    const r2 = r * r;

    const cxL = x0 + r;
    const cxR = x1 - r;
    const cyT = y0 + r;
    const cyB = y1 - r;

    for (let y = y0; y <= y1; y++) {
      const row = y * w;
      const inTop = y < cyT;
      const inBot = y > cyB;
      if (!inTop && !inBot) {
        mask.fill(255, row + x0, row + x1 + 1);
        continue;
      }
      const dy = inTop ? (y - cyT) : (y - cyB);
      const dy2 = dy * dy;
      const dxMax = Math.floor(Math.sqrt(Math.max(0, r2 - dy2)));
      const startX = Math.max(x0, cxL - dxMax);
      const endX = Math.min(x1, cxR + dxMax);
      if (endX >= startX) {
        mask.fill(255, row + startX, row + endX + 1);
      }
    }
    return mask;
  }

  // --- Exact circular morphology via Felzenszwalb-Huttenlocher 1D squared EDT ---
  const EDT_INF = 1e9;

  function edt1d(f, d, v, z, n) {
    let k = 0;
    v[0] = 0;
    z[0] = -1e20;
    z[1] = 1e20;

    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = 1e20;
    }

    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const dx = q - v[k];
      d[q] = dx * dx + f[v[k]];
    }
  }

  function morphDiskStep(mask, w, h, radius, isErode) {
    if (radius <= 0) return new Uint8Array(mask);
    const total = w * h;
    const grid = new Float32Array(total);
    const maxDim = Math.max(w, h);
    const f = new Float64Array(maxDim);
    const d = new Float64Array(maxDim);
    const v = new Int32Array(maxDim);
    const z = new Float64Array(maxDim + 1);

    // For erode: compute distance to nearest 0 pixel; keep pixels with dist^2 > r^2.
    // For dilate: compute distance to nearest 255 pixel; keep pixels with dist^2 <= r^2.
    if (isErode) {
      for (let i = 0; i < total; i++) grid[i] = mask[i] > 0 ? EDT_INF : 0;
    } else {
      for (let i = 0; i < total; i++) grid[i] = mask[i] > 0 ? 0 : EDT_INF;
    }

    // Pass 1: columns
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
      edt1d(f, d, v, z, h);
      for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
    }

    // Pass 2: rows
    const out = new Uint8Array(total);
    const r2 = radius * radius;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) f[x] = grid[row + x];
      edt1d(f, d, v, z, w);
      if (isErode) {
        for (let x = 0; x < w; x++) out[row + x] = d[x] > r2 ? 255 : 0;
      } else {
        for (let x = 0; x < w; x++) out[row + x] = d[x] <= r2 ? 255 : 0;
      }
    }
    return out;
  }

  function morphOpenCloseDisk(mask, w, h, kernelDiam) {
    const radius = Math.floor(kernelDiam / 2);
    if (radius <= 0) return new Uint8Array(mask);
    let cur = morphDiskStep(mask, w, h, radius, true);   // erode
    cur = morphDiskStep(cur, w, h, radius, false);       // dilate (OPEN complete)
    cur = morphDiskStep(cur, w, h, radius, false);       // dilate
    cur = morphDiskStep(cur, w, h, radius, true);        // erode (CLOSE complete)
    return cur;
  }

  function removeTinyComponents(bin, w, h, minAreaPx2, targetVal) {
    if (minAreaPx2 <= 0) return;
    const total = w * h;
    const visited = new Uint8Array(total);
    const stack = new Int32Array(total);
    const comp = new Int32Array(total);
    const fillVal = 255 - targetVal;

    for (let idx = 0; idx < total; idx++) {
      if (visited[idx] || bin[idx] !== targetVal) continue;
      let sp = 0;
      let compLen = 0;
      visited[idx] = 1;
      stack[sp++] = idx;

      while (sp > 0) {
        const cur = stack[--sp];
        comp[compLen++] = cur;
        const cx = cur % w;
        const cy = (cur - cx) / w;
        const y0 = cy > 0 ? cy - 1 : 0;
        const y1 = cy + 1 < h ? cy + 1 : h - 1;
        const x0 = cx > 0 ? cx - 1 : 0;
        const x1 = cx + 1 < w ? cx + 1 : w - 1;

        for (let ny = y0; ny <= y1; ny++) {
          const row = ny * w;
          for (let nx = x0; nx <= x1; nx++) {
            const nIdx = row + nx;
            if (!visited[nIdx] && bin[nIdx] === targetVal) {
              visited[nIdx] = 1;
              stack[sp++] = nIdx;
            }
          }
        }
      }

      if (compLen < minAreaPx2) {
        for (let i = 0; i < compLen; i++) {
          bin[comp[i]] = fillVal;
        }
      }
    }
  }

  function resolveCheckerboardSaddles(mask, w, h) {
    // Eliminates diagonal 2x2 pinch points so every boundary vertex on the corner
    // grid has out-degree <= 1 (100% vertex-disjoint simple closed loops).
    let changed = true;
    let passes = 0;
    while (changed && passes < 8) {
      changed = false;
      passes++;
      for (let y = 0; y < h - 1; y++) {
        const r0 = y * w;
        const r1 = (y + 1) * w;
        for (let x = 0; x < w - 1; x++) {
          const a = mask[r0 + x] > 0;
          const b = mask[r0 + x + 1] > 0;
          const c = mask[r1 + x] > 0;
          const d = mask[r1 + x + 1] > 0;
          if (a && d && !b && !c) {
            mask[r0 + x] = 0;
            changed = true;
          } else if (!a && !d && b && c) {
            mask[r0 + x + 1] = 0;
            changed = true;
          }
        }
      }
    }
  }

  // --- Closed-ring Ramer-Douglas-Peucker simplification ---
  function pointSegDistSq(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) {
      const ex = px - ax;
      const ey = py - ay;
      return ex * ex + ey * ey;
    }
    let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const projX = ax + t * dx;
    const projY = ay + t * dy;
    const ex = px - projX;
    const ey = py - projY;
    return ex * ex + ey * ey;
  }

  function rdpOpenChain(xs, ys, epsilonSq) {
    const n = xs.length;
    if (n <= 2) return { xs: xs.slice(), ys: ys.slice() };

    const keep = new Uint8Array(n);
    keep[0] = 1;
    keep[n - 1] = 1;
    const stack = [[0, n - 1]];

    while (stack.length > 0) {
      const [first, last] = stack.pop();
      let maxDistSq = -1;
      let splitIdx = -1;
      const ax = xs[first], ay = ys[first];
      const bx = xs[last], by = ys[last];

      for (let i = first + 1; i < last; i++) {
        const dSq = pointSegDistSq(xs[i], ys[i], ax, ay, bx, by);
        if (dSq > maxDistSq) {
          maxDistSq = dSq;
          splitIdx = i;
        }
      }

      if (maxDistSq > epsilonSq && splitIdx !== -1) {
        keep[splitIdx] = 1;
        stack.push([first, splitIdx]);
        stack.push([splitIdx, last]);
      }
    }

    const outX = [];
    const outY = [];
    for (let i = 0; i < n; i++) {
      if (keep[i]) {
        outX.push(xs[i]);
        outY.push(ys[i]);
      }
    }
    return { xs: outX, ys: outY };
  }

  function approxPolyDPClosed(pts, epsilonPx) {
    const n = pts.length / 2;
    if (n <= 3 || epsilonPx <= 0) return pts;

    // Pick diameter pair (idxA, idxB) so the ring splits cleanly at true extrema
    let idxA = 0;
    let maxD = -1;
    const x0 = pts[0], y0 = pts[1];
    for (let i = 1; i < n; i++) {
      const dx = pts[2 * i] - x0;
      const dy = pts[2 * i + 1] - y0;
      const d = dx * dx + dy * dy;
      if (d > maxD) {
        maxD = d;
        idxA = i;
      }
    }

    let idxB = idxA;
    maxD = -1;
    const xa = pts[2 * idxA], ya = pts[2 * idxA + 1];
    for (let i = 0; i < n; i++) {
      const dx = pts[2 * i] - xa;
      const dy = pts[2 * i + 1] - ya;
      const d = dx * dx + dy * dy;
      if (d > maxD) {
        maxD = d;
        idxB = i;
      }
    }
    if (idxA === idxB) return pts;

    const c1x = [], c1y = [];
    for (let i = idxA; ; i = (i + 1) % n) {
      c1x.push(pts[2 * i]);
      c1y.push(pts[2 * i + 1]);
      if (i === idxB) break;
    }

    const c2x = [], c2y = [];
    for (let i = idxB; ; i = (i + 1) % n) {
      c2x.push(pts[2 * i]);
      c2y.push(pts[2 * i + 1]);
      if (i === idxA) break;
    }

    const epsSq = epsilonPx * epsilonPx;
    const s1 = rdpOpenChain(c1x, c1y, epsSq);
    const s2 = rdpOpenChain(c2x, c2y, epsSq);

    const out = new Float64Array((s1.xs.length - 1 + s2.xs.length - 1) * 2);
    let k = 0;
    for (let i = 0; i < s1.xs.length - 1; i++) {
      out[k++] = s1.xs[i];
      out[k++] = s1.ys[i];
    }
    for (let i = 0; i < s2.xs.length - 1; i++) {
      out[k++] = s2.xs[i];
      out[k++] = s2.ys[i];
    }
    return out;
  }

  function signedAreaFlat(pts) {
    const n = pts.length / 2;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      sum += pts[2 * i] * pts[2 * j + 1] - pts[2 * j] * pts[2 * i + 1];
    }
    return 0.5 * sum;
  }

  function removeCollinearFlat(ring) {
    // Strips duplicate or strictly collinear consecutive vertices so earcut
    // never drops a vertex that appendSideWalls still expects (prevents T-junctions).
    let pts = Array.from(ring);
    let changed = true;
    while (changed && pts.length >= 6) {
      changed = false;
      const n = pts.length / 2;
      const next = [];
      for (let i = 0; i < n; i++) {
        const ip = (i + n - 1) % n;
        const inx = (i + 1) % n;
        const px = pts[2 * ip], py = pts[2 * ip + 1];
        const cx = pts[2 * i], cy = pts[2 * i + 1];
        const nx = pts[2 * inx], ny = pts[2 * inx + 1];
        const dx1 = cx - px, dy1 = cy - py;
        const dx2 = nx - cx, dy2 = ny - cy;
        const len1 = Math.hypot(dx1, dy1);
        const len2 = Math.hypot(dx2, dy2);
        if (len1 < 1e-6) {
          changed = true;
          continue;
        }
        const cross = Math.abs(dx1 * dy2 - dy1 * dx2);
        if (len2 > 1e-6 && cross <= 1e-6 * len1 * len2) {
          changed = true;
          continue;
        }
        next.push(cx, cy);
      }
      pts = next;
    }
    return new Float32Array(pts);
  }

  function ensureRingWindingFlat(ring, ccw) {
    const area = signedAreaFlat(ring);
    if ((ccw && area < 0) || (!ccw && area > 0)) {
      const n = ring.length / 2;
      const rev = new Float32Array(ring.length);
      for (let i = 0; i < n; i++) {
        const src = (n - 1 - i) * 2;
        rev[2 * i] = ring[src];
        rev[2 * i + 1] = ring[src + 1];
      }
      return rev;
    }
    return ring;
  }

  function pointInPolygonFlat(px, py, pts) {
    const n = pts.length / 2;
    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = pts[2 * i], yi = pts[2 * i + 1];
      const xj = pts[2 * j], yj = pts[2 * j + 1];
      const intersect = ((yi > py) !== (yj > py)) &&
        (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function pxCornersToMmFlat(ptsPx, w, h) {
    const n = ptsPx.length / 2;
    const out = new Float32Array(ptsPx.length);
    const sx = CARD_WIDTH_MM / w;
    const sy = CARD_HEIGHT_MM / h;
    for (let i = 0; i < n; i++) {
      out[2 * i] = ptsPx[2 * i] * sx;
      out[2 * i + 1] = (h - ptsPx[2 * i + 1]) * sy;
    }
    return out;
  }

  function extractContourTree(binaryMask, w, h, epsilonPx) {
    // Work on a copy so saddle resolution doesn't mutate caller's mask
    const mask = new Uint8Array(binaryMask);
    resolveCheckerboardSaddles(mask, w, h);

    const gw = w + 1;
    const gh = h + 1;
    // Direction codes at each corner vertex: 0=none, 1=E(+x), 2=S(+y), 3=W(-x), 4=N(-y)
    const dirGrid = new Uint8Array(gw * gh);

    for (let y = 0; y < h; y++) {
      const row = y * w;
      const cRow = y * gw;
      const cNext = (y + 1) * gw;
      for (let x = 0; x < w; x++) {
        if (mask[row + x] === 0) continue;
        if (y === 0 || mask[row - w + x] === 0) dirGrid[cRow + x] = 1;           // E
        if (x === w - 1 || mask[row + x + 1] === 0) dirGrid[cRow + x + 1] = 2;  // S
        if (y === h - 1 || mask[row + w + x] === 0) dirGrid[cNext + x + 1] = 3; // W
        if (x === 0 || mask[row + x - 1] === 0) dirGrid[cNext + x] = 4;         // N
      }
    }

    const dx = [0, 1, 0, -1, 0];
    const dy = [0, 0, 1, 0, -1];
    const dStep = [0, 1, gw, -1, -gw];

    const rawLoops = [];
    const totalCorners = gw * gh;

    for (let startIdx = 0; startIdx < totalCorners; startIdx++) {
      if (dirGrid[startIdx] === 0) continue;

      const coords = [];
      let curIdx = startIdx;
      let vx = startIdx % gw;
      let vy = (startIdx - vx) / gw;
      const firstDir = dirGrid[curIdx];
      let prevDir = 0;

      while (true) {
        const dir = dirGrid[curIdx];
        if (dir === 0) break;
        dirGrid[curIdx] = 0;

        if (dir !== prevDir) {
          coords.push(vx, vy);
          prevDir = dir;
        }

        vx += dx[dir];
        vy += dy[dir];
        curIdx += dStep[dir];
        if (curIdx === startIdx) break;
      }

      // If final step had same direction as initial step, start vertex is collinear
      if (prevDir === firstDir && coords.length >= 6) {
        coords.splice(0, 2);
      }
      if (coords.length < 6) continue;

      const pts = new Float64Array(coords);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < pts.length; i += 2) {
        const x = pts[i], y = pts[i + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }

      // Signed area in image coords (note: Y-down flips sign relative to Y-up)
      const areaAbs = Math.abs(signedAreaFlat(pts));
      rawLoops.push({ pts, minX, maxX, minY, maxY, areaAbs });
    }

    if (rawLoops.length === 0) {
      return { simplifiedRings: new Map(), childrenMap: new Map([[-1, []]]) };
    }

    // Sort largest to smallest so every enclosing loop precedes every nested loop
    rawLoops.sort((a, b) => b.areaAbs - a.areaAbs);

    const parentOf = new Int32Array(rawLoops.length);
    parentOf.fill(-1);

    for (let i = 1; i < rawLoops.length; i++) {
      const loop = rawLoops[i];
      const px = loop.pts[0];
      const py = loop.pts[1];
      // Walk upward from smallest enclosing candidate so first hit is immediate parent
      for (let j = i - 1; j >= 0; j--) {
        const cand = rawLoops[j];
        if (px <= cand.minX || px >= cand.maxX || py <= cand.minY || py >= cand.maxY) continue;
        if (pointInPolygonFlat(px, py, cand.pts)) {
          parentOf[i] = j;
          break;
        }
      }
    }

    const simplifiedRings = new Map();
    const childrenMap = new Map([[-1, []]]);

    for (let i = 0; i < rawLoops.length; i++) {
      const simpPx = approxPolyDPClosed(rawLoops[i].pts, epsilonPx);
      if (simpPx.length >= 6) {
        const ringMm = removeCollinearFlat(pxCornersToMmFlat(simpPx, w, h));
        if (ringMm.length >= 6 && Math.abs(signedAreaFlat(ringMm)) >= 1e-6) {
          simplifiedRings.set(i, ringMm);
          childrenMap.set(i, []);
        }
      }
    }

    for (const idx of simplifiedRings.keys()) {
      const p = parentOf[idx];
      if (p === -1 || simplifiedRings.has(p)) {
        childrenMap.get(p).push(idx);
      }
    }

    return { simplifiedRings, childrenMap };
  }

  // Non-axis-aligned rigid rotation passed into earcut so its horizontal (-X) hole-bridge
  // ray never aligns collinearly with axis-aligned grid edges (prevents bridge T-junctions).
  const EARCUT_ANGLE = 0.123456789;
  const EARCUT_COS = Math.cos(EARCUT_ANGLE);
  const EARCUT_SIN = Math.sin(EARCUT_ANGLE);

  // --- Triangulation, Extrusion, Engraved Base Mesh, and Vertex Welding ---
  function triangulatePolygonWithHoles(outerRing, holeRings) {
    if (Math.abs(signedAreaFlat(outerRing)) < 1e-6) {
      return { verts2d: new Float32Array(0), trisCcw: new Int32Array(0), ringEnds: [] };
    }

    const rings = [ensureRingWindingFlat(outerRing, true)];
    for (let i = 0; i < holeRings.length; i++) {
      const h = holeRings[i];
      if (h.length >= 6 && Math.abs(signedAreaFlat(h)) >= 1e-6) {
        rings.push(ensureRingWindingFlat(h, false));
      }
    }

    const ringEnds = [];
    const holeIndices = [];
    let totalVerts = 0;
    for (let i = 0; i < rings.length; i++) {
      if (i > 0) holeIndices.push(totalVerts);
      totalVerts += rings[i].length / 2;
      ringEnds.push(totalVerts);
    }

    const verts2d = new Float32Array(totalVerts * 2);
    let offset = 0;
    for (let i = 0; i < rings.length; i++) {
      verts2d.set(rings[i], offset);
      offset += rings[i].length;
    }

    // Triangulate in rotated float64 space; returned indices map 1:1 back to verts2d
    const rotCoords = new Float64Array(verts2d.length);
    for (let i = 0; i < verts2d.length; i += 2) {
      const x = verts2d[i];
      const y = verts2d[i + 1];
      rotCoords[i] = x * EARCUT_COS - y * EARCUT_SIN;
      rotCoords[i + 1] = x * EARCUT_SIN + y * EARCUT_COS;
    }

    const trisFlat = earcut(rotCoords, holeIndices.length > 0 ? holeIndices : undefined, 2);
    if (!trisFlat || trisFlat.length === 0) {
      return { verts2d, trisCcw: new Int32Array(0), ringEnds };
    }

    const trisCcw = new Int32Array(trisFlat.length);
    for (let i = 0; i < trisFlat.length; i += 3) {
      const a = trisFlat[i];
      const b = trisFlat[i + 1];
      const c = trisFlat[i + 2];
      const ax = verts2d[2 * a], ay = verts2d[2 * a + 1];
      const bx = verts2d[2 * b], by = verts2d[2 * b + 1];
      const cx = verts2d[2 * c], cy = verts2d[2 * c + 1];
      const crossZ = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (crossZ < 0) {
        trisCcw[i] = a;
        trisCcw[i + 1] = c;
        trisCcw[i + 2] = b;
      } else {
        trisCcw[i] = a;
        trisCcw[i + 1] = b;
        trisCcw[i + 2] = c;
      }
    }

    return { verts2d, trisCcw, ringEnds };
  }

  function pushVertsAtZ(vertChunks, verts2d, z) {
    const n = verts2d.length / 2;
    const v3 = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      v3[3 * i] = verts2d[2 * i];
      v3[3 * i + 1] = verts2d[2 * i + 1];
      v3[3 * i + 2] = z;
    }
    vertChunks.push(v3);
    return n;
  }

  function pushTris(triChunks, trisCcw, vertOffset, flip) {
    const out = new Int32Array(trisCcw.length);
    if (flip) {
      for (let i = 0; i < trisCcw.length; i += 3) {
        out[i] = trisCcw[i] + vertOffset;
        out[i + 1] = trisCcw[i + 2] + vertOffset;
        out[i + 2] = trisCcw[i + 1] + vertOffset;
      }
    } else {
      for (let i = 0; i < trisCcw.length; i++) {
        out[i] = trisCcw[i] + vertOffset;
      }
    }
    triChunks.push(out);
  }

  function appendSideWalls(triChunks, ringEnds, botOffset, topOffset) {
    let start = 0;
    for (let r = 0; r < ringEnds.length; r++) {
      const end = ringEnds[r];
      const len = end - start;
      const wall = new Int32Array(len * 6);
      let k = 0;
      for (let i = 0; i < len; i++) {
        const curr = start + i;
        const next = start + ((i + 1) % len);
        const bCurr = botOffset + curr;
        const bNext = botOffset + next;
        const tCurr = topOffset + curr;
        const tNext = topOffset + next;
        // Outward winding for CCW outer rings / CW holes (swap bot/top to invert)
        wall[k++] = bCurr; wall[k++] = bNext; wall[k++] = tNext;
        wall[k++] = bCurr; wall[k++] = tNext; wall[k++] = tCurr;
      }
      triChunks.push(wall);
      start = end;
    }
  }

  function weldMesh(vertChunks, triChunks, decimals = 4) {
    let totalV = 0;
    for (let i = 0; i < vertChunks.length; i++) totalV += vertChunks[i].length / 3;
    let totalT = 0;
    for (let i = 0; i < triChunks.length; i++) totalT += triChunks[i].length / 3;

    if (totalV === 0 || totalT === 0) {
      return { verts: new Float32Array(0), tris: new Int32Array(0) };
    }

    const scale = Math.pow(10, decimals);
    const invScale = 1.0 / scale;
    const keyToIdx = new Map();
    const remap = new Int32Array(totalV);
    const uniqCoords = [];

    let vIdx = 0;
    for (let c = 0; c < vertChunks.length; c++) {
      const chunk = vertChunks[c];
      for (let i = 0; i < chunk.length; i += 3) {
        const qx = Math.round(chunk[i] * scale);
        const qy = Math.round(chunk[i + 1] * scale);
        const qz = Math.round(chunk[i + 2] * scale);
        const key = `${qx},${qy},${qz}`;
        let mapped = keyToIdx.get(key);
        if (mapped === undefined) {
          mapped = uniqCoords.length / 3;
          keyToIdx.set(key, mapped);
          uniqCoords.push(qx * invScale, qy * invScale, qz * invScale);
        }
        remap[vIdx++] = mapped;
      }
    }

    const validTris = [];
    for (let c = 0; c < triChunks.length; c++) {
      const chunk = triChunks[c];
      for (let i = 0; i < chunk.length; i += 3) {
        const a = remap[chunk[i]];
        const b = remap[chunk[i + 1]];
        const d = remap[chunk[i + 2]];
        if (a !== b && b !== d && d !== a) {
          validTris.push(a, b, d);
        }
      }
    }

    return {
      verts: new Float32Array(uniqCoords),
      tris: new Int32Array(validTris)
    };
  }

  function extrudePolygonSet(polygons, zBottom, zTop) {
    const vertChunks = [];
    const triChunks = [];
    let vertOffset = 0;

    for (let i = 0; i < polygons.length; i++) {
      const [outerRing, holeRings] = polygons[i];
      const { verts2d, trisCcw, ringEnds } = triangulatePolygonWithHoles(outerRing, holeRings);
      if (trisCcw.length === 0) continue;

      const nV = pushVertsAtZ(vertChunks, verts2d, zBottom);
      pushVertsAtZ(vertChunks, verts2d, zTop);

      // Top face (+Z = CCW), Bottom face (-Z = CW)
      pushTris(triChunks, trisCcw, vertOffset + nV, false);
      pushTris(triChunks, trisCcw, vertOffset, true);
      appendSideWalls(triChunks, ringEnds, vertOffset, vertOffset + nV);
      vertOffset += 2 * nV;
    }

    return weldMesh(vertChunks, triChunks);
  }

  function buildEngravedBaseMesh(cardOuterRing, artPolygons, basePolygons, zTotal, zSplit, faceDown) {
    const vertChunks = [];
    const triChunks = [];
    let vertOffset = 0;

    // 1. Full-card back face + full outer perimeter walls
    const cardTri = triangulatePolygonWithHoles(cardOuterRing, []);
    if (cardTri.trisCcw.length === 0) {
      return { verts: new Float32Array(0), tris: new Int32Array(0) };
    }

    const nCard = pushVertsAtZ(vertChunks, cardTri.verts2d, 0.0);
    pushVertsAtZ(vertChunks, cardTri.verts2d, zTotal);
    if (faceDown) {
      // Back at zTotal (+Z = CCW)
      pushTris(triChunks, cardTri.trisCcw, vertOffset + nCard, false);
    } else {
      // Back at 0.0 (-Z = CW)
      pushTris(triChunks, cardTri.trisCcw, vertOffset, true);
    }
    appendSideWalls(triChunks, cardTri.ringEnds, vertOffset, vertOffset + nCard);
    vertOffset += 2 * nCard;

    // 2. Un-engraved base surface on the art face
    const zArtFace = faceDown ? 0.0 : zTotal;
    for (let i = 0; i < basePolygons.length; i++) {
      const [outerRing, holeRings] = basePolygons[i];
      const { verts2d, trisCcw } = triangulatePolygonWithHoles(outerRing, holeRings);
      if (trisCcw.length === 0) continue;
      const nV = pushVertsAtZ(vertChunks, verts2d, zArtFace);
      pushTris(triChunks, trisCcw, vertOffset, faceDown);
      vertOffset += nV;
    }

    // 3. Recessed pocket floors (zSplit) + internal pocket walls
    for (let i = 0; i < artPolygons.length; i++) {
      const [outerRing, holeRings] = artPolygons[i];
      const { verts2d, trisCcw, ringEnds } = triangulatePolygonWithHoles(outerRing, holeRings);
      if (trisCcw.length === 0) continue;

      if (faceDown) {
        const nV = pushVertsAtZ(vertChunks, verts2d, 0.0);
        pushVertsAtZ(vertChunks, verts2d, zSplit);
        // Pocket floor at zSplit facing -Z (CW)
        pushTris(triChunks, trisCcw, vertOffset + nV, true);
        // Reversed wall winding pointing inward into the pocket void
        appendSideWalls(triChunks, ringEnds, vertOffset + nV, vertOffset);
        vertOffset += 2 * nV;
      } else {
        const nV = pushVertsAtZ(vertChunks, verts2d, zSplit);
        pushVertsAtZ(vertChunks, verts2d, zTotal);
        // Pocket floor at zSplit facing +Z (CCW)
        pushTris(triChunks, trisCcw, vertOffset, false);
        appendSideWalls(triChunks, ringEnds, vertOffset + nV, vertOffset);
        vertOffset += 2 * nV;
      }
    }

    return weldMesh(vertChunks, triChunks);
  }

  function buildCardAndInlayMeshes(cardMask, fgMask, w, h, zTotal, zSplit, faceDown, artEpsilonPx, cardEpsilonPx = 0.5) {
    const cardTree = extractContourTree(cardMask, w, h, cardEpsilonPx);
    const cardRoots = cardTree.childrenMap.get(-1) || [];
    if (cardRoots.length === 0) {
      const empty = { verts: new Float32Array(0), tris: new Int32Array(0) };
      return { base: empty, art: empty };
    }
    const cardOuterRing = cardTree.simplifiedRings.get(cardRoots[0]);

    const fgTree = extractContourTree(fgMask, w, h, artEpsilonPx);
    const fgRoots = fgTree.childrenMap.get(-1) || [];

    const artPolygons = [];
    const topLevelArtHoles = fgRoots.map(c => fgTree.simplifiedRings.get(c));
    const basePolygons = [[cardOuterRing, topLevelArtHoles]];

    const queue = fgRoots.map(c => [c, 0]);
    for (let qi = 0; qi < queue.length; qi++) {
      const [nodeIdx, depth] = queue[qi];
      const childIndices = fgTree.childrenMap.get(nodeIdx) || [];
      const childRings = childIndices.map(c => fgTree.simplifiedRings.get(c));

      if (depth % 2 === 0) {
        artPolygons.push([fgTree.simplifiedRings.get(nodeIdx), childRings]);
      } else {
        basePolygons.push([fgTree.simplifiedRings.get(nodeIdx), childRings]);
      }

      for (let ci = 0; ci < childIndices.length; ci++) {
        queue.push([childIndices[ci], depth + 1]);
      }
    }

    if (artPolygons.length === 0) {
      return {
        base: extrudePolygonSet([[cardOuterRing, []]], 0.0, zTotal),
        art: { verts: new Float32Array(0), tris: new Int32Array(0) }
      };
    }

    const base = buildEngravedBaseMesh(cardOuterRing, artPolygons, basePolygons, zTotal, zSplit, faceDown);
    const artZ0 = faceDown ? 0.0 : zSplit;
    const artZ1 = faceDown ? zSplit : zTotal;
    const art = extrudePolygonSet(artPolygons, artZ0, artZ1);

    return { base, art };
  }

  function flipMaskHorizontal(mask, w, h) {
    const out = new Uint8Array(mask.length);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        out[row + x] = mask[row + (w - 1 - x)];
      }
    }
    return out;
  }

  // --- Spec-compliant DEFLATE ZIP writer (zero external dependencies) ---
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  async function deflateRaw(bytes) {
    if (typeof CompressionStream === 'undefined') {
      return { data: bytes, method: 0 };
    }
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const reader = cs.readable.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.length;
      }
      const out = new Uint8Array(total);
      let off = 0;
      for (let i = 0; i < chunks.length; i++) {
        out.set(chunks[i], off);
        off += chunks[i].length;
      }
      return { data: out, method: 8 };
    } catch (_) {
      return { data: bytes, method: 0 };
    }
  }

  async function buildZipArchive(entries) {
    const encoder = new TextEncoder();
    const prepared = [];
    for (let i = 0; i < entries.length; i++) {
      const nameBytes = encoder.encode(entries[i].name);
      const rawBytes = typeof entries[i].content === 'string'
        ? encoder.encode(entries[i].content)
        : entries[i].content;
      const crc = crc32(rawBytes);
      const { data: compBytes, method } = await deflateRaw(rawBytes);
      prepared.push({ nameBytes, rawBytes, compBytes, method, crc });
    }

    let localTotal = 0;
    let cdTotal = 0;
    for (let i = 0; i < prepared.length; i++) {
      const e = prepared[i];
      e.offset = localTotal;
      localTotal += 30 + e.nameBytes.length + e.compBytes.length;
      cdTotal += 46 + e.nameBytes.length;
    }

    const out = new Uint8Array(localTotal + cdTotal + 22);
    const dv = new DataView(out.buffer);
    let pos = 0;

    // Local file headers + data
    for (let i = 0; i < prepared.length; i++) {
      const e = prepared[i];
      dv.setUint32(pos, 0x04034b50, true);      // signature
      dv.setUint16(pos + 4, 20, true);          // version needed
      dv.setUint16(pos + 6, 0x0800, true);      // UTF-8 flag
      dv.setUint16(pos + 8, e.method, true);    // compression method (8=deflate, 0=store)
      dv.setUint16(pos + 10, 0, true);          // mod time
      dv.setUint16(pos + 12, 0x5421, true);     // mod date
      dv.setUint32(pos + 14, e.crc, true);
      dv.setUint32(pos + 18, e.compBytes.length, true);
      dv.setUint32(pos + 22, e.rawBytes.length, true);
      dv.setUint16(pos + 26, e.nameBytes.length, true);
      dv.setUint16(pos + 28, 0, true);          // extra length
      pos += 30;
      out.set(e.nameBytes, pos);
      pos += e.nameBytes.length;
      out.set(e.compBytes, pos);
      pos += e.compBytes.length;
    }

    // Central directory headers
    const cdStart = pos;
    for (let i = 0; i < prepared.length; i++) {
      const e = prepared[i];
      dv.setUint32(pos, 0x02014b50, true);      // signature
      dv.setUint16(pos + 4, 20, true);          // version made by
      dv.setUint16(pos + 6, 20, true);          // version needed
      dv.setUint16(pos + 8, 0x0800, true);      // UTF-8 flag
      dv.setUint16(pos + 10, e.method, true);
      dv.setUint16(pos + 12, 0, true);
      dv.setUint16(pos + 14, 0x5421, true);
      dv.setUint32(pos + 16, e.crc, true);
      dv.setUint32(pos + 20, e.compBytes.length, true);
      dv.setUint32(pos + 24, e.rawBytes.length, true);
      dv.setUint16(pos + 28, e.nameBytes.length, true);
      dv.setUint16(pos + 30, 0, true);
      dv.setUint16(pos + 32, 0, true);
      dv.setUint16(pos + 34, 0, true);
      dv.setUint16(pos + 36, 0, true);
      dv.setUint32(pos + 38, 0, true);
      dv.setUint32(pos + 42, e.offset, true);
      pos += 46;
      out.set(e.nameBytes, pos);
      pos += e.nameBytes.length;
    }

    // End of central directory
    dv.setUint32(pos, 0x06054b50, true);
    dv.setUint16(pos + 4, 0, true);
    dv.setUint16(pos + 6, 0, true);
    dv.setUint16(pos + 8, prepared.length, true);
    dv.setUint16(pos + 10, prepared.length, true);
    dv.setUint32(pos + 12, cdTotal, true);
    dv.setUint32(pos + 16, cdStart, true);
    dv.setUint16(pos + 20, 0, true);

    return out;
  }

  function build3mfXml(parts, cfg) {
    const objectsXml = [];
    const componentsXml = [];

    for (let idx = 0; idx < parts.length; idx++) {
      const { name, verts, tris, pindex } = parts[idx];
      if (verts.length === 0 || tris.length === 0) continue;

      const objId = idx + 1;
      const vLines = new Array(verts.length / 3);
      for (let i = 0, j = 0; i < verts.length; i += 3, j++) {
        vLines[j] = `<vertex x="${verts[i].toFixed(4)}" y="${verts[i + 1].toFixed(4)}" z="${verts[i + 2].toFixed(4)}" />`;
      }
      const tLines = new Array(tris.length / 3);
      for (let i = 0, j = 0; i < tris.length; i += 3, j++) {
        tLines[j] = `<triangle v1="${tris[i]}" v2="${tris[i + 1]}" v3="${tris[i + 2]}" />`;
      }

      objectsXml.push(
`    <object id="${objId}" name="${name}" pid="1" pindex="${pindex}" type="model">
      <mesh>
        <vertices>
          ${vLines.join('')}
        </vertices>
        <triangles>
          ${tLines.join('')}
        </triangles>
      </mesh>
    </object>`
      );
      componentsXml.push(`        <component objectid="${objId}" />`);
    }

    return `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">
  <metadata name="Application">MERC.OS // 3MF COMPILER</metadata>
  <metadata name="MERCOS_PrintProfile">Nozzle ${cfg.nozzleMm.toFixed(2)}mm / First layer ${cfg.firstLayerMm.toFixed(2)}mm / Layer height ${cfg.layerHeightMm.toFixed(2)}mm / ${cfg.engraveLayers} engrave layers (${cfg.engraveDepthMm.toFixed(3)}mm) + ${cfg.baseLayers} base layers = ${cfg.totalMm.toFixed(3)}mm total</metadata>
  <metadata name="Slicing_NozzleDiameterMM">${cfg.nozzleMm.toFixed(2)}</metadata>
  <metadata name="Slicing_FirstLayerHeightMM">${cfg.firstLayerMm.toFixed(2)}</metadata>
  <metadata name="Slicing_LayerHeightMM">${cfg.layerHeightMm.toFixed(2)}</metadata>
  <metadata name="Slicing_LayerCount">${cfg.totalLayers}</metadata>
  <metadata name="Slicing_EngraveLayers">${cfg.engraveLayers}</metadata>
  <metadata name="Slicing_BaseLayers">${cfg.baseLayers}</metadata>
  <metadata name="Slicing_MirroredFaceDown">${cfg.faceDown ? '1' : '0'}</metadata>
  <resources>
    <basematerials id="1">
      <base name="Base_Dark" displaycolor="${cfg.colorDark}FF" />
      <base name="Art_Light" displaycolor="${cfg.colorLight}FF" />
    </basematerials>
${objectsXml.join('\n')}
    <object id="10" name="Card_63x88x${cfg.totalMm.toFixed(3)}mm" type="model">
      <components>
${componentsXml.join('\n')}
      </components>
    </object>
  </resources>
  <build>
    <item objectid="10" />
  </build>
</model>`;
  }

  /**
   * Generates a complete watertight bi-colored 3MF ZIP archive from a
   * WORK_W x WORK_H grayscale luminance buffer (Float32Array or Uint8Array).
   */
  async function generateVector3mf(grayPixels, params = {}, w = WORK_W, h = WORK_H) {
    const nozzleMm = clampNum(params.nozzle_mm, 0.4, 0.1, 1.2);
    const layerHeightMm = clampNum(params.layer_height_mm, 0.20, 0.04, 0.40);
    const firstLayerMm = clampNum(params.first_layer_mm, 0.20, 0.04, 0.60);
    const targetThicknessMm = clampNum(params.thickness_mm, CARD_THICKNESS_MM, 0.12, 5.0);
    const faceDown = params.face_down !== undefined ? Boolean(params.face_down) : true;

    const layers = snapCardLayers(firstLayerMm, layerHeightMm, targetThicknessMm, faceDown);

    const contrast = clampNum(params.contrast, 1.0, 0.1, 5.0);
    const brightness = clampNum(params.brightness, 0.0, -255.0, 255.0);
    const invert = Boolean(params.invert);
    const thresholdVal = Math.round(clampNum(params.threshold, 128, 0, 255));
    const borderMm = clampNum(params.border_mm, 0.0, 0.0, 20.0);
    const rounded = params.rounded !== undefined ? Boolean(params.rounded) : true;

    const scalePxPerMm = w / CARD_WIDTH_MM;
    const rPx = rounded ? CORNER_RADIUS_MM * scalePxPerMm : 0.0;
    let cardMask = createRoundedCardMask(w, h, rPx, 0);

    const nozzlePx = nozzleMm * scalePxPerMm;
    const artEpsilonPx = Math.max(0.75, Math.round(nozzlePx * 0.15 * 100) / 100);
    const cardEpsilonPx = 0.75;
    const minSafeMarginPx = Math.ceil(artEpsilonPx + cardEpsilonPx + 1.0);
    const innerMarginPx = Math.max(minSafeMarginPx, Math.round(borderMm * scalePxPerMm));
    const innerClipMask = createRoundedCardMask(w, h, rPx, innerMarginPx);

    const total = w * h;
    let fgInside = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (innerClipMask[i] === 0) continue;
      let v = (grayPixels[i] - 128.0) * contrast + 128.0 + brightness;
      v = v < 0 ? 0 : (v > 255 ? 255 : (v | 0));
      if (invert) v = 255 - v;
      if (v > thresholdVal) fgInside[i] = 255;
    }

    // Nozzle-aware circular open + close + tiny island & pinhole removal
    const kOpen = Math.max(3, Math.round(nozzlePx * 0.5) | 1);
    fgInside = morphOpenCloseDisk(fgInside, w, h, kOpen);

    const minIslandPx2 = (nozzlePx * nozzlePx) * 1.5;
    removeTinyComponents(fgInside, w, h, minIslandPx2, 255);
    removeTinyComponents(fgInside, w, h, minIslandPx2, 0);
    for (let i = 0; i < total; i++) {
      if (innerClipMask[i] === 0) fgInside[i] = 0;
    }

    if (faceDown) {
      fgInside = flipMaskHorizontal(fgInside, w, h);
      cardMask = flipMaskHorizontal(cardMask, w, h);
    }

    const colorDark = sanitizeHexColor(params.color_dark, '#111111');
    const colorLight = sanitizeHexColor(params.color_light, '#F5F5F5');

    const { base, art } = buildCardAndInlayMeshes(
      cardMask, fgInside, w, h,
      layers.totalMm, layers.zSplit, faceDown,
      artEpsilonPx, cardEpsilonPx
    );

    const modelXml = build3mfXml(
      [
        { name: 'Color_1_Base', verts: base.verts, tris: base.tris, pindex: 0 },
        { name: 'Color_2_Art', verts: art.verts, tris: art.tris, pindex: 1 }
      ],
      {
        nozzleMm,
        firstLayerMm,
        layerHeightMm,
        faceDown,
        colorDark,
        colorLight,
        ...layers
      }
    );

    const contentTypesXml = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />
</Types>`;

    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />
</Relationships>`;

    const zipBytes = await buildZipArchive([
      { name: '[Content_Types].xml', content: contentTypesXml },
      { name: '_rels/.rels', content: relsXml },
      { name: '3D/3dmodel.model', content: modelXml }
    ]);

    const orientation = faceDown ? 'facedown' : 'faceup';
    const filename = `card_63x88x${layers.totalMm.toFixed(2)}mm_${orientation}.3mf`;

    return { zipBytes, filename, stats: { ...layers, baseTris: base.tris.length / 3, artTris: art.tris.length / 3 } };
  }

  return {
    CARD_WIDTH_MM,
    CARD_HEIGHT_MM,
    CARD_THICKNESS_MM,
    CORNER_RADIUS_MM,
    TARGET_ART_DEPTH_MM,
    SCALE_PX_PER_MM,
    WORK_W,
    WORK_H,
    clampNum,
    snapCardLayers,
    createRoundedCardMask,
    morphOpenCloseDisk,
    removeTinyComponents,
    extractContourTree,
    buildCardAndInlayMeshes,
    generateVector3mf
  };
});
