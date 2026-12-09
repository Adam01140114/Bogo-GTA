# HANDOFF — Bogo GTA (Squirrel Heist): where we are and what's next

Read this whole file before touching code. It is the plan, the state of every piece, the contracts between the
pieces, and how to test. The game also has a player-facing `README.md` (mission, modes, controls, netcode).

Repo: https://github.com/Adam01140114/Bogo-GTA (branch `main`). Public site (solo + split screen only):
https://adam01140114.github.io/Bogo-GTA/ — GitHub Pages serves `main` as-is, so **anything pushed to main is live**.

---

## 1. What the game is

A GTA-style crime game starring cartoon animal critters (Bogo the squirrel, Panda, Jojo, Soto, Bearito, Mormo, DJ Duck),
stylised low-poly, in the browser. three.js r128 (global `THREE` from cdnjs, no imports, **no build step**).
Mission 1 "The Acorn Bank Job": the crew starts on the couch at home → gets in the getaway car → drives to the
Acorn Bank → holds up the teller → cracks the vault (hold the act key) → grabs 4 bags of cash → back to a car →
loses the cops → drives home → stashes the cash in the bedroom safe. Cutscenes for the opening, bank arrival,
vault and finale. Modes: solo (with an AI partner), online duo (socket.io, 4-letter room code, the room's creator
is the host and runs the world), split screen (second player on a gamepad).

Run locally (Windows, Node installed; no Python on this PC):
```
cd C:\Users\chaabane\Desktop\squirrel-heist
npm install          # first time only (express, socket.io)
node --max-http-header-size=65536 server.js     # → http://localhost:7070  (the big header limit: this PC's Chrome sends huge localhost cookies)
```
`.claude/launch.json` in the parent Desktop folder has a "heist" config for the Claude desktop preview pane.

---

## 2. The player's latest request (the work in progress)

Verbatim summary of what the player asked for, all of it still to finish:
1. "Why does our house not have a roof?" — **fixed** (see §4).
2. "Why is Bogo's tail rotating so much during the cutscene?" — open.
3. "The bank teller is so short I can barely see them." — open.
4. "Some visual things are glitchy, like the wood flooring flickers rapidly when I move my camera… a lot of things
   flicker as if fighting for the same display layer." — main cause **fixed** (shadow shimmer); coplanar-face
   z-fighting in the interiors and city still open (see §5.4).
5. "Upgrade the driving: real collision physics with other cars, run into stop signs and have them break or bend,
   hitting other cars should feel dynamic, not like hitting a block." — mostly written, untested (§5.2).
6. "Make the cops harder to get away from; they don't chase fast or PIT you." — mostly written, untested (§5.3).
7. "Make the world bigger… a huge map for good driving sequences with a variety of landscape, including a bridge
   over water." — layout and roads done, visuals barely started (§5.1).
8. "You should be able to steal any car, and add motorcycles." — stealing **done**; motorcycles written, untested.
9. "Cop detection like GTA: a police search radius on the map; escape it to lose them; when a cop sees you the radius
   re-centres. A star system: 1–2 stars cops on the road, 3–5 stars a helicopter with its own huge radius." — written, untested (§5.3).

---

## 3. Architecture (read before editing anything)

- **`index.html` is the core** (~3,000 lines, one IIFE): rules, mission, netcode, input, HUD, camera, plain default visuals.
- **Modules in `js/*.js`**, loaded with `<script src>` before the core runs. Each defines a global `window.HeistXxx = { init(HX), ready(HX), frame(HX, dt), … }`.
  The core's list (in index.html): `MODS = ['HeistArt','HeistWorld','HeistCity','HeistInteriors','HeistCars','HeistVehicles','HeistChars','HeistLife','HeistPolice','HeistCinema']`.
  Start-up order: every module's `init(HX)` → the core builds the city (`buildCity`, delegating to HeistCity / HeistInteriors) → `addCeilings()` →
  the world map is drawn (`drawCityMap`) → every module's `ready(HX)` → menu. `frame(HX, dt)` runs every rendered frame.
  Every hook call is wrapped in try/catch (`hook(name, fn, …args)`); **the game must still run if any module is missing or throws.**
