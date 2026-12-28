<template>
  <BngRow :disabled="disabled">
    <template #label><Words :label="label" :note="note" /></template>
    <BngSwitch :model-value="!!value" :disabled="disabled" @update:model-value="v => $emit('pick', v)" />
  </BngRow>
</template>
<script setup>
import { BngRow, BngSwitch } from "@/common/components/base"
import Words from "./Words.vue"
defineProps({ label: String, note: String, value: Boolean, disabled: Boolean })
defineEmits(["pick"])
</script>
