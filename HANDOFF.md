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

Run locally (Mac or Windows, Node 18+):
```
npm install          # first time only (express, socket.io)
node --max-http-header-size=65536 server.js     # → http://localhost:7070  (the big header limit: some Chromes send huge localhost cookies)
```
The tests in `tools/` start their own server on a free port (see §7).

---

## 2. The player's requests (all done; see §4 and what's left in §5)

1. "Why does our house not have a roof?": fixed (ceilings + camera colliders).
2. "Why is Bogo's tail rotating so much during the cutscene?": fixed (characters.js `addOn`), verified through the
   opening and vault cutscenes (tools/polish.test.js).
3. "The bank teller is so short I can barely see them.": fixed (counter 1.0 m, a dais behind it, a bigger panda):
   the teller's head is at 2.8 m, clearly visible from the hold-up spot.
4. "Things flicker as if fighting for the same display layer.": the shadow shimmer was the main cause (fixed);
   the z-probe finds no coplanar visible faces left in the house or the bank.
5. "Upgrade the driving: real collision physics…": rigid-body cars, impulses that spin cars, breakable props;
   verified (tools/vehicles.test.js).
6. "Make the cops harder to get away from; they don't chase fast or PIT you.": they PIT, ram, cut you off, box
   you in, set roadblocks and spike strips; balanced so a solo getaway stays doable (§4, §5).
7. "Make the world bigger… a huge map… including a bridge over water.": the 2 km world is built and drawn
   (js/worldlook.js, js/regions.js), the Golden Acorn suspension bridge is the landmark.
8. "You should be able to steal any car, and add motorcycles.": both done and verified.
9. "Cop detection like GTA: a search radius on the map… a star system… a helicopter.": done and verified
   (tools/police.test.js).

---

## 3. Architecture (read before editing anything)

- **`index.html` is the core** (~3,000 lines, one IIFE): rules, mission, netcode, input, HUD, camera, plain default visuals.
- **Modules in `js/*.js`**, loaded with `<script src>` before the core runs. Each defines a global `window.HeistXxx = { init(HX), ready(HX), frame(HX, dt), … }`.
  The core's list (in index.html): `MODS = ['HeistArt','HeistWorld','HeistCity','HeistInteriors','HeistCars','HeistVehicles','HeistChars','HeistLife','HeistPolice','HeistCinema','HeistMap','HeistRace','HeistAir']`.
  Two more files are loaded but aren't in MODS: `js/worldlook.js` (`window.HeistWorldLook = { build, frame }`) and
  `js/regions.js` (`window.HeistWorldRegions = { build, frame }`); HeistWorld calls them from its `ready`/`frame`.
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
- **Checkpoints from the console/tests**: `HX.checkpoint('A')` (home) / `HX.checkpoint('B')` (the getaway outside the
  bank, 3 stars); host only.
- **The world's look** (js/worldlook.js): draws through `HeistCity.kit` (`begin` → shapes, props, colliders → `end`):
  everything merges per 150 m cell into one shared material; `frame` hides cells past the fog (`kit.viewDist()`).
  The region signs (Gulp & Go, Burrowdale Plaza…) are entries in city.js's sign list `SG` (the atlas).

