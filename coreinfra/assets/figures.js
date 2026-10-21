// Rotating figures strip above the landing title.
// Raymarches a torus, a pyramid and a sphere with cel shading and a wireframe
// overlay, rendered on a low-res canvas upscaled with `image-rendering: pixelated`.
// The shader is written as a Shadertoy-style `mainImage` (WebGL2 / GLSL ES 3.0).
// A small 2D physics sim (in the z = 0 plane) moves the figures: drag one with
// the mouse or a finger and it shoves the others, which bounce off the strip edges.

// Size of one pixel in CSS px.
const PIXEL = 0.5;

// Camera, shared by the shader and the pointer picking.
const FOCAL = 1.8;
const CAM_DIST = 6;

// Physics tuning.
const RESTITUTION = 0.6; // bounciness of hits, 0..1
const DAMPING = 0.6;     // velocity decay per second
const SUBSTEPS = 4;
const THROW = 1.4;       // multiplier on the pointer's speed at release
const MAX_SPEED = 40;    // world units per second
const FLICK_WINDOW = 80; // ms of pointer history used to measure a flick
const IDLE_RESET = 1000; // ms without dragging before figures return home
const HOME_STIFFNESS = 6; // spring pulling idle figures home

const SHADER = /* glsl */ `
const float FOCAL = ${FOCAL.toFixed(3)};
const vec3 INK = vec3(0.09);
const vec3 CREAM = vec3(1.0, 0.973, 0.906);
const vec3 BLUE = vec3(0.141, 0.333, 0.839);   // #2455d6
const vec3 CORAL = vec3(0.910, 0.365, 0.282);  // #e85d48
const vec3 YELLOW = vec3(0.957, 0.827, 0.369); // #f4d35e

uniform vec2 uPos[3];   // figure centers in the z = 0 plane, from the physics sim
uniform float uRoll[3]; // extra spin from rolling

// Object transforms, set once per frame in mainImage.
mat3 R[3];
vec3 C[3];

mat3 rotation(vec3 a) {
  vec3 s = sin(a), c = cos(a);
  mat3 x = mat3(1, 0, 0, 0, c.x, s.x, 0, -s.x, c.x);
  mat3 y = mat3(c.y, 0, -s.y, 0, 1, 0, s.y, 0, c.y);
  mat3 z = mat3(c.z, s.z, 0, -s.z, c.z, 0, 0, 0, 1);
  return z * y * x;
}

float sdTorus(vec3 p) { return length(vec2(length(p.xz) - 0.75, p.y)) - 0.32; }

// Square pyramid: base half-size 0.9 at y = -0.6, height 1.5.
// Returns (max side plane, side plane x, side plane z) with base plane folded into .x.
vec3 pyramidPlanes(vec3 p) {
  vec2 n = normalize(vec2(1.5, 0.9));
  float y = p.y + 0.6;
  float dx = n.x * abs(p.x) + n.y * y - n.x * 0.9;
  float dz = n.x * abs(p.z) + n.y * y - n.x * 0.9;
  return vec3(max(max(dx, dz), -y), dx, dz);
}

float sdSphere(vec3 p) { return length(p) - 0.85; }

vec3 local(int i, vec3 p) { return R[i] * (p - C[i]); }

// (distance, object id)
vec2 map(vec3 p) {
  vec2 m = vec2(sdTorus(local(0, p)), 0.0);
  float d = pyramidPlanes(local(1, p)).x;
  if (d < m.x) m = vec2(d, 1.0);
  d = sdSphere(local(2, p));
  if (d < m.x) m = vec2(d, 2.0);
  return m;
}

vec3 normalAt(vec3 p) {
  vec2 e = vec2(0.001, 0.0);
  return normalize(vec3(
    map(p + e.xyy).x - map(p - e.xyy).x,
    map(p + e.yxy).x - map(p - e.yxy).x,
    map(p + e.yyx).x - map(p - e.yyx).x));
}

// Wireframe coordinates: lines are drawn where either component is an integer.
vec2 wireCoords(int id, vec3 q) {
  const float TAU = 6.2831853;
  if (id == 0) {
    return vec2(atan(q.z, q.x) / TAU * 12.0, atan(q.y, length(q.xz) - 0.75) / TAU * 6.0);
  }
  if (id == 2) {
    return vec2(atan(q.z, q.x) / TAU * 10.0, acos(clamp(q.y / 0.85, -1.0, 1.0)) / 3.1415927 * 6.0);
  }
  vec3 pl = pyramidPlanes(q);
  float y = q.y + 0.6;
  if (-y >= max(pl.y, pl.z)) return q.xz / 0.9; // base: border and center cross
  return vec2((pl.y - pl.z) * 0.4, y / 1.5 * 4.0); // corner edges, horizontal bands
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  float t = iTime;

  for (int i = 0; i < 3; i++) C[i] = vec3(uPos[i], 0.0);
  R[0] = rotation(vec3(t * 0.7, t * 0.4, 0.3 + uRoll[0]));
  R[1] = rotation(vec3(0.35 + 0.25 * sin(t * 0.6), t * 0.8, uRoll[1]));
  R[2] = rotation(vec3(0.4, t * 0.6, t * 0.25 + uRoll[2]));

  vec3 ro = vec3(0.0, 0.0, -${CAM_DIST.toFixed(3)});
  vec3 rd = normalize(vec3(uv, FOCAL));

  float d = 0.0, minD = 1e9, tMin = 0.0;
  vec2 m = vec2(1e9, -1.0);
  bool hit = false;
  for (int i = 0; i < 96; i++) {
    m = map(ro + rd * d);
    if (m.x < minD) { minD = m.x; tMin = d; }
    if (m.x < 0.001) { hit = true; break; }
    d += m.x;
    if (d > 20.0) break;
  }

  vec3 col = vec3(0.0);
  float alpha = 0.0;
  vec2 w = vec2(0.5);
  float pixelWorld = 1.0 / (FOCAL * iResolution.y);

  if (hit) {
    vec3 p = ro + rd * d;
    int id = int(m.y);
    vec3 n = normalAt(p);
    vec3 base = id == 0 ? BLUE : id == 1 ? CORAL : YELLOW;

    // Cel shading: three flat bands plus a hard highlight.
    vec3 l = normalize(vec3(-0.5, 0.8, -0.6));
    float diff = max(dot(n, l), 0.0);
    float band = diff > 0.6 ? 1.0 : diff > 0.25 ? 0.7 : 0.45;
    col = base * band;
    if (pow(max(dot(reflect(-l, n), -rd), 0.0), 24.0) > 0.5) col = CREAM;
    if (dot(n, -rd) < 0.22) col = INK; // inner rim outline
    alpha = 1.0;

    w = wireCoords(id, local(id, p));
  } else if (minD < 1.5 * tMin * pixelWorld) {
    col = INK; // silhouette outline
    alpha = 1.0;
  }

  // Wireframe overlay, about one pixel wide. Derivatives stay outside branches.
  vec2 fw = clamp(fwidth(w), vec2(1e-4), vec2(0.35));
  vec2 g = abs(fract(w - 0.5) - 0.5) / fw;
  float wire = hit ? 1.0 - clamp(min(g.x, g.y), 0.0, 1.0) : 0.0;
  col = mix(col, INK, wire * 0.85);

  fragColor = vec4(col, alpha);
}
`;

