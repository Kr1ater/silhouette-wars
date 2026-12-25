/**
 * classifier.js — Pure deterministic hex polyhex validation & 22-pentahex classification.
 * Uses axial coordinates (q, r) with derived cube coordinate s = -q - r (6-connectivity).
 * Zero DOM/browser dependencies. Works identically in browser, Node server, and simulator.
 *
 * Exact rotation- and reflection-invariant partition of all 22 free pentahexes (186 fixed orientations):
 *   - SPEAR  (diameter >= 4):                   6 free / 45 fixed  (long 5-hex reach lances)
 *   - SHIELD (diameter <= 3 && triangles >= 1): 10 free / 87 fixed (compact phalanxes with ≥1 3-hex cluster)
 *   - PINCER (diameter <= 3 && triangles == 0): 6 free / 54 fixed  (open arcs, claws, hooks, forks)
 */

export const SHAPE_CLASSES = Object.freeze({
  SPEAR: 'SPEAR',
  SHIELD: 'SHIELD',
  PINCER: 'PINCER',
});

export const CLASS_META = Object.freeze({
  SPEAR: {
    id: 'SPEAR',
    name: 'SPEAR',
    ru: 'Копьё',
    beats: 'SHIELD',
    losesTo: 'PINCER',
    passiveName: 'Pierce',
    passiveRu: 'Прорыв',
    shortDesc: 'Span 5 (diam ≥ 4). Pierces armor; +1 enemy hex at tip on clash win or ≥2 enemy hits.',
  },
  SHIELD: {
    id: 'SHIELD',
    name: 'SHIELD',
    ru: 'Щит',
    beats: 'PINCER',
    losesTo: 'SPEAR',
    passiveName: 'Fortify',
    passiveRu: 'Укрепление',
    shortDesc: 'Compact cluster (≥1 hex triangle). Grants FORTIFIED armor (1 turn) to held silhouette hexes.',
  },
  PINCER: {
    id: 'PINCER',
    name: 'PINCER',
    ru: 'Клещи',
    beats: 'SPEAR',
    losesTo: 'SHIELD',
    passiveName: 'Envelop',
    passiveRu: 'Охват',
    shortDesc: 'Open arc/claw (diam ≤ 3, no cluster). Auto-captures pocket hexes with ≥4/6 friendly sides (≥3 silhouette).',
  },
});

/** 6 axial neighbor offsets for pointy-top hex grid. */
export const HEX_DIRS = Object.freeze([
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
]);

export function hexKey(q, r) {
  return `${q},${r}`;
}

export function hexDistance(a, b) {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  const ds = (-a.q - a.r) - (-b.q - b.r);
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(ds));
}

export function normalizeHexCoords(cells) {
  if (!cells || cells.length === 0) return [];
  const sorted = cells
    .map((c) => ({ q: c.q, r: c.r }))
    .sort((a, b) => (a.r - b.r) || (a.q - b.q));
  const q0 = sorted[0].q;
  const r0 = sorted[0].r;
  return sorted.map((c) => ({ q: c.q - q0, r: c.r - r0 }));
}

function serializeNorm(coords) {
  return coords.map((c) => `${c.q},${c.r}`).join(';');
}

/**
 * Canonical signature invariant under all 12 hex dihedral symmetries (6 rotations × 2 reflections).
 */
export function canonicalHexSignature(cells) {
  const syms = [];
  for (let flip = 0; flip < 2; flip++) {
    let cur = cells.map((c) => (flip ? [c.r, c.q, -c.q - c.r] : [c.q, c.r, -c.q - c.r]));
    for (let rot = 0; rot < 6; rot++) {
      const norm = normalizeHexCoords(cur.map(([q, r]) => ({ q, r })));
      syms.push(serializeNorm(norm));
      // 60° rotation in cube coordinates: (q, r, s) -> (-r, -s, -q)
      cur = cur.map(([q, r, s]) => [-r, -s, -q]);
    }
  }
  syms.sort();
  return syms[0];
}