### Who owns what (keep it that way if you run agents in parallel)
| File | Area |
|---|---|
| `index.html` | core — one owner at a time (the lead) |
| `js/world.js`, `js/worldlook.js`, `js/regions.js`, `js/city.js` | the big world (layout, look, regions) + the town |
| `js/vehicles.js`, `js/cars.js` | physics, collisions, props (kinds, geometry, how each breaks), debris bodies and solid debris, bikes, traffic, vehicle models |
| `js/wanted.js` | the escape run's director: heat and the level (js/run.js takes it from here), the budget (js/police.js asks `want`, js/chaos.js asks `pick`), encounters by place, rare units, pressure, pacing, acts past the top, presentation (heat bar, cards, music), milestones, difficulty modes, the F8 panel, telemetry (`HX.WANTED`; see [`WANTED.md`](WANTED.md)) |
| `js/destruct.js` | destruction above the physics: config and quality presets, materials, severity, the impact effects and sounds, the run's memory of what broke, damage zones, rollovers, explosive drums, tyre marks, the damage HUD, destruction points, settings, the overlay (F10) and the playground (`?playground`) (`HX.DESTR`; see [`DESTRUCTION.md`](DESTRUCTION.md)) |
| `js/police.js` | wanted level, search area, helicopter, police AI |
| `js/pursuit.js` | how the chase feels: config and presets, driver personalities, stuck recovery, separation, pacing, prediction, obstacle probing, telemetry. Steers nothing — see [`PURSUIT.md`](PURSUIT.md) |
| `js/pursuitdebug.js` | the pursuit overlay (F9, or `?debug=pursuit`); renders nothing while closed |
| `js/radio.js` | dispatch chatter answering real pursuit events |
| `js/interiors.js`, `js/characters.js`, `js/cinema.js`, `js/art.js`, `js/life.js` | house/bank, characters, cutscenes/music, sky/lighting, pedestrians |
| `js/mapui.js` | the pause-menu map (M), pins, the blue route on the minimap (`HX.map`) |
| `js/race.js` | Acorn Speedway: its look, AI racers, the race and lap timer (`HX.race`) |
| `js/aircraft.js` | Acorn Airport: its look, plane and helicopter models and flight (`HX.AIR`; vehicles.js hands `c.air` cars to it) |
| `js/traffic.js` | the traffic drivers: perception, tempers, passing, give-way, sirens, deadlocks, trips and parking, the clock (`HX.TRAFFIC`; vehicles.js hands each cruising car to it) |
| `js/endless.js` | the endless world: districts, lattice roads, water, bridges from a seed; streamed chunks (graph, look, colliders, props, parking, pavement loops); signals (`HX.ENDLESS`) |
| `js/run.js` | the escape run: score, combos, ten levels, HUD line, best score (`HX.RUN`) |
| `js/juice.js` | the feel of the escape run's big moments: crash shake and hit-stop, takedowns, your wreck, the combo meter, speed lines, the near-miss whoosh; the slow-motion arbiter (`HX.SLOW`, `HX.JUICE`) |
| `js/pickups.js` | the escape run's power-ups (repair, nitro, shield, cash), cash trails and arcs, the director that places them, and the ramps (placement from the road graph, take-off, flight points, slow motion) (`HX.PICKUPS`) |
| `js/chaos.js` | the escape run's levels 6-10: the unit mix (`unitFor`, `retire`), guns, the tank's cannon, shells/rockets/bombs, landmines, the gunship, airstrikes, explosions (`HX.CHAOS.boom`), the red sky (`HX.CHAOS`) |
| `js/events.js` | things happening on the roads: breakdowns, roadworks, crashes, deliveries, police stops, emergency runs; their people; the bus stops (`HX.EVENTS`) |
| `js/nature.js` | grass, flowers, birds round each view; the water's ripples, swell and foam (`HeistNature.stats`) |
| `js/wrap.js` | the wrap-around world: ghosts of the edge scenery and colliders, crossings, the radar past the edge (`HX.wrap`) |

---

## 4. Done and verified (December 2026)

Everything below is committed on `main` and checked with the headless tests in `tools/` (§7), all passing.

- **Mission 1 end to end, solo, every module** (tools/mission.test.js plays it through the game's own input):
  house → car → bank → teller → vault → 4 bags → getaway → lose the cops → home → safe.
  - The "getaway car stuck 18 m from the driveway" was never wedged: holding W straight out of the driveway crosses
    the street into the garden wall opposite; it reverses and drives on (tools/stuck-car.test.js).
  - What really blocked the mission was losing the cops. Fixed: the AI partner doesn't shoot at police from the car
    (every shot was a crime) and what it does on its own caps at 3 stars; it revives a downed driver from its seat;
    riders in a fast car take less damage; a police car wrecking itself no longer adds heat; police top speed and
    grip now sit just under the getaway car's; sight ahead scales with stars (55-80 m); officers get out only after
    the car has been stopped 2 s; PITs from 3 stars (one at a time, 5-9 s apart), rams from 4; the helicopter
    chases at 24 m/s.
- **Vehicles** (tools/vehicles.test.js): stealing parked cars, motorcycles (lean, two inline seats, riders thrown),
  stop signs that snap, rams that shove and spin, sinking off the quay, 37 m/s with a steady lane change at 39,
  handbrake turns that swing 66° and recover; traffic now spawns near the players everywhere (13-15 cars round
  Route 9, the bridge and Oakridge), and parked cars leave room under the cap for traffic and police.
- **The big world's look** (js/worldlook.js + js/regions.js, tools/look.test.js): ground by area, every road (lines,
  kerbs, sidewalks, breakable lamps), the river, bay and lake with quays and railings, the Golden Acorn Bridge, the
  Millrace Bridge, the viaduct, Acorn Ridge and its lit tunnel, hills, forests, mountains, and every region
  (Oakridge houses, the school, Burrowdale Plaza and its deck, the Gulp & Go, the diner, farms with fields, barns and
  sheep, the lake's jetty and cabins, Pinewood and the mill, the golf course, the park, Port Pinecone's cranes,
  containers, ship and market, the yards, Acorn Beach with its pier, umbrellas and a lighthouse whose beam turns at
  night). ~0.2 s to build, 718k triangles in ~460 cells.
- **Police** (tools/police.test.js): stars from crimes, the search circle (follows you while seen, stays put when not,
  only leaving it unseen starts the escape clock), the 3-star helicopter (blind in the tunnel, under cover, indoors),
  roadblocks at 4 and spike strips at 5 (both were impossible in the big world before: fixed), everyone leaves when
  the stars clear; the radar's vision cones show the real sight ranges.
- **Polish** (tools/polish.test.js): the tail, the teller and z-fighting as in §2. tools/zprobe.js now only reports
  surfaces a camera can see.
- **Integration**: online duo (tools/online-test.js: lobby, intro skip, the world on both pages, the guest driving with
  the host's copy 0 m behind, stars/police/helicopter/circle on the guest), split screen (tools/split.test.js:
  keyboard + controller, two views, 60 fps), performance (tools/perf.test.js). GitHub Pages no longer asks for
  socket.io (no console error there).

