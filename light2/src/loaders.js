// Mesh loaders: GLB, OBJ, STL -> { positions: Float32Array, normals: Float32Array, indices: Uint32Array }
import { fromTRS, multiply, identity, normalMatrix, transformPoint } from './math.js';

export function computeNormals(positions, indices) {
  const n = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const e1x = positions[b] - positions[a], e1y = positions[b + 1] - positions[a + 1], e1z = positions[b + 2] - positions[a + 2];
    const e2x = positions[c] - positions[a], e2y = positions[c + 1] - positions[a + 1], e2z = positions[c + 2] - positions[a + 2];
    // Unnormalized cross product -> area-weighted accumulation.
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    for (const v of [a, b, c]) { n[v] += nx; n[v + 1] += ny; n[v + 2] += nz; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

export async function loadMesh(name, buffer) {
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'glb') return parseGLB(buffer);
  if (ext === 'obj') return parseOBJ(new TextDecoder().decode(buffer));
  if (ext === 'stl') return parseSTL(buffer);
  throw new Error(`Unsupported format: .${ext} (use .glb, .obj or .stl)`);
}

// ---------------------------------------------------------------- OBJ
export function parseOBJ(text) {
  const v = [], vn = [];
  const positions = [], normals = [], indices = [];
  const cache = new Map();
  let hasNormals = false;

  const lines = text.split('\n');
  // First pass: detect whether faces reference normals.
  for (const line of lines) if (/^f\s+\S*\/\S*\/\d/.test(line)) { hasNormals = true; break; }

  const vertex = (tok) => {
    const [vi, , ni] = tok.split('/');
    let pi = parseInt(vi, 10); pi = pi < 0 ? v.length / 3 + pi : pi - 1;
    let nidx = hasNormals && ni ? parseInt(ni, 10) : NaN;
    if (!Number.isNaN(nidx)) nidx = nidx < 0 ? vn.length / 3 + nidx : nidx - 1;
    // Without normals, key by position only so shared vertices get smooth normals.
    const key = hasNormals ? `${pi}/${nidx}` : pi;
    let id = cache.get(key);
    if (id === undefined) {
      id = positions.length / 3;
      positions.push(v[pi * 3], v[pi * 3 + 1], v[pi * 3 + 2]);
      if (hasNormals) {
        if (Number.isNaN(nidx)) normals.push(0, 1, 0);
        else normals.push(vn[nidx * 3], vn[nidx * 3 + 1], vn[nidx * 3 + 2]);
      }
      cache.set(key, id);
    }
    return id;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('v ')) { const p = line.split(/\s+/); v.push(+p[1], +p[2], +p[3]); }
    else if (line.startsWith('vn ')) { const p = line.split(/\s+/); vn.push(+p[1], +p[2], +p[3]); }
    else if (line.startsWith('f ')) {
      const ids = line.split(/\s+/).slice(1).filter(Boolean).map(vertex);
      for (let i = 1; i < ids.length - 1; i++) indices.push(ids[0], ids[i], ids[i + 1]);
    }
  }
  if (!indices.length) throw new Error('OBJ contains no faces');
  const pos = new Float32Array(positions), idx = new Uint32Array(indices);
  return { positions: pos, indices: idx, normals: hasNormals ? new Float32Array(normals) : computeNormals(pos, idx) };
}

// ---------------------------------------------------------------- STL
export function parseSTL(buffer) {
  const dv = new DataView(buffer);
  const tris = buffer.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  const isBinary = buffer.byteLength === 84 + tris * 50;
  const corners = []; // flat xyz per triangle corner

  if (isBinary) {
    for (let t = 0; t < tris; t++) {
      const o = 84 + t * 50 + 12;
      for (let k = 0; k < 9; k++) corners.push(dv.getFloat32(o + k * 4, true));
    }
  } else {
    const text = new TextDecoder().decode(buffer);
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    let m;
    while ((m = re.exec(text))) corners.push(+m[1], +m[2], +m[3]);
  }
  // Weld identical positions so we can compute smooth normals.
  const map = new Map(), positions = [], indices = [];
  for (let i = 0; i < corners.length; i += 3) {
    const key = `${corners[i]},${corners[i + 1]},${corners[i + 2]}`;
    let id = map.get(key);
    if (id === undefined) { id = positions.length / 3; positions.push(corners[i], corners[i + 1], corners[i + 2]); map.set(key, id); }
    indices.push(id);
  }
  if (!indices.length) throw new Error('STL contains no triangles');
  const pos = new Float32Array(positions), idx = new Uint32Array(indices);
  return { positions: pos, indices: idx, normals: computeNormals(pos, idx) };
}

