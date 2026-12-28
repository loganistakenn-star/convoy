<template>
  <LayoutMenu class="convoy-online" nav-scope="convoy-online" heading="Online" main-card-autofocus show-card1 show-card2 show-buttons-left :request-back="leaveScreen" :request-menu="leaveScreen">
    <template #buttons-left>
      <div v-bng-blur v-bng-scoped-nav="{ scopeId: 'convoy-rail', type: SCOPE_TYPES.CONTAINER }"><PauseRail :groups="rail" :selected-action-id="page" /></div>
    </template>
    <template #card1><Page :page="page" /></template>
    <template #card2><Side /></template>
  </LayoutMenu>
</template>

<script setup>
import { ref, computed } from "vue"
import { LayoutMenu } from "@/common/layouts"
import { vBngBlur, vBngScopedNav } from "@/common/directives"
import { SCOPE_TYPES } from "@/services/scopedNav/types"
import { lua } from "@/bridge"
import PauseRail from "@/modules/pause/components/PauseRail.vue"
import Page from "./Page.vue"
import Side from "./Side.vue"

const page = ref("lobby")
const to = (id, label, icon) => ({ id, label, icon, onSelect: () => { page.value = id } })
const leaveScreen = () => (page.value === "lobby" ? lua.extensions.ui_router.navigate("menu") : (page.value = "lobby"))
const rail = computed(() => [
  { id: "a", actions: [to("lobby", "Lobby", "peopleOutline"), to("maps", "Maps", "terrain"), to("options", "Lobby options", "gearTuningOutline"), to("settings", "Settings", "adjust")] },
  { id: "b", actions: [{ id: "back", label: "Main menu", icon: "arrowLargeLeft", onSelect: () => lua.extensions.ui_router.navigate("menu") }] },
])
</script>

<style lang="scss" scoped>
.convoy-online {
  :deep(.menu-content) { flex: 1 1 auto; }
  :deep(.menu-content-card) { --bng-bg-border-radius: var(--bng-corners-2); --bng-card-content-bg: var(--bng-cool-gray-900); --bng-card-content-bg-opacity: 0.9; }
  :deep(.menu-content-card > .card-cnt) { flex: 1 1 auto; min-height: 100%; }
}
</style>
