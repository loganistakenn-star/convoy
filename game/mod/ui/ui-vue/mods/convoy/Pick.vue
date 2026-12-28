<template>
  <BngRow no-unused-navigation>
    <template #label><Words :label="label" :note="note" /></template>
    <BngSelect class="pick" :model-value="value" :options="list" :config="{ value: o => o[0], label: o => o[1] }" @value-changed="v => v !== value && $emit('pick', v)" />
  </BngRow>
</template>
<script setup>
import { BngRow, BngSelect } from "@/common/components/base"
import Words from "./Words.vue"
defineProps({ label: String, note: String, value: [String, Number, Boolean], list: Array })
defineEmits(["pick"])
</script>
<style lang="scss" scoped>.pick { width: 16rem; }</style>
