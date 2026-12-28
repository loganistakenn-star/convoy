# Convoy

One-click multiplayer lobbies for BeamNG.drive. No accounts, no keys and no server to rent.

**[Download Convoy for Windows](https://github.com/loganistakenn-star/convoy/releases/latest/download/Convoy-Setup.exe)**

Convoy is a fan project. It is not made by, or connected to, BeamNG GmbH.

## Play

1. Close BeamNG.drive and install Convoy. Windows may warn about an unknown publisher, because the installer is not signed.
2. Pick a map and press **Open lobby**. The game starts by itself.
3. Press **Copy invite link** and send the link to your friends. They click it, and their game joins by itself.

Everyone needs the same version of BeamNG.drive. Keep Convoy open while you play.

## Inside BeamNG

Convoy is part of the game: pick **Online** in the main menu, or press **Esc** on a map and pick **Online**. It is in the radial menu too, and **F9** is a shortcut. You can host, join, change the map, repair or flip your car, and set the time of day for everyone, with a mouse, keyboard or controller. Press **Y** to chat while driving.

Press **Watch** next to a friend to follow their car with a chase, trackside, roof or circling camera. Left and right switch between friends, up and down change the camera, and Escape takes you back to your own car.

Pick a friend in the list, or use the radial menu, to do more together:

- **Ride along** puts you in a free seat of their car. Walking up to the car and getting in works too.
- **Copy their car** gives you the same car with the same parts and paint. **Swap cars** trades, once they agree.
- **G** marks the place you look at. Friends see a marker and can set a route to it. Friends and marks also have their own tab on the big map.
- **Everyone to me** asks friends to line up next to you.
- **K** shows the last crash again in slow motion, and friends can watch along. Convoy keeps the last few minutes on disk for this, and only while you are in a lobby.

When a friend opens a lobby while you are driving, the game asks if you want to join. You can turn that off in Settings, and change the keys in the game's own Controls.

The Convoy app has to be running for this. Turn on **Always ready** in Settings to have it start quietly with Windows.

Settings also has the size of name tags, text size, high contrast and less motion.

## Cops and runners

Open **Online**, then **Chase**, and put everyone on a side. The host presses **Start the chase**: everyone is lined up on a road, the cops get police cars, and the runners get a head start.

- **Radar.** During a chase the map makes room for a radar. The cops' pursuit radar finds the runners every 5 seconds, and a circle that grows until the next pulse shows how far they can have come. On the runners' radar the ring shows which side the cops are on, and grows and turns red as they come closer.
- **Arrests.** A cop who stays next to a stopped runner for three seconds has caught them. Caught runners join the cops.
- **Winning.** Runners who are still free when time runs out win. The next player runs in the next round.

The host can change the radar, the time and the other rules on the same page. Everyone gets their own car back at the end.

## Rain

Open the game's **Environment** page and drag the weather slider: Clear, Misty, Drizzle, Rain, Thunderstorm. The sky, the road and the light follow as you drag, and in a lobby everyone gets the host's weather. It works on your own too. Deep water slows the car and lifts the front tyres at speed, a puddle on one side pulls at it, and at night the mist glows around street lamps.

Roads get wet and a little slippery, puddles form, and a long thunderstorm floods flat streets. Tunnels and the inside of cars stay dry. Tyres throw up spray, waves run off and come back from kerbs, and a car close in front can splash your windscreen.

Want working wipers? Add [Animated Wipers](https://www.beamng.com/resources/animated-wipers.28237/) by Miata lover from the game's own Repository. Convoy notices it, and the wipers clear the windscreen. It is optional.

Thunder recordings, all public domain (CC0): "Thunderclap" by Fission9, "Closeup Thunder Strike 01" by loganzsound, "Rolling_Distant_Thunder_In_Heavy_Rain_06" by BlondPanda and "Thunder Clap OWB KY" by Dave Welsh on Freesound, and "Thunder 3" by Joseph Sardin on BigSoundBank.

## What is shared

Cars, driving, damage, paint, lights, doors, trailers and hitches, people on foot, time of day, weather, gravity, and traffic (if the host turns it on).

## Good to know

- Friends connect straight to the host's PC. If a network does not allow that, Convoy uses a free Cloudflare tunnel as a backup. It is encrypted, and a little slower.
- The host's address is visible to the friends who join. Keep lobbies private unless you are fine with strangers connecting.
- Mods are optional. Friends pick which of the host's mods to install before they join, or skip them. They will not see cars from mods they skip, and they do need the map.
- Mods can run code. Only install mods from people you know.
- Mod downloads slow down by themselves when the ping climbs, so they do not make the cars lag.
- Something wrong? Press **Copy problem report** in Settings. It has no names, codes or addresses in it.

## How it works

| File | What it does |
| --- | --- |
| `src/signal.js`, `src/find.js` | Find other players through public message brokers. Private lobbies only send encrypted details. |
| `src/tunnel.js`, `src/relay.js` | The direct connection, and the backup route. |
| `src/lobby.js` | Who is in the lobby and what they drive. The host's copy decides. |
| `src/link.js` | Talks to the game on this PC. |
| `game/mod` | The in-game part. `convoy.lua` runs the lobby, `convoyParts/together.lua` has marks, rides, swaps and replays, `convoyParts/chase.lua` the chase, `convoyParts/weather.lua` the rain, drawn by `shaders/convoy`, `convoyCar.lua` runs in every car, `overlay.js` shows the Convoy screen and chat. |
| `ui` | The window. The same files are the Convoy screen inside the game. |

## Work on it

    npm install
    npm run relay       gets Cloudflare's tunnel program
    npm start
    npm test
    npm run build       makes dist/Convoy-Setup.exe

Push a tag such as `v1.2.0` (and the same version in `package.json`) to publish an update. Every Convoy installs it by itself.

`test/tools` has bigger tests: two app windows, a robot friend in the real game, and two real games crashing into each other. `lag-drive.js` measures how far a friend's car is from its real place over a slow connection.
