# Squirrel Heist

A third-person heist game with the Squirrel Commando crew, built with three.js in a single `index.html`.
Play solo with an AI partner, as a duo online (two computers or phones), or as a duo on one screen.

## Mission 1: The Acorn Bank Job

1. **At home:** the two of you are on the couch, short on rent, and decide to rob the Acorn Bank.
2. **Get in the car:** the getaway car is in the driveway. Whoever gets in first drives; the other rides
   shotgun (and can shoot from the passenger seat).
3. **Drive to the bank** on the east side of town (follow the gold marker and the map).
4. **Go inside and hold up the teller:** the alarm goes off, the guards start shooting, and the police
   are on their way.
5. **Crack the vault:** hold the act button at the vault door. Two of you crack it twice as fast.
6. **Grab the cash:** four bags of $25,000. Walk over a bag to pick it up.
7. **Get back in the car and lose the cops:** police cars chase you and cops get out shooting. The
   police only know where you are while they can see you; stay out of their sight for 12 seconds.
8. **Drive home and stash the cash** in the safe in your bedroom.

Fail (the whole crew down, or the getaway car wrecked) and you retry from the last checkpoint: home,
or the getaway outside the bank. A downed player can be picked up by their partner (hold act next to
them), or gets back up after 30 seconds.

## Modes

- **Solo:** you and an AI partner. It follows you, shoots back, gets in the car with you (and drives
  if you take the passenger seat), helps crack the vault and picks you up when you're down.
- **Duo online:** one player makes a room and gets a 4-letter code (and a link); the other joins with
  it, on a computer or a phone. The room's maker runs the world (cops, traffic, the mission); each of
  you sees your own view.
- **Duo split screen:** one screen split in two. Player 1 uses the keyboard and mouse (or a
  controller), player 2 a game controller.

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

## Controls

| Action | Keyboard and mouse | Controller | Phone |
|---|---|---|---|
| Move | WASD | Left stick | Left stick |
| Aim / shoot | Mouse / click | Right stick / RT | Drag on the right / FIRE |
| Act (car, rob, crack, stash, pick up) | E | Y | ACT |
| Jump | Space | A | JUMP |
| Reload | R (guns also reload by themselves on the move) | X | RELOAD |
| Swap gun | Right click, Q or wheel | LB / RB | SWAP |
| Drive | W / S gas and brake, A / D steer, Space handbrake | RT gas, LT brake, left stick, A handbrake | Left stick |
| Pause | Esc | Start | II |

## Running it

```
npm install
npm start
```

Then open http://localhost:7070. Players on the same Wi-Fi use the computer's address (the server
prints it when it starts). `server.js` serves the game and runs the two-player rooms (Node, Express
and socket.io). Solo and split screen work from any web server; online needs `server.js`.

The fighters' models, guns, particles and sounds come from Squirrel Commando.
