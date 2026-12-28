<template>
  <div class="col">
    <BngCardHeading type="ribbon">Settings</BngCardHeading>
    <Field label="Your name" note="Shown above your car" :value="p.playerName" :max="24" @save="v => v && set({ playerName: v })" />
    <Pick label="Name tags" :list="[[0, 'Off'], [0.75, 'Small'], [1, 'Normal'], [1.35, 'Large'], [1.7, 'Huge']]" :value="p.tags.on ? p.tags.size : 0" @pick="v => set({ tags: { ...p.tags, ...(v ? { on: true, size: v } : { on: false }) } })" />
    <Pick v-if="p.tags.on" label="Name tag style" :list="[[1, 'Name only'], [2, 'Menu style'], [3, 'Pin']]" :value="p.tags.style || 2" @pick="v => set({ tags: { ...p.tags, style: v } })" />
    <Flip label="Always ready" note="Convoy starts quietly with Windows, so Online just works" :value="p.background" @pick="v => set({ background: v })" />
    <Flip label="Tell me when friends open a lobby" note="Shows a prompt while you drive on your own" :value="p.tellMe" @pick="v => set({ tellMe: v })" />
    <Flip label="Keep mods from lobbies" note="Off removes them after you leave" :value="p.keepMods" @pick="v => set({ keepMods: v })" />
    <BngCardHeading type="line">Connection</BngCardHeading>
    <Flip label="Help strict networks connect" note="Asks your router to open one port while your lobby is open" :value="p.router" @pick="v => set({ router: v })" />
    <BngRow @activate="call('checkConnection')">
      <template #label><Words :label="S.checking ? 'Checking your connection' : S.health?.title || 'Connection'" :note="S.checking ? '' : S.health?.text" /></template>
      <BngButton accent="outlined" :disabled="S.checking" @click="call('checkConnection')">Check again</BngButton>
    </BngRow>
    <BngRow :disabled="!!S.hosting">
      <template #label><Words label="Your code" :note="p.code" /></template>
      <BngButton accent="outlined" :disabled="!!S.hosting" @click="fresh">Get a new one</BngButton>
    </BngRow>
    <BngRow>
      <template #label><Words :label="`Convoy ${S.version}`" :note="S.update ? `Version ${S.update} is ready` : 'Updates by itself'" /></template>
      <BngButton accent="outlined" @click="report">Copy problem report</BngButton>
    </BngRow>
  </div>
</template>

<script setup>
import { computed } from "vue"
import { BngCardHeading, BngRow, BngButton } from "@/common/components/base"
import { S, set, call, sure, toast } from "./store.js"
import Field from "./Field.vue"
import Pick from "./Pick.vue"
import Flip from "./Flip.vue"
import Words from "./Words.vue"

const p = computed(() => S.value.prefs)
const fresh = async () => { if (await sure("Get a new code?", "Your old code and invite links stop working, and friends need the new one.", "Get a new code")) call("newCode") }
const report = async () => { if (await call("copyReport")) toast("Report copied", "success") }
</script>

<style lang="scss" scoped>
.col { display: flex; flex-direction: column; gap: 0.25rem; }
</style>
