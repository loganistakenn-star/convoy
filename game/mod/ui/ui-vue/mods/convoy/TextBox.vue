<template>
  <input ref="el" v-bng-text-input class="box" type="text" bng-nav-item spellcheck="false" autocomplete="off" :value="value" :maxlength="max" :placeholder="hint" :aria-label="label"
    @input="$emit('typed', $event)" @change="$emit('save', $event.target.value.trim())" @keydown.stop="key" />
</template>
<script setup>
import { ref } from "vue"
import { vBngTextInput } from "@/common/directives"
defineProps({ value: String, max: Number, hint: String, label: String })
const emit = defineEmits(["typed", "save", "enter"])
const el = ref(null)
const key = e => { if (e.key === "Enter") { emit("enter"); if (!el.value.dataset.stay) el.value.blur() } else if (e.key === "Escape") el.value.blur() }
defineExpose({ focus: () => el.value?.focus() })
</script>
<style lang="scss" scoped>
.box { box-sizing: border-box; width: 100%; height: 2.4rem; padding: 0 0.75rem; border: 0; border-bottom: 0.125rem solid rgba(var(--bng-off-white-rgb), 0.3); border-radius: var(--bng-corners-1) var(--bng-corners-1) 0 0; background: rgba(var(--bng-off-black-rgb), 0.45); color: var(--bng-off-white); font: inherit; outline: 0; user-select: text; transition: border-color 0.12s;
  &::placeholder { color: rgba(var(--bng-off-white-rgb), 0.45); }
  &:hover { border-color: rgba(var(--bng-off-white-rgb), 0.6); }
  &:focus { border-color: var(--bng-orange-500); } }
</style>
