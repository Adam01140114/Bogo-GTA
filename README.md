# Bogo GTA

A Smashy Road-style escape game with the Squirrel Commando crew, built with three.js (no build step). The police
are after you from the first second; survive as long as you can while it gets crazier, in a world made up as you
drive: downtown towers, city blocks, suburbs, industrial estates, farms, forests, rivers and lakes with bridges,
and no edge. Every run is a new world. Play solo, as a duo online (two computers or phones), or as a duo on one
screen.

Play it in the browser: https://adam01140114.github.io/Bogo-GTA/ (solo and split screen; online needs the server).

## The escape

- **Start the escape** and you're in the getaway car on a town street with the police on their way. There's no
  losing them: keep moving.
- **Points** every second you survive (more the higher the level), and for driving like a maniac: near misses at
  speed (more past a cop), smashing lamps, hydrants, bins, benches, mailboxes and signs, ramming cops and big hits,
  and wrecking cop cars. Things in quick succession make a combo.
- **Ten wanted levels** as the score climbs: patrol cars, backup, the helicopter, roadblocks, spike strips, then
  it gets crazy:
  - **6 SWAT:** armoured trucks that ram you; four officers jump out if you stop.
  - **7 Special forces:** fast black SUVs with a gunman at the window.
  - **8 The army:** jeeps with a machine gun that turns to follow you, and landmines on the road ahead (they blow up
    under the police too).
  - **9 Tanks and gunships:** a tank coming the other way, its turret tracking you, a shell every few seconds; an
    attack helicopter firing rockets; now and then an airstrike: a jet bombs a line down your road (a red flare and
    "Get off this road!" warn you).
  - **10 Total war:** two tanks, two gunships, airstrikes and carpet-bombing every few seconds, the sky on fire.
  Explosions throw cars in the air, knock lamps and people over and leave scorch marks. Bonus points for a close
  shave, wrecking SWAT trucks, SUVs and jeeps (200-250), a tank (600) or shooting down a gunship from the passenger
  seat (500).
- **Power-ups** wait on the roads ahead, each under a tall beam of light (and a dot on the radar): **repair** (green
  cross: half the car's health back, the crew patched up), **nitro** (blue bolt: six seconds of rocket, far past the
  car's top speed), **shield** (cyan: ten seconds when nothing hurts the car, and a ram wrecks the other car instead),
  **cash** (gold $: points). More repairs turn up when your car is hurt. Trails of cash bundles run along the lanes,
  a bonus for the whole trail.
- **Ramps** (yellow and black kickers down the middle of town streets, avenues and highways: yellow bars on the
  radar) launch you over the traffic and the cops. Points for big air, more for flying over a police car, a lot for
  jumping a river; a line of cash floats along the flight of the ramps ahead. A big jump goes into slow motion (not
  online).
- **The big moments:** a big crash shakes the camera and freezes the game for a blink; ram a police car until it's
  wrecked for a **TAKEDOWN!** (slow motion, +50); your own car wrecked goes into a long slow motion. A combo meter
  counts the chain of points in a row, speed lines stream past at full speed and on nitro, near misses whoosh.
- **Everything breaks by the same rules.** Light things go flying; fences break where you hit them (a hole your
  size); signs bend, then snap; crate stacks tumble apart; dumpsters and concrete barriers slide (a bus shoves them,
  a hatchback bounces off); bus shelters lose their glass, then fold; billboards lean, then come down; sheds lose
  their front, then collapse; trees sway, then fall the way you pushed them and lie across the road; red drums
  catch and blow. What you broke stays broken for the run. Debris that's moving breaks what it hits (chain
  reactions); debris at rest is something the traffic and the police drive round. Your car shows where it's hurt
  (the little car by your health bar), smokes where it's hurt, and a hard side hit can roll it over (it rights
  itself). Points for smashing things, "Timber!", chain reactions, debris takedowns and rollovers.
  `?playground` is a test ground (fourteen lanes of things, pick a vehicle and a speed); F10 shows the physics.
  See DESTRUCTION.md.