/**
 * Compute rotation-invariant hex geometry metrics:
 *   diameter:      max pairwise hex distance between any two cells
 *   internalEdges: number of adjacent pairs inside the figure
 *   triangles:     number of mutually adjacent 3-hex clusters (for 5-hex: triangles >= 1 <=> internalEdges >= 5)
 *   maxDegree:     max number of neighbors inside the figure
 */
export function computeHexGeometry(cells) {
  if (!cells || cells.length === 0) {
    return { diameter: 0, internalEdges: 0, triangles: 0, maxDegree: 0, degrees: [] };
  }
  const n = cells.length;
  const set = new Set(cells.map((c) => hexKey(c.q, c.r)));

  let diameter = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = hexDistance(cells[i], cells[j]);
      if (d > diameter) diameter = d;
    }
  }

  let maxDegree = 0;
  let degreeSum = 0;
  const degrees = [];
  for (const c of cells) {
    let deg = 0;
    for (const [dq, dr] of HEX_DIRS) {
      if (set.has(hexKey(c.q + dq, c.r + dr))) deg++;
    }
    degrees.push(deg);
    if (deg > maxDegree) maxDegree = deg;
    degreeSum += deg;
  }
  const internalEdges = degreeSum / 2;

  let triangles = 0;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      if (hexDistance(cells[a], cells[b]) !== 1) continue;
      for (let c = b + 1; c < n; c++) {
        if (hexDistance(cells[a], cells[c]) === 1 && hexDistance(cells[b], cells[c]) === 1) {
          triangles++;
        }
      }
    }
  }

  return { diameter, internalEdges, triangles, maxDegree, degrees };
}

/**
 * 6-connectivity check via BFS. Also verifies no duplicate hexes.
 */
export function isHexConnected(cells) {
  if (!cells || cells.length === 0) return false;
  const map = new Map();
  for (const c of cells) {
    const k = hexKey(c.q, c.r);
    if (map.has(k)) return false;
    map.set(k, c);
  }
  const visited = new Set();
  const queue = [cells[0]];
  visited.add(hexKey(cells[0].q, cells[0].r));

  while (queue.length > 0) {
    const cur = queue.shift();
    for (const [dq, dr] of HEX_DIRS) {
      const nk = hexKey(cur.q + dq, cur.r + dr);
      if (map.has(nk) && !visited.has(nk)) {
        visited.add(nk);
        queue.push(map.get(nk));
      }
    }
  }
  return visited.size === cells.length;
}

function classifyFromMetrics(diameter, triangles) {
  if (diameter >= 4) return SHAPE_CLASSES.SPEAR;
  if (triangles >= 1) return SHAPE_CLASSES.SHIELD;
  return SHAPE_CLASSES.PINCER;
}

// --- Generate all 186 fixed & 22 free pentahexes deterministically at module load ---
const FREE_PENTAHEX_MAP = new Map();
const ALL_FIXED_LIST = [];

