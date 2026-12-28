<template>
  <div class="col">
    <!-- something went wrong, or it ended -->
    <template v-if="ended">
      <Hero :map="map" :title="ended.title" :note="ended.text">
        <BngButton accent="secondary" @click="call('dismiss')">Back</BngButton>
        <BngButton v-if="ended.again" @click="ended.again">Try again</BngButton>
      </Hero>
    </template>
    <template v-else>
      <Hero :map="map" :title="map?.title || j?.info?.mapTitle || 'Looking for the lobby'" :note="note" :tag="h ? 'Your lobby' : j?.info?.name">
        <BngButton v-if="h && ready" accent="secondary" :icon-left="icons.terrain" @click="go('Maps')">Change map</BngButton>
        <BngButton accent="attention" :disabled="h?.phase === 'closing'" @click="leave">{{ h ? (ready ? "Close lobby" : "Cancel") : up ? "Leave lobby" : "Cancel" }}</BngButton>
      </Hero>

      <template v-if="j?.phase === 'confirm'">
        <BngCardHeading type="line">Install mods first?</BngCardHeading>
        <p class="dim">{{ must.length ? "You need the map to join. The other mods are optional, but" : "Mods are optional, but" }} you will not see cars from mods you skip. They come from the host's PC and can run code in your game, so only install mods from people you know.</p>
        <Flip v-for="m in extra" :key="m.n" :label="m.name" :note="size(m.size) + (must.includes(m) ? ', the map of this lobby' : '')" :value="wants(m)" :disabled="must.includes(m)" @pick="v => (store.skip[m.file + m.size] = !v)" />
        <div class="ends">
          <BngButton v-if="!must.length" accent="secondary" @click="call('confirmJoin', extra.map(m => m.n))">Join without mods</BngButton>
          <BngButton v-if="extra.some(wants)" @click="call('confirmJoin', extra.filter(m => !wants(m)).map(m => m.n))">Install {{ many(extra.filter(wants).length, "mod") }} and join, {{ size(extra.filter(wants).reduce((a, m) => a + m.size, 0)) }}</BngButton>
        </div>
      </template>

      <template v-else>
        <div v-if="gone" class="note"><span>{{ gone }}</span><BngButton @click="call('enterAgain')">Try again</BngButton></div>
        <template v-else-if="!S.play.ready || (j && !up)">
          <BngCardHeading type="line">{{ j?.phase === "reconnecting" ? "Reconnecting" : "Getting ready" }}</BngCardHeading>
          <div class="wait"><i :class="{ busy: !loading }" :style="loading ? { width: loading + '%' } : {}" /></div>
          <p class="dim">{{ step }}</p>
        </template>

        <template v-if="players.length">
          <BngCardHeading type="line">Players</BngCardHeading>
          <div v-for="p in players" :key="p.pid" class="human">
          <component :is="p.pid !== me && driving ? 'button' : 'div'" class="person" :class="{ open: opened === p.pid }" :aria-expanded="p.pid !== me && driving ? opened === p.pid : undefined" @click="p.pid !== me && driving && (store.who = opened === p.pid ? -1 : p.pid)">
            <span class="face" :style="{ '--c': COLORS[p.pid % 8] }">{{ (p.name || "?")[0].toUpperCase() }}</span>
            <div class="who"><b>{{ p.name }}</b><small>{{ p.pid === me ? "You" : p.pid === 0 ? "Host" : h && !p.ready ? "Loading in" : doing(p) }}</small></div>
            <span v-if="ping(p) != null" class="ping" :class="{ mid: ping(p) > 80, slow: ping(p) > 150 }">{{ ping(p) }} ms</span>
            <BngIcon v-if="p.pid !== me && driving" class="chev" :type="icons.arrowSmallDown || icons.arrowLargeDown" />
          </component>
          <div v-if="opened === p.pid" class="keys three">
            <BngButton :disabled="!there(p)" :icon-left="icons.seatArrowInLeft" accent="secondary" @click="act('ride', p.pid)">Ride along</BngButton>
            <BngButton :disabled="!there(p)" :icon-left="icons.locationDestination" accent="secondary" @click="goTo(p.pid)">Go to them</BngButton>
            <BngButton accent="ghost" :aria-expanded="more === p.pid" @click="more = more === p.pid ? null : p.pid">{{ more === p.pid ? "Less" : "More" }}</BngButton>
            <template v-if="more === p.pid">
            <BngButton :disabled="!there(p)" :icon-left="icons.movieCamera" accent="secondary" @click="watch(p.pid)">Watch</BngButton>
            <BngButton :disabled="!there(p)" :icon-left="icons.copy" accent="secondary" @click="act('try', p.pid)">Copy their car</BngButton>
            <BngButton :disabled="!there(p) || !store.people.me?.car" :icon-left="icons.carsChange" accent="secondary" @click="act('swap', p.pid)">Swap cars</BngButton>
            <BngButton v-if="h" accent="attentionghost" @click="remove(p)">Remove</BngButton>
            </template>
          </div>
          </div>
          <div v-if="driving && players.length > 1" class="keys">
            <BngButton accent="secondary" :icon-left="icons.peopleOutline" @click="act('here')">Everyone to me</BngButton>
            <BngButton accent="secondary" :icon-left="icons.replay" :disabled="!store.people.me?.crash" @click="act('replay')">Watch the last crash</BngButton>
          </div>
        </template>

        <div v-if="driving" class="twin">
          <div>
            <BngCardHeading type="line">Your car</BngCardHeading>
            <div class="keys">
              <BngButton v-for="[t, what, icon] in CAR" :key="what" accent="secondary" :icon-left="icons[icon]" @click="quick(what)">{{ t }}</BngButton>
              <BngButton v-if="store.people.me?.before" accent="secondary" :icon-left="icons.undo" @click="act('mineBack')">My previous car</BngButton>
            </div>
          </div>
          <div v-if="h">
            <BngCardHeading type="line">Sky for everyone</BngCardHeading>
            <Weather bare />
            <div class="keys times">
              <BngButton v-for="[t, what, v, icon] in SKY" :key="t" accent="secondary" :icon-left="icons[icon]" @click="quick(what, v)">{{ t }}</BngButton>
            </div>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>

