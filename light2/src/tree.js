// Procedural tree: bark geometry (closed tapered cylinders, one per branch segment) and
// foliage cards (quads textured with twigs + leaves, cut out by an alpha mask).
// Tree space: base of the trunk at the origin, y up, about 2.2 units tall.

// Small deterministic RNG (mulberry32), so the tree is the same on every load.
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
// Any unit vector perpendicular to d.
const perp = (d) => norm(cross(Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], d));

export function buildTree(seed = 7) {
  const rand = rng(seed);
  const bark = { positions: [], normals: [], indices: [] };
  const leaves = { positions: [], normals: [], uvs: [], indices: [] };

  // Closed tapered cylinder from a (radius ra) to b (radius rb), with caps.
  // Seam and caps reuse exact positions, so shadow-volume welding sees a closed mesh.
  const SIDES = 8;
  function segment(a, b, ra, rb) {
    const d = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    const u = perp(d), v = cross(d, u);
    const ring = (c, r) => Array.from({ length: SIDES }, (_, i) => {
      const t = (i / SIDES) * Math.PI * 2, n = add(scale(u, Math.cos(t)), scale(v, Math.sin(t)));
      return { p: add(c, scale(n, r)), n };
    });
    const A = ring(a, ra), B = ring(b, rb), P = bark.positions, N = bark.normals, I = bark.indices;
    const v0 = P.length / 3;
    for (const { p, n } of [...A, ...B]) { P.push(...p); N.push(...n); }
    for (let i = 0; i < SIDES; i++) {
      const j = (i + 1) % SIDES;
      I.push(v0 + i, v0 + j, v0 + SIDES + j, v0 + i, v0 + SIDES + j, v0 + SIDES + i);
    }
    for (const [ring_, c, n, flip] of [[A, a, scale(d, -1), true], [B, b, d, false]]) {
      const c0 = P.length / 3;
      P.push(...c); N.push(...n);
      for (const { p } of ring_) { P.push(...p); N.push(...n); }
      for (let i = 0; i < SIDES; i++) {
        const j = (i + 1) % SIDES;
        if (flip) I.push(c0, c0 + 1 + j, c0 + 1 + i); else I.push(c0, c0 + 1 + i, c0 + 1 + j);
      }
    }
  }

  // One foliage card: its base at p, growing along dir, width/length s. The texture's
  // twig enters at the bottom center (v = 0), so the card looks attached to the branch.
  function card(p, dir, s) {
    const side = norm(cross(dir, perp(dir).map((x, k) => x + (rand() - 0.5) * (k + 1))));
    const n = norm(cross(side, dir));
    const P = leaves.positions, v0 = P.length / 3;
    const base = add(p, scale(dir, -0.05 * s));
    for (const [a, b] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]]) {
      P.push(...add(add(base, scale(side, a * s)), scale(dir, b * s)));
      leaves.normals.push(...n);
      leaves.uvs.push(a + 0.5, 1 - b);   // texture row 0 is the canvas top; the twig base is at its bottom
    }
    leaves.indices.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
  }

  // Random direction around d, tilted by `angle` radians, pulled upward a little.
  function deviate(d, angle, up) {
    const u = perp(d), v = cross(d, u), az = rand() * Math.PI * 2;
    const t = add(scale(d, Math.cos(angle)), scale(add(scale(u, Math.cos(az)), scale(v, Math.sin(az))), Math.sin(angle)));
    return norm(add(t, [0, up, 0]));
  }

  function branch(start, dir, len, r0, depth) {
    // Slight bend: two sub-segments with a kink in the middle.
    const mid = add(start, scale(dir, len * 0.5));
    const dir2 = deviate(dir, 0.15, 0.05);
    const end = add(mid, scale(dir2, len * 0.5));
    const rMid = r0 * 0.82, r1 = r0 * 0.62;
    segment(start, mid, r0, rMid);
    segment(mid, end, rMid, r1);
    if (depth === 0) {
      for (let k = 0; k < 4; k++) card(end, deviate(dir2, 0.5 + rand() * 0.7, 0.15), 0.32 + rand() * 0.12);
      card(mid, deviate(dir, 0.9, 0.1), 0.3);
      return;
    }
    if (depth === 1) for (let k = 0; k < 2; k++) card(mid, deviate(dir, 0.8 + rand() * 0.4, 0.1), 0.3 + rand() * 0.1);
    const children = depth === 3 ? 4 : 3;
    for (let k = 0; k < children; k++) {
      const t = 0.55 + 0.45 * (k + rand() * 0.5) / children;
      const p = t < 0.5 ? add(start, scale(dir, len * t)) : add(mid, scale(dir2, len * (t - 0.5)));
      const spread = depth === 3 ? 0.75 + rand() * 0.3 : 0.45 + rand() * 0.35;
      branch(p, deviate(dir2, spread, depth === 3 ? 0.25 : 0.15), len * (depth === 3 ? 0.6 : 0.66), r0 * (depth === 3 ? 0.55 : 0.6), depth - 1);
    }
  }

  branch([0, 0, 0], [0, 1, 0], 1.05, 0.085, 3);

  // Crown: center and radius of the foliage, for canopy-shaped leaf normals.
  const L = leaves.positions, c = [0, 0, 0];
  for (let i = 0; i < L.length; i += 3) for (let k = 0; k < 3; k++) c[k] += L[i + k];
  const nL = L.length / 3;
  const center = c.map((x) => x / nL);
  // Bounding sphere around the origin-based base (for shadow-map fitting).
  let bound = 0;
  for (const arr of [bark.positions, L]) for (let i = 0; i < arr.length; i += 3) bound = Math.max(bound, Math.hypot(arr[i] - center[0], arr[i + 1] - center[1], arr[i + 2] - center[2]));

  const f32 = (a) => new Float32Array(a), u32 = (a) => new Uint32Array(a);
  return {
    bark: { positions: f32(bark.positions), normals: f32(bark.normals), indices: u32(bark.indices) },
    leaves: { positions: f32(L), normals: f32(leaves.normals), uvs: f32(leaves.uvs), indices: u32(leaves.indices) },
    crown: center, bound,
  };
}

