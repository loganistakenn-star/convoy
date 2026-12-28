<template>
  <div v-if="S" class="side cv-side">
    <template v-if="h || up">
      <template v-if="h">
        <BngCardHeading type="line">Invite friends</BngCardHeading>
        <div class="code">{{ h.code }}</div>
        <BngButton class="wide" :icon-left="icons.link" :disabled="h.phase !== 'open'" @click="copyInvite">Copy invite link</BngButton>
        <p v-if="h.phase === 'open' && !h.online" class="dim">Friends cannot find the lobby yet. Convoy keeps trying to get online.</p>
      </template>
      <BngCardHeading type="line">Chat</BngCardHeading>
      <div ref="list" class="lines">
        <p v-if="!S.said.length" class="dim">Nothing said yet.</p>
        <p v-for="m in S.said" :key="m.n" :class="{ sys: !m.name }"><b v-if="m.name" :style="{ color: COLORS[(m.pid || 0) % 8] }">{{ m.name }}</b> {{ m.text }}</p>
      </div>
      <TextBox data-stay="1" :value="store.line" :max="200" hint="Message everyone" label="Message everyone" @typed="e => (store.line = e.target.value)" @enter="say" />
    </template>
    <template v-else>
      <BngCardHeading type="line">Join with a code</BngCardHeading>
      <TextBox class="plate" :value="store.code" :max="60" hint="ABCD-EFGH" label="Lobby code" @typed="typed" @enter="full && join(store.code)" />
      <BngButton class="wide" :disabled="!full" @click="join(store.code)">Join lobby</BngButton>
      <BngCardHeading type="line">Friends</BngCardHeading>
      <p v-if="!friends.length" class="dim">People you drive with show up here, with a Join button whenever they have a lobby open.</p>
      <Room v-for="r in friends" :key="r.code" :map="r.open && mapNamed(r.open.map)" :name="r.name" :note="r.open ? `${r.open.map}, ${r.open.players} of ${r.open.max}` : 'Not hosting right now'" :live="!!r.open" @pick="join(r.code)" />
      <template v-if="S.lobbies.length">
        <BngCardHeading type="line">Public lobbies</BngCardHeading>
        <Room v-for="l in S.lobbies" :key="l.code" :map="mapNamed(l.map)" :name="l.name" :note="`${l.map}, ${l.players >= l.max ? 'full' : `${l.players} of ${l.max}`}`" :live="l.players < l.max" @pick="join(l.code)" />
      </template>
    </template>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick, onMounted } from "vue"
import { BngButton, BngCardHeading, icons } from "@/common/components/base"
import { store, S, COLORS, mapNamed, call, join, copyInvite, useConvoy } from "./store.js"
import TextBox from "./TextBox.vue"
import Room from "./Room.vue"

useConvoy()
const list = ref(null)
const h = computed(() => (S.value.hosting?.phase !== "failed" ? S.value.hosting : null)), up = computed(() => S.value.joining?.phase === "joined")
const friends = computed(() => [...S.value.recents].sort((a, b) => !!b.open - !!a.open))
const full = computed(() => store.code.length === 9)
function typed(e) {
  let v = e.target.value.toUpperCase()
  const hit = v.match(/[A-Z2-9]{4}-[A-Z2-9]{4}(?![A-Z0-9])/)   // a whole invite can be pasted
  v = (hit && v.length > 9 ? hit[0] : v).replace(/[^A-Z0-9]/g, "").slice(0, 8)
  store.code = e.target.value = v.length > 4 ? v.slice(0, 4) + "-" + v.slice(4) : v
}
function say() { const t = store.line.trim(); store.line = ""; if (t) call("say", t) }
const low = () => nextTick(() => { if (list.value) list.value.scrollTop = 1e6 })
watch(() => S.value?.said.length, low); onMounted(low)
</script>

<style lang="scss" scoped>
.side { display: flex; flex-direction: column; gap: 0.4rem; height: 100%; min-height: 100%; padding: 0 0.25rem 0.25rem; }
.dim { margin: 0 0.5rem; color: rgba(var(--bng-off-white-rgb), 0.65); font-size: 0.95rem; }
.wide { --bng-button-margin: 0; width: 100%; max-width: none; margin: 0; }
.plate { height: 3.25rem; text-align: center; text-transform: uppercase; letter-spacing: 0.12em; font: 800 1.5rem/1 Overpass, var(--fnt-defs); }
.code { padding: 0.7rem 0 0.4rem; text-align: center; letter-spacing: 0.12em; font: 800 1.9rem/1 Overpass, var(--fnt-defs); background: rgba(var(--bng-off-black-rgb), 0.45); border-radius: var(--bng-corners-1); user-select: text; }
.lines { flex: 1 1 0; min-height: 16rem; overflow-y: auto; padding: 0 0.5rem; p { margin: 0 0 0.3rem; overflow-wrap: anywhere; } .sys { color: rgba(var(--bng-off-white-rgb), 0.55); } .dim { margin: 0; } }
</style>
