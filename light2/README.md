# Phong vs Blinn-Phong (WebGL2)

Plain WebGL2, no dependencies or build step.

    python3 -m http.server 8000   # then open http://localhost:8000

Pick the model in the panel ("Model → Asset"): Venus de Milo (default), Winged Victory (Nike of Samothrace), "lady" (the supplied Girl with an Oar model), or a torus knot. You can also load or drag-and-drop any .glb/.obj/.stl.
Bundled models and their licenses are listed in `models/CREDITS.md`; a high-resolution
Winged Victory dropped in as `models/winged_victory.glb` (or .obj/.stl) replaces the
bundled low-poly one. Draco/meshopt-compressed glTF is not supported.

Shading models: Phong, Blinn-Phong, and their normalized (energy-conserving)
variants — specular lobe scaled by (n+2)/2 for Phong and (n+8)/8 for Blinn-Phong
(the (n+2)/2pi, (n+8)/8pi factors with the 1/pi folded into the punctual-light
convention) and weighted by N.L. Changing shininess then trades highlight size
for brightness instead of just shrinking it; use a smaller ks (~0.04-0.2).
Split compare can put any two models side by side.

Defaults: the GGX shading model (`?shadingModel=blinn` for the old default), the Gold
material preset on the model, ambient from the sky's irradiance cubemap (`?irrOn=false`
for the flat ka × ambient color), and shadow-mapped PCF shadows with contact hardening
(PCSS; `?pcssOn=false` for plain PCF, `?shadows=false` for none).

Light: a single directional light (like the sun), set by azimuth and elevation, with
color and intensity. L is the same everywhere and there is no distance falloff. The
marker dot only shows which direction the light comes from. The CIE sky's sun follows it.

GGX (Cook-Torrance, glTF-style metal-roughness): GGX normal distribution,
height-correlated Smith visibility and Schlick Fresnel, with Lambert diffuse weighted
by (1-F)(1-metalness). It is driven by the "GGX roughness" (alpha = roughness²) and
"GGX metalness" sliders; the diffuse color is the base color (F0 = 0.04 for
dielectrics, base color for metals). kd, ks, specular color and shininess are
Phong-only and do not affect it. Ambient is tinted by the material's albedo so metals
keep their color outside the highlight. The water has its own roughness/metalness.
"GGX masking G" (on by default, `?ggxMasking=false`) toggles the Smith
masking-shadowing term; with it off G = 1, so highlights over-brighten at grazing angles.
"GGX Oren-Nayar" (off by default, `?orenNayar=true`) replaces the Lambert diffuse with
the qualitative Oren-Nayar model, using the GGX roughness slider as the facet slope
deviation sigma in radians (0 = Lambert). Rough surfaces look flatter, like clay or plaster.

"Evaluate" chooses where the chosen model is applied: per fragment (Phong shading),
per vertex (Gouraud, colors interpolated), or per face (flat: one evaluation per
triangle at its centroid with the geometric face normal, passed via `flat` varyings;
meshes are de-indexed on demand for this mode).

Water: an animated plane under the model, lit with the same Phong / Blinn-Phong
`shade()` function (incl. split compare and per-vertex mode). The swell is a sum of
directional sines that displaces the grid. Bump detail is layered gradient noise
(analytic derivatives) at non-integer scale ratios, each layer rotated by the golden
angle and drifting its own way, so no tiling is visible; it only perturbs the normal. Low shininess gives broad sheen, high gives sharp glints.

Ground → Surface defaults to a plain flat plane (`?ground=plane`): uniform color,
rough dielectric, with its own ka/kd/ks/shininess/roughness/metalness. `?ground=water`
gives the animated water described above.

Props (Props → "Show props", on by default): rough, non-metallic boxes and spheres
standing on the ground around the model, drawn with the same mesh program and shading
model, with their own ka/kd/ks/shininess/roughness/metalness and box/sphere colors.
"Spread" scales their distance from the model. They appear in the mirror and cast and
receive shadows.

