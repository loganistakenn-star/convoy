// What the Convoy app says, shared by every page. Names and messages come from other players: only ever show them as text.
import { reactive, computed, onMounted, onUnmounted } from "vue"
import { openConfirmation, openPrompt, confirmCancelButtons } from "@/services/popup"
import { showToast } from "@/services/toast"

export const store = reactive({ S: null, linked: false, code: "", line: "", skip: {}, people: {}, who: null })
export const COLORS = ["#ff6600", "#5ab4ff", "#ff7d6b", "#69d58c", "#c79bff", "#f7c843", "#55d6d0", "#ff8fc7"]
const bridge = () => window.convoyBridge
let users = 0, stop = null

export function useConvoy() {
  onMounted(() => {
    if (users++ === 0) stop = bridge()?.listen(s => { store.S = s }, up => { store.linked = up; if (!up) store.S = null })
    if (users === 1) bridge()?.people?.(d => { store.people = d || {} })
  })
  onUnmounted(() => { if (--users === 0) { stop?.(); stop = null; bridge()?.people?.(null) } })
}
export const S = computed(() => store.S)
export const inside = computed(() => !!(S.value?.hosting || S.value?.joining))
export const map = computed(() => mapAt(S.value?.joining ? S.value.joining.info?.map : S.value?.prefs.map))
export const mapAt = p => S.value?.maps.find(m => m.path.toLowerCase() === String(p).toLowerCase())
export const mapNamed = t => S.value?.maps.find(m => m.title === t)
export function pic(m, big) {
  const f = String(m?.thumb || "").replace(/^.*[\\/]/, "").replace("-small", big ? "" : "-small")
  return f ? { backgroundImage: `url("/ui/convoy/maps/${encodeURIComponent(f)}")` } : {}
}
export const many = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`
export const size = n => (n > 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.max(1, Math.round(n / 1e6)) + " MB")

export const toast = (msg, type = "info") => showToast({ type, title: "Online", msg })
export async function call(name, arg) {
  const r = await bridge().call(name, arg)
  if (r.error) { toast(plain(r.error), "error"); return undefined }
  return r.value ?? true
}
export const set = p => call("set", p)
export const driving = computed(() => !!S.value?.play.ready)

// The game's own dialogs read their text as HTML.
const plain = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
export const sure = (title, text, yes, destructive) => openConfirmation(title, plain(text), confirmCancelButtons({ confirmLabel: yes, destructive }))
async function named() {
  if (S.value.prefs.playerName) return true
  const name = await openPrompt("This name is shown above your car.", "What should friends call you?", { maxLength: 24, validate: t => !!String(t || "").trim(), disableWhenInvalid: true })
  return !!name && String(name).trim() !== "" && !!(await set({ playerName: String(name).trim() }))
}
// The buttons at the left are the game's; this presses one of them.
export const go = label => document.querySelector(`.pause-rail-button[aria-label="${label}"]`)?.click()
export async function open() { if (await named()) call("openLobby") }
export async function join(code) { if (await named()) { store.code = ""; call("join", code) } }
export async function leave() {
  const h = S.value.hosting, others = h ? h.players.length - 1 : 0
  if (others && !(await sure("Close the lobby?", `${many(others, "friend")} will be disconnected.`, "Close lobby", true))) return
  call(h ? "closeLobby" : "leave")
}
export async function pickMap(m) {
  if (m.path === S.value.prefs.map) return go("Lobby")
  await set({ map: m.path })
  if (S.value.hosting) call("changeMap")
  go("Lobby")
}
export const copyInvite = async () => { if (await call("copyInvite")) toast("Invite link copied. Paste it to your friends.", "success") }
// These happen on the road, so the menu gets out of the way.
export const watch = pid => bridge().watch(pid)
export const goTo = pid => bridge().goTo(pid)
export const act = (what, pid) => bridge().act(what, pid)
export const quick = (what, value) => bridge().quick(what, value)
