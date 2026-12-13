# The pursuit system

How the police chase works, where each part lives, what every knob does, and what is still weak.

The chase is the game. Everything here exists to make a run feel like a chase from the first second to the
last, without becoming either a formality or a mugging.

---

## 1. Where things live

| File | Owns |
|---|---|
| `js/police.js` | The wanted level, spawning, roles, and the driving itself. The oldest and largest part. |
| `js/pursuit.js` | How the chase *feels*: the config, driver personalities, stuck recovery, separation, pacing, prediction, obstacle probing, telemetry. Steers nothing. |
| `js/pursuitdebug.js` | The development overlay. Renders nothing while closed. |
| `js/radio.js` | Dispatch chatter: short fictional lines answering real events. |
| `js/chaos.js` | Which mix each level sends, and the heavy units from level 6 (SWAT, SUVs, jeeps, tanks, gunships, mines, airstrikes) and which mix each level sends. |
| `js/run.js` | The escape run: score, the ten levels, and what each one is called. |
| `js/traffic.js` | Civilian driving — and off-duty patrol cars, which matters (see §6). |

The split is deliberate: `police.js` decides *what a car does*, `pursuit.js` decides *how hard, how well and
how often*. That means the feel can be tuned, tested and read without going near the steering code.

---

## 2. The two modes

The same police serve two games, and they want opposite things.

**The heist** is GTA: you are meant to be able to lose them. Line of sight matters, a search circle shrinks
around your last known position, and the police are deliberately a shade *slower* than you so a clean escape
is a reward for driving well.

**The escape run** is Smashy Road: there is no losing them. Here the same tuning made the chase a formality —
a straight line away from cars that could never catch you. Measured before this work, the nearest unit over
30 seconds of flat-out driving sat **208 m** back.

So anything run-specific is gated behind `running()` and reads its numbers from `CFG`, while the heist keeps
its own gentler tables. Both are tested (`tools/police.test.js` covers the heist, `tools/pursuit.test.js` the
run).

---

## 3. What a police car does each tick

1. `assignRoles()` hands out jobs by distance: the nearest may PIT, the next cuts you off, a third rams.
   Vehicles with one job keep it — a SWAT truck rams, a tank just comes at you, a bike never does either.
2. `driveUnit()` picks a behaviour for the car's mode (patrol, search, chase, parked, leave, block).
3. `pursue()` produces a steering intent: a PIT setup, a ram line, an interception, or plain pursuit aimed at
   a **predicted** point rather than where you are now.
4. `drive()` is the single funnel every intent passes through, and it applies three things to all of them:
   - **recovery** — the staged way out of being stuck,
   - **separation** — a nudge away from whoever is too close,
   - **personality** — this driver's precision and aggression.

Putting those three in `drive()` rather than at each call site is why they apply to *every* police car,
including ones in modes nobody thought about.

---

## 4. The parts

### Personalities (`driver()`, `apply()`)
Each officer rolls an archetype — steady, aggressive, veteran, reckless, cautious — and bounded traits from
it. Traits shade the steering: precision smears the line with a slow wobble unique to that driver, aggression
leans on the throttle, braking confidence decides how early they lift for an obstacle, patience and recovery
set how long they persist before trying something else.

Rolls are pulled toward the middle (two samples averaged), so most officers are ordinary and the extremes are
rare enough to be worth noticing. Mistakes are not scripted: a reckless driver overcooks a corner because
their precision is genuinely worse, not because something decided it was time for a crash.

### Stuck recovery (`recover()`)
Six stages, escalating only when the previous one has had its chance: re-aim, try a different line, reverse,
re-route, drop the role, recycle the car. A cooldown between stages stops it oscillating, and the whole thing
resets the instant the car is moving again.

Recycling only happens **more than 90 m away and out of view**. A car wedged in front of you stays wedged —
that is the honest outcome, and better than watching one vanish.

### Separation (`separate()`)
A nudge away from any police car within 7.5 m, turned into steering in the car's own frame. The pack spreads
across a road instead of stacking on one point. It is deliberately weak: police-on-police collisions are good
when the physics produces them, and this only stops the degenerate case where six cars want the same metre.

