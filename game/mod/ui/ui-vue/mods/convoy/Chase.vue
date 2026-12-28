<template>
  <div class="col">
    <div v-if="!c || !players.length" class="none">
      <h2>Cops and runners</h2>
      <p>One side runs, the other side chases. Open or join a lobby first, then pick sides here.</p>
      <BngButton @click="go('Lobby')">To the lobby</BngButton>
    </div>
    <template v-else>
      <div class="head">
        <div><h2>{{ title }}</h2><p>{{ note }}</p></div>
        <template v-if="host">
          <BngButton v-if="live" accent="attention" @click="chase('stop')">End the chase</BngButton>
          <BngButton v-else :disabled="!!why" @click="chase('start')">{{ c.phase === "over" ? "Next round" : "Start the chase" }}</BngButton>
        </template>
      </div>

      <div class="teams">
        <section v-for="t in TEAMS" :key="t.id" :class="t.id">
          <header><b>{{ t.name }}</b><span>{{ on(t.id).length }}</span></header>
          <TransitionGroup name="mate" tag="div" class="mates">
            <div v-for="p in on(t.id)" :key="p.pid" class="mate">
              <span class="face" :style="{ '--c': COLORS[p.pid % 8] }">{{ (p.name || "?")[0].toUpperCase() }}</span>
              <div class="who"><b>{{ p.name }}</b><small>{{ record(p) }}</small></div>
              <template v-if="(host || p.pid === me) && !live">
                <BngButton accent="secondary" class="move" @click="side(p, t.other)">{{ t.move }}</BngButton>
                <BngButton accent="ghost" class="move" title="Sit out" @click="side(p, 'out')">Out</BngButton>
              </template>
            </div>
          </TransitionGroup>
          <p v-if="!on(t.id).length" class="dim">{{ t.empty }}</p>
          <BngButton v-if="!live && c.sides[me] !== t.id" class="join" accent="secondary" @click="side({ pid: me }, t.id)">{{ t.join }}</BngButton>
        </section>
      </div>
      <template v-if="on('out').length">
        <p v-if="!host || live" class="dim">Sitting out: {{ on("out").map(p => p.name).join(", ") }}</p>
        <template v-else>
          <BngCardHeading type="line">Sitting out</BngCardHeading>
          <div v-for="p in on('out')" :key="p.pid" class="mate bench">
            <span class="face" :style="{ '--c': COLORS[p.pid % 8] }">{{ (p.name || "?")[0].toUpperCase() }}</span>
            <div class="who"><b>{{ p.name }}</b><small>{{ record(p) }}</small></div>
            <BngButton v-for="t in TEAMS" :key="t.id" accent="secondary" class="move" @click="side(p, t.id)">{{ t.one }}</BngButton>
          </div>
        </template>
      </template>

      <template v-if="host && !live">
        <BngCardHeading type="line">Rules</BngCardHeading>
        <Pick label="Length" :note="lengths" :list="LENGTHS.map(l => [l[0], l[0]]).concat(length ? [] : [['', 'Your own']])" :value="length" @pick="v => v && chase('set', { to: { ...LENGTHS.find(l => l[0] === v)[1] } })" />
        <Flip label="Police cars for the cops" note="Everyone gets their own car back afterwards" :value="c.opts.police" @pick="v => rule('police', v)" />
        <template v-if="more">
        <Pick label="Radar sweep" note="How often the cops see the runners. The runners see the cops halfway between." :list="[[3, 'Every 3 s'], [5, 'Every 5 s'], [10, 'Every 10 s'], [15, 'Every 15 s']]" :value="c.opts.sweep" @pick="v => rule('sweep', v)" />
        <Pick label="Round" note="Runners who are still free when it ends win" :list="[[3, '3 minutes'], [5, '5 minutes'], [8, '8 minutes'], [12, '12 minutes']]" :value="c.opts.minutes" @pick="v => rule('minutes', v)" />
        <Pick label="Head start" :list="[[5, '5 s'], [10, '10 s'], [15, '15 s'], [20, '20 s']]" :value="c.opts.head" @pick="v => rule('head', v)" />
        <Pick label="Start" :list="[[true, 'On a random road'], [false, 'Where the runner is']]" :value="c.opts.random" @pick="v => rule('random', v)" />
        <Flip label="Caught runners join the cops" :value="c.opts.join" @pick="v => rule('join', v)" />
        <Flip label="Take turns running" note="The next player runs in the next round" :value="c.opts.turns" @pick="v => rule('turns', v)" />
        </template>
        <div class="ends">
          <BngButton v-if="players.length > 2" accent="secondary" @click="chase('shuffle')">Shuffle sides</BngButton>
          <BngButton accent="ghost" :aria-expanded="more" @click="more = !more">{{ more ? "Fewer rules" : "More rules" }}</BngButton>
        </div>
      </template>
      <p v-else class="dim">{{ c.opts.minutes }} minutes, radar every {{ c.opts.sweep }} s, {{ c.opts.head }} s head start{{ c.opts.police ? ", police cars for the cops" : "" }}.{{ live ? "" : " The host starts the round." }}</p>
    </template>
  </div>
</template>

<script setup>
import { computed, ref } from "vue"
import { BngButton, BngCardHeading } from "@/common/components/base"
import { S, COLORS, call, go, many } from "./store.js"
import Pick from "./Pick.vue"
import Flip from "./Flip.vue"