- **The camera** starts high above the car like Smashy Road (buildings in the way are cut away so you always see
  your car); right-click (V, a pad's Back, CAM on a phone) glides down to the chase view behind the car and back.
  You can shoot while you drive: in the top view the mouse moves a crosshair and you shoot at whatever is under it.
  **The police helicopter** can be shot down (+300); a shot through its cockpit kills the pilot and it dives,
  burning, to a crash landing near you and a big explosion (+500, then +200).
- **Regions** (js/endless.js, WORLD.md): past ~800 m from the start the world turns to desert (sand, cacti, red rock
  buttes, adobe houses), snow (white ground, frosted pines, snowy roofs) or the coast (beaches with parasols and
  lifeguard towers, then the sea; roads stop at an overlook). `?world=N` plays world N every run. The world inspector
  (`HX.ENDLESS.inspect(seed)`) checks a seed without building it; tools/world.test.js runs it over 100 seeds.
- **Landmarks** (js/landmarks.js): a lighthouse on the coast, a diner and a gas station (its pumps go up) by the desert
  roads, windmills, an observatory in the snow, a stadium you can drive into, water towers, a cabin hidden in the
  woods, and rare finds (a crashed flying saucer, a giant acorn). Drive up to one: "Discovered!" and points; they're
  dots on the radar, gold once found. Far off, hazy mountain ranges follow the regions on the horizon.
- **The wanted director** (js/wanted.js, WANTED.md) runs the escalation: a heat bar under the stars fills with time
  and with how you drive (near misses, takedowns, smashing, jumps), each level arrives with its card, a sting and
  the music stepping up (generated, in layers); encounters picked for where you are (roadworks, ambushes, bike
  swarms, interceptors on highways, off-road units in the country, convoys, roadblocks, spike strips) and now and
  then a rare one (the Juggernaut, the Pocket Rocket, the Dozer, the Ice Cream Patrol). Breathing room after the
  big moments; past level 10, new acts. Milestones, your best level per difficulty (Relaxed, Classic, Hardcore,
  Mayhem: pick it before a run), and Enter or R on the end screen runs again. F8 is its panel.
- **It ends** when you're busted (stopped with an officer at your door, or caught on foot) or everyone is down.
  Your car wrecked? Get out and steal another. **Run again** gives you a new world; your best score is kept.
- The world: `js/endless.js` makes it from a seed (`?seed=123` to pick one); traffic drives to places, parks and
  pulls out, buses stop, things happen on the roads (breakdowns, roadworks, crashes, deliveries, police stops).

## The classic world (?classic)

The hand-made 2 km world and the original bank-job mission are still there at `?classic` (the tests use it).

## Mission 1: The Acorn Bank Job (?classic)

1. **At home:** the two of you are on the couch, short on rent, and decide to rob the Acorn Bank.
2. **Get in the car:** the getaway car is in the driveway. Whoever gets in first drives; the other rides
   shotgun (and can shoot from the passenger seat).
3. **Drive to the bank** on the east side of town (follow the gold marker and the map).
4. **Go inside and hold up the teller:** the alarm goes off, the guards start shooting, and the police
   are on their way.
5. **Crack the vault:** hold the act button at the vault door. Two of you crack it twice as fast.
6. **Grab the cash:** four bags of $25,000. Walk over a bag to pick it up.
7. **Get back in the car and lose the cops:** the robbery is 3 stars. Police cars chase, PIT and cut you
   off, a helicopter joins in, and cops get out shooting if you stop. Get out of the search circle on the
   radar and stay out of sight until the stars go (see *Wanted level* below).
8. **Drive home and stash the cash** in the safe in your bedroom.

Fail (the whole crew down, or the getaway car wrecked) and you retry from the last checkpoint: home,
or the getaway outside the bank. A downed player can be picked up by their partner (hold act next to
them), or gets back up after 30 seconds.

## Modes

- **Solo:** just you, no partner. You crack the vault, drive and fight alone (the cutscenes turn into your own
  monologue).
- **Two players** (online or split screen) can each be played by an AI partner when the second seat is empty: it
  follows you, shoots back, gets in the car with you (and drives if you take the passenger seat), helps crack the
  vault and picks you up when you're down.
- **Duo online:** one player makes a room and gets a 4-letter code (and a link); the other joins with
  it, on a computer or a phone. The room's maker runs the world (cops, traffic, the mission); each of
  you sees your own view.
- **Duo split screen:** one screen split in two. Player 1 uses the keyboard and mouse (or a
  controller), player 2 a game controller.

## The world

Acornville sits in the middle of a 2.2 km world, ringed by the Acorn Ring parkway. **The world has no edge:** it
wraps round like a globe. Drive east over the Bay Causeway and you come out on Westgate Pass heading for Lake
Whiskers; drive north up North Road through the hills and you come out on South Road by the airport. Fly, walk or
drive: you can keep going in a straight line for ever.

- **Oakridge** to the north: streets of houses, Oakridge Elementary, and Burrowdale Plaza with its shops and
  covered parking deck.
- **Hazel Hollow** to the west along Route 9: farms, barns and sheep, the Gulp & Go and the Rusty Acorn diner,
  then the tunnel under **Acorn Ridge** and on to **Lake Whiskers** and back along Old Mill Road through
  **Pinewood**, past the Old Acorn Mill and the Whisker Woods golf course.
- The **Hazel River** to the east, 8 m down between stone quays, crossed by the **Golden Acorn Bridge** (a
  suspension bridge with golden towers) and the red-arched **Millrace Bridge**; the Nutline railway viaduct
  runs beside it.
- Across the river, **Port Pinecone** (cranes, container stacks, a cargo ship, the fish market), the
  Harbourside yards and **Acorn Beach** with its pier and lighthouse.
- **Acorn Speedway** on the far shore (off Speedway Way): a 1.4 km circuit with kerbs, tyre walls, grandstands, a
  pit lane and race cars parked in it. Steal one, stop on the starting grid, and a 3-lap race against five AI
  racers counts down. Outside a race the gantry times your laps.
- **Acorn Airport** in the southern hills (Airport Road, off Old Mill Road): a runway, the terminal, two hangars
  and the control tower, with planes and helicopters parked on the apron.

**The map:** pause and press **Map** (or press M) for the whole world: drag to explore, zoom, and click a place
to pin it. The minimap then draws a blue route there, like a sat-nav, and re-routes if you leave it.

## Vehicles

- **Steal anything:** walk up to any car, van, truck, bus or motorcycle and press act. A stranger's driver bails.
  Parked cars line the streets and fill the car parks; traffic drives the roads everywhere.
- **Motorcycles** (scooters, sport bikes, choppers) lean into turns and carry two, one behind the other.
  Crash one at speed and you're thrown off.
- **Driving** is arcade-style: the getaway car does about 160 km/h and stays steady at speed; the handbrake
  swings the tail out. Cars shove and spin each other in crashes (heavier ones win), and stop signs, lamps,
  hydrants, bins, benches and fences break.
- Drive into the river or the sea and the car sinks.
- **Traffic has drivers, not scripts.** Each car's driver has a temper (calm, impatient, timid, confident, or a
  commercial driver in a van, truck or bus) and looks round a few times a second. Drivers keep their distance,
  stop at red lights, stop at the end of a minor road and give way to the main road, take turns at country
  crossings, never drive into a crossing they can't get out of, and turn left only when oncoming traffic is clear.
  Something stuck in their lane (a parked car, a wreck, you) gets a honk, then they pull out and pass when the other
  lane is clear far enough, squeeze past cars parked at the kerb, back up for room, or turn round if the road is
  blocked for good. They pull over for sirens, swerve and honk at a wrong-way driver, keep right when you come up
  fast, and work out stand-offs between themselves (one backs up and lets the others go). Nothing is ever
  teleported away in view.
