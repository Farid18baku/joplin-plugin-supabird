// SupaBird for Joplin: send the current note, or the selected text, to SupaBird as a draft (the default),
// to the next free posting slot or for a chosen time. The only server contacted is api.supabird.io.
import joplin from 'api';
import { MenuItemLocation, SettingItemType, ToolbarButtonLocation, ToastType } from 'api/types';
import { API_BASE } from './base';
import { postFromNote, noteText } from './note';
// @ts-ignore plain JavaScript, shared with the panel
import { createApi, friendlyError } from '../webview/composer/api.js';

const SECTION = 'supabird';
const MAX_PICTURE_BYTES = 15 * 1024 * 1024;

interface Prefill {
	text: string;
	mediaUrls: string[];
	files: { name: string; type: string; data: string }[];
	source: { title: string; url: string };
}

let panel = '';
// What the panel should open with, taken by the panel when it (re)loads the composer.
let pending: { prefill: Prefill | null } | null = null;
// The key already known to work or already checked. A change in Settings to another one is checked and reported.
let knownKey = '';

const toast = (message: string, type: ToastType = ToastType.Info) =>
	joplin.views.dialogs.showToast({ message, type, duration: 6000, timestamp: Date.now() });

// The key is a secure setting. Everything else the composer keeps (unsent draft, networks, account) is one hidden setting.
async function readState(): Promise<Record<string, unknown>> {
	try {
		return JSON.parse((await joplin.settings.value('state')) || '{}');
	} catch {
		return {};
	}
}

let writes: Promise<unknown> = Promise.resolve();
function store(key: string, value: unknown) {
	writes = writes.then(async () => {
		if (key === 'apiKey') {
			knownKey = value ? String(value) : ''; // the panel checked it before saving it
			await joplin.settings.setValue('apiKey', knownKey);
			return;
		}
		const state = await readState();
		if (value === undefined) delete state[key];
		else state[key] = value;
		await joplin.settings.setValue('state', JSON.stringify(state));
	}).catch((e) => console.error('SupaBird: could not save a setting', e));
	return writes;
}

async function checkConnection() {
	const key = ((await joplin.settings.value('apiKey')) || '').trim();
	if (!key) {
		await toast('SupaBird: add your API key first, in Settings → SupaBird.', ToastType.Error);
		return;
	}
	try {
		const me = await (createApi as any)({ getKey: async () => key, baseUrl: API_BASE }).me();
		const who = me?.x_username ? `@${me.x_username}` : me?.name;
		await toast(who ? `SupaBird: connected as ${who}.` : 'SupaBird: connected.', ToastType.Success);
	} catch (e) {
		await toast(`SupaBird: ${friendlyError(e)}`, ToastType.Error);
	}
}

async function pictureFile(id: string): Promise<Prefill['files'][number] | null> {
	try {
		const info = await joplin.data.get(['resources', id], { fields: ['id', 'title', 'mime', 'file_extension'] });
		if (!/^image\/(png|jpeg|gif|webp)$/.test(info.mime)) return null;
		const fs = joplin.require('fs-extra');
		const path = await joplin.data.resourcePath(id);
		if ((await fs.stat(path)).size > MAX_PICTURE_BYTES) return null;
		const ext = info.mime.split('/')[1].replace('jpeg', 'jpg');
		const name = info.title && /\.[a-z0-9]{3,4}$/i.test(info.title) ? info.title : `${info.title || 'picture'}.${ext}`;
		return { name, type: info.mime, data: (await fs.readFile(path)).toString('base64') };
	} catch (e) {
		console.warn('SupaBird: a picture in the note could not be read', e);
		return null;
	}
}

async function selectedText(): Promise<string> {
	try {
		return ((await joplin.commands.execute('selectedText')) || '') as string;
	} catch {
		return ''; // no editor on screen (viewer only)
	}
}

// noteId is given by the note list's menu; without it: the selected text, else the open note.
async function prefillFrom(noteId?: string): Promise<Prefill | null> {
	const note = noteId
		? await joplin.data.get(['notes', noteId], { fields: ['id', 'title', 'body', 'encryption_applied'] })
		: await joplin.workspace.selectedNote();
	if (!note) {
		await toast('SupaBird: open a note first.');
		return null;
	}
	const title = (note.title || '').trim();
	const source = { title: title || 'Untitled note', url: '' };
	if (!noteId) {
		const selection = noteText(await selectedText());
		if (selection) return { text: selection, mediaUrls: [], files: [], source: { title: source.title, url: 'Selected text' } };
	}
	const full = typeof note.body === 'string' ? note : await joplin.data.get(['notes', note.id], { fields: ['body'] });
	const post = postFromNote(title, full.body || '');
	const files = (await Promise.all(post.pictures.resources.map(pictureFile))).filter((f): f is Prefill['files'][number] => !!f);
	const left = post.pictures.resources.length - files.length;
	if (left) await toast(`SupaBird: ${left === 1 ? 'one picture was' : `${left} pictures were`} left out (only PNG, JPEG, GIF and WebP up to 15 MB).`);
	return { text: post.text, mediaUrls: post.pictures.urls, files, source };
}