const VERT = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }
`;

const FRAG = `#version 300 es
precision highp float;
uniform vec3 iResolution;
uniform float iTime;
uniform float iTimeDelta;
uniform int iFrame;
uniform vec4 iMouse;
out vec4 outColor;
${SHADER}
void main() {
  vec4 c;
  mainImage(c, gl_FragCoord.xy);
  c = clamp(c, 0.0, 1.0);
  outColor = vec4(c.rgb * c.a, c.a); // premultiplied
}
`;

(() => {
  const canvas = document.querySelector("[data-figures]");
  const gl = canvas?.getContext("webgl2", { premultipliedAlpha: true, alpha: true });
  if (!gl) return;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const u = (name) => gl.getUniformLocation(prog, name);
  const uRes = u("iResolution"), uTime = u("iTime"), uDelta = u("iTimeDelta"), uFrame = u("iFrame"), uMouse = u("iMouse");

  const uPos = u("uPos"), uRoll = u("uRoll");

  // Bounding circles approximate each figure: torus, pyramid, sphere.
  const bodies = [1.07, 1.0, 0.85].map((r) => ({ r, m: r ** 3, x: 0, y: 0, hx: 0, hy: 0, vx: 0, vy: 0, roll: 0 }));
  let lastInput = -Infinity; // no return trip until the first drag
  // World half-extents of the strip at z = 0.
  let halfW = 1, halfH = 1, placed = false;
  const toWorld = CAM_DIST / FOCAL;

  const resize = () => {
    const r = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.ceil(r.width / PIXEL));
    canvas.height = Math.max(1, Math.ceil(r.height / PIXEL));
    gl.viewport(0, 0, canvas.width, canvas.height);
    halfH = 0.5 * toWorld;
    halfW = 0.5 * (r.width / Math.max(1, r.height)) * toWorld;
    // Home positions follow the strip's width; figures start there.
    const spacing = Math.min(2.6, halfW * 0.62);
    bodies.forEach((b, i) => (b.hx = (i - 1) * spacing));
    if (!placed) {
      bodies.forEach((b) => (b.x = b.hx));
      placed = true;
    }
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  // Pointer position in world units, or null when outside the strip's plane math.
  const pointerWorld = (e) => {
    const r = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left - r.width / 2) / r.height) * toWorld,
      y: ((r.bottom - e.clientY - r.height / 2) / r.height) * toWorld,
    };
  };
  const pick = (e) => {
    const p = pointerWorld(e);
    return bodies.find((b) => Math.hypot(p.x - b.x, p.y - b.y) < b.r) ?? null;
  };

  // The canvas ignores pointer events so links under the strip keep working;
  // listen on the window and only take over when a figure is hit.
  let drag = null; // { body, id, dx, dy, x, y, samples }

  // Pointer velocity over the last FLICK_WINDOW ms, in world units per second.
  // Zero when the pointer has been still for longer than that.
  const flickVelocity = (now) => {
    const recent = drag.samples.filter((s) => now - s.t <= FLICK_WINDOW);
    if (recent.length < 2) return { vx: 0, vy: 0 };
    const a = recent[0], b = recent[recent.length - 1];
    const dt = Math.max((b.t - a.t) / 1000, 1e-3);
    let vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt;
    const speed = Math.hypot(vx, vy);
    if (speed > MAX_SPEED) { vx *= MAX_SPEED / speed; vy *= MAX_SPEED / speed; }
    return { vx, vy };
  };
  addEventListener("pointerdown", (e) => {
    const body = pick(e);
    if (!body || drag) return;
    const p = pointerWorld(e);
    drag = { body, id: e.pointerId, dx: body.x - p.x, dy: body.y - p.y, x: body.x, y: body.y, samples: [{ ...p, t: performance.now() }] };
    lastInput = performance.now();
    document.documentElement.style.cursor = "grabbing";
    e.preventDefault();
  });
  // Stop touch scrolling when a drag starts on a figure.
  addEventListener("touchstart", (e) => { if (drag) e.preventDefault(); }, { passive: false });
  addEventListener("pointermove", (e) => {
    if (drag && e.pointerId === drag.id) {
      const p = pointerWorld(e);
      drag.x = p.x + drag.dx;
      drag.y = p.y + drag.dy;
      const t = performance.now();
      drag.samples.push({ ...p, t });
      lastInput = t;
      drag.samples = drag.samples.filter((s) => t - s.t <= FLICK_WINDOW * 2);
    } else if (!drag && e.pointerType === "mouse") {
      document.documentElement.style.cursor = pick(e) ? "grab" : "";
    }
  });
  const release = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    // Throw the figure with the pointer's recent velocity.
    const v = flickVelocity(performance.now());
    drag.body.vx = v.vx * THROW;
    drag.body.vy = v.vy * THROW;
    drag = null;
    lastInput = performance.now();
    document.documentElement.style.cursor = "";
  };
  addEventListener("pointerup", release);
  addEventListener("pointercancel", release);

  const step = (dt) => {
    for (const b of bodies) {
      if (drag?.body === b) {
        // Kinematic: follow the pointer; its smoothed velocity drives collision impulses.
        b.x = Math.max(-halfW + b.r, Math.min(halfW - b.r, drag.x));
        b.y = Math.max(-halfH + b.r, Math.min(halfH - b.r, drag.y));
        ({ vx: b.vx, vy: b.vy } = flickVelocity(performance.now()));
      } else {
        if (!drag && performance.now() - lastInput > IDLE_RESET) {
          // Critically damped spring back to the home position.
          const c = 2 * Math.sqrt(HOME_STIFFNESS);
          b.vx += (HOME_STIFFNESS * (b.hx - b.x) - c * b.vx) * dt;
          b.vy += (HOME_STIFFNESS * (b.hy - b.y) - c * b.vy) * dt;
        }
        const k = Math.exp(-DAMPING * dt);
        b.vx *= k;
        b.vy *= k;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
      }
    }

    // Circle-circle collisions; the dragged figure has infinite mass.
    const inv = (b) => (drag?.body === b ? 0 : 1 / b.m);
    for (let iter = 0; iter < 4; iter++) {
      for (let i = 0; i < bodies.length; i++) {
        for (let j = i + 1; j < bodies.length; j++) {
          const a = bodies[i], b = bodies[j];
          let nx = b.x - a.x, ny = b.y - a.y;
          const dist = Math.hypot(nx, ny) || 1e-6;
          const overlap = a.r + b.r - dist;
          if (overlap <= 0) continue;
          nx /= dist;
          ny /= dist;
          const ia = inv(a), ib = inv(b);
          if (ia + ib === 0) continue;
          a.x -= nx * overlap * (ia / (ia + ib));
          a.y -= ny * overlap * (ia / (ia + ib));
          b.x += nx * overlap * (ib / (ia + ib));
          b.y += ny * overlap * (ib / (ia + ib));
          const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
          if (vn >= 0) continue;
          const jn = (-(1 + RESTITUTION) * vn) / (ia + ib);
          a.vx -= jn * ia * nx;
          a.vy -= jn * ia * ny;
          b.vx += jn * ib * nx;
          b.vy += jn * ib * ny;
        }
      }
      // Strip edges.
      for (const b of bodies) {
        if (drag?.body === b) continue;
        if (b.x < -halfW + b.r) { b.x = -halfW + b.r; b.vx = Math.abs(b.vx) * RESTITUTION; }
        if (b.x > halfW - b.r) { b.x = halfW - b.r; b.vx = -Math.abs(b.vx) * RESTITUTION; }
        if (b.y < -halfH + b.r) { b.y = -halfH + b.r; b.vy = Math.abs(b.vy) * RESTITUTION; }
        if (b.y > halfH - b.r) { b.y = halfH - b.r; b.vy = -Math.abs(b.vy) * RESTITUTION; }
      }
    }

    // Roll with horizontal motion.
    for (const b of bodies) b.roll -= (b.vx / b.r) * dt;
  };

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let frame = 0, last = 0;
  const draw = (ms) => {
    const now = ms / 1000;
    const dt = Math.min(now - last, 1 / 30);
    if (dt > 0) for (let i = 0; i < SUBSTEPS; i++) step(dt / SUBSTEPS);
    // With reduced motion the figures stop spinning on their own but can still be dragged.
    const t = reduced ? 0 : now;
    gl.uniform3f(uRes, canvas.width, canvas.height, 1);
    gl.uniform1f(uTime, t);
    gl.uniform1f(uDelta, now - last);
    gl.uniform1i(uFrame, frame++);
    gl.uniform4f(uMouse, 0, 0, 0, 0);
    gl.uniform2fv(uPos, bodies.flatMap((b) => [b.x, b.y]));
    gl.uniform1fv(uRoll, bodies.map((b) => b.roll));
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    last = now;
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
})();