<script setup>
import { computed, ref } from "vue"
import { BngButton, BngCardHeading, BngIcon, icons } from "@/common/components/base"
import { store, S, map, mapAt, many, size, COLORS, driving, go, call, leave, sure, watch, goTo, act, quick } from "./store.js"
import Hero from "./Hero.vue"
import Flip from "./Flip.vue"
import Weather from "./Weather.vue"

const CAR = [["Repair", "repair", "wrench"], ["Flip upright", "flip", "carToWheels"], ["Back to the road", "road", "road"], ["Change car", "cars", "carsChange"]]
const SKY = [["Morning", "time", "morning", "sunRise"], ["Noon", "time", "noon", "colorBrightnessSun"], ["Sunset", "time", "sunset", "sunDown"], ["Night", "time", "night", "night"]]
const h = computed(() => S.value.hosting), j = computed(() => S.value.joining)
const ready = computed(() => h.value?.phase === "open"), up = computed(() => j.value?.phase === "joined")
const me = computed(() => (h.value ? 0 : j.value?.me))
const players = computed(() => (h.value ? h.value.players : up.value ? j.value.players : []))
const there = p => store.people[p.pid]?.here
// The first friend is open to start with, so the choices are easy to find.
const opened = computed(() => (!driving.value ? null : store.who ?? players.value.find(p => p.pid !== me.value)?.pid))
const more = ref(null)
const nameOf = pid => players.value.find(p => p.pid === pid)?.name || "a friend"
function doing(p) {
  const c = store.people[p.pid]
  return c?.with != null ? `Riding with ${c.with === me.value ? "you" : nameOf(c.with)}` : c?.car ? `Driving the ${c.car}` : p.relay ? "Backup route" : "On the map"
}
const note = computed(() => (h.value ? `${players.value.length} of ${S.value.prefs.maxPlayers} players` : up.value ? many(players.value.length, "player") : j.value?.code))
const ping = p => (h.value ? p.ping : p.pid === 0 ? j.value.ping : null)
const ended = computed(() => {
  if (h.value?.phase === "failed") return { title: "The lobby did not open", text: h.value.error, again: () => call("openLobby") }
  if (j.value?.phase === "failed") return { title: "Could not join", text: j.value.error, again: () => call("join", j.value.code) }
  if (j.value?.phase === "ended") return { title: "The host closed the lobby", text: "Thanks for driving." }
  return null
})
const gone = computed(() => ({ restart: "BeamNG was already open before Convoy was set up. Restart the game to finish.", closed: "The game lost its place in the lobby.", error: S.value.play.error || "The map could not be loaded." })[S.value.play.note])
const loading = computed(() => (j.value?.phase === "mods" ? Math.floor((j.value.progress || 0) * 100) : 0))
const step = computed(() => {
  if (h.value) return ready.value ? "Loading the map" : "Opening the lobby"
  if (!j.value.info) return "Finding the lobby"
  if (j.value.phase === "mods") return `Downloading mods, ${loading.value}%`
  return up.value ? "Loading the map" : j.value.relay ? "Connecting through the backup route" : "Connecting to the host"
})
const extra = computed(() => (j.value?.info?.mods || []).filter(m => !m.have))
const must = computed(() => extra.value.filter(m => m.map && !mapAt(j.value.info.map)))
const wants = m => must.value.includes(m) || !store.skip[m.file + m.size]
const remove = async p => { if (await sure("Remove this player?", `${p.name} will be disconnected from the lobby.`, "Remove", true)) call("kick", p.pid) }
</script>

