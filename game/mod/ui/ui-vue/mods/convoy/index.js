// Convoy as part of BeamNG's own interface: an Online screen in the main menu and an Online tab in the Esc menu.
import { useBridge } from "@/bridge"
import { h, render } from "vue"
import Online from "./Online.vue"
import Weather from "./Weather.vue"

const { lua } = useBridge()
const SOURCE = "convoy.online", HERE = "/ui/ui-vue/mods/convoy/"
const PAGES = [["lobby", "Lobby", "peopleOutline"], ["chase", "Chase", "carsChange"], ["maps", "Maps", "terrain"], ["options", "Lobby options", "gearTuningOutline"], ["settings", "Settings", "adjust"]]
const look = { infoBar: { visible: true, showSysInfo: true }, uiApps: { shown: false }, topBar: { visible: false } }
const routes = [{ path: "/online", name: "menu.online", component: Online, meta: { ...look, luaRoute: { title: "Online", backTarget: "menu" } } }]

// The weather slider sits in the game's own Environment tab, at the top.
let watcher, box
function place() {
  const panel = document.querySelector(".environment-controls-panel")
  if (box && box.parentNode !== panel) { render(null, box); box.remove(); box = null }
  if (box && panel.firstChild !== box) panel.prepend(box)
  if (!panel || box) return
  const app = [...document.querySelectorAll("*")].find(e => e.__vue_app__)?.__vue_app__
  if (!app) return
  box = document.createElement("div")
  const node = h(Weather)
  node.appContext = app._context
  render(node, box)
  panel.prepend(box)
}

export async function onLoad() {
  watcher = new MutationObserver(place)
  watcher.observe(document.body, { childList: true, subtree: true })
  window.bngRoutes.add([{ path: SOURCE, routes }])
  const r = await lua.extensions.ui_router_routeManager.registerModRoutes(SOURCE, routes.map(({ name, path, meta }) => ({ name, path, meta })))
  if (!r?.success) { window.bngRoutes.remove([SOURCE]); throw new Error("Convoy could not add its Online screen") }
  const pause = lua.extensions.ui_pause_actions
  await pause.registerModTab({ id: "convoy", label: "Online", icon: "peopleOutline", card2ComponentName: HERE + "Side.vue" })
  for (const [page, label, icon] of PAGES) await pause.registerModButton({ id: "convoy-" + page, tabId: "convoy", label, icon, componentName: HERE + "Page.vue", props: { page } })
  window.convoyNative = true   // from here on the Online tile and F9 open these pages
}
export async function onUnload() {
  window.convoyNative = false
  watcher?.disconnect()
  if (box) { render(null, box); box.remove(); box = null }
  window.bngRoutes.remove([SOURCE])
  await lua.extensions.ui_router_routeManager.unregisterModRoutes(SOURCE, { fallbackRoute: "menu" })
  await lua.extensions.ui_pause_actions.unregisterModTab("convoy")
}