{
  let shapes = new Map();
  shapes.set('0,0', [{ q: 0, r: 0 }]);

  for (let sz = 2; sz <= 5; sz++) {
    const next = new Map();
    for (const cells of shapes.values()) {
      const set = new Set(cells.map((c) => hexKey(c.q, c.r)));
      for (const c of cells) {
        for (const [dq, dr] of HEX_DIRS) {
          const nq = c.q + dq;
          const nr = c.r + dr;
          if (set.has(hexKey(nq, nr))) continue;
          const norm = normalizeHexCoords([...cells, { q: nq, r: nr }]);
          const fk = serializeNorm(norm);
          if (!next.has(fk)) next.set(fk, norm);
        }
      }
    }
    shapes = next;
  }

  // Group into the 22 free pentahexes and assign clean readable codes per class
  const byClassCanons = { SPEAR: [], SHIELD: [], PINCER: [] };
  const canonGeom = new Map();

  for (const [fk, cells] of shapes.entries()) {
    const canon = canonicalHexSignature(cells);
    if (!canonGeom.has(canon)) {
      const geom = computeHexGeometry(cells);
      const shapeClass = classifyFromMetrics(geom.diameter, geom.triangles);
      canonGeom.set(canon, { canon, sample: cells, geom, shapeClass });
      byClassCanons[shapeClass].push(canon);
    }
  }

  const CLASS_CODES = {
    SPEAR: ['I', 'L', 'N', 'J', 'S', 'W'],
    SHIELD: ['D', 'P', 'X', 'T', 'F', 'B', 'K', 'Q', 'A', 'H'],
    PINCER: ['C', 'U', 'V', 'Y', 'Z', 'G'],
  };

  for (const cls of ['SPEAR', 'SHIELD', 'PINCER']) {
    // Sort deterministically by (diameter desc, triangles desc, maxDegree desc, canon)
    byClassCanons[cls].sort((a, b) => {
      const ga = canonGeom.get(a).geom;
      const gb = canonGeom.get(b).geom;
      return (
        (gb.diameter - ga.diameter) ||
        (gb.triangles - ga.triangles) ||
        (gb.internalEdges - ga.internalEdges) ||
        (gb.maxDegree - ga.maxDegree) ||
        a.localeCompare(b)
      );
    });
    byClassCanons[cls].forEach((canon, idx) => {
      const entry = canonGeom.get(canon);
      const code = CLASS_CODES[cls][idx] || `${cls[0]}${idx + 1}`;
      FREE_PENTAHEX_MAP.set(canon, {
        code,
        shapeClass: cls,
        canon,
        sample: entry.sample,
        diameter: entry.geom.diameter,
        triangles: entry.geom.triangles,
        internalEdges: entry.geom.internalEdges,
        maxDegree: entry.geom.maxDegree,
      });
    });
  }

  for (const [fk, cells] of shapes.entries()) {
    const canon = canonicalHexSignature(cells);
    const free = FREE_PENTAHEX_MAP.get(canon);
    ALL_FIXED_LIST.push({
      name: free.code,
      shapeClass: free.shapeClass,
      cells,
      diameter: free.diameter,
      triangles: free.triangles,
      internalEdges: free.internalEdges,
      maxDegree: free.maxDegree,
      signature: fk,
      canon,
    });
  }
}

/** All 22 free pentahex prototypes. */
export const FREE_PENTAHEXES = Object.freeze([...FREE_PENTAHEX_MAP.values()]);

/** All 186 distinct fixed pentahex orientations. */
export const ALL_FIXED_PENTAHEXES = Object.freeze(ALL_FIXED_LIST);

export const FIXED_PENTAHEXES_BY_CLASS = Object.freeze({
  SPEAR: Object.freeze(ALL_FIXED_LIST.filter((p) => p.shapeClass === 'SPEAR')),
  SHIELD: Object.freeze(ALL_FIXED_LIST.filter((p) => p.shapeClass === 'SHIELD')),
  PINCER: Object.freeze(ALL_FIXED_LIST.filter((p) => p.shapeClass === 'PINCER')),
});

/**
 * Exact classification of a 5-hex connected pentahex.
 */
export function classifyPentahex(cells) {
  if (!Array.isArray(cells) || cells.length !== 5) {
    return { valid: false, reason: 'MUST_HAVE_5_CELLS', shapeClass: null, shapeName: null };
  }
  if (!isHexConnected(cells)) {
    return { valid: false, reason: 'NOT_CONNECTED', shapeClass: null, shapeName: null };
  }
  const geom = computeHexGeometry(cells);
  const shapeClass = classifyFromMetrics(geom.diameter, geom.triangles);
  const canon = canonicalHexSignature(cells);
  const free = FREE_PENTAHEX_MAP.get(canon);

  return {
    valid: true,
    shapeClass,
    shapeName: free ? free.code : '?',
    diameter: geom.diameter,
    triangles: geom.triangles,
    internalEdges: geom.internalEdges,
    maxDegree: geom.maxDegree,
    meta: CLASS_META[shapeClass],
  };
}

/**
 * Real-time classification preview for 3..5 connected hexes on the hex board.
 * Determines provisional class AND exact reachable classes for 3 or 4 hexes.
 */
