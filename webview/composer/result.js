// Result screens: Scheduled (with Undo) and Saved to drafts.
import { ApiError, APP_URL, friendlyError } from "./api.js";
import { h, icon, whenText } from "./util.js";
import { networkLabel } from "./limits.js";

export function mountResult(root, ctx) {
  const { api, adapter, result } = ctx;
  const wrap = h("div", { class: "sb-ok" });
  root.append(wrap);

  const ids = (() => {
    const p = result.post ?? {};
    const list = (p.posts ?? []).map((x) => x.id).filter(Boolean);
    return list.length ? list : p.id ? [p.id] : [];
  })();

  const dashboardBtn = () => h("button", { class: "sb-ghost", onclick: () => adapter.openUrl(APP_URL) }, "Open in SupaBird ", icon("external", "sb-ico sb-ico-s"));
  const againBtn = (label = "Write another") => h("button", { class: "sb-ghost", onclick: () => { ctx.onAgain(); } }, label);
  const tick = (cls = "") => h("div", { class: `sb-tick ${cls}` }, icon("check", "sb-ico sb-ico-l"));

  // Networks the API skipped (they couldn't take the files or the text): { network: reason }.
  const skipped = new Map();
  for (const s of [...(result.post?.cross_post?.skipped ?? []), ...(result.post?.posts?.[0]?.cross_post?.skipped ?? [])]) {
    if (s?.network && !skipped.has(s.network)) skipped.set(s.network, s.reason || "This network can't take this post.");
  }

  if (result.kind === "draft") {
    // A draft is saved either way; its warnings name the networks that won't take the files once it's scheduled.
    const warns = (result.post?.warnings ?? []).filter((w) => w?.network);
    wrap.append(tick(), h("h3", { text: "Saved to drafts" }), h("p", { text: "Find it in Library, or in Drafts in SupaBird." }),
      warns.length ? h("div", { class: "sb-card sb-res" }, ...warns.map((w) => h("div", {}, networkLabel(w.network), h("em", { class: "wait", text: "Won't post" }), h("small", { class: "sb-reason", text: w.message ?? "" })))) : "",
      h("div", { class: "sb-acts" }, againBtn(), dashboardBtn()));
    return;
  }
  renderScheduled();

  function renderScheduled() {
    const at = result.post?.scheduled_at ?? result.post?.posts?.[0]?.scheduled_at;
    const when = at ? whenText(at, result.tz) : "";
    const n = result.networks.length;
    const status = h("p", { class: "sb-ok-err" });
    const undo = h("button", { class: "sb-ghost", onclick: async () => {
      undo.disabled = true; status.textContent = "";
      try {
        for (const id of ids) await api.unschedule(id);
        wrap.replaceChildren(tick("muted"), h("h3", { text: "Unscheduled" }), h("p", { text: "The post moved to Drafts and will not go out." }),
          h("div", { class: "sb-acts" }, againBtn(), dashboardBtn()));
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return ctx.onUnauthorized?.();
        status.textContent = friendlyError(e);
        undo.disabled = false;
      }
    } }, "Undo");
    wrap.append(
      tick(), h("h3", { text: "Scheduled" }), h("p", { text: `${when}${when ? " · " : ""}${n} network${n === 1 ? "" : "s"}` }),
      h("div", { class: "sb-card sb-res" }, ...result.networks.map((net) => skipped.has(net)
        ? h("div", {}, networkLabel(net), h("em", { class: "bad", text: "Skipped" }), h("small", { class: "sb-reason", text: skipped.get(net) }))
        : h("div", {}, networkLabel(net), h("em", { text: "Scheduled" })))),
      status,
      h("div", { class: "sb-acts" }, undo, againBtn(), dashboardBtn()),
    );
  }
}
