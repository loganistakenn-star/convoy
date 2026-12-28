<template>
  <component :is="bare ? 'div' : BngGroupPanel" v-if="now" class="cv-weather" v-bind="bare ? {} : { title: 'Live weather' }">
    <div class="scene" :style="sky">
      <i v-for="(show, i) in shown" :key="i" class="photo" :style="{ backgroundImage: `url(/ui/convoy/weather/${i}.jpg)`, opacity: show }" />
      <i class="flash" />
      <i class="drops far" /><i class="drops" />
      <div class="says"><b>{{ now.auto ? `Changing by itself: ${now.name}` : STOPS[near][0] }}</b><span>{{ now.locked ? "The host picks the weather for everyone." : STOPS[near][1] }}</span></div>
    </div>
    <BngSlider :model-value="level" :min="0" :max="4" :step="0.02" :debounce="0" emit-while-dragging :disabled="now.locked" @valueChanged="pick" />
    <div class="stops">
      <button v-for="([t], i) in STOPS" :key="t" :class="{ on: i === near }" :disabled="now.locked" @click="pick(i)">{{ i === 4 ? "Storm" : t }}</button>
    </div>
    <BngSwitch v-if="!now.locked" :model-value="now.auto" @valueChanged="v => send(v ? '\'auto\'' : level)">Let the weather change by itself</BngSwitch>
  </component>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue"
import { BngGroupPanel, BngSlider, BngSwitch } from "@/common/components/base"

defineProps({ bare: Boolean })
const STOPS = [
  ["Clear", "Blue sky and dry roads."],
  ["Misty", "Low mist and a pale sky. Roads stay almost dry."],
  ["Drizzle", "Grey clouds and light rain. Roads turn damp."],
  ["Rain", "Dark clouds and steady rain. Puddles form and roads get slippery."],
  ["Thunderstorm", "Pouring rain, lightning and flooded streets."],
]
const now = ref(null), level = ref(0)
const near = computed(() => Math.round(level.value))
// A photo of the same street for every stop. Each lies on top of the one before and fades in as the slider comes near.
const x = computed(() => Math.max(0, Math.min(4, level.value)))
const shown = computed(() => STOPS.map((_, i) => Math.max(0, Math.min(1, x.value - i + 1))))
const sky = computed(() => ({ "--rain": Math.max(0, Math.min(1, (x.value - 1.4) / 2.2)).toFixed(3), "--bolt": Math.max(0, x.value - 3).toFixed(3) }))
let held = 0, timer
const send = v => { held = Date.now(); window.bngApi.engineLua(`extensions.convoy.weather(${v})`); setTimeout(read, 150) }
function pick(v) {
  v = Math.max(0, Math.min(4, Number(v) || 0))
  if (Math.abs(v - level.value) < 0.001) return
  level.value = v
  send(v)
}
function read() {
  window.bngApi.engineLua("extensions.convoy and extensions.convoy.weatherNow()", v => {
    if (!v || typeof v !== "object") return
    now.value = v
    if (Date.now() - held > 700) level.value = v.level
  })
}
onMounted(() => { read(); timer = setInterval(read, 1000) })
onUnmounted(() => clearInterval(timer))
</script>

<style scoped lang="scss">
.cv-weather { display: flex; flex-direction: column; gap: 0.5em; }
.scene { position: relative; height: 9.5em; overflow: hidden; border-radius: var(--bng-corners-1); background: #20252c; isolation: isolate;
  &::after { content: ""; position: absolute; inset: 0; z-index: 1; background: linear-gradient(0deg, rgba(0, 0, 0, 0.8), rgba(0, 0, 0, 0.3) 34%, transparent 56%); } }
.photo { position: absolute; inset: 0; background: center 40% / cover no-repeat; }
.flash { position: absolute; inset: 0; background: #dce6ff; mix-blend-mode: soft-light; opacity: 0; animation: cv-bolt 6s linear infinite; }
/* Two sheets of rain, moved as a whole so the game does not have to redraw them. */
.drops { position: absolute; inset: -10em 0 0 -4em; opacity: calc(var(--rain) * 0.75); background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='96' height='160'%3E%3Cg stroke='%23e6edf5' stroke-linecap='round' stroke-opacity='.6'%3E%3Cpath d='M12 8l-3 22M50 44l-3 24M84 20l-3 20M30 92l-3 24M70 110l-3 22M91 128l-3 20M14 132l-2 18'/%3E%3C/g%3E%3C/svg%3E"); animation: cv-fall 0.42s linear infinite; }
.drops.far { opacity: calc(var(--rain) * 0.5); background-size: 58px 97px; animation: cv-fall-far 0.5s linear infinite; }
@keyframes cv-fall { from { transform: translate3d(0, 0, 0); } to { transform: translate3d(0, 160px, 0); } }
@keyframes cv-fall-far { from { transform: translate3d(0, 0, 0); } to { transform: translate3d(0, 97px, 0); } }
@keyframes cv-bolt { 0%, 90%, 92.5%, 97%, 100% { opacity: 0; } 91%, 93.5% { opacity: var(--bolt); } }
@media (prefers-reduced-motion: reduce) { .drops, .flash { animation: none; } }
.says { position: absolute; left: 0.8em; right: 0.8em; bottom: 0.6em; z-index: 2; display: flex; flex-direction: column; gap: 0.1em;
  b { font: italic 800 1.35em/1.15 Overpass, var(--fnt-defs); }
  span { opacity: 0.85; font-size: 0.9em; } }
/* Each name sits right under its place on the slider. */
.stops { display: grid; grid-template-columns: 1fr 2fr 2fr 2fr 1fr;
  button { min-width: 0; padding: 0.3em 0; white-space: nowrap; border: 0; background: none; color: inherit; font: inherit; font-size: 0.85em; opacity: 0.6; cursor: pointer; text-align: center; }
  button:first-child { text-align: left; } button:last-child { text-align: right; }
  button.on { opacity: 1; color: var(--bng-orange); font-weight: 700; }
  button:disabled { cursor: default; } }
</style>