Tree (Tree → "Show tree", off by default, `?treeOn=true`): one procedural tree
(`src/tree.js`, seeded, the same on every load). The trunk and main branches are real
geometry: recursive branching, each segment a closed, tapered 8-sided cylinder, drawn
through the mesh program with its own bark material (every shading model and evaluation
mode, casts both kinds of shadow). Leaves and the small twigs are foliage cards: quads at
the branch tips, textured with a twig-with-leaves image drawn on a 2D canvas at startup.
The texture's alpha is a mask: the leaf shader discards below "Alpha cutoff" (no blending, so
no sorting, and depth is written like opaque geometry). Transparent texels get the average leaf
color instead of black, so mipmaps don't darken the edges; anisotropic filtering is used when
available. A flat card lights like a flat card, so "Crown normals" bends each leaf normal
toward the direction from the crown center (0 = card normal, 1 = sphere-like crown). The leaf
tint multiplies the texture. Foliage is always lit per fragment. In the shadow map the cards
are drawn with the same alpha cutout, so the shadows have the leaves' shape (VSM too).
With stencil volumes the foliage casts too, deliberately crudely: a volume can't be cut by
alpha, so each card casts its whole quad and leaf shadows are rectangles (compare with the
shadow map, which applies the mask). A flat card needs no per-triangle silhouette search: the
side facing away from the light is the dark side, so per card the near cap is the lit side,
the far cap the dark side extruded, and each of the 4 edges gets a side quad (only the index
buffer is rebuilt when the light direction changes). The near cap is nudged 0.01 away from the
light (w = 0.5 in the volume vertex buffer), so a card doesn't shadow its own lit side; the
parts of a card outside its leaves still shadow the leaves of other cards.