async function openPanel(prefill: Prefill | null) {
	pending = { prefill };
	await joplin.views.panels.show(panel);
	// A panel that is already loaded is told to take it; a new one asks for it when it loads.
	joplin.views.panels.postMessage(panel, { type: 'load' });
}

async function onPanelMessage(message: { type: string; key?: string; value?: unknown; url?: string }) {
	switch (message?.type) {
	case 'config':
		return { baseUrl: API_BASE };
	case 'take': {
		const taken = pending;
		pending = null;
		return taken;
	}
	case 'get':
		if (message.key === 'apiKey') return (await joplin.settings.value('apiKey')) || null;
		await writes;
		return (await readState())[message.key] ?? null;
	case 'set':
		await store(message.key, message.value);
		return null;
	case 'remove':
		await store(message.key, undefined);
		return null;
	case 'openUrl':
		if (/^https:\/\//i.test(message.url || '')) await joplin.commands.execute('openItem', message.url);
		return null;
	case 'hide':
		await joplin.views.panels.hide(panel);
		return null;
	default:
		return null;
	}
}

joplin.plugins.register({
	onStart: async function() {
		await joplin.settings.registerSection(SECTION, {
			label: 'SupaBird',
			iconName: 'fas fa-feather-alt',
			description: 'Make a key in SupaBird (x.supabird.io): Profile → API & Apps → New key. Apply it and go back to your notes: a message says whether it works. Tools → SupaBird: Check connection checks again. The plugin sends only what you choose to send, and only to api.supabird.io. Privacy policy: https://supabird.io/privacy',
		});
		await joplin.settings.registerSettings({
			apiKey: {
				section: SECTION, public: true, secure: true, type: SettingItemType.String, value: '',
				label: 'API key',
				description: 'Starts with sb_live_. Kept in your system keychain where Joplin has one.',
			},
			state: { section: SECTION, public: false, type: SettingItemType.String, value: '', label: 'SupaBird plugin state' },
		});
		knownKey = (await joplin.settings.value('apiKey')) || '';
		await joplin.settings.onChange(async ({ keys }) => {
			if (!keys.includes('apiKey')) return;
			const key = (await joplin.settings.value('apiKey')) || '';
			if (key === knownKey) return;
			knownKey = key;
			if (key) await checkConnection();
		});

		panel = await joplin.views.panels.create('supabirdPanel');
		await joplin.views.panels.setHtml(panel, '<div id="sb-host"></div>');
		await joplin.views.panels.onMessage(panel, onPanelMessage);
		await joplin.views.panels.addScript(panel, './webview/panel.css');
		await joplin.views.panels.addScript(panel, './webview/panel.js');
		await joplin.views.panels.hide(panel);

		await joplin.commands.register({
			name: 'supabirdSend',
			label: 'Send to SupaBird',
			iconName: 'fas fa-feather-alt',
			execute: async (noteIds?: string[]) => {
				const prefill = await prefillFrom(Array.isArray(noteIds) ? noteIds[0] : undefined);
				if (prefill) await openPanel(prefill);
			},
		});
		await joplin.commands.register({
			name: 'supabirdSendNote',
			label: 'Send note to SupaBird',
			execute: async (noteIds?: string[]) => {
				const id = Array.isArray(noteIds) && noteIds[0] ? noteIds[0] : (await joplin.workspace.selectedNote())?.id;
				const prefill = id ? await prefillFrom(id) : null;
				if (prefill) await openPanel(prefill);
			},
		});
		await joplin.commands.register({
			name: 'supabirdCheckConnection',
			label: 'SupaBird: Check connection',
			execute: checkConnection,
		});

		await joplin.views.toolbarButtons.create('supabirdToolbar', 'supabirdSend', ToolbarButtonLocation.NoteToolbar);
		await joplin.views.menuItems.create('supabirdMenuSend', 'supabirdSend', MenuItemLocation.Tools);
		await joplin.views.menuItems.create('supabirdMenuCheck', 'supabirdCheckConnection', MenuItemLocation.Tools);
		await joplin.views.menuItems.create('supabirdEditorMenu', 'supabirdSend', MenuItemLocation.EditorContextMenu);
		await joplin.views.menuItems.create('supabirdNoteListMenu', 'supabirdSendNote', MenuItemLocation.NoteListContextMenu);
	},
});
