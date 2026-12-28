<template>
  <BngRow @activate="box?.focus()">
    <template #label><Words :label="label" :note="note" /></template>
    <TextBox ref="box" class="field" :value="value" :max="max" :label="label" @save="v => v !== value && $emit('save', v)" />
  </BngRow>
</template>
<script setup>
import { ref } from "vue"
import { BngRow } from "@/common/components/base"
import TextBox from "./TextBox.vue"
import Words from "./Words.vue"
defineProps({ label: String, note: String, value: String, max: Number })
defineEmits(["save"])
const box = ref(null)
</script>
<style lang="scss" scoped>.field { width: 16rem; }</style>
