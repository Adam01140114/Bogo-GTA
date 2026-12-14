# Destruction: how Bogo GTA's world breaks

Everything you can hit in the escape run reacts to it by the same rules: light things go flying, fragile things
break, heavy things slide and tip, structures come apart in steps, buildings and big forest trees stand. This file
is the system: what's where, the rules, the numbers, how to test it, and what it doesn't do.

## Where it lives

| Piece (the brief's name) | Where |
|---|---|
| PhysicsAdapter | `js/vehicles.js` already *is* the physics (a 2D rigid-body car sim with impulses at the contact point, plus 3D debris bodies). No new engine: it already gives contact points, normals and impulses, which is what destruction needs. |
| CollisionEventSystem | `HX.DESTR.impact(type, a, b, …)` in `js/destruct.js`: every collision worth knowing about (car–prop, car–debris, debris–debris, debris–wall, car–car, car–wall) arrives here normalised, is de-duplicated (one event per pair per `CFG.cooldown`, 0.35 s) and fired as `impact` |
| ImpactSeverityCalculator | `sevOf(E)`: E = ½ × reduced mass × closing speed² → minor / moderate / severe / extreme (`CFG.sev`) |
| MaterialProfileRegistry | `MAT` in `js/destruct.js` (sounds, dust, sparks, leaves) + `fragDims()` in `js/vehicles.js` (the shapes bits break into) |
| DestructibleRegistry | `PK` (the prop kinds) and `KEYS` (every prop by a stable key) in `js/vehicles.js` |
| DestructionSystem | `breakProp`, `damageProp`, `stageOne`, `collapse`, `fell`, `unstack`, `looseHeavy`, `squashProp` in `js/vehicles.js` |
| DebrisManager | `BODIES` / `SOL` in `js/vehicles.js`: bodies, solids, budgets (`trimBodies`, `trimSolids`), sleeping, soft boxes |
| VehicleDamageSystem | `carHit` (zones), `applyZones` (what they do), `stageOf`, rollovers (`tipTick`) in `js/destruct.js`; dents and loose parts stay in `js/vehicles.js` / `js/cars.js` |
| ImpactEffectsManager | `impact` / `onProp` / `sound` / `puff` / `bits` / `flash` in `js/destruct.js` |
| DestructionPersistenceManager | the run's records (`recordOf`, `save`, `resetRun`) in `js/destruct.js`, applied by `applyRecord` in `js/vehicles.js` |
| PhysicsDebugManager | the overlay (F10, `?debug=destruct`) and `HX.DESTR.report()`; the playground (`?playground`) |

`js/destruct.js` is `HeistDestruct` in both MODS lists (after `HeistJuice`, before `HeistRun`). The physics calls it
through `HX.DESTR` and works without it (it's optional, like every module).

## The order of a tick

1. Inputs; AI decides; `VEH.drive` per car (a car on its side or roof ignores its inputs: `c.tipped`).
2. `VEH.collide`: cars against cars, then `propsVsCars` (standing props), then `solids()` (solid debris moves, meets
   walls, cars, other solids, standing props), then `processHit` per car (dents, parts, `HX.DESTR.carHit`: zones,
   tipping, effects).
3. Module frames (render rate, on the game's clock: slow motion slows debris, pause stops it): light debris moves
   (`stepBodies`), rollovers (`tipTick`), drums burning, tyre marks, the HUD, poses (a rolled car's model).

State changes never happen inside the contact solver's loop over one pair: a prop breaks *after* its contact is
measured, and new bodies join the lists for the next tick. Effects never cause damage (the one exception is
deliberate: an explosive drum's blast goes through `HX.CHAOS.boom`, which is the game's one explosion).

## What things are (categories) and what they do

| | Kinds | What a hit does |
|---|---|---|
| **A** light, movable | cone, bin, meter, news box, barrier, barrel, red drum, cardboard boxes, bush | flies, bounces, tumbles; barely slows a car. A bush is no obstacle at all: it goes flat (and stays flat). |
| **B** fragile | picket fence, farm rail fence, chain-link, bench, mailbox, crate, crate stack, signs, sapling, hydrant | breaks into recognisable bits (planks, glass, metal); fences break segment by segment, so a car makes a hole the size of itself; signs and chain-link bend first, then snap; crate stacks come apart in whole crates; a hydrant becomes a geyser |
| **C** heavy, movable | dumpster, jersey barrier, planter | slides, turns and tips; a light car bounces off, a bus shoves it. Never breaks. |
| **D** structures | bus shelter, billboard, shed, market stall, lamp post, trees | in steps: the shelter's glass goes, then the frame folds and its roof lands; a billboard leans, then comes down; a shed loses its front and door, then folds flat (its ruin stays); a tree sways, leans after a few knocks, and falls the way it was pushed |
| **E** solid world | buildings, walls, bridges, big forest trees away from the roads, the farm silos | never move; a hit raises dust (buildings) or shakes leaves down (forest trees) |

Readable without a manual: small and plastic = goes flying; wood and glass = breaks; big and concrete or metal =
moves if you're heavy enough; buildings = no. Trees: town, garden, farm and roadside trees break; deep forest doesn't.

### The rule for breaking

Every kind has `brk`, the speed a 1300 kg car breaks it at. It's really an energy: a hit breaks it when
`0.5 × car mass × closing speed²` ≥ `650 × brk² × CFG.thrScale × (1 − 0.8 × damage)`. So a bus (11 t) flattens a lamp
post at walking pace, a scooter needs to be going flat out, and a tank breaks everything. Below that, a fresh hit
(not the same contact continuing: 0.3 s apart) adds damage (`dmg`, 0..1): trees and posts sway, lean once damaged
enough, and the next hit needs less. Speed taken from the car depends on the masses (a cone takes nothing, felling a
tree takes up to half your speed when you only just did it, and hardly any when you're a bus).

### Materials

| Material | Sound | What comes off |
|---|---|---|
| wood | a dry crack and splinter ticks | planks (long thin bits), dust |
| glass | a bright crash with tinkles | thin shards, a sparkle burst |
| metal | a clang with a ring | heavier plates, sparks |
| plastic | a hollow knock | light bits |
| concrete | a deep thud and rumble | chips, a dust cloud |
| veg (trees, bushes) | a rustle (and wood for trunks) | leaves, twigs |
| cardboard | a dull pap | flat torn bits; whole boxes tumble |

Each sound varies in pitch every time; at most five play in 120 ms, the quiet ones dropped first (a pile-up isn't a
wall of noise).

## Debris

Three kinds, deliberately different:

- **Cosmetic bits** (`chunk` bodies, instanced boxes shaped by material): fall, bounce, settle, fade. No car
  collisions. Pool of 240; the quality preset decides how many may be in use.
- **Light physical** (car parts, cones, crates, cardboard boxes, flying bins…): real 3D bodies on the ground; a car
  driving through kicks them along; they're kept out of the walls. Budget by preset; the oldest goes first.
- **Solid** (felled trees, shoved dumpsters and jersey barriers, toppled lamps and billboards, roofs that landed):
  a collision box laid flat on the road. Cars hit them and they hit cars back with the same impulses as car against
  car (a light car bounces off, a heavy one shoves); they meet the walls and each other; moving fast they break the
  street furniture they hit (**the chain**: generation +1 each time, at most `CFG.chain.maxGen` deep, at most
  `CFG.chain.perSec` chain breaks a second). At rest they become a **soft box** in the colliders: cars don't hit the
  box (they hit the body), but traffic's look-ahead and the police's obstacle probe see something solid in the road.
  Budget 48 (the same on every preset: it's gameplay); over it, the one furthest from everyone (60 m at least)
  goes, remembered where it lay. Something in front of you never vanishes because of a budget.

Limits: no body goes faster than 45 m/s or spins faster than 25 rad/s; a bad number (NaN) stops the body, is counted
(`stats.nan`) and moves it out of the world. Bodies that rock on their corners are damped when nearly still, and
sleep once still (0.35 s for solids).

## Explosive drums

Red drums with a yellow hazard label (industrial yards, by barns). Knocked loose, one catches: it hisses and spits
flame for about a second (the warning), then goes up through `HX.CHAOS.boom` (the game's explosion: it hurts cars,
throws them, breaks the props round it, which may light the next drum). At most `CFG.chain.boomMax` (4) booms in
`CFG.chain.boomWindow` (4 s); more drums fizzle out in smoke. Explosions also throw the debris round them about and
roll cars near them.

## Vehicles

**One health.** `c.hp` stays the only health (the core's `bump`/`carHurt`, host-authoritative). Damage zones are a
layer on top, from the same hits:

- **Zones:** front, rear, left, right, roof (from rollovers), and each wheel (a hit near a corner), 0..1, from the
  speed change of each hit (`CFG.car.zoneK × dv²`) times the vehicle's armour (`CFG.car.armour`: a tank 0.04, an
  armoured truck 0.35, a bus 0.45, a sports car 1.25).
- **What they do** (never undriveable): a smashed front costs up to 12% top speed and 20% pull and smokes from the
  hood; a bent wheel pulls the steering a little (half as much for players) and grips 8% less; a crushed rear smokes
  from the exhaust. A repair power-up fixes the zones with the health.
- **What you see:** the existing dents (vertex crumple at the hit) and parts that fly off on a hard hit (bumpers,
  doors, mirrors, hood, spoiler, light bar, lamps smash), smoke from the hurt zone, heavy smoke and sparks dragging
  when critical, fire and a wreck at the end. Stages 1 pristine → 2 light → 3 moderate → 4 severe → 5 critical →
  6 disabled (`HX.DESTR.stageOf(c)`).
- **The HUD:** a little top-down car beside your health bar, each zone coloured green → red, the wheels shown once
  bent.

**Rollovers.** The physics is flat (2D), so a car's roll is its own small simulation: its cross-section is a box
(half width, height, centre of mass from the vehicle's stats) turning about the corner it stands on. A sideways
speed change above 4 m/s rolls it (0.37 rad/s per m/s over that): a sedan needs about 11 m/s sideways to go over, a
tall van about 9; small knocks just rock it on its springs. Gravity brings it back below the tipping angle and takes
it over past it; while it's tipped and still sliding sideways it keeps rolling (and loses energy each time it comes
down on a face, which hurts). On its side or roof, nobody can drive it; at rest it rights itself (players after
1.1 s, everyone else 2.6 s) with a hop. A full roll that ends on the wheels is "Rollover!" (+40). Explosions near a
car and crooked hard landings off ramps roll it too. A light car hit very hard by one 2.5× heavier leaves the ground.

**Personality** comes from mass and armour against the same rules: the bus and the trucks break things and shove
cars at a crawl but turn like boats; the armoured truck shrugs off damage; the tank breaks everything; the sports
car is fast and fragile; the hatchback loses the most speed to whatever it hits; the van tips over easiest.

## The run's memory

Every prop has a stable key (`kind@x,z` on a quarter-metre grid: the same on every page and every time its chunk is
built). When something changes (bent, damaged, broken, shoved somewhere, flattened, a ruin), its record is kept for
the run: `{ st, lk (its look), dmg, bend, ruin, sq, pose (where a solid lies) }`. When a chunk is built again, its
props come back as recorded: the fence still has its hole, the felled tree lies where it fell (a body again, asleep,
in the drivers' way again). Light debris and bits are not kept (they fade). The records are cleared when the world
is reseeded (every new run); the old 60-second "repair when nobody's looking" stays only in the classic world.

## Police and traffic

Nothing special-cased: they drive into debris with the same physics as everyone. What they *see*:

- Resting solid debris is a soft box in the colliders, so traffic's look-ahead (`js/traffic.js`: "anything solid
  in the road") brakes for it and its blocked/overtake/U-turn logic goes round it; the police's obstacle probe
  (`js/pursuit.js`, a line of sight through the colliders) reads it as something solid ahead and lifts off.
- Bits, cones and light debris are not in the colliders: nobody brakes for a cone.
- The existing stuck detection and recovery (pursuit's recovery, traffic's deadlock rings and last-resort recycle)
  is unchanged and covers debris too. A tipped police car rights itself and carries on.
- Debris you set moving that wrecks a police car is a **Debris takedown** (+60).

## Points (the escape run's one score)

Through `HX.RUN.award` (combos as usual), once per thing per run, the same kind again within 6 s worth 0.6× less
each time (no farming a row of cones): light things 5, fragile 10, a structure 25 (step one "Wrecked it", the end
"Demolished"), a tree 30 ("Timber!"), anything broken by something else you set moving +15 ("Chain reaction"), a
bush 2 ("Hedge trimmer"), a drum you lit 20 ("Kaboom"), a debris takedown 60, a full rollover 40. Shoving a dumpster
is worth nothing by itself: what it hits is.

## Effects and the camera

`impact()` scales everything by severity: a nudge is a sound; moderate adds dust or sparks or leaves by material;
severe adds bits and a small shake (yours only); extreme adds a contact flash. `js/juice.js` keeps doing what it did
(the big crash shake and hit-stop, takedowns, your wreck, slow motion); nothing here adds slow motion. Tyre marks on
the road when sliding (dark), on dirt and grass when driving off it (brown, green), with dust and flicked grass off
the road; water splashes as before.

## Settings

The pause screen: **Destruction detail** Low / Medium / High / Ultra (cosmetic only: bits, light bodies, effects,
tyre marks, how long bits stay; never what breaks, how hard, the points or the solid budget), and **Shake and slow
motion** Full / Reduced (reduced: shakes capped small, slow motion no slower than 0.88). Saved in localStorage
(`bogo.destruct.q`, `bogo.motion`); `?dq=low` and `?motion=reduced` for a test. The default follows the game's
quality (phones: low).

| Preset | bits | light bodies | bits per break | bits stay | particles | tyre marks |
|---|---|---|---|---|---|---|
| low | 60 | 40 | ×0.5 | ×0.6 | ×0.5 | none |
| medium | 120 | 80 | ×0.8 | ×0.85 | ×0.8 | 240 |
| high | 200 | 140 | ×1 | ×1 | ×1 | 480 |
| ultra | 240 | 220 | ×1.4 | ×1.5 | ×1.3 | 800 |

## Configuration (`HX.DESTR.CFG`, `js/destruct.js`)

| Key | Unit | Default | What |
|---|---|---|---|
| `thrScale` | × | 1 | every kind's break energy (the playground's slider: 0.4–2.5) |
| `sev.moderate/severe/extreme` | J | 6 000 / 50 000 / 250 000 | severity bands (a 1300 kg car into a wall at ~3 / 9 / 20 m/s) |
| `cooldown` | s | 0.35 | one event per pair per this long |
| `chain.maxGen` | generations | 3 | how deep a chain of debris breaking things goes |
| `chain.perSec` | breaks/s | 14 | chain breaks a second at most |
| `chain.boomMax`, `boomWindow` | booms, s | 4, 4 | explosive drums: at most this many in this long |
| `budget.solids` | bodies | 48 | solid debris at once |
| `car.zoneK` | 1/(m/s)² | 0.0042 | zone damage per speed change² (before armour) |
| `car.engineAt`, `vmaxLoss`, `accLoss` | 0..1 | 0.5, 0.12, 0.2 | front damage from which the engine suffers, and how much at worst |
| `car.pullMax`, `gripLoss`, `wheelNear` | share | 0.035, 0.08, 0.55 | a bent wheel's pull and grip; how near a corner a hit reaches it |
| `car.armour[type]` | × | 0.04–1.3 | zone damage multiplier by vehicle |
| `tip.from`, `tip.k` | m/s, rad/s per m/s | 4, 0.37 | rollovers: sideways speed change before it rolls, and how much |
| `tip.rideUp` | rad | 0.35 | tipped past this: no grip to drive with |
| `tip.rightAfter.player/ai` | s | 1.1 / 2.6 | at rest on its side or roof this long, it rights itself |
| `tip.landHurt` | hp | 10 | landing on the roof |
| `launch.dv`, `ratio`, `maxV` | m/s, ×, m/s | 15, 2.5, 5.5 | a light car hit this hard by one this much heavier leaves the ground |
| `points.*` | points | see above | the scoring |

Prop kinds (`PK` in `js/vehicles.js`): `brk` (m/s for a 1300 kg car), `m` (kg), `mode`, `mat`, `cat`, `snap` (bend
kinds), `seg` (fence-like: segment length), `stages`, `solid`, `pass`, `tint`.

## The playground and the overlay

- `?playground`: open farmland about 2 km out (the world is kept clear there), fourteen lanes of things to hit
  (cones; three picket fence lines; a concrete wall; a bus shelter; cardboard; crate stacks; jersey barriers;
  dumpsters; a sapling, bush, tree and pine; parked cars; a shed and a billboard; red drums; farm and chain-link
  fences; street furniture). A panel picks the vehicle (getaway, hatchback, sports car, pickup, van, bus, truck,
  armoured truck, tank, police car), the lane and the speed; **Launch**, **Jump**, **Reset objects**, **Debug**,
  **Effects** on/off, **Stress** (sixty things and six cars driven into them), and a slider for the break thresholds.
  No police or traffic there. `HX.DESTR.pg` is the same thing for tests (`launch(lane, speed, model, { d, dx, h })`).
- F10 or `?debug=destruct`: frame-time percentiles, bodies (asleep, solid, light, bits against their budgets), props
  and how many are broken, records, soft boxes, hits a second (and filtered), the average severity, breaks a second,
  chain breaks, booms, tips, rollovers, NaN, trimmed, physics and effects time, the heap, your car's stage, zones and
  roll, the nearest prop (category, material, mass, what breaks it, its state and damage). In the world: every
  prop's collision shape coloured by category (A blue, B yellow, C orange, D pink), solid debris boxes (green moving,
  grey asleep), cars' boxes and centres of mass, the last contacts' normals coloured by severity.

## Tests

- `node tools/destruct.test.js` (in `tools/all.sh`): the brief's mandatory scenarios on three pages. A, the
  playground: a cone at 8 m/s (flies, the car keeps its speed); three fence lines at 13 m/s (every segment in the way
  broken, the car through, the rest standing); 30 m/s into a wall (no tunnelling, the wall stays, an extreme
  impact, parts off, hurt but alive); a bus vs a hatchback into a parked car; a hatchback vs a bus into a jersey
  barrier; a fence at 30 degrees; a crate stack; a dumpster; a bus shelter in two steps; a dumpster sent into a
  bench (a chain); leaning on a tree (one contact, not 180 hits); a van kicked over (rolls, can't drive, rights
  itself) and a van T-boned by a bus; a jump and its landing; a six-car pile-up into sixty things; ultra with two
  stress heaps and drums (budgets, frame times); low (the same breaks, fewer bits); no state change twice, no NaN.
  B, the endless world: a fence broken and a tree felled, their chunk dropped and built again (still broken, the
  tree where it fell); resting debris blocks the police's line of sight; traffic never hits resting debris in its
  lane at speed and isn't jammed for good; the top level with things breaking. C: 25 runs in a row, each clean.
- `node tools/destruct-soak.js [minutes]`: the long session (default 30 minutes): the autopilot driving the endless
  world with the police on and things breaking every few seconds; a line a minute (frame times, bodies, solids,
  props, records, breaks, booms, rollovers, the heap after a GC); fails on errors, NaN, a budget exceeded, the heap
  running away.
- `node tools/destruct-probe.js [label]`: the before/after probe (a building, a tree, a hydrant, frame times).

## Measurements (December 14, 2026)

This Mac (Mac mini, Apple M4, headless Chrome with the GPU, 1280×720, high quality, seed 4242; the frame rate is capped
at 60 by vsync, so the percentiles show the frames that went over 16.7 ms):

| | frame ms p50 / p95 / p99 | entities |
|---|---|---|
| before (main, d92d30b), driving the start street | 16.7 / 16.8 / 16.8 | 36 cars, 2 204 props |
| after, the same | 16.7 / 16.8 / 16.8 | 35 cars, 2 072 props |
| after, ultra, two stress heaps + drums going up (playground) | 16.6 / 18.4 / 19.0 | ~70 bodies, 13–16 solids |

25 restarts in a row, heap after a forced GC: 37 → 68 MB here; the same loop on main before this work: 36 → 77 MB
(the creep is older than destruction: see HANDOFF §5).

**30-minute soak at the top wanted level** (`node tools/destruct-soak.js 30 max`, with the wanted director on, level
10 the whole time): passed. No page errors, no NaN, never over a budget (most at once: 140 parts, 99 chunks, 319
solids), the heap 71 → 91 MB after a GC, and 1 871 things broken, 175 explosions, 39 rollovers. One line a minute:

| minute | fps | frame ms p50 / p95 / p99 | bodies | solids | cars / police |
|---|---|---|---|---|---|
| 1 | 56 | 16.7 / 23.3 / 68.8 | 211 | 48 | 47 / 16 |
| 10 | 60 | 16.6 / 18.0 / 20.3 | 240 | 107 | 51 / 20 |
| 20 | 54 | 16.6 / 19.4 / 101.5 | 331 | 238 | 72 / 25 |

The soak showed solid debris piling up hundreds of metres behind the car (still bounded by the budget). Since then
any piece more than 320 m from every player is put away whenever new debris is made; the prop's run record keeps it
broken if you come back.

Not measured: a real phone (the low preset is what phones get), a slow desktop GPU.

## Limits (what it doesn't do)

- **Flat physics.** Cars move in the plane; rollovers, jumps and debris height are their own small simulations on
  top. No slopes to roll down (the world is flat), no climbing over obstacles (a "monster truck" would need real
  suspension and ground contact).
- **No mesh fracturing.** Structures break in authored steps (looks swapped, pieces thrown), not by cutting meshes.
  Big buildings are indestructible by design.
- **Cars aren't debris.** Wrecked cars are cars (they burn, they're pushed like cars); they're already in the
  drivers' view.
- **Online:** prop breaks are sent by the host by stable key (both pages see the same props break); debris motion
  is computed on each page (it may settle a little differently); a rolled car's roll is sent so the other page sees
  it on its side. Damage zones and their effects are the page's own.
- **Surfaces:** asphalt, pavement, dirt and grass (and water, as before) are told apart for marks and dust; there is
  no sand, gravel or mud in the world, and grip off the road is still the pursuit's police-only rule.
- **Controller vibration** is the driver's own gamepad only (the core's `player.padUsed`), on severe and extreme
  hits, and off with reduced motion; phones don't vibrate.
