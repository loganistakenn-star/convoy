<template>
  <div class="cv">
    <div v-if="!S" class="empty">
      <BngIcon class="huge" :type="icons.peopleOutline" />
      <h2>{{ store.linked ? "Connecting" : "Convoy is not running" }}</h2>
      <p v-if="!store.linked">Start the Convoy app and this page connects by itself. Turn on Always ready in its settings and you never have to think about it again.</p>
    </div>
    <Transition v-else name="cv-page" mode="out-in">
      <Lobby v-if="page === 'lobby' && inside" key="lobby" />
      <Play v-else-if="page === 'lobby'" key="play" />
      <Chase v-else-if="page === 'chase'" key="chase" />
      <Maps v-else-if="page === 'maps'" key="maps" />
      <Options v-else-if="page === 'options'" key="options" />
      <Settings v-else key="settings" />
    </Transition>
  </div>
</template>

<script setup>
import { BngIcon, icons } from "@/common/components/base"
import { store, S, inside, useConvoy } from "./store.js"
import Play from "./Play.vue"
import Lobby from "./Lobby.vue"
import Chase from "./Chase.vue"
import Maps from "./Maps.vue"
import Options from "./Options.vue"
import Settings from "./Settings.vue"

defineProps({ page: { type: String, default: "lobby" } })
useConvoy()
</script>

<style lang="scss" scoped>
.cv { display: flex; flex-direction: column; min-height: 100%; }
.empty { flex: 1; display: grid; place-content: center; justify-items: center; gap: 0.5rem; padding: 4rem 2rem; text-align: center;
  h2 { margin: 0; font: italic 800 1.75rem/1.2 Overpass, var(--fnt-defs); }
  p { margin: 0; max-width: 30rem; color: rgba(var(--bng-off-white-rgb), 0.7); }
  .huge { font-size: 5rem; color: var(--bng-orange-500); } }
.cv-page-enter-active { transition: opacity 0.2s ease-out, transform 0.2s ease-out; }
.cv-page-leave-active { transition: opacity 0.08s; }
.cv-page-enter-from { opacity: 0; transform: translateX(1.5rem); }
.cv-page-leave-to { opacity: 0; }
</style>

<style lang="scss">
/* The game's cards are made for short lists; a map and a list of players need more room. */
.menu-content-card.menu-content-card-1:has(.cv) { flex: 1 1 auto !important; width: auto !important; min-width: 0; max-width: 64rem; }
.menu-content-card.menu-content-card-2:has(.cv-side) { width: clamp(20rem, 26vw, 27rem) !important; }
</style>
