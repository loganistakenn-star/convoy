# Convoy

One-click multiplayer lobbies for BeamNG.drive. No accounts, no keys and no server to rent.

**[Download Convoy for Windows](https://github.com/loganistakenn-star/convoy/releases/latest/download/Convoy-Setup.exe)**

Convoy is a fan project. It is not made by, or connected to, BeamNG GmbH.

## Play

1. Close BeamNG.drive and install Convoy. Windows may warn about an unknown publisher, because the installer is not signed.
2. Pick a map and press **Open lobby**. The game starts by itself.
3. Press **Copy invite** and send the link to your friends. They click it, and their game joins by itself.

Everyone needs the same version of BeamNG.drive. Keep Convoy open while you play.

In the game, press **F9** for the lobby menu (games, maps, players) and **Y** to chat. You can change both keys in the game's controls.

## What is shared

Cars, driving, damage, paint, lights, doors, trailers and hitches, people on foot, time of day, weather, gravity, and traffic (if the host turns it on).

Games: race, tag, cops and robbers, demolition derby, hide and seek.

## Good to know

- Friends connect straight to the host's PC. If a network does not allow that, Convoy uses a free Cloudflare tunnel as a backup. It is encrypted, and a little slower.
- The host's address is visible to the friends who join. Keep lobbies private unless you are fine with strangers connecting.
- Mods are optional. Friends pick which of the host's mods to install before they join, or skip them. They will not see cars from mods they skip, and they do need the map.
- Mods can run code. Only install mods from people you know.
- Mod downloads slow down by themselves when the ping climbs, so they do not make the cars lag.
- Something wrong? Press **Copy problem report** in Convoy. It has no names, codes or addresses in it.

## How it works

| File | What it does |
| --- | --- |
| `src/signal.js`, `src/find.js` | Find other players through public message brokers. Private lobbies only send encrypted details. |
| `src/tunnel.js`, `src/relay.js` | The direct connection, and the backup route. |
| `src/lobby.js`, `src/modes.js` | Who is in the lobby, what they drive, and the games. The host's copy decides. |
| `src/link.js` | Talks to the game on this PC. |
| `game/mod` | The in-game part. `convoy.lua` runs the lobby, `convoyCar.lua` runs in every car, `overlay.js` is the menu and chat. |

## Work on it

    npm install
    npm run relay       gets Cloudflare's tunnel program
    npm start
    npm test
    npm run build       makes dist/Convoy-Setup.exe

Push a tag such as `v1.2.0` (and the same version in `package.json`) to publish an update. Every Convoy installs it by itself.

`test/tools` has bigger tests: two app windows, a robot friend in the real game, and two real games crashing into each other.
