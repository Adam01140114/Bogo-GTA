# QUALITY.md: how everything in Squirrel Heist is built and checked

The look is **charming, chunky and warm**: low-poly shapes, clean colours, soft light, lots of small life. Low-poly is
the style, never an excuse. Every new thing (a place, a prop, an effect, a vehicle) goes through this list before it
is pushed.

## 1. Looks right up close, far away, by day and by night

- **Screenshots, looked at by a person (or by Claude, carefully)**: close up, at 60 m, at 200 m, at noon and at 22:00
  (`node tools/look.test.js <place>` and `NIGHT=1 node tools/look.test.js <place>`). Fix what looks off before moving on.
- **Lights and glows fade with distance.** Nothing may glare from far away: beams, halos, headlights, flashing
  lights and pools of light dim with the camera's distance (the police helicopter's beam fades out from 70 m to
  220 m; `K.halo` sizes stay small). Rule of thumb: an effect is at full strength only where you can see what makes it.
- **No popping.** Things that come and go with distance shrink or fade in (the grass ring scales down to nothing at
  its edge; modules hide whole meshes only beyond the fog).
- **No z-fighting.** Coplanar surfaces sit at least 3 mm apart (decals 0.003 to 0.05 m up); `node tools/zprobe.js`
  checks the visible surfaces.
- **No holes or voids.** Whatever you can drive over has ground under it; whatever you can see past has something
  behind it (fog, hills, water, sky). Walk and drive the edges of any new place.
- **Consistent light.** Use the town kit's materials (`HeistCity.kit`) or `MeshStandardMaterial` / `MeshLambertMaterial`
  with sRGB colours converted to linear (`convertSRGBToLinear`), so things sit in the same light, shadow and fog.

## 2. Cheap enough for a phone

Budgets (desktop 'high' / phone 'low'), measured by `node tools/perf.test.js` round the world:

| | high | low |
|---|---|---|
| draw calls | ≤ 400 | ≤ 250 |
| triangles | ≤ 650k | ≤ 400k |
| fps on this Mac | 60 | 60 (phone emulation) |

How to stay inside them:
- **Merge static geometry** into the kit's per-cell meshes (one material, an atlas): `K.begin()` … `K.end()`.
- **Instance** anything there are many of (`InstancedMesh`: grass, flowers, birds); one draw call each.
- **Animate in the shader** (wind, waves, wings, rotors use `K.uTime`), not by moving thousands of objects in JS.
- **Draw only near the viewers** (`K.viewers()`, `K.viewDist()`): rings of detail round each camera, meshes hidden
  beyond the fog.
- **Phones ('low', `HX.quality`) get less of the decoration, never a different world**: `K.deco(fn)` skips every
  other decoration on 'low' but keeps the random draws and colliders, because online a phone and a computer must
  build the same world. Never branch the world's random draws or colliders on quality.
- **No per-frame allocations** in hot paths (reuse vectors and matrices); nothing O(world) every frame.

## 3. Robust

- Every module is optional: `window.HeistXxx = { init, ready, frame, … }`, every hook in try/catch, errors logged at
  most a few times. The game must run with any module missing.
- Online: the host runs the world; anything that moves and matters goes through `netWrite`/`netRead`.
  Pure decoration (grass, birds, waves) is local and needs no network.
- A test for every feature (`tools/*.test.js`, run all with `sh tools/all.sh`), and the mission test passes before
  anything is pushed to `main` (it's live on GitHub Pages).

## 4. A checklist for a new place

1. Layout in `js/world.js` (area, roads, map paint, `regionAt` name, `extraPlaces` for the map's label).
2. Look with the kit (merged, colliders with `K.col`, lights with `K.halo`, decoration through `K.deco`).
3. Life: people, vehicles, sounds, something moving.
4. Screenshots by day and night from the road in, close up and far; fix what's off.
5. `perf.test.js` inside the budgets; the feature's own test; `all.sh`.
