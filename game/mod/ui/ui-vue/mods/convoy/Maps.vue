<template>
  <div class="col">
    <BngCardHeading type="ribbon">Maps</BngCardHeading>
    <p v-if="guest" class="dim">Only the host can change the map.</p>
    <template v-else>
      <p v-if="S.hosting" class="dim">Everyone in the lobby moves to the new map by themselves.</p>
      <div class="grid"><MapTile v-for="m in S.maps" :key="m.path" :map="m" :on="m.path === S.prefs.map" @click="pickMap(m)" /></div>
    </template>
  </div>
</template>

<script setup>
import { computed } from "vue"
import { BngCardHeading } from "@/common/components/base"
import { S, pickMap } from "./store.js"
import MapTile from "./MapTile.vue"
const guest = computed(() => !!S.value.joining)
</script>

<style lang="scss" scoped>
.col { display: flex; flex-direction: column; gap: 0.5rem; }
.dim { margin: 0 0.5rem; color: rgba(var(--bng-off-white-rgb), 0.7); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); gap: 0.5rem; padding: 0.25rem; }
</style>