const TEAMS = [
  { id: "cop", name: "Cops", other: "run", one: "Make cop", move: "Make runner", join: "Join the cops", empty: "Nobody is chasing yet." },
  { id: "run", name: "Runners", other: "cop", one: "Make runner", move: "Make cop", join: "Join the runners", empty: "Nobody is running yet." },
]
const LENGTHS = [["Quick", { minutes: 3, head: 5, sweep: 3 }], ["Normal", { minutes: 5, head: 10, sweep: 5 }], ["Long", { minutes: 12, head: 20, sweep: 10 }]]
const more = ref(false)
const length = computed(() => LENGTHS.find(([, o]) => Object.entries(o).every(([k, v]) => c.value.opts[k] === v))?.[0] || "")
const lengths = computed(() => `${c.value.opts.minutes} minutes, ${c.value.opts.head} s head start, radar every ${c.value.opts.sweep} s`)
const c = computed(() => S.value.chase), h = computed(() => S.value.hosting), j = computed(() => S.value.joining)
const host = computed(() => !!h.value), me = computed(() => (h.value ? 0 : j.value?.me))
const players = computed(() => (h.value ? h.value.players : j.value?.phase === "joined" ? j.value.players : []))
const live = computed(() => ["prep", "count", "head", "go"].includes(c.value.phase))
// During a round this shows who is on which side right now, otherwise who will be in the next one.
const sideOf = p => (live.value ? c.value.roles[p.pid] || "out" : c.value.sides[p.pid] || "out")
const on = id => players.value.filter(p => sideOf(p) === id)
const why = computed(() => (!S.value.play.ready ? "You need to be on the map first." : players.value.length < 2 ? "You need at least one friend in the lobby."
  : !on("run").some(there) ? "Someone has to run." : !on("cop").some(there) ? "Someone has to chase." : ""))
const there = p => !host.value || p.ready
const title = computed(() => (live.value ? "The chase is on" : "Cops and runners"))
const note = computed(() => (live.value ? `${many(on("run").length, "runner")} still free` : (host.value && why.value) || "Cops stop next to a runner and hold them for three seconds. Runners stay free until time runs out."))
const record = p => { const s = c.value.score[p.pid]; return s ? `${many(s.busts, "arrest")}, ${many(s.escapes, "escape")}` : host.value && !p.ready ? "Loading in" : p.pid === me.value ? "You" : "Ready" }
const chase = (what, more) => call("chase", { do: what, ...more })
const rule = (k, v) => chase("set", { to: { [k]: v } })
const side = (p, to) => chase("side", { pid: p.pid, side: to })
</script>

<style lang="scss" scoped>
.col { display: flex; flex-direction: column; gap: 0.35rem; --cop: #5b97ff; --run: #f7c843; }
.dim { margin: 0.25rem 0.5rem; color: rgba(var(--bng-off-white-rgb), 0.7); }
.none { display: grid; justify-items: center; gap: 0.75rem; padding: 4rem 2rem; text-align: center; p { margin: 0; color: rgba(var(--bng-off-white-rgb), 0.7); } }
h2 { margin: 0; font: italic 800 1.75rem/1.2 Overpass, var(--fnt-defs); }
.head { display: flex; align-items: center; gap: 1rem; padding: 0.5rem 0.25rem 0.5rem 0.75rem; > div { flex: 1; } p { margin: 0; color: rgba(var(--bng-off-white-rgb), 0.75); } }
.teams { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; }
section { --t: var(--cop); display: flex; flex-direction: column; gap: 0.25rem; min-width: 0; padding: 0 0.5rem 0.5rem; border-radius: var(--bng-corners-1); border-top: 0.35rem solid var(--t); background: rgba(var(--bng-off-black-rgb), 0.45); &.run { --t: var(--run); } }
header { display: flex; justify-content: space-between; align-items: center; padding: 0.55rem 0.35rem 0.2rem; font: italic 800 1.5rem/1 Overpass, var(--fnt-defs); }
.mates { position: relative; display: flex; flex-direction: column; gap: 0.25rem; }
.mate { display: flex; align-items: center; gap: 0.1rem; min-height: 3.25rem; padding-right: 0.25rem; overflow: hidden; border-radius: var(--bng-corners-1); background: rgba(var(--bng-cool-gray-700-rgb), 0.55); }
.face { align-self: stretch; display: grid; place-items: center; min-height: 3.25rem; width: 3.6rem; margin-left: -0.5rem; padding-left: 0.4rem; background: var(--c); color: var(--bng-off-black); clip-path: polygon(0 0, 100% 0, calc(100% - 0.9rem) 100%, 0 100%); font: italic 800 1.3rem/1 Overpass, var(--fnt-defs); }
.who { flex: 1 1 4rem; min-width: 0; padding-left: 0.4rem; display: flex; flex-direction: column; line-height: 1.3; b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 1.1rem; } small { color: rgba(var(--bng-off-white-rgb), 0.6); } }
.move { --bng-button-margin: 0; margin: 0; min-width: 0; }
.bench { gap: 0.25rem; .face { margin-left: 0; clip-path: polygon(0 0, 100% 0, calc(100% - 0.9rem) 100%, 0 100%); } }
.join { --bng-button-margin: 0; width: 100%; max-width: none; margin: auto 0 0; }
.ends { display: flex; justify-content: flex-end; padding: 0.5rem; }
.mate-enter-active, .mate-move { transition: transform 0.2s ease-out, opacity 0.2s; } .mate-enter-from { opacity: 0; transform: translateY(-0.75rem); }
</style>
