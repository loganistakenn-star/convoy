<template>
  <Button class="room" :class="{ live }" :disabled="!live" v-bng-sound-class="'bng_click_hover_generic'" @click="$emit('pick')">
    <span class="shot" :style="live ? pic(map) : {}"><BngIcon v-if="!live" :type="icons.personSolid" /></span>
    <span class="text"><b>{{ name }}</b><small><i v-if="live" />{{ note }}</small></span>
    <span v-if="live" class="go">Join</span>
  </Button>
</template>
<script setup>
import { BngIcon, icons } from "@/common/components/base"
import { Button } from "@/common/components/utility"
import { vBngSoundClass } from "@/common/directives"
import { pic } from "./store.js"
defineProps({ map: Object, name: String, note: String, live: Boolean })
defineEmits(["pick"])
</script>
<style lang="scss" scoped>
.room { --bng-button-margin: 0; --bng-button-padding: 0; display: flex; align-items: stretch; width: 100%; max-width: none; min-height: 3.75rem; overflow: hidden; border-radius: var(--bng-corners-1); background: rgba(var(--bng-cool-gray-700-rgb), 0.5); color: var(--bng-off-white); text-align: left; }
.shot { flex: 0 0 5rem; display: grid; place-items: center; background-size: cover; background-position: center; font-size: 1.6rem; opacity: 0.85; }
.text { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; padding: 0 0.7rem; line-height: 1.3; b, small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } small { color: rgba(var(--bng-off-white-rgb), 0.65); } i { display: inline-block; width: 0.5rem; height: 0.5rem; margin-right: 0.4rem; border-radius: 50%; background: var(--bng-add-green-400); animation: beat 1.6s infinite; } }
.go { display: grid; place-items: center; padding: 0 1rem; background: rgba(var(--bng-orange-500-rgb), 0.25); font-weight: 700; transition: background 0.12s; }
.live:hover .go, .live.focus-visible .go { background: var(--bng-orange-500); }
.room:not(.live) { opacity: 0.6; }
@keyframes beat { 50% { opacity: 0.35; } }
</style>