- **Traffic is going somewhere.** Most drivers are crossing town on a planned route, heading for a kerb space (they
  pull in, indicating, and the driver gets out and walks off), or driving an Acorn Transit bus from stop to stop.
  Parked cars pull out now and then: indicator on, wait for a gap, go. The roads follow the clock: busy in the
  morning and evening rush hours, nearly empty in the small hours; bakery trucks at dawn, buses by day, more taxis
  and sports cars at night, ice cream vans in the afternoon; homes' streets fill up at night, the school and the
  shops' car parks by day; fewer people on the pavements late at night.
- **Things happen on the roads.** Now and then, somewhere near you and out of sight so you come across it:
  a car breaks down (hazards, smoke, the driver puts out a warning triangle and phones; a Hazel's Towing flatbed
  comes and winches it aboard), roadworks close a lane (in town the road narrows and the closed side gives way; on
  country roads temporary traffic lights take turns), two cars crash (the police come with their siren and park
  behind with lights flashing, sometimes an ambulance; traffic slows to look as it squeezes past), a delivery van
  stops half in the lane while the courier runs a parcel to a door, the police pull someone over, or an ambulance
  races past on a call and everyone pulls over. Roadworks and crashes show on the minimap. Knock the cones flying.
- **Shoot the windshield** and you crack it; the driver is hit and the car coasts to a stop. Traffic motorcycles
  carry riders.