export function previewClassification(cells, inBoundsFn = null, isBlockedFn = null) {
  if (!Array.isArray(cells) || cells.length === 0) {
    return {
      ready: false,
      confirmed: false,
      connected: false,
      count: 0,
      shapeClass: null,
      shapeName: null,
      possibleClasses: [],
    };
  }
  const connected = isHexConnected(cells);
  const count = cells.length;

  if (!connected) {
    return {
      ready: false,
      confirmed: false,
      connected: false,
      count,
      shapeClass: null,
      shapeName: null,
      possibleClasses: [],
    };
  }

  if (count === 5) {
    const res = classifyPentahex(cells);
    return {
      ready: true,
      confirmed: true,
      connected: true,
      count: 5,
      shapeClass: res.shapeClass,
      shapeName: res.shapeName,
      diameter: res.diameter,
      triangles: res.triangles,
      maxDegree: res.maxDegree,
      meta: res.meta,
      possibleClasses: [res.shapeClass],
    };
  }

  if (count < 3) {
    return {
      ready: false,
      confirmed: false,
      connected: true,
      count,
      shapeClass: null,
      shapeName: null,
      possibleClasses: ['SPEAR', 'SHIELD', 'PINCER'],
    };
  }

  // Count is 3 or 4: enumerate reachable 5-hex completions on the board
  const possible = new Set();
  const baseKeys = new Set(cells.map((c) => hexKey(c.q, c.r)));

  const getFrontier = (currentCells, keySet) => {
    const out = [];
    const seen = new Set();
    for (const c of currentCells) {
      for (const [dq, dr] of HEX_DIRS) {
        const nq = c.q + dq;
        const nr = c.r + dr;
        if (inBoundsFn && !inBoundsFn(nq, nr)) continue;
        const k = hexKey(nq, nr);
        if (keySet.has(k) || seen.has(k)) continue;
        if (isBlockedFn && isBlockedFn(nq, nr)) continue;
        seen.add(k);
        out.push({ q: nq, r: nr });
      }
    }
    return out;
  };

  if (count === 4) {
    for (const cand of getFrontier(cells, baseKeys)) {
      const five = [...cells, cand];
      const geom = computeHexGeometry(five);
      possible.add(classifyFromMetrics(geom.diameter, geom.triangles));
      if (possible.size === 3) break;
    }
  } else if (count === 3) {
    const f1 = getFrontier(cells, baseKeys);
    outer: for (const c1 of f1) {
      const four = [...cells, c1];
      const k4 = new Set(baseKeys);
      k4.add(hexKey(c1.q, c1.r));
      for (const c2 of getFrontier(four, k4)) {
        const five = [...four, c2];
        const geom = computeHexGeometry(five);
        possible.add(classifyFromMetrics(geom.diameter, geom.triangles));
        if (possible.size === 3) break outer;
      }
    }
  }

  const possibleList = ['SPEAR', 'SHIELD', 'PINCER'].filter((cls) => possible.has(cls));
  const geom = computeHexGeometry(cells);
  let provisional;

  if (possibleList.length === 1) {
    provisional = possibleList[0];
  } else if (geom.triangles >= 1) {
    // Any 3- or 4-hex cluster containing a triangle is GUARANTEED SHIELD (max diameter with a triangle is 3!)
    provisional = SHAPE_CLASSES.SHIELD;
  } else if (geom.diameter >= 3) {
    // 4 hexes with diam 3 or 3 hexes with diam 2: straight extension leans SPEAR
    provisional = SHAPE_CLASSES.SPEAR;
  } else {
    provisional = SHAPE_CLASSES.PINCER;
  }

  return {
    ready: true,
    confirmed: possibleList.length === 1,
    connected: true,
    count,
    shapeClass: provisional,
    shapeName: null,
    diameter: geom.diameter,
    triangles: geom.triangles,
    maxDegree: geom.maxDegree,
    meta: CLASS_META[provisional],
    possibleClasses: possibleList,
  };
}

/**
 * RPS triangle comparison.
 * Returns 'A' if classA beats classB, 'B' if classB beats classA, null if mirror match.
 */
export function compareClasses(classA, classB) {
  if (classA === classB) return null;
  if (CLASS_META[classA]?.beats === classB) return 'A';
  if (CLASS_META[classB]?.beats === classA) return 'B';
  return null;
}
