<template>
  <div class="col">
    <BngButton v-if="S.update" icon-left="restart" @click="call('update')">Convoy {{ S.update }} is ready. Update now</BngButton>
    <template v-if="map">
      <Hero :map="map" :title="map.title" :tag="p.public ? 'Public lobby' : 'Invite only'" :note="`Up to ${many(p.maxPlayers, 'player')}` + (p.traffic ? `, ${p.traffic} traffic cars` : '')">
        <BngButton accent="secondary" :icon-left="icons.terrain" @click="go('Maps')">Change map</BngButton>
        <BngButton class="big" :icon-left="icons.play" bng-scoped-nav-autofocus="true" @click="open">Open lobby</BngButton>
      </Hero>
      <BngCardHeading type="line">Jump to another map</BngCardHeading>
      <div class="few">
        <MapTile v-for="m in few" :key="m.path" :map="m" @click="pickMap(m)" />
      </div>
    </template>
    <p v-else class="dim">{{ S.loaded ? "BeamNG's maps were not found." : "Loading your maps" }}</p>
  </div>
</template>

<script setup>
import { computed } from "vue"
import { BngButton, BngCardHeading, icons } from "@/common/components/base"
import { S, map, many, open, go, call, pickMap } from "./store.js"
import Hero from "./Hero.vue"
import MapTile from "./MapTile.vue"

const p = computed(() => S.value.prefs)
const LIKED = /west_coast|italy|utah|east_coast|johnson|jungle|industrial|gridmap/i
const few = computed(() => S.value.maps.filter(m => m.path !== p.value.map).sort((a, b) => LIKED.test(b.path) - LIKED.test(a.path)).slice(0, 8))
</script>

<style lang="scss" scoped>
.col { display: flex; flex-direction: column; gap: 0.5rem; }
.big { --bng-button-min-height: 3.25rem; font-size: 1.3rem; }
.few { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.5rem; }
.dim { padding: 1rem; color: rgba(var(--bng-off-white-rgb), 0.7); }
</style>