### Pacing (`pacingTick()`)
Pressure for 26–40 s, then 7–13 s where fewer units are kept on you and reinforcements come slower, then back.
It never ends the pursuit and never touches your controls — it only sets how many units the director may keep
nearby. Off below level 2, where the chase is already gentle.

The helicopter and the roadblocks respect it too: while a breather is running no new helicopter is called
and no roadblock goes in, and one already up hunts the last place they saw you instead of sitting over your
roof. None of them leave — that would be a reward you had not earned — they just stop being the reason a
breather is not one.

It reads the situation rather than only a clock. A hurt car, a crowd on top of you, or something big having
just happened all bring the breather forward; being healthy again with nothing happening brings the pressure
back sooner. The situation can only ever pull the next change *earlier* — a breather you have earned is
never taken away. Measured: a healthy car in the open waits about 39 s for its breather, a wrecked one in a
crowd about 11 s.

### What the police believe (`believedPos()`, section 15)
While they are pushing, they know where you are — that is the run's premise. During a breather their belief
**freezes at the last place they saw you**, so units arriving from a distance converge on somewhere you have
already left. That is the difference between a chase letting up and a chase pretending to, and it is where
the run gets §15's searching state without contradicting itself. The belief refreshes the moment the wave
turns back to pressure.

### Off the road (`gripFor()`, sections 7 and 11)
The physics has no notion of what is under a car — grip is identical on tarmac and in a field, for the player
too — and changing that would touch every vehicle in the game. The police have their own grip multiplier,
so this is the honest half of it: how much each kind keeps once it is more than 7 m from a road, eased in
over the next ten rather than switched at a line.

| | bike | interceptor | patrol car | SWAT | tank | SUV | jeep |
|---|---|---|---|---|---|---|---|
| grip kept off-road | 0.58 | 0.60 | 0.70 | 0.80 | 0.92 | 0.94 | 0.97 |

So leaving the road is a real choice: it shakes a patrol car and loses a bike, and the army's jeep barely
notices. The road query runs twice a second per car, not per frame.

### Prediction (`predict()`)
Aim where this car can actually get to: lead time from its *own* speed and the distance, capped at 2.2 s,
scaled by the driver's aggression, and offset onto that driver's own line. Chasing your exact position made a
tail that swung in behind and then sawed about as you cornered.

### Obstacle probing (`probe()`, `easeForObstacle()`)
One short ray up the road, four or five times a second, asking only "is something solid close ahead". If so,
the throttle eases by how confident this driver is on the brakes. Breakable things (fences, bins) are not in
the collision world this asks, so they correctly read as clear road — which is the distinction §6 wants.

### The roster

| | top speed | grip | mass | from level |
|---|---|---|---|---|
| your getaway car | 44 | 1.50 | 1250 | — |
| patrol car | 42 | 1.50 | 1550 | 1 |
| police bike | 50 | 1.55 | 300 | 2 |
| **interceptor** | **52** | **1.36** | 1500 | 4 |
| SWAT truck | 40 | 1.32 | 5400 | 6 |
| special forces SUV | 46 | 1.56 | 2300 | 7 |
| army jeep | 41 | 1.48 | 2500 | 8 |
| tank | — | — | — | 9 |

Each is a different problem rather than a different paint job. The bike keeps up and threads traffic but
goes down in one hit. The interceptor is the only thing on the road faster than you in a straight line, and
the worst at holding a corner — it runs you down on an avenue and loses you in the lanes. The SWAT truck
cannot catch you but does not have to. The jeep does not care that you left the road.

---

## 5. Configuration

Everything is in `CFG` in `js/pursuit.js`. Presets: `relaxed`, `arcade` (production default), `hard`,
`chaos`, `stress`. Switch live from the debug overlay, or `HeistPursuit.applyPreset('hard')` in the console.

The numbers worth knowing:

