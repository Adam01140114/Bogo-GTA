# The wanted director: how a run escalates

The escape run is directed by `js/wanted.js` (`HeistWanted`, `HX.WANTED`). It decides what the run turns into and
when; the systems that already existed do all the work. Nothing here steers a car, places a spawn by itself or
changes anyone's physics.

## Who does what

| Piece (the brief's name) | Where | What |
|---|---|---|
| WantedDirector | `js/wanted.js` (`W`, `levelCheck`, `frame`) | the authoritative heat and level; transitions; run start and end |
| HeatAccumulator | `timeRate`, `gain`, `addHeat` | time (most of it) and play (capped per source) |
| WantedLevelConfig | `CFG`, `CHAPTERS` | arrival times, budgets, costs, places, pacing, milestones, music |
| PressureEvaluator | `pressureTick` | how intense it is right now (0..1), separate from the level |
| PacingController | `pacingTick`, `climax`, `setPhase` | anticipation, action, climax, breathing room, renewed pressure |
| ReinforcementBudget | `budget`, `used`, `want`, `pick` | what the police on you cost against what the level allows |
| EncounterDirector / EncounterRegistry | `ENC`, `encTick`, `tryEncounter`, `eligible` | structured chances, picked for the place |
| DifficultyProfile | `MODES` | Relaxed, Classic, Hardcore, Mayhem |
| EscalationPresentation | `present`, `card`, `hudTick`, `Music`, radio lines | the card, the heat bar, the sting, the music, the radio |
| RunStatistics | `W.run`, `endHtml`, `runEnd`, `telemetrySummary` | what happened this run; the end screen; local telemetry |
| WantedDebugManager | the F8 panel (`?debug=wanted`) | state and controls |
| PursuitDirector | `js/pursuit.js` (unchanged) | its wave, personalities, recovery, presets: the director only picks its preset per difficulty |

The level reaches everything through `HX.RUN.level`, which `js/run.js` now takes from the director (it used to
come from the score). `js/police.js` (speed, roles, how many), `js/chaos.js` (which units), `js/pursuit.js` (the
wave) and `js/radio.js` already follow that, so they follow the director without being told twice.

Hooks added elsewhere (small, all optional: without `js/wanted.js` the game plays as before):

- `js/police.js`: `want = HX.WANTED.want(units, want)` in the spawner (the budget); `HeistPolice.debug.place(kind,
  { ahead, dmin, dmax, mode })` (a unit where the spawner's own rules allow: out of view, at a distance, on a free
  spot); no world edge in the endless world (spawn points past ±1090 m were turned down as "off-world", so far
  from where the world began the police stopped coming).
- `js/chaos.js`: `unitFor` lets `HX.WANTED.pick` swap its choice; `retire` leaves encounter and special units
  alone; `MIX` exported.
- `js/run.js`: the level from the director; one best score per difficulty (Classic keeps the old key); `debugAdd`
  asks the director for the level that score used to mean (so older tests still work).
- `js/radio.js`: `sayLine(text)`; lines for "about to escalate" and the acts.
- `js/vehicles.js`: physics for the four special units.
- `index.html`: the module; the end screen's extra lines.

## Ten levels, not six

The brief suggests six stars "unless the existing game has a compelling reason". It has: ten levels with their own
units since December 10 (the owner's own reference game, Getaway Blocks, has ten), and a HUD of ten stars. The
brief's six chapters map onto them:

| Brief | Level | Chapter | What arrives (who brings it) |
|---|---|---|---|
| Local trouble | 1 | Local trouble | two or three patrol cars already behind you (police) |
| Growing attention | 2 | Growing attention | backup, police bikes (police, chaos) |
| Major pursuit | 3 | Major pursuit | the helicopter, faster units; interceptors on highways (police, director) |
| Citywide emergency | 4 | Citywide emergency | interceptors, roadblocks, ambushes, off-road units (chaos, police, director) |
| Extreme pursuit | 5 | Extreme pursuit | spike strips, the heavy hitter, the Pocket Rocket (police, director) |
| | 6 | SWAT | armoured trucks that ram; convoys; the Juggernaut, the Dozer, the Ice Cream Patrol (chaos, director) |
| | 7 | Special forces | black SUVs with a gunman (chaos) |
| | 8 | The army | jeeps with guns, landmines (chaos) |
| | 9 | Tanks and gunships | a tank coming the other way, an attack helicopter, airstrikes (chaos) |
| Absolute mayhem | 10 | Absolute mayhem | two tanks, two gunships, carpet bombing; then the acts (below) |

## Heat

`heat` is continuous: 0 at the start, the level is `floor(heat) + 1`, 9 is level 10. It never falls in the escape
run (it's a survival game: escalation is the point; the classic world's heist keeps its own heat that can be lost).

- **Time:** `CFG.timeShare` (0.8) of a level's heat comes from time, at a rate that would bring each level at
  `CFG.arrive` divided by 0.8 with no play at all. So a careful driver who only survives still climbs, only
  slower.
- **Play** (`CFG.play`, in levels): a near miss 0.03, a close call with a cop 0.05, a police car wrecked 0.12, a
  smash 0.012 (a structure or a tree 0.03), a big crash 0.03, a jump with 0.8 s of air 0.04, surviving an encounter
  0.1, driving over 30 m/s 0.04 a second. Each source gives at most 0.12 in any 10 s, all of them together 0.25
  (`CFG.playCap`), so nothing can be farmed: the same cone twice is already worth nothing to the destruction
  system, and twenty near misses in ten seconds are worth four.
- **Difficulty** multiplies both (Relaxed 0.7, Hardcore 1.3, Mayhem 1.8) and Mayhem starts at heat 2 (level 3).

Targets (Classic, `CFG.arrive`, seconds): 2 at 25, 3 at 60, 4 at 100, 5 at 145, 6 at 195, 7 at 250, 8 at 310, 9 at
375, 10 at 450 with typical play (on time alone: 31, 75, 125, 181, 244, 312, 387, 469, 562).

**Transitions** happen in one place (`levelCheck`): the state changes first, then `wantedlevel` { from, to, heat,
why, skipped } fires, then the presentation, then the milestones. A jump over several levels is one transition
and one card ("Straight past 6-7!"); `js/run.js` fires its `level` event once with the new level.

## The budget

Every unit on you costs something (`CFG.cost`): a patrol car or a bike 1, an interceptor or an SUV 2, a SWAT truck or
a jeep 3, a tank 5, the helicopter 4, a gunship 6, the special units 2-6. The level allows `CFG.budget` (3, 5, 8, 11,
15, 22, 28, 36, 48, 60; times the difficulty; times 0.65 while breathing; plus up to 9 more past the top). The
budgets are set so an ordinary chase at each level is what it was before the director; what the budget changes is
**what it is spent on**: an encounter uses the same budget, so a convoy or a Juggernaut means fewer anonymous
reinforcements, not more of everything.

- `want(units, target)`: js/police.js's own target (its table, the pursuit wave, `maxUnits`), held to what's left
  in the budget. Nothing new joins while the budget is spent.
- `pick(units, kind)`: js/chaos.js's choice for the level, kept or swapped by the place and the budget. The level's
  mix (`HX.CHAOS.MIX`) is reweighted (`CFG.context`): a highway from level 3 adds interceptors and favours them
  (x2.2); farmland and forest favour jeeps and SUVs; downtown favours bikes and avoids SWAT trucks; industrial
  favours SWAT; a kind the budget can't pay for isn't picked.
- Spawn safety is the police's and is never overridden: out of view (170 m), at a distance, on a free spot. If
  there's no fair place, nothing comes (the reason is counted).

## Encounters

Every second the director may start one, unless: it's breathing or at a climax, the pressure is over 0.7, there
are already as many as the level allows (`CFG.encMax`: 1 up to level 4, 2 to 8, 3 at 9-10), the last one started
less than `CFG.encGap` ago (30 s at level 1 down to 12 s at 10; half that just after breathing room; 1.6 times
with a car under 30%), or the run is less than 6 s old. Then it picks one by weight from those the place and the
level allow, whose cooldown is over and whose cost fits; if it can't be placed it tries another (three at most)
and the one that failed waits 8 s. Picks use the director's own seeded random stream (`?encseed=N`, or from the
world's seed and the mode), never the cosmetic one.

| Encounter | From | Cost | Cooldown | Where | What happens (the simulation does the rest) |
|---|---|---|---|---|---|
| Patrol pair | 1 | 2 | 20 s | anywhere | two patrol cars ahead, coming at you |
| Bike swarm | 2 | 3 | 40 s | town x1.4 | three bikes from behind |
| Roadworks | 2 | 1 | 45 s | on a road; town, industrial x1.2 | a lane closed ahead: cones, barriers, two jersey barriers, a skip, crates, boxes (a red drum from 6) - all destruction props |
| Interceptors | 3 | 4 | 45 s | highways x2, downtown x0.2 | two interceptors from behind |
| Air support | 3 | 4 | 90 s | when there's no helicopter | the police helicopter |
| Roadblock | 4 | 3 | 40 s | on a road | the police's roadblock on your route |
| Ambush | 4 | 4 | 45 s | downtown, city x1.6 | two units close ahead (SUVs from 7) |
| Off-road unit | 4 | 4 | 50 s | farm, forest x2.5; not downtown | bikes and a car, SUVs from 7, jeeps from 8 |
| Spike strip | 5 | 2 | 45 s | on a road | the police's spike strip |
| Heavy hitter | 5 | 5 | 50 s | industrial x1.6, downtown x0.5 | a SWAT truck ahead a level early (a jeep from 8) |
| Convoy | 6 | 8 | 90 s | highways x1.6, streets x0.8 | four units ahead in a column: a SWAT truck, two cars, an SUV |
| The Pocket Rocket (rare) | 5 | 4 | 240 s | town x1.3 | two tiny patrol cars at 55 m/s, 520 kg: they catch anything and bounce off everything |
| The Juggernaut (rare) | 6 | 6 | 240 s | not downtown | a monster cruiser: the armoured truck half as big again, 9.5 t, 35 m/s, tall (it can tip) |
| The Dozer (rare) | 6 | 5 | 240 s | industrial x3 | a works truck with a plough: 16 t, 23 m/s, nothing stops it |
| The Ice Cream Patrol (rare) | 6 | 3 | 300 s | suburbs, city x1.6 | the ice cream van, souped up (39 m/s), light bar, the jingle |

Rare ones weigh 0.3-0.45 (Mayhem x3, Hardcore x1.2), come a level earlier on Mayhem, get their own card ("RARE The
Juggernaut / Never seen this one before"), a radio line, and the first time ever a milestone (kept in the browser).
An encounter ends when its units are wrecked, gone or left 260 m behind, its roadworks 320 m behind, or after
150 s at the latest; its props are taken away then. Surviving one (its units done with, you still going) is heat.

**Places.** The world's districts are downtown, city, suburb, industrial, farm and forest, plus the road you're
on (highway, country, street, or off the road). There are no mountains or deserts in this world, so those rows of
the brief have nothing to stand on; the encounter table is where they would go.

## Pressure and pacing

**Pressure** (0..1, `pressureTick`, four times a second): police within 75 m weighted by closeness and weight (a
tank counts double) 0.38, the closest under 14 m 0.15, hits on your car in the last 4 s 0.2, damage 0.15, boxed in
(slow with units round you) 0.15, encounters and aircraft 0.06. It rises fast and falls slowly. A level-9 run can
be calm for a moment; a level-3 run can be frantic. The level is the long story; pressure is this moment.

**Pacing** (`pacingTick`): build, then action (pressure over 0.45 or an encounter on), then a **climax** (a police
car wrecked, your car rolling over, a crash of impact 26+, an explosion within 14 m, or 7 s of pressure over 0.75;
at most one every 12 s), then **breathing room** (6-10 s: a budget of 0.65 times, no new encounter; the danger
stays: nothing is removed), then **renewed pressure** (the next encounter can come at half the gap), then build
again. **Anticipation**: in the last 14% of a level the heat bar pulses, the radio asks to escalate and the music
rises. js/pursuit.js's own push/ease wave keeps running underneath, as before.

**Fairness.** Units only come where the police spawner allows (out of view, at a distance); nothing touches your
controls, your car's physics or its health (a car at 20% is never repaired; it just gets fewer new encounters
stacked on it: the gap grows and heavy or rare ones wait while another is on). No hidden counters to the car you
picked: the director doesn't read your car's type at all.

## Past the top

At level 10 a new act starts every 75 s (II Heavy metal, III Air superiority, IV Roadblock city, V Prototypes, VI
Swarm, round again): each leans the encounter weights its own way (Prototypes: the rare units x3-4). The budget
grows by 3 an act up to 9, and stops. Nothing multiplies forever: the police's own ceiling (`maxUnits`) and the car
budget still hold. Milestones at 1, 3 and 5 minutes at the top.

## Presentation

- **The stars** (index.html, unchanged): ten, red from six, the new one pops.
- **The heat bar** under them: gold, orange-red from six, pulsing when the next level is close, a flowing red bar
  at the top. Under it "record ★N" while your best level (this difficulty) is higher. A soft red glow behind the
  stars follows the pressure.
- **The level card** (2.4 s, under the score, never over the road): "★ 6 SWAT / Armoured trucks that ram".
- **The sting** (a rising arpeggio) and js/radio.js's level line; the anticipation riser; encounter lines on the
  radio ("Roadblock up ahead. Box them in.").
- **The music** (generated with Web Audio, no files): A minor, Am-F-C-G, 100 bpm at level 1 up to 140 at 10. A pad
  and a bass, then hats (2), kick and snare (3), a four-on-the-floor (5), an arpeggio (5), stabs (8), and the top
  level's own lead (10). Breathing room drops it to a pad, the kick and hats under a closed filter; pressure opens
  the filter and adds hats. The run ending plays a falling cadence (a rising one from level 6). On and off in
  localStorage (`bogo.music`).
- **Milestones** (a small toast at the bottom, plain points, once a run; "FIRST TIME" when it's the first ever on
  this difficulty): level 3, 6 and 10; 1, 3 and 5 minutes at the top; a rare unit discovered.
- **The end screen**: the difficulty and the level reached with its chapter and your record, the time at the top
  and the act reached, when each level came, the encounters (rare ones marked), milestones, things broken,
  rollovers, drums; **Enter or R runs again** at once.

## Difficulty

The pick screen (and the pause screen, for the next run) has Relaxed, Classic, Hardcore and Mayhem
(`bogo.difficulty`; `?difficulty=` for a test). Each sets the heat speed, the budget, how often encounters come,
the rare weight, the pursuit preset (`js/pursuit.js`: relaxed, arcade, hard, chaos) and the starting level. Same
physics, same AI. The best score and the best level are kept per difficulty.

## Configuration

Everything is in `CFG` and `MODES` at the top of `js/wanted.js` (and documented there): arrival times and the
time share, play heat and its caps, budgets and costs, place multipliers, encounter gaps and how many at once, the
pressure weights and bands, pacing (breathing length and budget, how long top pressure makes a climax,
anticipation), the acts, milestones and their points, the card's time, the music's volume and tempos. Encounters
are entries in `ENC`.

## Debugging and telemetry

- **F8** (or `?debug=wanted`): mode, seed, heat, level, time at it, time to the next on time alone, pressure and
  its terms, the phase, js/pursuit.js's wave, budget used/allowed and the units by kind, the place, active
  encounters, eligible ones with their weights, rejections by reason, cooldowns, your car, bodies, frame rate and
  p95, AI time, the last decisions. Buttons: level up, heat +0.5, freeze, breathe, encounters on/off, budget x2,
  max stress, sweep 1 to 10, reset the run, force an encounter, the next run's mode, the encounter seed, telemetry
  to the console.
- **Telemetry** (`bogo.telemetry` in localStorage, the last 60 runs; nothing leaves the browser): seed, encounter
  seed, mode, config version, vehicle, when each level came, encounters, milestones, breathers, climaxes, time
  under high pressure, hits, p95 frame time by level, how it ended (time, cause, level, pressure, the phase, the
  last encounter). `HX.WANTED.telemetry()` sums them: runs, average and median survival, the levels reached, how
  runs ended, encounter counts, the average arrival of each level.

## Measurements (December 14, 2026)

Autopilot runs (tools/ scratch probe: the same car, the same seed, driving away until wrecked), before = main without
the director, after = this:

| seed | before: levels 2 / 3 / 4 / 5 (s) | ended | after: levels 2 / 3 / 4 / 5 (s) | ended | encounters |
|---|---|---|---|---|---|
| 4242 | — | 47 s, level 1 | 27 / 56 / 94 / 132 | 160 s, level 5 | construction, roadblock, interceptors |
| 777 | 48 / 105 / 144 / — | 163 s, level 4 | 26 / 65 / 107 / — | 143 s, level 4 | patrol pair |

The 30-minute soak at level 10 (`node tools/destruct-soak.js 30 max`) passed with the director on: see DESTRUCTION.md,
Measurements.
