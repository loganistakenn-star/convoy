<template>
  <div class="col">
    <BngCardHeading type="ribbon">Lobby options</BngCardHeading>
    <p v-if="inside" class="dim">Some of these count from the next lobby you open.</p>
    <Field label="Lobby name" :value="p.lobbyName" :max="40" @save="v => set({ lobbyName: v })" />
    <Pick label="Players" :list="count(2, 32)" :value="p.maxPlayers" @pick="v => set({ maxPlayers: v })" />
    <Pick label="Cars each" :list="count(1, 5)" :value="p.maxCars" @pick="v => set({ maxCars: v })" />
    <Pick label="Traffic" note="Needs a faster PC" :list="[[0, 'Off'], [3, '3 cars'], [5, '5 cars'], [8, '8 cars'], [12, '12 cars']]" :value="p.traffic" @pick="v => set({ traffic: v })" />
    <Flip label="Public" note="Strangers can find it and connect to your PC" :value="p.public" @pick="v => set({ public: v })" />
    <template v-if="mods.length">
      <BngCardHeading type="line">Mods to offer friends</BngCardHeading>
      <p class="dim">Friends choose whether to install these when they join.</p>
      <Flip v-for="m in mods" :key="m.file" :label="m.name" :note="`${m.kind}, ${size(m.size)}` + (m.file === need ? ', needed for this map' : '')" :value="p.mods.includes(m.file) || m.file === need" :disabled="m.file === need" @pick="v => offer(m, v)" />
    </template>
  </div>
</template>

<script setup>
import { computed } from "vue"
import { BngCardHeading } from "@/common/components/base"
import { S, set, size, inside, mapAt } from "./store.js"
import Field from "./Field.vue"
import Pick from "./Pick.vue"
import Flip from "./Flip.vue"

const p = computed(() => S.value.prefs)
const need = computed(() => mapAt(p.value.map)?.mod)
const mods = computed(() => S.value.mods.filter(m => m.kind !== "Other"))
const count = (a, b) => Array.from({ length: b - a + 1 }, (x, i) => [a + i, String(a + i)])
const offer = (m, on) => set({ mods: on ? [...new Set([...p.value.mods, m.file])] : p.value.mods.filter(f => f !== m.file) })
</script>

<style lang="scss" scoped>
.col { display: flex; flex-direction: column; gap: 0.25rem; }
.dim { margin: 0 0.5rem 0.25rem; color: rgba(var(--bng-off-white-rgb), 0.7); }
</style>