## 5. Known issues and what's left

- **The getaway is hard, on purpose.** Police answering the alarm used to drive into the bank's forecourt and park
  round the getaway car; now, while the crew is indoors, each car pulls up at the kerb of the nearest street, 12-22 m up
  or down it, and the officers get out there (`pursue()`, `ai.curb`). From the full mission the test autopilot still
  often needs "Retry from the getaway" (it then gets away in 20-90 s): officers standing in the street get run over
  ('killcop', 4 stars) and parked police cars get rammed. The autopilot now swerves round cars and people; a player
  does better still. The knobs are at the top of js/police.js (`R_STARS`, `ESC_T`, `HEAT`, `WANT`, `HELI_VIS`,
  `CAR_VIS`) and in `tune()`, `assignRoles()`, `pursue()` (PIT gap, stop-before-unload 2.2 s). Watch real players first.
- Phones ('low'): 255k-345k triangles and 150-220 draw calls round the world before the K.deco thinning (every other
  forest tree, shrub, sheep, umbrella and palm skipped on 'low'; no kerb faces; half the railing posts). Rule: the quality
  may never change the random draws or the colliders (online, a phone and a computer must build the same world).
- The z-probe still finds 3 stray hits on the bank's back wall at 2.7 m and a pair of identical little boxes in the
  guards' models (characters); not visible in play.
- Sounds are measured, not listened to: tools/sounds.test.js taps the mix with an analyser (engine, crash, gunshot,
  sirens, cutscene music must all register); how they sound is for a person to judge.
- The world is flat for driving (2D physics): hills are scenery inside blocked areas; the bridges are level.
- Traffic lights exist only in the town; world junctions are flat pads.
- Aircraft fly over a flat world: buildings are rays against the colliders, hills are height limits per blocked
  area (js/aircraft.js `fly()`). Phones (touch) have no climb control yet, so they can't take off in a plane.
- Busted (js/police.js `bustTick`, `BUST_T` 2.4 s): on foot a cop within 2.2 m while you're slow and not shooting;
  in a car, boxed in and stopped 1.5 s with a cop within 3.6 m. The AI partner is never arrested.
