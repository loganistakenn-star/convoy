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

BeamNG has its own Convoy screen. It opens when the game starts, and you can bring it back with **F9** or the Convoy bar on the main menu. You can host, join, chat, change the map and start games from it, with a mouse, keyboard or controller. Press **Y** to chat while driving.

The Convoy app has to be running for this. Turn on **Always ready** in Settings to have it start quietly with Windows.

Settings also has the size and distance of name tags, text size, high contrast and less motion.

## What is shared

Cars, driving, damage, paint, lights, doors, trailers and hitches, people on foot, time of day, weather, gravity, and traffic (if the host turns it on).

Games: race, tag, cops and robbers, demolition derby, hide and seek.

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
| `src/lobby.js`, `src/modes.js` | Who is in the lobby, what they drive, and the games. The host's copy decides. |
| `src/link.js` | Talks to the game on this PC. |
| `game/mod` | The in-game part. `convoy.lua` runs the lobby, `convoyCar.lua` runs in every car, `overlay.js` shows the Convoy screen and chat. |
| `ui` | The window. The same files are the Convoy screen inside the game. |

## Work on it

    npm install
    npm run relay       gets Cloudflare's tunnel program
    npm start
    npm test
    npm run build       makes dist/Convoy-Setup.exe

Push a tag such as `v1.2.0` (and the same version in `package.json`) to publish an update. Every Convoy installs it by itself.

`test/tools` has bigger tests: two app windows, a robot friend in the real game, and two real games crashing into each other.