- **Planes:** W / S (RT / LT) throttle up and down, A / D (stick) bank and turn, Space (stick up) climb, Shift or Q
  (stick down) dive. Throttle up on the runway and pull up past ~95 km/h; throttle right back to sink gently
  for a landing. Stall it, clip a wing or fly into a building and it's wrecked.
- **Helicopters:** wait for the rotor to spin up, then Space to climb and Shift or Q to descend (RT / LT on a
  controller), W / S to fly forward and back, A / D to turn.

## Wanted level

- **Stars (1 to 5):** crimes the police see or hear about give stars: shooting, hurting people, stealing cars,
  ramming or wrecking police cars, the bank job (3 stars). Your AI partner fights on its own, but what it does
  never takes you past 3 stars.
- **The search circle** on the radar is where the police are looking. While any cop can see you it follows you
  (and flashes); once nobody can, it stays where they last saw you. Get out of it and stay unseen for a few
  seconds (longer with more stars) and they give up.
- **Police cars** see ahead of them (further with more stars) and a little behind; the radar shows their cones.
  From 3 stars they PIT you, cut you off and box you in; from 4 they ram and set up **roadblocks**; at 5 they
  lay **spike strips** (shredded tyres: find another ride).
- **The helicopter** (3 stars and up) sees a wide area from above, but not into the tunnel, under the canopies
  and the parking deck, or indoors. A car flat out on a highway can leave it behind.
- **Swap cars** where nobody can see you and they keep looking for the old one.
- **Busted:** a cop next to you while you stand still (or in a car that's boxed in and stopped) fills a red bar.
  Fill it and you're arrested; keep moving and it drains.

## How the game runs

- **Fixed steps:** the world moves in fixed steps of 1/60 s, however fast the screen draws, and the
  screen blends between the last two steps. A small background worker keeps the steps coming when the
  browser stops drawing the tab (hidden, minimised, a phone locked), so the world never freezes.
- **Online:** the room's maker (the host) owns the world: the mission, cops, guards, traffic and car
  health. Each page owns its own player (movement and health), and whoever drives the getaway car
  owns its movement. A page sends its player 15 times a second and the host sends the world 10 times
  a second, each snapshot timestamped. Those snapshots may be dropped when the connection lags (a newer
  one is always on its way); hits, act presses and checkpoints are sent reliably.
- **Smooth mirrors:** the other page's players, cars and cops are shown 100 ms in the past, between the
  two snapshots either side of that moment, using an estimate of the gap between the two pages'
  clocks. Uneven arrival times don't show as stutter.

## How the game looks

The core game (`index.html`) runs the rules, the netcode and the mission. The look of the world comes from
modules in `js/` that plug into it through the `HX` object; each one is optional, and the game still runs
(plainer) if one fails to load.

- `art.js`: the sky, tone mapping, the day–night cycle (the mission starts at golden hour) and soft contact shadows.
- `city.js`: Nutville itself. Districts (downtown, City Hall plaza, the café streets, picket-fence houses,
  Nutworth Park, Hazel Heights, the industrial yards and the Beaver Tower building site), shopfronts and signs,
  street furniture, working traffic lights, and windows that light up at night.
- `interiors.js`: the crew's house and the Acorn Bank, inside and out, with the vault and its door.
- `cars.js`: the getaway car, police cars and traffic, with suspension, lights, exhaust and skid marks.
- `characters.js`: faces (blinks, brows, ears, expressions), looking at things, and idle habits.
- `life.js`: pedestrians on the pavements and birds.
- `cinema.js`: cutscenes written as data (the opening, arriving at the bank, the vault, the finale) and the music,
  which changes with the mission. Tap to move a scene on; hold to skip it (online, either player skipping skips it for both).
- `world.js`: the big world's layout: roads, junctions, areas, the river, the bridges, parking spots, the map.
- `worldlook.js` and `regions.js`: what the big world looks like (ground, roads, water, bridges, the tunnel,
  hills and forests; then every region), drawn with the town's kit and hidden past the fog.
- `vehicles.js`: driving physics, crashes, breakable props (street furniture, fences, trees, heavy movable things,
  structures) and their debris, motorcycles, traffic and parked cars, water.
- `wanted.js`: the wanted director: heat and the level, the budget the police spend, encounters by place, rare
  units, pressure and pacing, acts past the top, the heat bar, level cards, the music, milestones, difficulty modes,
  the end screen's lines, the F8 panel, local telemetry (WANTED.md).
- `destruct.js`: destruction above the physics: materials, severity, effects and sounds, the run's memory of what
  broke, damage zones, rollovers, explosive drums, tyre marks, the damage HUD, points, the detail and motion settings,
  the F10 overlay and the `?playground` (DESTRUCTION.md).
- `police.js`: the wanted level, the search circle, police tactics, the helicopter, roadblocks and spike strips.
- `traffic.js`: the traffic's drivers: what each one sees, its temper, and how it decides (passing, giving way,
  pulling over, getting out of jams); where each is going (routes, parking, buses); how busy the roads are by the hour.