<style lang="scss" scoped>
.col { display: flex; flex-direction: column; gap: 0.35rem; }
.dim { margin: 0 0.5rem; color: rgba(var(--bng-off-white-rgb), 0.7); }
.ends, .note { display: flex; align-items: center; justify-content: flex-end; gap: 0.25rem; padding: 0.5rem; }
.note { justify-content: space-between; border-radius: var(--bng-corners-1); background: rgba(var(--bng-orange-500-rgb), 0.18); }
.person { display: flex; align-items: center; gap: 0.35rem; min-height: 3.5rem; padding-right: 0.35rem; overflow: hidden; border-radius: var(--bng-corners-1); background: rgba(var(--bng-cool-gray-700-rgb), 0.55); }
.face { align-self: stretch; display: grid; place-items: center; width: 4rem; margin-left: -0.5rem; padding-left: 0.4rem; background: var(--c); color: var(--bng-off-black); clip-path: polygon(0 0, 100% 0, calc(100% - 0.9rem) 100%, 0 100%); font: italic 800 1.4rem/1 Overpass, var(--fnt-defs); }
.who { flex: 1; min-width: 0; padding-left: 0.4rem; display: flex; flex-direction: column; line-height: 1.3; b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 1.1rem; } small { color: rgba(var(--bng-off-white-rgb), 0.6); } }
.human { display: flex; flex-direction: column; gap: 0.25rem; }
button.person { width: 100%; border: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; &:hover, &:focus-visible { background: rgba(var(--bng-cool-gray-600-rgb), 0.75); } &:focus-visible { outline: 2px solid var(--bng-orange-500); } }
.chev { transition: transform 0.15s; font-size: 1.4rem; } .open .chev { transform: rotate(180deg); }
.ping { margin-right: 0.5rem; font-variant-numeric: tabular-nums; color: var(--bng-add-green-400); &.mid { color: var(--bng-ter-yellow-200, #f7c843); } &.slow { color: var(--bng-add-red-400); } }
.twin { display: grid; grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); gap: 0.75rem; }
.keys { display: grid; grid-template-columns: 1fr 1fr; gap: 0.25rem; > * { --bng-button-margin: 0; margin: 0; max-width: none; width: 100%; } &.three { grid-template-columns: 1fr 1fr 1fr; } }
.times { margin-top: 0.5rem; }
.wait { height: 0.4rem; margin: 0.25rem 0.5rem; overflow: hidden; background: rgba(var(--bng-off-white-rgb), 0.15); transform: skewX(-20deg);
  i { display: block; height: 100%; background: var(--bng-orange-500); transition: width 0.3s; } .busy { width: 30%; animation: run 1.3s ease-in-out infinite; } }
@keyframes run { from { transform: translateX(-110%); } to { transform: translateX(350%); } }
</style>
