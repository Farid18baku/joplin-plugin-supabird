// The panel: the shared SupaBird composer. The API key and what the composer keeps live in the plugin's settings,
// reached through messages; requests to api.supabird.io are made from here.
import { createApi, assertAdapter, mountOnboarding, mountComposerFlow, KEYS, APP_URL, ui } from "./composer/index.js";

const { h, icon, feather } = ui;
const send = (message) => webviewApi.postMessage(message);

// Light or dark, from the colour Joplin gives the panel.
function isDark() {
  const probe = document.body.appendChild(h("div", { style: "background: var(--joplin-background-color, #fff)" }));
  const [r, g, b] = (getComputedStyle(probe).backgroundColor.match(/[\d.]+/g) ?? [255, 255, 255]).map(Number);
  probe.remove();
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

const toFile = ({ name, type, data }) => new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type });

let flow = null;
let api;
let adapter;
let root;

async function show(initial, notice) {
  flow?.destroy();
  flow = null;
  root.className = `sb-root ${isDark() ? "t-framer" : "t-sb"}`;
  root.replaceChildren();
  if (!(await adapter.storage.get(KEYS.apiKey))) {
    mountOnboarding(root, {
      api, adapter, notice,
      welcomeText: "Save your notes to SupaBird as drafts, or schedule them for X, LinkedIn and your other networks.",
      onConnected: () => { void show(initial); },
    });
    return;
  }
  const bar = h("div", { class: "sb-bar" },
    feather("sb-logo"), h("span", { class: "sb-wm", text: "supabird" }),
    h("div", { class: "sb-r" },
      h("button", { class: "sb-pill", onclick: () => adapter.openUrl(APP_URL) }, "Dashboard ", icon("external", "sb-ico sb-ico-s")),
      h("button", { class: "sb-ic sb-btnreset", "aria-label": "Close", onclick: () => send({ type: "hide" }) }, icon("x"))));
  const panel = h("div", { class: "sb-panel" });
  root.replaceChildren(bar, panel);
  flow = mountComposerFlow(panel, {
    api, adapter, initial,
    onUnauthorized: async () => {
      await adapter.storage.remove(KEYS.apiKey);
      await adapter.storage.remove(KEYS.account);
      await show(initial, "This key no longer works. Connect again with a new key.");
    },
  });
}

// Opens what the plugin has waiting; on a fresh load with nothing waiting, the composer with the kept draft.
async function take(first) {
  const taken = await send({ type: "take" });
  if (!taken && !first) return;
  const p = taken?.prefill;
  await show(p ? { text: p.text, mediaUrls: p.mediaUrls, files: p.files.map(toFile), source: p.source } : null);
}

async function start() {
  const host = document.getElementById("sb-host");
  if (!host) return void setTimeout(start, 50);
  const { baseUrl } = await send({ type: "config" });
  root = h("div", { class: "sb-root t-sb" });
  host.replaceChildren(root);
  adapter = assertAdapter({
    id: "joplin",
    hostWord: "plugin",
    capabilities: { video: false }, // SupaBird's video storage only allows uploads from x.supabird.io
    storage: {
      get: async (key) => (await send({ type: "get", key })) ?? undefined,
      set: (key, value) => send({ type: "set", key, value }),
      remove: (key) => send({ type: "remove", key }),
    },
    openUrl: (url) => { void send({ type: "openUrl", url }); },
  });
  api = createApi({ getKey: () => adapter.storage.get(KEYS.apiKey), baseUrl });
  let chain = take(true);
  webviewApi.onMessage(() => { chain = chain.then(() => take(false)).catch((e) => console.error(e)); });
}

void start();
