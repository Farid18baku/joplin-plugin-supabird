# SupaBird for Joplin

Send the note you are writing, or just the selected text, to [SupaBird](https://supabird.io), your social media growth agent:

- **Save as a draft** (the default),
- **schedule it for your next free posting slot**, or
- **schedule it for a date and time you choose**.

SupaBird posts to X, LinkedIn, Threads, Bluesky, Instagram and TikTok. This plugin never posts right away.

## Install

In Joplin desktop: **Settings → Plugins**, search for **SupaBird**, install and restart Joplin. Needs Joplin 3.7 or newer.

## Connect

1. In SupaBird ([x.supabird.io](https://x.supabird.io)) open **Profile → API & Apps** and make a key. SupaBird is a paid app with a free trial; there is no free plan.
2. In Joplin open the plugin (see below) and paste the key, or put it in **Settings → SupaBird**.

**Tools → SupaBird: Check connection** shows which account the key belongs to.

## Use

Open a note, then pick one:

- the SupaBird button in the note's top bar,
- **Tools → Send to SupaBird**,
- right-click in the editor → **Send to SupaBird**,
- right-click a note in the list → **Send note to SupaBird**.

With text selected, only the selection is sent. A panel opens with the post ready to edit: turn it into a thread, choose networks, then **Save draft** or **Schedule** (the arrow next to Schedule picks a date and time). A scheduled post can be undone right there. You can drag the panel wider.

Markdown is turned into plain post text, and pictures in the note are attached (up to 20; PNG, JPEG, GIF and WebP up to 15 MB each, or `https` picture links). Video can't be uploaded from the plugin yet.

## Privacy

- The only server contacted is `api.supabird.io` (and the upload address it returns for your pictures).
- Only what you choose to send leaves your computer. Nothing is synced or read in the background.
- The API key is a Joplin secure setting: Joplin encrypts it with your system keychain where one is available.
- [SupaBird privacy policy](https://supabird.io/privacy)

## Development

```sh
npm install          # also builds the plugin into publish/
npm run dist         # build again
npm test             # unit tests with a local mock of the API
```

`test/app-test.mjs` runs the built plugin inside the real Joplin desktop app on a throwaway profile against the mock (see the top of the file). The panel reuses SupaBird's composer (`webview/composer`).

## License

MIT. The bundled fonts, Plus Jakarta Sans and Source Serif 4, are under the SIL Open Font License 1.1.
