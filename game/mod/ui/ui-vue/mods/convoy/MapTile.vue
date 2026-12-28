<template>
  <Button class="map" :class="{ on }" v-bng-sound-class="'bng_click_hover_generic'" :aria-label="map.title">
    <span class="shot" :style="pic(map)" />
    <span v-if="on" class="now">Selected</span>
    <span v-else-if="map.mod" class="now mod">Mod</span>
    <b>{{ map.title }}</b>
  </Button>
</template>

<script setup>
import { Button } from "@/common/components/utility"
import { vBngSoundClass } from "@/common/directives"
import { pic } from "./store.js"
defineProps({ map: Object, on: Boolean })
</script>

<style lang="scss" scoped>
.map { --bng-button-margin: 0; --bng-button-padding: 0; position: relative; display: block; width: 100%; max-width: none; min-width: 0; aspect-ratio: 16 / 10; border-radius: var(--bng-corners-2); isolation: isolate; color: var(--bng-off-white); cursor: pointer; }
.shot { position: absolute; inset: 0; border-radius: inherit; overflow: hidden; background-size: cover; background-position: center; filter: brightness(0.82); transition: filter 0.16s, background-size 0.16s;
  &::after { content: ""; position: absolute; inset: 0; background: linear-gradient(0deg, rgba(var(--bng-off-black-rgb), 0.9), transparent 55%); transition: background 0.16s; } }
.map:hover .shot, .map.focus-visible .shot { filter: brightness(1.08); &::after { background: linear-gradient(0deg, rgba(var(--bng-orange-600-rgb), 0.95), transparent 60%); } }
b { position: absolute; left: 0.7rem; right: 0.7rem; bottom: 0.5rem; text-align: left; font: italic 800 1.05rem/1.2 Overpass, var(--fnt-defs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.now { position: absolute; top: 0; right: 0; padding: 0.05rem 0.6rem; border-radius: 0 var(--bng-corners-2) 0 var(--bng-corners-2); background: var(--bng-orange-500); font-weight: 600; font-style: italic; font-size: 0.9rem; }
.mod { background: var(--bng-cool-gray-700); }
.on .shot { box-shadow: inset 0 0 0 0.15rem var(--bng-orange-500); }
</style>