| Knob | Default | What it does |
|---|---|---|
| `unitsByStar` | `[0,2,3,4,6,7]` | Units in the run, by star (1–5) |
| `unitsPerLevelOver4` | `1.6` | ...plus this many per level past 4 |
| `maxUnits` | `16` | Hard ceiling whatever the level says |
| `runSpeedPerLevel` | `0.013` | Speed over a civilian car, per level |
| `runGripPerLevel` | `0.018` | Grip, likewise |
| `roleIntercept / rolePit / roleRam` | `2 / 3 / 4` | Level each role starts |
| `openingUnits` | `[1,3]` | Cars already behind you when a run starts |
| `stuckAfter` | `1.1 s` | Not moving while asking for throttle |
| `recycleAfter` | `9 s` | Stuck, far away, unseen: recycle |
| `separation` | `7.5 m` | Start pushing apart inside this |
| `pacing.pushFor / easeFor` | `26–40 s / 7–13 s` | The wave |

---

## 6. Things that bit, so they are written down

**`ai.drv` belongs to `js/traffic.js`.** Police personalities were stored there first and traffic — which
drives off-duty patrol cars — read them as its own driver and threw on `D.p.look` several times a run. It only
ever appeared in one suite and never in isolation. The police field is `ai.copDrv`. Traffic's catch now logs
which car, what kind, what mode and the top of the stack, which is what found it.

**`pursue()` rewrote `maxSpdMul` every frame** from the heist formula, throwing away whatever `tune()` had
just worked out. The run's faster police were only faster until their next frame. It now reads
`c.polBaseSpd`.

**Being rammed used to pay you.** Any crash involving a police car scored "Rammed a cop", so a PIT landing on
*you* was worth 60 points and the better the police got the faster your level climbed. Only your own ramming
counts now, judged by your speed and whether they were ahead of you.

**Tests with baked-in numbers stop testing anything.** `chaos.test.js` reached level 9 with
`debugAdd(2900)`, a literal from the old thresholds. Re-paced, 2900 is level 5, and the online test quietly
stopped exercising mines and gunships while still passing. It reads `RUN.LV` now.

---

## 7. Measuring it

```
node tools/pursuit.test.js            the run's chase: opening, gap, roles, pacing, stars
node tools/acceptance.test.js         the acceptance criteria, measured
SOAK=30 node tools/acceptance.test.js ...plus a 30-minute continuous pursuit
node tools/survive.test.js            survival and average police distance, for comparing tunings
```

`tools/survive.test.js` exists to compare tunings: it reports the average distance of the nearest unit, which
is the number that actually says whether a chase is happening.

**Caveat on every automated number here:** the autopilot is an indifferent driver in the endless world —
about 1–2 m/s average in both the baseline and the current build. Survival time is therefore not a
trustworthy metric and is not used as one. Proximity, spawn validity, recovery rate and frame cost are.

---

## 8. What is still weak

- **Nobody has played it.** Every number here is machine-measured. Whether the chase is *fun* — the brief's
  actual test — needs a person driving.
- **Off-road is grip only, not navigation.** Police still route by the road graph; off it they fall back to
  local steering. What *is* implemented is the handling difference (above), so a sedan genuinely struggles
  where a jeep does not. True off-road pathfinding is not there, and the player's own car is unaffected by
  terrain because that lives in the shared physics.
- **The armoured van is deliberately not in.** The SWAT truck already is one — 5400 kg, slow to accelerate,
  wide turning circle, hard to stop — and adding a second heavy box would be the cosmetic-only duplication
  the brief warns against.
- **The interceptor shares the patrol car's body.** It is black with a white roof rather than its own
  silhouette, so it reads as a different car at a glance but is not a different model. Its *gameplay* is
  genuinely distinct (below), which is the part that mattered most; a bespoke shape is still owed.
- **Awareness is binary in the run.** The heist has a proper search circle and a seen/unseen distinction; the
  run pins you as always-seen because that is its premise. §15's searching and reacquiring states therefore
  only really exist in the heist.
- **Pacing reads three signals, not six.** It uses your car's condition, how many units are on top of you,
  and how long since something big. It does not read how much room you have to manoeuvre or the intensity of
  recent collisions as distinct from their recency.
- **The helicopter and roadblocks are only gated, not rebuilt.** They predate this work and are good. They
  now respect the pacing wave, but their own behaviour — orbit, searchlight, how a block is placed — is
  untouched.