// ---------------------------------------------------------------- GLB
const COMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const GETTER = {
  5120: ['getInt8', 1], 5121: ['getUint8', 1], 5122: ['getInt16', 2],
  5123: ['getUint16', 2], 5125: ['getUint32', 4], 5126: ['getFloat32', 4],
};

export function parseGLB(buffer) {
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Not a binary glTF (.glb) file');
  let off = 12, json, bin;
  while (off < dv.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true), start = off + 8;
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, start, len)));
    else if (type === 0x004e4942) bin = new DataView(buffer, start, len);
    off = start + len;
  }
  const req = json.extensionsRequired || [];
  if (req.includes('KHR_draco_mesh_compression') || req.includes('EXT_meshopt_compression'))
    throw new Error('Compressed glTF (Draco/meshopt) is not supported — export uncompressed');

  const read = (i) => {
    const acc = json.accessors[i];
    const n = COMP[acc.type], [get, size] = GETTER[acc.componentType];
    const out = new Float32Array(acc.count * n);
    if (acc.bufferView === undefined) return out;
    const bv = json.bufferViews[acc.bufferView];
    const stride = bv.byteStride || size * n;
    const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    for (let e = 0; e < acc.count; e++)
      for (let c = 0; c < n; c++) out[e * n + c] = bin[get](base + e * stride + c * size, true);
    return out;
  };

  const positions = [], normals = [], indices = [];
  const visit = (nodeIdx, parent) => {
    const node = json.nodes[nodeIdx];
    const local = node.matrix ? new Float32Array(node.matrix) : fromTRS(node.translation, node.rotation, node.scale);
    const world = multiply(parent, local);
    if (node.mesh !== undefined) {
      const nm = normalMatrix(world);
      for (const prim of json.meshes[node.mesh].primitives) {
        if (prim.mode !== undefined && prim.mode !== 4) continue; // triangles only
        const p = read(prim.attributes.POSITION);
        const count = p.length / 3;
        const idx = prim.indices !== undefined ? Uint32Array.from(read(prim.indices)) : Uint32Array.from({ length: count }, (_, i) => i);
        const wp = new Float32Array(p.length);
        for (let i = 0; i < p.length; i += 3) wp.set(transformPoint(world, p[i], p[i + 1], p[i + 2]), i);
        let n;
        if (prim.attributes.NORMAL !== undefined) {
          const raw = read(prim.attributes.NORMAL);
          n = new Float32Array(raw.length);
          for (let i = 0; i < raw.length; i += 3) {
            const x = raw[i], y = raw[i + 1], z = raw[i + 2];
            n[i] = nm[0] * x + nm[3] * y + nm[6] * z;
            n[i + 1] = nm[1] * x + nm[4] * y + nm[7] * z;
            n[i + 2] = nm[2] * x + nm[5] * y + nm[8] * z;
          }
        } else n = computeNormals(wp, idx);
        const base = positions.length / 3;
        for (let i = 0; i < wp.length; i++) { positions.push(wp[i]); normals.push(n[i]); }
        for (const i of idx) indices.push(base + i);
      }
    }
    for (const c of node.children || []) visit(c, world);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  const roots = scene ? scene.nodes : json.nodes.map((_, i) => i);
  for (const r of roots) visit(r, identity());
  if (!indices.length) throw new Error('GLB contains no triangle meshes');
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) };
}

