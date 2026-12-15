# The world's regions (js/endless.js)

The endless world was one climate: towns, farmland and forest, rivers and lakes. It now has regions, each with its
own look and things in it, laid over the same districts:

| region | where | what's there |
|---|---|---|
| temperate | always round the start (inside ~800 m), and between the others | the old world: towns, farms, forest |
| desert | where the warmth field is high | sand ground; cacti instead of trees; badlands (red rock buttes in three layers, boulders) where the forest would be; adobe houses with terracotta roofs; dusty town edges |
| snow | where the warmth field is low | snow ground; frosted pines; snow-white roofs; snowy town edges |
| coast | a band along the sea | sand, beach parasols and towels, lifeguard towers, snack shacks; no buildings |
| sea | one continuous coastline far out (never within ~800 m of the start) | water; roads never go into it (not even bridges); a road that ends at the coast ends at an overlook (a rail across its end, a lamp) |

How it works:

- **Two big fields, their own seed streams** (`S(40)`..`S(44)`): warmth (fbm at 2.6 km plus a little detail at
  640 m) and the sea (fbm at 3.4 km plus 520 m detail). Regions fade in over a few hundred metres, so their edges
  follow the fields, never the 128 m chunks; the ground colour of every 8 m square is pulled toward the region's
  (fully in the country, about half in the city and industry, a little downtown), in eighths.
- **Districts keep their names.** js/wanted.js, traffic and the police read `districtAt`; a region changes how a
  district looks and what grows there, not what it is. `biomeAt(x, z)` gives the region: `sea`, `beach`,
  `desert`, `snow` or `temperate`.
- **Everything is still a pure function of position and seed**, so a chunk can be thrown away and built again,
  in any order, and match its neighbours.
- New props (js/vehicles.js): `cactus` (bends, then snaps; tinted) and `parasol` (light, flies off). The buttes,
  boulders, lifeguard towers and shacks are static colliders like buildings.
- The minimap shows the regions under the roads (48 m squares, remembered).

## Landmarks (js/landmarks.js)

At most one in every 12 x 12 lattice cells (~770 m square), in a cell the seed picks, its type chosen by the place:

| landmark | where | what's there |
|---|---|---|
| The Lighthouse | the coast, the sea within ~110 m | a red and white tower, its lamp room, the keeper's cottage; a beam that turns at night |
| Route Diner | by a desert road | a chrome diner with a red band, a pink and teal sign, a car park (parking spots) |
| Gas Station | by a desert road, or in the suburbs and industry | a canopy on posts over four red drums (they go up when hit), the shop, a price sign |
| The Windmills | farmland | three towers, their blades turning |
| The Observatory | snow | a stepped dome with its slit, a red flag |
| The Stadium | a big enough city block | stands in red and blue with two gaps to drive in through, the pitch, floodlights |
| The Water Tower | suburbs, industry, farmland | a tank on four legs |
| Hidden Cabin | forest (and snowy woods) | a log cabin, its chimney, a campfire, a woodpile |
| Crash Site | the desert, rare | a flying saucer half buried in a crater, a cordon of cones and barriers, crates |
| The Giant Acorn | by any road, rare (1 region in 20) | a 10 m acorn on a plinth, a bench |

- **Stable ids** (`lighthouse@3,-2`: the type and the region), a pure function of the seed (`landmarkOf(I, J)`,
  cached per seed): a landmark is built again the same when its chunk comes back.
- **Discovery**: drive within 40 m of one for the first time in a run: "Discovered!" (+250; +400 the first time
  ever on that world) and a toast. Found ids are kept across runs in localStorage (`bogo.discovered`, `seed:id`);
  the end screen lists the run's discoveries; the minimap shows landmarks nearby (gold once found this run).
- Moving parts (windmill blades, the beam) are meshes of their own in the chunk's list, so they go with it.
- 100 seeds, 6 km round the start: about 79 a seed (gas 14, water tower 13, cabin 11, observatory 10, stadium 9,
  windmills 7, diner 6, acorn 4, lighthouse 3, crash site 3); none in the water, no id twice.

## The horizon

Two rings of mountain silhouettes round the camera (372 and 330 m, inside the sky's 400 m), shaped and coloured by
the region ~1.6 km away in each direction: snowy peaks, red flat-topped mesas, green hills, nothing over the sea;
hazed toward the fog's colour. Their ridge line comes from noise anchored to the world (it doesn't swim as you
drive); remade every 80 m or 2 s. Hidden in split screen (one camera only). The top view doesn't see the horizon.

## The world inspector

`HX.ENDLESS.inspect(seed, radius = 6000, step = 64)` works out what a seed makes without building any of it: each
region's share of the ground, how far the first of each is from the start, the roads within 2 km (how many,
bridges, dead ends, and any that reach the sea) and the checks every world must pass (`bad`: the start temperate,
no sea within 700 m of it, no road into the sea).

Over 100 seeds (step 96 m, 6 km round the start), December 14, 2026:

| | temperate | desert | snow | beach | sea |
|---|---|---|---|---|---|
| share of the ground | 47% | 14.9% | 13.3% | 4.1% | 20.7% |
| within 2 km of the start | | 88 seeds | 90 | 77 | 71 |
| within 3 km | | 98 | 98 | 92 | 90 |
| within 5 km | | 100 | 100 | 100 | 100 |

Every seed passes (`bad` empty). Tuning: `CLIM` in js/endless.js (`desert`/`snow`: the warmth band each fades in
over; `sea`: the sea field's level; `beach`: the beach's width in field units).

## Tests

`node tools/world.test.js`: the inspector over 100 seeds in the page; the same seed the same world; a run on seed
4242 visiting the desert, the snow and the coast (cacti, frosted pines, parasols; nothing in the water; no loaded
road in the sea; frame times); a parasol breaks; no page errors. Screenshots `tools/.out/world-*.png`.

## Not done yet (module 04 of the guide)

- **Terrain height.** The world is flat: the car physics, the police, traffic, props and debris all assume the
  ground is at 0. Hills, valleys, switchbacks and tunnels need a ground-height function threaded through all of
  them; it's the next big step, not a tweak.
- Roundabouts, overpasses, highway exits (overpasses and tunnels wait for terrain height).
- Rural detail by region (desert ranches, snowy farms with their own buildings), harbours and piers.
