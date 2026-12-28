<template>
  <div class="hero">
    <div class="pic" :style="pic(map, true)" />
    <div class="words">
      <div v-if="tag" class="tag">{{ tag }}</div>
      <h1>{{ title }}</h1>
      <p>{{ note }}</p>
    </div>
    <div class="acts"><slot /></div>
  </div>
</template>

<script setup>
import { pic } from "./store.js"
defineProps({ map: Object, title: String, note: String, tag: String })
</script>

<style lang="scss" scoped>
.hero { position: relative; flex: 0 0 auto; display: flex; align-items: flex-end; gap: 1rem; min-height: clamp(14rem, 34vh, 22rem); padding: 1.25rem; overflow: hidden; border-radius: var(--bng-corners-2); isolation: isolate; background: var(--bng-cool-gray-800); }
.pic { position: absolute; inset: 0; z-index: -1; background-size: cover; background-position: center; animation: drift 24s ease-in-out infinite alternate;
  &::after { content: ""; position: absolute; inset: 0; background: linear-gradient(0deg, rgba(var(--bng-off-black-rgb), 0.92) 0%, rgba(var(--bng-off-black-rgb), 0.35) 45%, transparent 75%); } }
.words { flex: 1 1 auto; min-width: 0;
  h1 { margin: 0; font: italic 800 2.5rem/1.1 Overpass, var(--fnt-defs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  p { margin: 0.25rem 0 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: rgba(var(--bng-off-white-rgb), 0.8); } }
.tag { display: inline-block; white-space: nowrap; margin-bottom: 0.4rem; padding: 0.1rem 0.7rem; background: var(--bng-orange-500); clip-path: polygon(0.45rem 0, 100% 0, calc(100% - 0.45rem) 100%, 0 100%); font-weight: 700; font-style: italic; }
.acts { display: flex; flex: 0 0 auto; align-items: center; gap: 0.25rem; white-space: nowrap; }
@keyframes drift { from { transform: scale(1.02); } to { transform: scale(1.1) translateX(-1.5%); } }
</style>