// ---------------------------------------------------------------- fallback
// Torus knot: a good stand-in for showing off highlights.
export function torusKnot(R = 1, r = 0.32, tubular = 256, radial = 32, p = 2, q = 3) {
  const positions = [], normals = [], indices = [];
  const curve = (u) => {
    const qu = (q / p) * u, cs = Math.cos(qu);
    return [R * (2 + cs) * 0.5 * Math.cos(u), R * (2 + cs) * 0.5 * Math.sin(u), R * Math.sin(qu) * 0.5];
  };
  for (let i = 0; i <= tubular; i++) {
    const u = (i / tubular) * p * Math.PI * 2;
    const P1 = curve(u), P2 = curve(u + 0.01);
    const T = [P2[0] - P1[0], P2[1] - P1[1], P2[2] - P1[2]];
    let N = [P2[0] + P1[0], P2[1] + P1[1], P2[2] + P1[2]];
    let B = [T[1] * N[2] - T[2] * N[1], T[2] * N[0] - T[0] * N[2], T[0] * N[1] - T[1] * N[0]];
    N = [B[1] * T[2] - B[2] * T[1], B[2] * T[0] - B[0] * T[2], B[0] * T[1] - B[1] * T[0]];
    const bl = Math.hypot(...B), nl = Math.hypot(...N);
    B = B.map((x) => x / bl); N = N.map((x) => x / nl);
    for (let j = 0; j <= radial; j++) {
      const v = (j / radial) * Math.PI * 2, cx = -r * Math.cos(v), cy = r * Math.sin(v);
      const pos = [0, 1, 2].map((k) => P1[k] + cx * N[k] + cy * B[k]);
      positions.push(...pos);
      const d = [pos[0] - P1[0], pos[1] - P1[1], pos[2] - P1[2]], dl = Math.hypot(...d);
      normals.push(d[0] / dl, d[1] / dl, d[2] / dl);
    }
  }
  for (let i = 0; i < tubular; i++)
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j, b = (i + 1) * (radial + 1) + j;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) };
}

// Unit cube [-0.5, 0.5]^3 with per-face (hard) normals.
export function box() {
  const positions = [], normals = [], indices = [];
  const faces = [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]];   // axis, sign
  for (const [ax, s] of faces) {
    const u = (ax + 1) % 3, v = (ax + 2) % 3, base = positions.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [0, 0, 0], n = [0, 0, 0];
      p[ax] = 0.5 * s; p[u] = 0.5 * a * s; p[v] = 0.5 * b; n[ax] = s;
      positions.push(...p); normals.push(...n);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) };
}

// Unit-radius UV sphere.
export function sphere(seg = 48, rings = 24) {
  const positions = [], normals = [], indices = [];
  for (let j = 0; j <= rings; j++) {
    // Exact poles and seam, so the shadow-volume welding sees a closed mesh.
    const th = (j / rings) * Math.PI, st = j === 0 || j === rings ? 0 : Math.sin(th), ct = j === rings ? -1 : Math.cos(th);
    for (let i = 0; i <= seg; i++) {
      const ph = ((i % seg) / seg) * Math.PI * 2;
      const n = [st * Math.cos(ph), ct, -st * Math.sin(ph)];
      positions.push(...n); normals.push(...n);
    }
  }
  for (let j = 0; j < rings; j++)
    for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i, b = a + seg + 1;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) };
}

// Square pyramid: base [-0.5, 0.5]² at y = -0.5, apex at y = +0.5, per-face (hard) normals.
// Corners are shared exactly between faces, so the shadow-volume welding sees a closed mesh.
export function pyramid() {
  const positions = [], normals = [], indices = [];
  const B = [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]], A = [0, 0.5, 0];
  const face = (pts) => {
    const base = positions.length / 3;
    const e1 = pts[1].map((v, k) => v - pts[0][k]), e2 = pts[2].map((v, k) => v - pts[0][k]);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const l = Math.hypot(...n);
    for (const p of pts) { positions.push(...p); normals.push(n[0] / l, n[1] / l, n[2] / l); }
    for (let i = 1; i + 1 < pts.length; i++) indices.push(base, base + i, base + i + 1);
  };
  for (let i = 0; i < 4; i++) face([B[(i + 1) % 4], B[i], A]);   // sides, counter-clockwise from outside
  face([B[0], B[1], B[2], B[3]]);                                 // base, facing down
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) };
}

// Torus around the y axis: ring radius R, tube radius r. Exact seams (angles from i % seg),
// so the shadow-volume welding sees a closed mesh.
export function torus(R = 1, r = 0.35, seg = 64, tube = 24) {
  const positions = [], normals = [], indices = [];
  for (let i = 0; i <= seg; i++) {
    const u = ((i % seg) / seg) * Math.PI * 2, cu = Math.cos(u), su = Math.sin(u);
    for (let j = 0; j <= tube; j++) {
      const v = ((j % tube) / tube) * Math.PI * 2, cv = Math.cos(v), sv = Math.sin(v);
      positions.push((R + r * cv) * cu, r * sv, (R + r * cv) * su);
      normals.push(cv * cu, sv, cv * su);
    }
  }
  for (let i = 0; i < seg; i++)
    for (let j = 0; j < tube; j++) {
      const a = i * (tube + 1) + j, b = a + tube + 1;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) };
}