// Foliage texture: a twig with side twigs and leaves, drawn on a 2D canvas. RGBA, straight
// (unpremultiplied) alpha. Transparent texels get the average leaf color instead of
// black, so mipmapping and bilinear filtering don't darken the cut-out edges.
export function leafTexture(size = 512) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  const rand = rng(11);
  const S = size;
  g.lineCap = 'round';

  const twig = (x0, y0, x1, y1, w) => {
    g.strokeStyle = '#5a4128'; g.lineWidth = w;
    g.beginPath(); g.moveTo(x0, y0);
    g.quadraticCurveTo((x0 + x1) / 2 + (rand() - 0.5) * S * 0.05, (y0 + y1) / 2, x1, y1);
    g.stroke();
  };
  const leaf = (x, y, ang, len) => {
    const wid = len * (0.38 + rand() * 0.1);
    g.save(); g.translate(x, y); g.rotate(ang);
    const h = 95 + rand() * 25, l = 26 + rand() * 14, sat = 45 + rand() * 20;
    const grad = g.createLinearGradient(0, -wid, 0, wid);
    grad.addColorStop(0, `hsl(${h}, ${sat}%, ${l + 8}%)`);
    grad.addColorStop(1, `hsl(${h}, ${sat}%, ${l - 4}%)`);
    g.fillStyle = grad;
    g.beginPath();                                   // pointed oval leaf
    g.moveTo(0, 0);
    g.bezierCurveTo(len * 0.3, -wid, len * 0.75, -wid * 0.8, len, 0);
    g.bezierCurveTo(len * 0.75, wid * 0.8, len * 0.3, wid, 0, 0);
    g.fill();
    g.strokeStyle = `hsla(${h}, 30%, ${l + 22}%, 0.6)`; g.lineWidth = Math.max(1, S / 400);
    g.beginPath(); g.moveTo(0, 0); g.lineTo(len * 0.92, 0); g.stroke();   // midrib
    g.restore();
  };

  // Main twig from the bottom center (where the card attaches) up through the card.
  const pts = [];
  let x = S / 2, y = S;
  for (let i = 0; i < 6; i++) {
    const nx = x + (rand() - 0.5) * S * 0.08, ny = y - S * 0.15;
    twig(x, y, nx, ny, S * (0.022 - i * 0.003));
    pts.push([nx, ny]);
    x = nx; y = ny;
  }
  // Side twigs, each with a few leaves; leaves along the main twig too.
  for (const [i, [px, py]] of pts.entries()) {
    for (const s of [-1, 1]) {
      if (rand() < 0.25) continue;
      const len = S * (0.18 + rand() * 0.1) * (1 - i * 0.08);
      const ang = -Math.PI / 2 + s * (0.6 + rand() * 0.5);
      const ex = px + Math.cos(ang) * len, ey = py + Math.sin(ang) * len;
      twig(px, py, ex, ey, S * 0.008);
      for (let k = 1; k <= 3; k++) {
        const t = k / 3, lx = px + (ex - px) * t, ly = py + (ey - py) * t;
        leaf(lx, ly, ang + s * (0.5 + rand() * 0.6) * (k === 3 ? 0 : 1), S * (0.13 + rand() * 0.05));
      }
    }
    leaf(px, py, -Math.PI / 2 + (rand() - 0.5) * 1.6, S * (0.12 + rand() * 0.05));
  }
  leaf(x, y, -Math.PI / 2, S * 0.15);

  const img = g.getImageData(0, 0, S, S), d = img.data;
  const avg = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { avg[0] += d[i]; avg[1] += d[i + 1]; avg[2] += d[i + 2]; n++; }
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 0) { d[i] = avg[0] / n; d[i + 1] = avg[1] / n; d[i + 2] = avg[2] / n; }
  return { width: S, height: S, data: new Uint8Array(d.buffer) };
}