- Solo is truly solo (one player); the AI partner only fills an empty second seat in two-player modes.
- The wrap-around world (js/wrap.js): the seams are x = ±1100 and z = ±1100. Four roads cross them, straight on: the
  Bay Causeway (east, z 0) ↔ Westgate Pass (west), North Road ↔ South Road (x 150). world.js answers ground questions
  (waterAt, roadGap, areaAt, blockedAt, regionAt…) with wrapped coordinates. Scenery within 480 m of an edge is drawn
  again across it ("ghosts", built once in HeistWrap.ready from the finished scene: anything added later near an edge
  won't have one), colliders within 90 m are copied. A crossing player brings their car, passengers, the police cars,
  cops and bots near them; traffic and parked cars stay where they are. `HX.fire('wrap', {dx, dz, x, z, r})` lets
  modules move what they keep (police.js moves the search area and the helicopter). Dynamic things (cars, people)
  on the far side of a seam aren't drawn until you cross.
- Traffic (js/traffic.js): vehicles.js still spawns, parks and does the physics; every cruising car is driven by
  `HX.TRAFFIC.drive(c, dt)`. A driver re-reads its surroundings every 0.12-0.18 s along its own path (lane, the next
  crossing, the road out) and picks a state: drive, follow, stopline, yield, box (exit jammed), blocked, overtake,
  uturn, pullover, evade. "Blocked" asks whether what's in front is queueing (a light, a crossing, a car waiting its
  own turn: wait) or stuck (overtake after the driver's patience). Once a second `deadlockPass()` follows the
  waits-on chain: a ring gets one car backing up; a long jam at a crossing picks another way out; a car stuck 75 s
  far from every camera is recycled. `HX.TRAFFIC.stats` counts what they did, `driverOf(c)` shows a driver's mind,
  `HX.VEH.noSpawn = true` stops spawning for staged tests (tools/traffic.test.js).
  Off-duty police patrols are driven by a calm traffic driver too (police.js 'patrol'); 'leave' still steers
  straight for its goal. Known: drivers occasionally clip something on a tight right turn (the River Drive corner
  by the bridge) or bump while pulling out from very close behind; tools/traffic.test.js runs 7 staged scenes
  and a 90 s soak (run it three times when changing the drivers: it's a little random by design).
  Each driver's turn signals (c.blink -1/+1, c.hazard) show on the cars (js/cars.js amber corner lamps).
- Trips (js/traffic.js): a driver can have `ai.goal` ({node} to cross town, or {a, b, s, lat, stop, cb} to stop at a
  point beside the road) and `ai.route` (nodes, from `routeFrom`, an A* over the road graph). geo() takes the next
  road from the route; off it (a detour, a turn round) it plans again. New traffic gets a trip by the hour (`trip`):
  through town (a flow, not random turns), to a free kerb space (`parkTrip`: it becomes an ordinary parked car and a
  pedestrian appears beside it, HeistLife.spawnAt), or a bus round the stops (`busTrip`). `pullOuts` sends a parked
  car off now and then. States added: arrive, hold (stopped on purpose), pullout (indicating, waiting for a gap),
  works. Orders for events: `sendTo`, `pullOver`, `release`, `holdFor`. The clock: `density`, `model`, `parkFill`,
  `crowd` (vehicles.js and life.js ask). Roads in town are 60 m blocks between signal crossings; country roads are
  runs of short (<20 m) segments: anything that needs length (roadworks, bus stops) works on a run (events.js
  `chainOf`/`stretch`/`along`/`project`).
- Events (js/events.js, host only; guests get the looks and people over netWrite `ev`, car flags `cf`): a scheduler
  every 6-10 s starts one (weighted by the hour, at most 3, 75 m clear of the bank and home), on a road 110-280 m
  away and out of sight. Each is a little state machine (`tickBreakdown` etc.). The roadworks register a closure on
  `HX.TRAFFIC.works` (`mode` 'lights' with `green` A/B and all-red until the stretch clears, or 'narrow' with a
  give-way); crashes and stops add a `scene` (traffic slows to look, no parking). Event cars have `c.evt` (vehicles.js
  leaves them alone); service vehicles: 'traffic:ambulance:0', 'traffic:tow:0', and 'police' models with kind
  'service' (so neither the core nor police.js drives them). A towed car has `c.carried = truck` (vehicles.js skips
  it; carryTick seats it on the bed each frame). `c.lights` flashes a light bar without the siren. Console:
  `HX.EVENTS.start('crash', { force: true })`, `.list`, `.log`, `.auto = false`. Known: help (the crash's police, the tow
  truck) comes from 150-300 m away through ordinary traffic and now and then gets stuck in a jam on the way (a queue
  behind a broken-down car on a busy two-lane road); then the event ends on its own (the crash clears up at 110 s,
  the car "gets going again" at 150 s). Deliveries and breakdowns wait until the car reaches a stretch with room.
  Roadworks drivers check the stretch themselves before going on green (`stretchBusy`), so a slip in the lights
  can't put two cars head-on. Offsets (going round, pulling in) carry round bends; overtakes still steer along the
  straight line of their piece of road (changing that broke the passing scenes in tools/traffic.test.js).
- Endless (js/endless.js, on unless `?classic`; index.html `ENDLESS`): everything is a pure function of position and
  the seed: `urban(x, z)` noise -> `cellDistrict(i, j)` on a 64 m lattice (downtown, city, industrial, suburb, farm,
  forest); `wetAt` (rivers, lakes; never within 260 m of the start); `latPos(i, j)` (jittered outside town);
  `edgeStyle(i, j, dir)` (which roads exist: every 16th line a highway, every 4th an avenue, all streets in town,
  some in the suburbs, country lanes; over water only the bigger ones, as bridges); `edgePts` (country roads wind).
  Chunks are 2 x 2 cells (128 m). The road graph (HX.roads.nodes / edges, mutated in place, ids from 1e6) loads 6
  chunks round each player; the look (merged per chunk: ground, roads, walls with windows, solid bits, water)
  within 330 m of a camera, the nearest one built a frame (~1 ms). Colliders go through `HX.addBox` /
  `HX.removeBox` (new), props through `HX.props.add` / `HX.props.remove` (new: out of the grid and its instances,
  left in PROPS marked gone), parking spaces into `HX.parkSpots`, pavement loops into `HX.spots.sidewalkLoops`.
  The run (js/run.js) starts from `resetTo('E')` (a new `G.runSeed` each run, sent to an online partner with
  'start' / 'reset'); police.js `escapeWanted()` sets the stars from the run's level and marks the crew seen
  every tick (no search circle, no losing them); past level 5, 1.5 more units a level. Skipped in endless:
  world, worldlook, regions, city's build, interiors, cinema, mapui, race, aircraft, nature, wrap (MODS in
  index.html). Known: an online partner's props break locally only (prop ids differ by page); no bus stops in the
  endless world yet; the pause map is off there (the minimap draws the streamed roads).
- The crazier levels (js/chaos.js, December 10): police.js `spawnUnit` asks `HX.CHAOS.unitFor(units)` for the model
  ('police', 'police:swat' / 'suv' / 'jeep' / 'tank'; js/cars.js builds them, js/vehicles.js STATS has their mass and
  speed; the jeep's gun and the tank's turret are `v.turret`, a group that turns, `v.muzzle` in its space) and
  `crewFor(c)` (SWAT 4, tank 0); tanks spawn 140-240 m ahead; SWAT trucks always ram, tanks have their own role and
  stay out of PIT/intercept. `HX.CHAOS.retire(units)` makes the old mix drop back one unit at a time once the level
  moves on (a kind the level doesn't send goes first; from 8 the army replaces the police cars). Roadblocks are SWAT
  trucks at 6-7, jeeps from 8. On top, chaos.js runs on the host: SUV gunmen and jeep guns (bursts at the car, hits
  on the car's health), the tank's cannon (leads you, 75 m/s shells), landmines placed 45-80 m ahead on the road
  (any car or person sets them off), the gunship (holds a spot off to your side, 2-rocket salvos, a chin gun;
  shootable like the police helicopter, 600 hp), airstrikes (a jet or at 10 a bomber flies your heading and bombs
  where you'll be if you keep going). Every blast is `boom()`: car damage (falls off with distance) and a shove
  (`kick`, by mass; the page driving a car throws it), a hop (`c.hopY`: pos.y and prev.y together, the group tilts;
  every page), people and props, a close shave (+25), a scorch mark, camera shake (`HX.shake` -> `p.shake` in
  updateCam), sprite fire and smoke (pooled; the core's particles are opaque polyhedra: big ones read as rocks),
  one point light for the flash (always in the scene). Online, netWrite `x.cz` sends mines, shots, aircraft, new
  booms (by sequence), tracers and turret yaws; the guest draws them and throws its own car. Balance knobs: `BOOM`
  (radius, damage), `MIX`, `TANKS`, `SHIPS`, gun ranges/hit chances in `guns()`/`bullet()`, salvo timing in
  `shipTick`, strike timing in `strikesTick`. The getaway car has 600 hp; from level 9 a stopped car is wrecked in
  seconds, a moving one lasts much longer; repairs come from the pickups (js/pickups.js, below).
- Pickups and ramps (js/pickups.js, December 12). Power-ups: the host keeps up to 6 (`MAXP`) 70-300 m from the
  players on the road graph, mostly ahead of where they're heading (`spot()`), plus 3 trails of 6 cash bundles along a
  lane and up to 2 arcs of bundles along the flight off the ramps you're heading for; they go 440 m behind or after
  150 s. The kind (`chooseKind`): repair weighs 0.35 + 3.4 x the most hurt player car's damage, nitro 0.8, shield
  0.45 + 0.08 x level, cash 0.8, each divided by 1.8 per one already out. The host decides pickups (a car within
  3.4 m, a person within 1.6; bundles 2.7 m and within 2.3 m of height) and sends `x.pk` (the list, the player cars'
  timers, the pickups as numbered grants: each page plays its own and patches up its own players). Effects: repair
  +55% of the car's health (+50 for the people in it or on foot), nitro `c.nitroT` 6 s (vehicles.js: vmax x1.38 and
  drive force x2.2; the page moving the car adds a 7 m/s shove; flames, +9 deg view), shield `c.shieldT` 10 s
  (index.html `carHurt` and `hurtPlayer` ignore damage to it, except sinking; a crash with a shielded player car
  hurts the other car impact x 4 + 30). Cash 30 + 20 x level, a bundle 5 + 2 x level (double in the air) added
  quietly and popped once, a whole trail 25 + 10 x level. The HUD's timer chips live in each view (`.pkChips`).
  Ramps: `rampOf(e)` is a pure function of a road edge (its rounded ends and the seed), so every page has the same:
  town streets 8%, avenues 15%, highways 24% of edges 40 m+, not bridges, dry 45 m either way; the kicker (2.8 m wide,
  5 m slopes, 1.2 m top, 1.25 m high) sits on the centre line 42-58% along (lanes are 3.5-4.5 m out: traffic passes
  either side). `rampsTick` (1 s) keeps the nearest 64 within ~460 m in one InstancedMesh and a 32 m grid. Every page
  runs `rampCars` for every car: on the slope `pos.y` follows it (nose up); over the top at 9 m/s+ `launch()` sets
  `hopY`, `hopV` = speed x 0.36 (max 14), `hopG` 17, `hopRamp`; js/chaos.js `hops()` flies it on the game's clock
  (nose follows the flight) and fires 'land'. The page that moves the car flies it (vehicles.js: no grip or engine
  above 0.25 m, a little air steering; other cars more than 1.3 m apart in height pass; walls lower than the car and
  props are flown over; no sinking in the air); the other page shows the same flight from the speed it sees. Points
  on 'land' (host): air 0.7 s+ 15 + 55/s ("Big air", 1.6 s+ "Huge air!"), 60 a police car flown over, 150 for a
  river. Slow motion (`HX.timeScale` 0.5 while it rises; solo and split screen only) for a take-off at 10.5 m/s up
  or more, at most every 7 s. The camera follows a car's height a little late (index.html updateCam `p.camLift`).
  Knobs: `MAXP`, `MAXT`, `MAXA`, `NEAR`/`FAR`/`GONE`, `K` (timers), the weights in `chooseKind`, `LAUNCH`, `RAMP_G`,
  `VY_MAX`, the ramp shares in `rampOf`.
- Juice (js/juice.js, December 12): slow motion is one arbiter: any module calls `HX.SLOW.set(id, k)` (1 = none;
  pickups.js asks as 'ramp') and juice.js sets `HX.timeScale` to the slowest asked each frame (0.2 at the least; 1
  online, outside play, and it forgets everything on 'menu'/'start'). Its own moments (`slow(k, hold, ease)`, real
  seconds): a crash of impact 26+ involving a player car, 0.3 for 0.14 s then 0.22 s back (3.5 s cooldown); a takedown
  (a police car wrecked within 2.5 s of a player car hitting it at impact 8+, remembered from 'crash'; +50 on the
  host, "TAKEDOWN!" in the rammer's view) 0.3 for 0.55 s; a player car wrecked 0.25 for 0.9 s. Shake (`p.shake`,
  index.html updateCam) on impacts of 12+: (impact - 8) / 30, up to 0.95. The combo meter reads `HX.RUN.combo` /
  `comboT` (sent to the guest in `x.run`); speed lines are a half-resolution canvas per view from 30 m/s (and on
  nitro); run.js fires 'nearmiss' {car, other}.
- Destruction (js/destruct.js + the props and debris in js/vehicles.js, December 14; the whole system is in
  DESTRUCTION.md): breaking is by energy (a kind's `brk` is the speed a 1300 kg car breaks it at, so buses break
  things at a crawl); damage adds up; heavy things (dumpster, jersey, planter) slide; structures (bus shelter,
  billboard, shed) go in steps by swapping looks (`setLook`, `KM` keyed by look: 'busStop~1'); trees are props in
  the endless world except deep forest; solid debris collides with cars both ways and rests as a soft box
  (`b.soft`: skipped by `worldHit`, seen by traffic's look-ahead and the police probe). Every prop has a stable key
  (`kind@x,z`, quarter metres) used for the run's records and online (`x.pb` carries keys now, not indices);
  `PROPS` is compacted on removal (it used to grow forever in the endless world). Traps met: every prop InstancedMesh
  must have `instanceColor` (they share one material; a shader built for instance colours on a mesh without them
  throws 'isInterleavedBufferAttribute' in three r128); a wide box resting on four corners rocks forever unless
  damped when nearly still (`integrateBody`); `breakProp`'s helpers that report themselves (`squashProp`,
  `looseHeavy`) must not be reported again (`told`).
- The camera (index.html `updateCam`, December 14): in a vehicle, `p.view` 'top' (the default; `?view=chase` for
  the old start) or 'chase'; `p.viewW` blends them (0.75 s); `TOP` holds the top view's angle, distance and fov.
  The top view cuts away whatever stands between it and the car: `HX.cutaway(mat)` patches a material's shader
  (a cone round the line from the car to the camera, above 1.2 m; uniforms `CUT`, set per view in the render loop);
  js/endless.js registers its walls and solid materials, js/vehicles.js the props'. The fog is pushed back by the
  camera's distance while a top view renders. Aiming: `topAim(p)` (the camera's ray through `p.cur`, to the first
  thing it meets; the shot goes from the car to it); `p.shotO / p.shotD` is every shot's ray (js/police.js
  `heliShotTest` and js/chaos.js `shipShotTest` use it). Drivers can shoot (`canShoot`); on a pad they fire with RB.
- The police helicopter's pilot (js/police.js `heliPilot`): a shot within 0.95 m of the cockpit (1.28 m ahead of
  the middle, 0.28 up) kills it; `heliFall` with `h.pilot` dives towards a spot 20 m off your road ahead and goes
  up through `HX.CHAOS.boom` (12 m, 230).
- The heap creeps about 1.3-1.6 MB per run restart (25 restarts, after a forced GC: 36 -> 77 MB on main before the
  destruction work, 37 -> 68 MB after). Not found yet; not destruction's (it was there before).
- Online in the endless world was broken until December 10: the guest's page threw on every world message
  (`applyWorld` showed the bank's cash bags, which the endless world doesn't have), so nothing after it synced.
  Fixed; tools/chaos.test.js now covers online play in the endless world.
- Three.js r128 traps met here: a Lambert material gets no `cameraPosition` (use the view matrix); `smoothstep` needs
  edge0 < edge1; `InstancedMesh.setColorAt` sizes its buffer by the current `count` (make `instanceColor` yourself
  before setting count to 0); a two-sided Lambert lights back faces from below (nature.js swaps in the front light).

## 6. Next, in order

**December 10: the game changes direction.** The owner: forget the bank heist altogether; make it a Smashy Road-style
game: escape the cops for as long as possible as things get crazier and crazier, on a procedurally generated map,
extremely fun and exciting, and feeling like driving round a real world. Reference: the owner's own Smashy Road game,
github.com/Adam01140114/smashyroad ("Getaway Blocks": endless chunked noise world of 6 m tiles, ten wanted levels by
score from police to SWAT, special forces, army and tanks, an attack helicopter, bombers and finally aliens;
roadblocks, mines, power-ups, cash, ~80 unlockable vehicles; a run ends arrested, out of hearts, or idle too long).
**Stage 1 done (December 10, the owner chose endless chunks):** the game opens in the endless world (`?classic` for
the hand-made one and the bank job) and plays as an escape run (js/run.js); see §5 "Endless".
**Stage 2 done (December 10, the owner chose "Crazier levels 6-10"):** SWAT, special forces, the army with mines,
tanks, gunships, airstrikes and total war (js/chaos.js; see §5 "The crazier levels").
**Stage 4 done (December 12, "Implement what's next"):** juice: crash shake and hit-stop, takedowns, slow motion
on your wreck, the combo meter, speed lines, the near-miss whoosh (js/juice.js; see §5 "Juice").
**December 14 (the owner):** top-down camera by default with right-click to the chase view, shooting the
helicopter (and its pilot), solid ramps. **The wanted director** (the owner's "Wanted-Level Escalation and Dynamic
Difficulty" brief): js/wanted.js, WANTED.md.
**Destruction done (December 14, the owner's "Premium Destruction, Collision Physics, and Environmental
Interaction" brief):** materials, categories, energy-based breaking with damage that adds up, structures in steps,
trees that fall, heavy things that slide, solid debris cars hit and drivers see, chain reactions, explosive drums,
damage zones and the damage HUD, rollovers, tyre marks, the run's memory, settings, the overlay and the playground
(js/destruct.js; DESTRUCTION.md).
**Stage 3 done (December 12, the owner asked "What's next"; I picked pickups and ramps, since from level 9 a
damaged car had no way back):** repair, nitro, shield and cash power-ups, cash trails, ramps with flights, slow
motion and points (js/pickups.js; see §5 "Pickups and ramps"). Next, in order: difficulty tuning from real play; a garage of unlockable vehicles; landmarks and more district looks (docks,
beach, downtown plazas); the pause map for the endless world; river jumps (ramps where a small road meets a river).
The original proposal:
1. The run: menu -> pick a car -> straight into a chase. Survival time x wanted-level multiplier plus smash, near-miss,
   airtime and drift points; wanted level rises with score; busted / wrecked / idle ends the run; instant restart; best
   scores saved. Remove the heist: the bank, the house, the intro cutscene, the mission steps and checkpoints.
2. A new world every run from a seed: districts (downtown grid, mid-town, suburbs, industrial and docks, farms,
   forest, coast), a road network (city grids, winding suburban streets, country roads, a highway ring and arterials),
   a river with bridges, a lake, the sea; built with the existing kit (js/city.js, js/worldlook.js) and wrapped at the
   edges (js/wrap.js), so the drive never ends while traffic, police, events, the minimap and the map keep one road graph.
   (Alternative: endless streaming chunks like Getaway Blocks: no edge at all, but the road graph has to grow and shrink
   under the drivers.)
3. Escalation in this game's style: patrols, then more units and the helicopter, roadblocks and spikes, SWAT, agents,
   the army with landmines, tanks, an attack helicopter, airstrikes, and a final chaos level.
4. Pickups and juice: nitro, repair, shield, cash on the road, ramps; slow motion and shake on big crashes; combo text.
5. Progression: cash -> a garage of unlockable vehicles (every model in js/cars.js, more to come).

The owner's "Major Priority: Driving Experience, Intelligent Traffic, and Open-World Exploration" brief (December 10,
20 sections). Done: traffic that never freezes behind a stopped car (real drivers, js/traffic.js), turn signals,
world events, purposeful traffic (routes, parking, pull-outs, buses) and traffic by the hour (js/events.js). Left,
each its own stage (the owner picks the order):
- Driving feel per vehicle class, a smoother chase camera with look-ahead and camera modes, vehicle categories with
  fictional makers and badges.
- Audio: engine character per class, an in-game radio with stations, separate volume controls.
- Roads: roundabouts, highway ramps and interchanges, elevation (the driving physics is flat 2D today).
- Districts with their own look and traffic; exploration rewards (hidden spots, jumps, collectibles); garages,
  owning and customising cars.

The owner's list from December 9 (in this order):
1. More life (grass, flowers, waves, foam and birds are in, js/nature.js): gentle terrain away from the roads, rocks,
   fences, power lines; boats, a train on the viaduct, pedestrians out of town.
2. Quality: QUALITY.md and the pixel-ratio governor (`HX.GOV`) are in; still to do: make tools/perf.test.js fail over
   the budgets, and let the governor drop shadows too.
3. The "diorama" look (the owner's Blender reference): bevelled kit shapes, baked vertex AO, bloom, softer shadows,
   a warm grade; lighter on phones. Prototype one street first.
4. Make the world bigger and more varied as new places come (the wrap is done: js/wrap.js reads `WORLD_HALF`; a
   bigger world means moving the edge bands and the seam roads with it).
5. Then: getaway balance with real players, Mission 2 (the end screen promises it).

## 7. Testing

- Browser console: `HX` is global. Handy: `HX.G.players[0].pos.set(x,0,z)` (teleport), `HX.G.car`, `HX.cars`,
  `HX.checkpoint('B')`, `HeistPolice.debug.setStars(n)` / `.heli()` / `.block(strip)` / `.clear()`, `HeistPolice.state`,
  `HeistWorldLook.stats`, `HeistWorldRegions.stats`, `HX.renderer.info.render` (calls/triangles).
- Headless tests: `cd tools && npm install` (puppeteer-core; uses your installed Chrome: Mac, Windows or Linux; GPU
  on a Mac, SwiftShader elsewhere; `GL=swiftshader`, `CHROME=…`, `HEADFUL=1` to change). Each starts its own server
  on a free port. From the repo root:
  - `node tools/mission.test.js`: Mission 1 solo end to end (5-10 min; screenshots in tools/.out/).
  - `node tools/escape.test.js` (`WAIT=25` to let the police arrive first): the getaway from checkpoint B.
  - `node tools/vehicles.test.js`, `node tools/police.test.js`, `node tools/polish.test.js`,
    `node tools/online-test.js`, `node tools/split.test.js`: feature checks, print ok/FAIL, exit 1 on a failure.
  - `node tools/look.test.js [place…]` (`NIGHT=1`): screenshots round the world; `node tools/perf.test.js`.
  - `node tools/sounds.test.js`: is each sound actually heard (mix loudness while driving, crashing, shooting…).
  - `node tools/endless.test.js`: the escape game: the menu, a run's start, the same world for the same seed,
    chunks coming and going with everything bounded, 6 km out, water and bridges, the score, the levels and the
    police, busted, Run again (about 4 min). The other tests open `?classic` (tools/harness.js) unless given a query.
  - `node tools/chaos.test.js`: levels 6-10: the four new units, which units each level sends and the old ones
    dropping back, a live run from 6 to 10 (guns, mines, a tank's cannon, the gunship, an airstrike, the red sky, fps),
    explosions (damage, hops, people, a close shave), shooting a gunship down, a tank's 600, a clean restart, and
    online play in the endless world (about 6 min; screenshots tools/.out/chaos-*.png).
  - `node tools/pickups.test.js`: ramps (where they are, a jump: height, distance, the nose, no damage, points, slow
    motion; over a police car; at a crawl), no sinking in the air over water, power-ups round you and more repairs
    when hurt, each power-up's effect (nitro past the top speed, the shield against crashes, guns and blasts, a shield
    ram), a cash trail, on foot, the HUD timers, a clean restart, and online (the same ramps and pickups on both
    pages, the guest's nitro and jump) (about 5 min; screenshots tools/.out/pickups-*.png).
  - `node tools/juice.test.js`: a big crash (shake, a blink of slow motion) and a little bump (neither), a takedown
    (banner, slow motion, +50) and a police car wrecked by something else (none), your wreck, the combo meter, speed
    lines (fast, slow, nitro), a near miss's whoosh, and online (no slow motion on either page, the guest's takedown)
    (about 3 min; screenshots tools/.out/juice-*.png).
  - `node tools/destruct.test.js`: the destruction brief's mandatory scenarios on three pages (the playground's
    controlled hits; the endless world's memory, traffic, police and top level; 25 restarts) (about 8 min;
    screenshots tools/.out/destruct-*.png); `node tools/destruct-soak.js [minutes]` the long session (30 min by
    default); `node tools/destruct-probe.js` before/after numbers. See DESTRUCTION.md.
  - `node tools/wanted.test.js`: the wanted brief's scenarios on three pages (one run: transitions, a jump over
    levels, the budget, encounters by place, a bad placement, a rare unit, pacing, a hurt car, the top level's acts
    and milestones, the music; modes, vehicles, low quality, far from the origin; restarts) (about 8 min).
  - `node tools/events.test.js`: the clock (density, mix, parking, people), every event's whole story in ordinary
    traffic, roadworks staged in town and the country (everyone through, no crashes, the lights take turns), a bus at
    its stop, trips, parking and pull-outs (about 9 min; screenshots tools/.out/events-*.png).
  - `node tools/features.test.js` (minimap, R3, Q, crosshair, windshield, riders, solo, map pins), `node tools/race.test.js`,
    `node tools/air.test.js` (take off, turn, crash; helicopter up, forward, land).
  - `sh tools/all.sh`: every feature test, then online and the mission, one Chrome at a time (logs in tools/.out/all-*.log).
  - `node tools/stuck-car.test.js`, `node tools/colmap.js x0 x1 z0 z1 [step]` (collider map), `tools/zprobe.js`.
- `tools/autopilot.js` is injected into every test page: a fake standard gamepad (`window.__AP`) with `walkTo`,
  `walkPath`, `driveTo` (road graph, keeps right, logs stalls), `escape` (heads out of the search circle) and `act`.
  It drives the game through the same input path as a player.
- Run one test at a time (each opens a GPU Chrome).
- The owner's Mac also serves the game at https://platnms-mac-mini.tail7f705f.ts.net/bogo-gta/ (Tailscale Funnel path →
  launchd `com.bogogta.server` on 127.0.0.1:7070, logs in ~/Library/Logs/BogoGTA/). It runs a separate checkout pinned
  to what's pushed (`~/Documents/Bogo-GTA-live`, a detached git worktree): after a push, `git -C ~/Documents/Bogo-GTA-live
  checkout --detach origin/main` (after a fetch) and `launchctl kickstart -k gui/$UID/com.bogogta.server`. The page
  finds socket.io relative to itself, so online play works under the path.

## 8. Rules of the road

- Push to `main` only when the game runs without console errors and the mission is completable (run
  tools/mission.test.js): the GitHub Pages site serves `main` live.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Don't commit `node_modules/`, `tools/.out/` (gitignored), secrets or screenshots.
- Keep everything optional/fault-tolerant: a broken module must never stop the game.
- Look and feel: charming, premium, cartoony low-poly — "low-poly is encouraged, low-effort is not". GTA's sense of place × Animal Crossing warmth.