- **`HX`** (`window.HX`) is the shared interface — read the object literal near the end of index.html (`const HX = window.HX = {`).
  Highlights: THREE, V3, scene, renderer, sun, hemi, sky, M(color) material helper, mk, GEO, colliders (`addBox(x0,x1,z0,z1,y1,y0)`, `boxes`,
  `boxesNear`, `pushOut(p, r, y)`, `rayWorld(o, d, maxT)`, `los(a, b)`; a box with `camOnly` blocks cameras/rays only), `HOME`, `BANK`, `G`
  (game state), `players`, `cars`, `npcs`, `views`, `time`, `on(ev, fn)`/`fire(ev, data)`, `cine` (a cutscene: { camera, lockInput, hideHud,
  freezeWorld }), `timeScale`, `night`, `quality` ('high'|'low'), `isTouch`, `sfx`, `AC` (audio), `emit`/`burst` (particles), `toastFor`, `roofs`.
- **Events**: shot {pos, by}, hurt {p}, npchit {npc, by, dmg}, npcdown {npc, by}, boom {pos}, alarm, step, vault, done, start, menu,
  ride {car, by} (a player took a car's wheel → it's the crew's ride `G.car`), carjack {car, by, pos}; the vehicles module adds crash {a, b, impact, pos} and propbreak.
- **Fixed timestep**: the sim runs at 60 Hz (`gameTick(dt)`, driven by rAF and a Web Worker ticker so it keeps time when throttled); rendering interpolates.
  Only the host runs AI, police, traffic and the mission; the other online page mirrors timestamped snapshots (100 ms interpolation).
  A car with `c.remote === true` is moved by the other page — never move/push it locally.
- **Roads (generic graph)**: `HX.roads = { nodes, edges, addNode, link, addPath(pts, {half, lane, speed, kind}), nearestNode, nearestRoad, edgeOf, route }`.
  The 5×5 city grid (roads at x/z ∈ {-120,-60,0,60,120}, half width 7) is the first part; nodes with `i/j` are city crossings (traffic lights:
  `HX.signal(i, j, axis)`). Traffic keeps right. A* routing by travel time. World bounds ±1100 m (`HX.WORLD_HALF`). **Everything drivable is at y = 0**
  (the physics is 2D); water sits below ground, bridges are y = 0 decks over a deep river.
- **Vehicles**: `HX.VEH = { drive(c, thr, steer, hand, dt), collide(dt), bodyVsCars(pos, onHit), populate(dt), steer?, follow? }` — the core calls driving
  and collisions only through this table; the vehicles module replaces it. Car object fields: id, kind, model ('traffic:van:2'…), v (visual: group, body,
  wheels, update(), seats, bike, exitW, reach, hp), pos, h (forward = (-sin h, 0, -cos h)), speed (signed forward m/s), steer, hp/maxHp, wreck,
  seats [player idx | null] (seat 0 = driver), ai, siren, crew, remote, gripMul/maxSpdMul (spike strips).
  Players enter any vehicle (`HX.carNear(p)`); a stranger's car is stolen (driver bails, 'carjack'); `seatPlayer` with seat 0 makes it the crew's ride.
- **Police**: `HX.POL = { tick(dt) }` — the police module replaces it; the core's `policeTick` is the simple fallback. Mission step "Lose the cops"
  completes when `G.stars === 0` (with the police module). HUD shows 0–5 stars and asks `HeistPolice.hud(HX, p) → { seen, text }`.
- **Map / radar**: `HX.MAP` canvas of the whole world (`HX.MAP_K` px/m, drawn by `HX.drawCityMap()`). Hooks: `map(HX, ctx)` paints land/water in
  world metres before roads; `minimap(HX, ctx, toPx, p, R)` draws overlays on each radar every frame. The radar turns with the view and zooms out with speed.
- **Net hooks**: `netWrite(HX, x)` (host adds fields to the world snapshot, ~10/s) and `netRead(HX, x)` (the guest).

### Who owns what (keep it that way if you run agents in parallel)
| File | Area |
|---|---|
| `index.html` | core — one owner at a time (the lead) |
| `js/world.js`, `js/city.js` | the big world + the town |
| `js/vehicles.js`, `js/cars.js` | physics, collisions, props, bikes, traffic, vehicle models |
| `js/police.js` | wanted level, search area, helicopter, police AI |
| `js/interiors.js`, `js/characters.js`, `js/cinema.js`, `js/art.js`, `js/life.js` | house/bank, characters, cutscenes/music, sky/lighting, pedestrians |

---

## 4. Done and committed (verified in the browser)

- Base game, online netcode (fixed timestep, snapshot interpolation), cutscenes, music, city, interiors, characters, street life (earlier commits).
- **Groundwork** (commit b4c0101): generic road graph + A*; world bounds ±1100; steal any vehicle (tested: carjack a taxi, it becomes the ride, the AI
  partner joins, mission advances); online sync generalised to every car and seat; `HX.VEH`/`HX.POL` tables; 5-star HUD; rotating speed-zoom radar
  with module hooks; **ceilings** in the house (y 3.18) and bank (y 6.23) with camera-only colliders, roofs hide only for a camera above the ceiling
  (the missing-roof bug); **shadow shimmer fix** (shadow map snaps to texels in light space, art.js turns the sun in steps).
- Modules registered (commit 4d10a72): HeistWorld, HeistVehicles, HeistPolice added to MODS + script tags; npchit/npcdown events.

## 5. In progress — committed as WIP in the handoff commit, NOT finished or reviewed

Four agents were working in parallel when the session ended. Their files are committed as they were. State at handoff
(checked in the browser): **all 10 modules load, no console errors, the mission starts**, 223 draw calls / 288k tris at home.

### 5.1 World (`js/world.js` ~450 lines, `js/city.js` edits)
- Done: the layout and roads — 1,170 road nodes spanning x -958..928, z -772..623: the Acorn Ring parkway round the town; Route 9 west through
  Hazel Hollow farms, the Gulp & Go gas station, the Rusty Acorn Diner, a tunnel under Acorn Ridge, Lake Whiskers, Old Mill Road through Pinewood;
  Oakridge suburbs north (cul-de-sacs, school, Burrowdale Plaza car park); the Hazel River (x 370–530, water at y -8) with the Golden Acorn
  suspension bridge and the Millrace Bridge; Port Pinecone docks and Acorn Beach with pier and lighthouse across the river; mountains at the edge.
  Contracts: `HX.waterAt(x,z)`, `HX.coverAt(x,z)`, `HX.parkSpots` (1,487 spots), `HX.world` (roads, junctions, bridges, river, sea, lake, blocks,
  areas, cover, waterLevel, regionAt, roadGap, blockedAt, onBridge, stats). Builds visuals through `HeistCity.kit`, chunked in 150 m cells, hidden past the fog.
- **Not done**: most of the visuals — only ~66 meshes / 18k triangles exist beyond 200 m from the centre. The regions, bridge, river, docks, suburbs,
  countryside, mountains, road surfaces/markings outside the town, guard rails/quay walls (colliders), and map painting (`map` hook) need building or checking.
  Unknown: whether city.js's old outskirts ring was removed, whether city.js places street furniture through `HX.props`, city z-fighting.

### 5.2 Vehicles (`js/vehicles.js` ~1,600 lines, `js/cars.js` rewritten ~1,200 lines)
- Written: rigid-body physics per car (`c.ph`: vx, vz, w, mass/inertia, slip, skid, crash timers, sink…), OBB collisions with impulses,
  `HX.props` (breakable street props; active), `HX.VEH.steer`/`follow`, traffic population (21 cars spawned near home: sedans, sports, hatch, van,
  pickup, taxi variants), more car models in cars.js.
- **Known bug (high priority)**: the getaway car drove ~18 m from the driveway (-84, 70) north to about (-84.3, 51.9) and then **stuck** — speed 0.02
  with full throttle. Probably wedged against a collider (a prop, the curb/fence, a parked car, or a world/city box) or a physics state (sleep/stuck)
  issue. Reproduce: solo, skip the intro, put Bogo at (-86.8, 0, 70.5), press E, hold W.
- Untested: motorcycles, damage visuals, prop reactions, water sinking, sounds, online behaviour with c.remote cars, performance.

### 5.3 Police (`js/police.js` ~1,300 lines)
- Written: wanted level, search area, helicopter, tactics; the HUD hook works (after the alarm: 3 stars, "Dispatch is tracking you!", a helicopter object exists).
- Untested: search circle on the radar, escaping it, re-centring when seen, PIT/ramming/roadblocks/spikes, helicopter vision and cover,
  online sync, the mission's "Lose the cops" completing. Test helpers it wrote: `tools/police-tests/lib.js`, `auto.js`.

### 5.4 Polish (edits in `js/interiors.js`, `js/characters.js`, `js/art.js`)
- Started; unknown how far. Goals: (a) z-fighting in interiors.js — the probe found coplanar duplicates in the house (floor at y≈0.05 doubled
  around (-97.27, 0.05, 76.81); wall skins at the front wall z≈76.09 and back wall z≈87.77) and the bank (wall skins at x≈78.20, the vault wall
  x≈91.68, window glass on solid wall at x≈78.21); (b) Bogo's tail spinning in cutscenes (characters.js tail animation vs cinema posing /
  frozen world / timeScale); (c) the bank teller hidden behind the 1.27 m counter at x 86.5–87.7 (teller NPC at (89.3, 0, -34)); (d) nice ceilings
  (the core's plain planes are `r.ceilMesh` on `HX.roofs` entries; keep `r.ceil` and the camera collider). Re-run `tools/zprobe.js` to verify.

---

## 6. The plan (do it in this order)

1. **Get the WIP into a playable state first.** Fix the stuck-car bug (§5.2). Play the full mission solo end to end with all modules
   (house → bank → vault → escape → lose the cops → home → stash) and fix whatever blocks it. Keep the site playable at every push.
2. **Vehicles** — finish and tune: driving feel (arcadey GTA, controllable at 30+ m/s, handbrake drifts), car-vs-car impulses that spin cars,
   mass differences, damage you can see, breakable props (stop signs bend/snap, lamps topple, hydrants geyser), motorcycles (lean, two inline
   seats, riders thrown off in a crash), parked stealable cars from `HX.parkSpots`, traffic density across the big world, sinking in water, engine sounds.
3. **World** — build the visuals for every region in the layout (premium low-poly, fictional animal brands), the Golden Acorn Bridge as a
   landmark (towers, cables, railings, lamps; seen from the deck and from below), river quays/guard rails as colliders, tunnels/underpasses
   (cover for the helicopter), the world map painting. Performance: chunks, instancing, fog-culling, honour `quality === 'low'`.
4. **Police** — verify and tune the GTA wanted system: crimes → stars; the search circle on the radar (re-centres while seen, stays put when
   hidden; leave it and stay unseen to lose them); helicopter at 3★+ with its big vision radius, blocked by cover/indoors; faster, aggressive
   police (PIT, ramming, boxing in, roadblocks at 4★+, spike strips at 5★); disengage when stars clear. Mission "Lose the cops" must stay doable solo.
5. **Polish** — the interiors z-fighting, Bogo's tail, the teller, ceilings, a final zprobe pass over house/bank/city.
6. **Integration pass**: online duo (two browsers, `tools/online-test.js`), split screen (fake gamepad), performance (draw calls/tris/fps
   at home, downtown, bridge, docks, countryside — target 60 fps on a desktop, keep `low` quality usable on phones), screenshots.
7. Update `README.md` (player-facing features/controls: motorcycles, stealing, stars, helicopter) and this file; commit; push to `main`.

Things the core (index.html) may need along the way (the modules' agents flagged these kinds of requests): driving camera feel in
`updateCam` (lag/shake/lower FOV at speed), a bike riding pose, the HUD for wanted level text. Make core changes carefully and keep the
fallbacks working (each module optional).

---

## 7. Testing

- Browser console: `HX` is global. Handy: `HX.G.players[0].pos.set(x,0,z)` (teleport), `HX.G.car`, `HX.cars`, `HX.fire('alarm')`,
  `HX.Cinema.play(HX.Cinema.scenes.vault())`, `HX.renderer.info.render` (calls/triangles), `HX.roads`, `HX.world`.
  Starting a solo game from script: click `#soloBtn` then `#pickGo`; hold Space ~2 s to skip the opening. Keys: WASD, Shift, Space, E act, R reload.
- Headless tests: `cd tools && npm install` (puppeteer-core; needs Google Chrome at `C:/Program Files/Google/Chrome/Application/chrome.exe`).
  Launch args `--use-angle=swiftshader --enable-unsafe-swiftshader`; page loads take 30–120 s in software GL — long timeouts, wait for `window.HX && HX.G`.
  `tools/online-test.js` (two browsers: create/join a room, guest skips the intro, guest drives, checks sync), `tools/police-tests/` (helpers + auto test),
  `tools/zprobe.js` (paste into the page: `zprobe(x0, x1, z0, z1, [heights], topY, step)` lists coplanar overlapping faces).
- The Claude desktop preview pane renders ~1 fps when hidden, so timing-sensitive checks there are unreliable; screenshots are fine.

## 8. Rules of the road

- Push to `main` only when the game runs without console errors and the mission is completable — the GitHub Pages site serves `main` live.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (the previous agent's convention).
- Don't commit `node_modules/` (gitignored, also `tools/node_modules/`), secrets, or screenshots.
- Keep everything optional/fault-tolerant: a broken module must never stop the game.
- Look and feel: charming, premium, cartoony low-poly — "low-poly is encouraged, low-effort is not". GTA's sense of place × Animal Crossing warmth.