Flying objects (Flying objects → "Show pyramid + torus", off by default, `?flyersOn=true`):
a square pyramid and a torus hovering above the ground, their centers "Height" above it
(`flyerHeight`, 0.6–4, default 1.2; the minimum keeps the pyramid's corners off the ground),
each spinning about its own tilted axis ("Spin speed °/s", `flyerSpeed`; the torus turns the
other way, slower). "Animate" (`flyersAnimate`) stops and resumes the spin; the angle is
kept. Both are lit with the prop material, cast and receive shadows with both techniques
(a closed, welded mesh each, so stencil volumes work; the volumes are rebuilt every frame
while they spin, and the shadow map is re-rendered), follow "Spread", and are repeated by
tiling like everything else.

VSM bleed planes (VSM bleed planes → "Show two stacked planes", off by default, `?bleedOn=true`):
two thin square slabs over the ground at "Azimuth"/"Distance" (`bleedAz`, `bleedDist`), a small
one just above it ("Lower height/size", `bleedLowH`, `bleedLowSize`, turned by "Lower yaw") and a
big one high above it ("Upper height/size", `bleedHighH`, `bleedHighSize`). This is the textbook
VSM light-bleeding case: on the ground inside the big slab's shadow, along the small slab's
shadow edge, the blur kernel mixes two very different occluder depths, the variance is huge and
Chebyshev's bound lets light through, so a lit outline of the small slab appears where the
ground should be fully dark. A larger gap between the slabs and a lower small slab make it
stronger; "Bleed reduction" and a smaller "VSM blur" hide it, and switching "Filtering" to
EVSM removes most of it. "Set up VSM bleed view" turns the
planes and shadow-mapped VSM on and "Bleed reduction" off. Both slabs use the prop material,
cast and receive shadows with both techniques, and are tiled like everything else.

Tiling (Tiling → "Tile objects", off by default, `?tileOn=true&tilesX=4&tilesY=3`): the
scene objects (model, props and, if shown, the tree) are repeated on a grid on the ground,
"Tiles X" along world X and "Tiles Y" along the ground's other axis (world Z, since Y is up),
1-10 each, "Spacing" apart, centered on the origin. Each object is drawn once per tile with a
translated model matrix (all shading and evaluation modes, the wireframe and the mirror
follow). The ground grows to hold the grid. Shadows: in the shadow map every copy is a caster,
so the map covers the whole grid and its texels get coarser as the grid grows (LiSPSM helps);
stencil volumes reuse each object's cached volume for its copies, since a translation doesn't
change the light direction in model space. Zoom now reaches 80 units, with the far plane and
the volume extrusion raised to match.

Ground → Surface also switches to a procedural bathroom tile floor (`?ground=tiles`):
grid, checker or running-bond pattern with tile size, grout width/color, rounded edge
bevel (tilts the normal into the joint), per-tile brightness variation and a matte grout
(gloss factor on the specular). It goes through the same `shade()` path, with the tile
color passed per pixel, and has its own ka/kd/ks/shininess/roughness/metalness. The panel
shows only the controls for the selected surface.

Mirror (off by default, `?mirrorOn=true`): a framed rectangular mirror standing on the
ground, rendered with stencil-buffer planar reflection:
1. draw the glass quad into the stencil buffer only (stencil = 1 where it is visible);
2. draw the whole scene again with `view * R` (R = reflection across the mirror plane)
   and the eye mirrored too, so specular highlights are what the mirror would see; stencil
   test EQUAL 1 limits it to the glass, and a clip plane (`uClipPlane`, fragment discard)
   removes geometry behind the mirror;
3. clear depth, draw the glass (multiplies the reflection by tint x reflectivity, writes
   depth so objects behind the mirror get hidden) and the frame;
4. draw the normal scene.
Seen from behind, only the frame/back panel is drawn. Position, facing, size, lift, tint,
reflectivity and frame are tweakable in the Mirror section.

Shadows (own panel section, on by default, `?shadows=false` to turn off) are cast by the model and
the props, with two techniques (`shadowTech`):

Shadow map (`?shadowTech=map`, the default technique): one DEPTH_COMPONENT24 map rendered
by a depth-only program, re-rendered only when something it depends on changes (light,
model, props, resolution; with a warped projection also the camera). A receiver that
projects outside the map can't be shadowed (anything that could shadow it is in the map),
so it is lit. "Projection" (`shadowProj`) chooses how the map is laid out:
- `ortho` (default): orthographic along the light, fitted around a bounding sphere of all
  casters (model box corners, prop centers + half-diagonals, the tree). Uniform texel size.
Both warps fit to the convex body B = view frustum ∩ scene box (every caster's bounds plus
the ground rectangle) ∩ the casters' footprint along the light (a prism around the casters'
spheres in light space: a receiver outside it has nothing between it and the light, so it
can't be shadowed and needs no texels). B's vertices come from intersecting the half-spaces
of all three (every triple of planes, kept if inside all). The casters that matter lie
between B and the light: B swept toward the light until it leaves the scene box.
- `lispsm`: Light Space Perspective Shadow Maps (Wimmer et al. 2004). Light space: z toward
  the light, y = the view direction projected perpendicular to it. A perspective along y
  warps the map so texels near the viewer are smaller; since the warp axis is perpendicular
  to the light, light rays stay parallel. The perspective frustum is fitted to B's vertices
  (not B's bounding rectangle, which is far too wide at the near end once x is divided by
  y); the projection center sits n before B, n = "LiSPSM n ×" · (z_n + √(z_n z_f)) / sin γ
  (z_n / z_f = B's nearest / farthest view depth, γ = angle between view and light; larger
  n = weaker warp; as γ → 0° or 180° the warp fades out, and near 0 it falls back to ortho).
- `psm`: Perspective Shadow Maps (Stamminger & Drettakis 2002). The map is rendered in the
  post-perspective space (NDC) of a virtual camera, pulled back along the view only as far
  as needed to put B and its casters in front of its near plane, and at least "PSM near ×R"
  × B's radius away (smaller = stronger warp). There the directional light becomes a point
  light, fitted with an off-axis frustum around B's receivers. Light behind the viewer
  (w < 0): the light point is "beyond infinity", occluders are farther from it than
  receivers, so the projection's depth is flipped. Light parallel to the image plane: stays
  directional in NDC, orthographic there. When the light point falls inside (or right next
  to) B in NDC, no frustum from it can hold B, and it falls back to ortho.
Measured on the tiled scene (1024², texels per screen pixel on the ground 4–8 units from
the camera, light from the side): ortho 0.08, focused ortho 0.18, LiSPSM 0.31–0.37, PSM
0.35–0.36. With the light almost behind the viewer (the default) LiSPSM is about ortho.
"Focus frustum∩scene" (off by default, `?shadowFocus=true`, ortho only: the warps always
use B) fits the ortho map's xy to B instead of all casters; the depth range still reaches
the scene box's side nearest the light, so off-screen casters still cast. The map then
depends on the camera and is re-rendered when it moves. Gains are largest when the view
covers a small part of the scene (close up, looking down); looking along the ground to the
horizon, V spans most of the scene anyway.
"Snap texels (ortho)" (off by default, `?shadowSnap=true`, orthographic projection only):
stable shadow maps, the same mode as stable cascades (below) with a single slice. A fit that
follows the camera (e.g. the focused one) changes size and slides by fractions of a texel
on every camera move, so shadow edges are rasterized differently each frame and shimmer.
With snapping, the map covers the bounding sphere of the view frustum from the near plane to
"Shadow distance" (`cascadeFar`, default 40): its size, and the texel size, depend only on
that distance, the field of view and the resolution, never on the camera's position or
orientation; the window's corner is floored to the texel grid of the light space, so it only
moves by whole texels. Focus is ignored (and hidden) in this mode; receivers beyond the
shadow distance are unshadowed. The cost: a single sphere around a long frustum is large
(texel ≈ 0.056 at 1024² and the defaults), so combine it with cascades for sharp shadows.
"Cascades (CSM)" (off by default, `?shadowCascades=true`): cascaded shadow maps. The view
frustum itself, from its near plane to "Shadow distance" (`cascadeFar`, default 40), is
split into 2–4 slices (`cascadeCount`, default 3) with the practical split scheme (Zhang et
al.), a blend of logarithmic and uniform splits:
s_i = λ·d_n·(d_f/d_n)^(i/n) + (1 − λ)·(d_n + (d_f − d_n)·i/n), with λ = "Split λ"
(`cascadeLambda`, default 0.75; 0 uniform, 1 logarithmic). Each slice is fitted with the chosen projection
(ortho, PSM or LiSPSM) as if it were the whole view: its body B_i = slice ∩ scene box ∩
casters' footprint is the focus region (so CSM always focuses; the separate focus option is hidden), and LiSPSM's z_n
/ z_f and n_opt come from that slice. "Snap texels" applies to every ortho cascade on its
own, see below. The maps are layers of one depth texture array (a texture array of moments for VSM,
blurred per layer). The shaders pick, per receiver, the first cascade whose far split lies
beyond the receiver's view depth (from the real camera, also in the mirror pass) and look
up that layer with that cascade's matrix; PCF taps stay in the receiver's cascade. A slice
holding no part of the scene gets an empty layer and a zero matrix (lookups there report
"lit"). The focused ortho fits (single or per cascade) are padded by the biases, the PCF
width and a few texels (plus the VSM blur) so lookups at V's rim don't fall off the map.
The "Active" line lists the split distances and each cascade's projection.
"Show cascades" (`?showCascades=true`) is a debug view: every lit surface is tinted by its
cascade (red, green, blue, yellow from near to far), and "Show shadow map" then shows one
tile per cascade, left to right, framed in the same colors. The splits start at the
camera's near plane, so with a large λ the first cascade is short; lower λ to push the
splits farther. Receivers beyond the shadow distance are unshadowed.
Stable cascades (cascades + ortho + "Snap texels"): each slice's window is fitted to the
slice's bounding sphere instead of to slice ∩ scene. A sphere has the same extent in every
direction, and its radius depends only on the split distances and the field of view
(corners at depth z lie √k·z off the axis, k = tanX² + tanY²; the center on the axis at
c = (n + f)(1 + k)/2, clamped to f, is equidistant from the near and far corners). So each
cascade's window size, and its texel size, is the same for every camera position and
orientation (the Active line lists the texel sizes). The window's corner is floored to the
texel grid of the light space, whose axes depend only on the light direction, so as the
camera moves or turns the window only shifts by whole texels and a world point always lands
at the same sub-texel position. The padding for biases / PCF / blur is a constant for
given settings, so it doesn't break this. The price: the sphere is larger than the tight
fit (more so for wide, short slices), so fewer texels land on visible receivers.
The "Active" line shows what was actually used (and LiSPSM's n and γ, the focus, and the
snapped texel size). With a warped
projection the map's depth is non-linear, so the lookups divide by w, the depth and normal
biases are applied in world space (the receiver point moves toward the light / along N
before projecting) and each PCF tap is a world-space offset projected on its own. Lit
shaders compare through a sampler object with COMPARE_REF_TO_TEXTURE. Tweakable:
resolution, depth bias (world units toward the light), normal bias (world units along N)
and the filtering (`shadowFilter`):
- `nearest`: one compare lookup through a NEAREST sampler, hard and blocky texel edges;
- `bilinear`: the same lookup through a LINEAR compare sampler: the hardware compares
  the 4 nearest texels and blends the results (2x2 PCF), smoothing the stairs;
- `pcf` (default): a kernel of those bilinear lookups, "PCF width" (world units) tweakable,
  sampled per "PCF sampling" (`pcfMode`):
  - `grid`: a regular (2r+1)² grid ("PCF radius"), all taps weighted equally;
  - `gauss`: the same grid, taps weighted by a Gaussian of the distance from the center
    ("Gaussian sigma", `pcfSigma`, as a fraction of the kernel radius): smoother falloff;
  - `poisson`: a fixed 16-point Poisson disk ("Disk taps", `pcfTaps`, uses the first n):
    no grid-aligned stair steps, but the same pattern everywhere still bands;
  - `rotated` (default): the Poisson disk turned by a random angle per pixel (interleaved gradient
    noise; per vertex in per-vertex mode, hashed from the world position): banding becomes
    noise, which reads as softer with fewer taps;
  - `uniform`: n taps ("Disk taps") spread evenly over the disk by a Vogel spiral
    (radius sqrt((k + 0.5) / n), golden-angle steps: equal area per tap for any n), rotated
    by a white-noise angle per pixel (an integer hash of the pixel, PCG3D): neighbouring
    pixels are uncorrelated, so the noise is coarser and clumpier than `rotated`'s
    interleaved gradient noise;
  - `dither4`: "4×4/4" (GPU Gems ch. 11): 4 taps of a 4×4 grid spanning ±"PCF width",
    the subset chosen by the pixel's place in its 2×2 block, so every block covers all 16
    taps: close to a 4×4 kernel at a quarter of the cost, with a fine dither pattern;
  - "Contact hardening (PCSS)" (`pcssOn`, on by default): percentage-closer soft shadows
    (Fernando 2005) on top of any sampling above. A blocker search reads raw depths (the
    non-comparing sampler) on a rotated Poisson disk of "Blocker search" radius (`pcssSearch`,
    world units, "Search taps" samples) and averages the occluders' depth, turned back into
    linear depth along the light through the inverse shadow matrix (so it works with the
    PSM / LiSPSM warps and cascades). The PCF radius then becomes gap × tan("Light size °",
    the light's angular radius, `pcssLightSize`; the real sun is ~0.27°), clamped between
    "PCF width" (at contact) and the search radius. Shadows are sharp where an object meets
    the ground and widen with distance from it: a prop's contact edge stays hard, the flying
    objects' shadows blur as "Height" rises. No blocker found = fully lit, so a penumbra wider
    than the search radius is cut off.
- `vsm`: variance shadow map (Donnelly & Lauritzen). Casters are rendered into a float
  RG texture as moments (z, z² + derivative term) of the linear depth along the light (not
  the map's depth, which the warps make non-linear), blurred with a separable Gaussian
  ("VSM blur", texels per side), then read with plain linear filtering. Chebyshev's
  inequality gives p = var / (var + (t - mu)²) as an upper bound on the lit fraction;
  "Min variance" clamps var (acne) and "Bleed reduction" remaps p to cut light bleeding
  where shadows overlap. Needs EXT_color_buffer_float (RGBA32F if float textures are
  filterable, else RGBA16F); without it this falls back to PCF.
- `evsm`: exponential variance shadow map (Lauritzen & McCool 2008). The same pipeline,
  but the moments are of exponentially warped depth: exp(c+ z') and -exp(-c- z') with
  z' = 2z - 1 (all four channels, blurred together). The warp stretches depth differences,
  so a distant occluder's spread barely reaches a receiver: Chebyshev's bound is evaluated
  for both warps and the smaller one is used, which removes most light bleeding without
  shrinking penumbrae. "EVSM exponent +/−" (`evsmPos` 40, `evsmNeg` 5) set the warps:
  larger = less bleeding but more precision trouble. They are clamped so exp(2c) fits
  the format (42 for 32-bit floats, 5.5 for half floats, where EVSM is much weaker).
  "VSM blur", "Min variance" (scaled by the warp's slope) and "Bleed reduction" apply too.
The shadow only removes the light's
diffuse and specular terms, works in every evaluation mode (per-vertex: one lookup per
vertex) and also shadows the mirror's reflection. "Show shadow map" overlays the map in
the top-left corner, read through a second, non-comparing sampler: near is bright, far
is dark, empty texels are dark blue (with VSM: the blurred mean depth).

Stencil shadow volumes (`?shadowTech=volume`):
- Once per mesh (CPU): weld vertices by position, orient triangles like the smooth
  normals, build edge adjacency. The vertex buffer holds every vertex twice: on the surface
  (w = 1) and a copy the vertex shader pushes 60 units along the light's rays (w = 0);
  with a directional light every vertex moves by the same vector.
- When the light direction changes relative to the model (direction taken into model
  space with the inverse model matrix, as a point at infinity): triangles facing away from it form
  the near cap (reversed) and far cap; every edge between a dark and a lit triangle (or an
  open edge of a dark one) gets an extruded side quad. Only the index buffer is rebuilt.
  Using the dark side as the cap keeps caps off lit surfaces (no self-shadow acne).
- Render: z-fail / Carmack's reverse (back faces INCR_WRAP, front faces DECR_WRAP on depth
  fail, no color/depth writes), then the scene is drawn again with ambient only where
  stencil != 0 (depth LEQUAL). "Show volumes" overlays the volumes additively.
- "Volumes from" (`volumeMode`): `silhouette` (default) builds one volume per mesh as
  above. `triangles` gives every dark triangle its own closed prism (its two caps plus a
  quad on each of its 3 edges), with no use of adjacency: it works on any triangle soup, but
  draws the inner quads that cancel out in the silhouette version. On the default scene
  with the tree, 385k volume triangles instead of 108k, and the frame time rises from
  16.7 ms (the vsync cap) to ~23 ms; the shadows are the same (312 of 704k pixels differ,
  along edges). "Show volumes" makes the extra overlap visible. The "Volume" line shows the
  volume triangle and silhouette edge counts (all casters and tiles).
- "Show silhouette edges" (`showSilhouette`): draws the silhouette edges, as seen from
  the light, as cyan lines on the casters (depth-tested, pulled slightly toward the camera so
  the surface under them doesn't hide them). Computed in both modes; for leaf cards it is
  each card's outline.
Limits: the mirror's reflection is not shadowed; scans with cracks or non-manifold edges
can leak thin lines; on very large meshes (lady, ~850k triangles) the per-light-change
CPU rebuild runs every frame while the light orbits or the model auto-rotates, which can
cost frame rate.

Wireframe (Terms & output → "Wireframe", off by default, `?wireframe=true`): red lines over
every triangle edge of the visible geometry: model, props, ground grid, tree bark and foliage
cards. WebGL has no polygon line mode, so each geometry lazily gets a GL_LINES index buffer
of its unique edges in a VAO sharing its attribute buffers, and is drawn again through its
own program with `uWire` (flat red), so transforms and the water's wave displacement match.
While it is on, filled polygons get a polygon offset (the same in every pass); the lines are
then depth-tested (LEQUAL, no depth writes) against the scene, so hidden edges stay hidden
and visible ones don't z-fight. Dense meshes (the statue, the 256² ground grid) look solid
red from afar; zoom in.

Controls: drag = orbit, shift/right-drag = move light, wheel = zoom.

FPS widget (top right, left of the panel): frames per second and the mean frame time,
both averaged over ~0.5 s, plus a graph of the last 80 frame times (green ≤ 60 fps, amber
≤ 30 fps, red slower; the dashed line is 16.7 ms). It measures the interval between
animation frames, so it is capped by the display's refresh rate.

Free camera (Scene → "Free camera (WASD)", on by default, `?freeCam=false` for the orbit camera): FPS-like fly
camera. W/S forward/back along the view direction, A/D strafe, Q/E down/up, Shift ×3, drag
to look around (shift/right-drag still moves the light), wheel dollies along the view;
"Move speed" in units per second. It shares yaw/pitch with the orbit camera and starts
from the current orbit eye, so switching it on doesn't jump; switching it off returns to
orbiting the origin. Keys are ignored while a dropdown or text field has focus; clicking the
canvas hands the keyboard back to the scene. The view-dependent shadow maps (PSM, LiSPSM,
focus) use the free camera's actual view direction.

`models/lady.glb` was converted from the supplied STL (`3d модель _Девушка с веслом_/Devushka_s_veslom.stl`):
`python3 tools/stl_to_glb.py IN.stl models/lady.glb` (welds vertices, adds smooth normals, ~2x smaller and much faster to load).

Any panel parameter (and the camera `yaw`/`pitch`/`dist`) can be set from the URL,
e.g. `?asset=venus&split=true&splitRight=nblinn&waterOn=false`.
