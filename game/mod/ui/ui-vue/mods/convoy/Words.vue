<template><div class="words"><span>{{ label }}</span><small v-if="note">{{ note }}</small></div></template>
<script setup>
defineProps({ label: String, note: String })
</script>
<style lang="scss" scoped>
.words { display: flex; flex-direction: column; line-height: 1.3; small { font-size: 0.8em; color: rgba(var(--bng-off-white-rgb), 0.6); } }
</style>