- `endless.js`: the endless world: districts, roads, water and bridges from a seed, streamed in 128 m chunks round
  the players (road graph, ground, buildings, houses, trees, props, parking, pavements), the traffic lights.
- `run.js`: the escape run: the score, combos, the ten levels, the HUD line, the best score.
- `chaos.js`: levels 6-10: which units come (SWAT, special forces, army jeeps, tanks), their guns and the tank's
  cannon, landmines, the gunship, airstrikes, explosions (fire, smoke, hops, scorch marks, camera shake), the red sky.
- `juice.js`: the feel of the big moments: shake and a blink of slow motion on big crashes, takedowns, your car
  wrecked, the combo meter, speed lines, the near-miss whoosh; the slow motion every module asks for (`HX.SLOW`).
- `pickups.js`: the escape run's power-ups (repair, nitro, shield, cash) and cash trails, where they go and what
  they do, and the ramps (where they are, taking off, points for the flight, slow motion).
- `events.js`: things happening on the roads (breakdowns and the tow truck, roadworks, crashes, deliveries, police
  stops, emergency runs), their little animal people, and Acorn Transit's bus stops.
- `mapui.js`: the full-screen map (pause menu or M), pins and the blue route on the minimap.
- `race.js`: Acorn Speedway: its kerbs, tyre walls, stands and pits, AI racers and the races.
- `aircraft.js`: Acorn Airport, and the planes and helicopters (models and flight).
- `nature.js`: grass and wild flowers that sway in the wind round you, rippling water with a swell on the bay and
  foam on the shores, and flocks of birds (gulls over the water).
- `wrap.js`: the world wrapping round: the scenery near each edge is drawn again across it, and anything that
  crosses (with the police on its tail) comes out on the other side.

`QUALITY.md` is the standard every addition meets: how it should look close up and far away, by day and night, and
the budgets that keep it smooth on a phone.

## Controls

| Action | Keyboard and mouse | Controller | Phone |
|---|---|---|---|
| Move | WASD | Left stick | Left stick |
| Run | Shift or Q (hold) | Left stick click or B | Push the stick all the way |
| Aim / shoot | Mouse / click | Right stick / RT | Drag on the right / FIRE |
| Act (car, rob, crack, stash, pick up) | E | Y or right stick click | ACT |
| Jump | Space | A | JUMP |
| Reload | R (guns also reload by themselves on the move) | X | RELOAD |
| Swap gun | Wheel | LB / RB (driving: LB) | SWAP |
| Drive | W / S gas and brake, A / D steer, Space handbrake | RT gas, LT brake, left stick, A handbrake | Left stick |
| Shoot while driving | Mouse moves the crosshair (top view) or looks (chase view), click | Right stick, RB | Drag, FIRE |
| Top view / chase view | Right click or V | Back | CAM |
| Pause | Esc | Start | II |
| Map | M (or Map in the pause menu) | Start, then Map | II, then Map |

## Running it

```
npm install
node --max-http-header-size=65536 server.js
```

(`npm start` works too; the bigger header limit helps on browsers that send large localhost cookies.)
Then open http://localhost:7070. Players on the same Wi-Fi use the computer's address (the server
prints it when it starts). `server.js` serves the game and runs the two-player rooms (Node, Express
and socket.io). Solo and split screen work from any web server; online needs `server.js`.

Headless tests (Mission 1 end to end, vehicles, police, online, split screen, performance, screenshots of
the world) live in `tools/`: see `HANDOFF.md`.

The fighters' models, guns, particles and sounds come from Squirrel Commando.
