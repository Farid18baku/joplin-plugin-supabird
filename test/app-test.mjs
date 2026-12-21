// Runs the built plugin inside the real Joplin desktop app, on a throwaway profile, against the local mock.
//   npm i --no-save --prefix test playwright-core   (not beside the plugin: its types break the plugin build)
//   JOPLIN_APP=/path/to/Joplin.app RUN_DIR=/tmp/joplin-test node test/app-test.mjs   (macOS; RUN_DIR must not exist)
// Never point it at a profile you use. It talks only to 127.0.0.1.
import { chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { start, reset, KEYS } from './mock-server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { JOPLIN_APP, RUN_DIR, KEEP_OPEN } = process.env;
assert.ok(JOPLIN_APP && RUN_DIR && !existsSync(RUN_DIR), 'Set JOPLIN_APP and a RUN_DIR that does not exist yet.');
const CDP = 9477;
const SHOTS = join(ROOT, 'test-screens', process.env.THEME === '2' ? 'dark' : '');
mkdirSync(SHOTS, { recursive: true });

// A copy of the plugin that talks to the mock.
const build = join(RUN_DIR, 'build');
const profile = join(RUN_DIR, 'profile');
mkdirSync(build, { recursive: true });
mkdirSync(join(profile, 'plugins'), { recursive: true });
for (const f of ['api', 'src', 'webview', 'webpack.config.js', 'tsconfig.json', 'plugin.config.json', 'package.json', 'build-webview.mjs']) cpSync(join(ROOT, f), join(build, f), { recursive: true });
symlinkSync(join(ROOT, 'node_modules'), join(build, 'node_modules'));
const server = await start(0);
const MOCK = `http://127.0.0.1:${server.address().port}`;
writeFileSync(join(build, 'src/base.ts'), `export const API_BASE = '${MOCK}';\n`);
execFileSync('npm', ['run', 'dist'], { cwd: build, stdio: 'ignore' });
cpSync(join(build, 'publish/io.supabird.joplin.jpl'), join(profile, 'plugins/io.supabird.joplin.jpl'));
writeFileSync(join(profile, 'settings.json'), JSON.stringify({ locale: 'en_US', theme: Number(process.env.THEME || 1), autoUpdateEnabled: false, themeAutoDetect: false, 'sync.target': 0, 'clipperServer.autoStart': true, 'api.token': 'testtoken', showTrayIcon: false }));
reset({ now: Date.now() });
const writes = async () => (await fetch(`${MOCK}/__log`)).json();
const control = (over) => fetch(`${MOCK}/__reset`, { method: 'POST', body: JSON.stringify({ now: Date.now(), ...over }) });

spawn('open', ['-g', '-n', JOPLIN_APP, '--args', '--profile', profile, `--user-data-dir=${join(RUN_DIR, 'udd')}`, `--remote-debugging-port=${CDP}`]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 20000) => {
	const end = Date.now() + ms;
	for (;;) {
		try { const v = await fn(); if (v) return v; } catch (e) { if (Date.now() > end) throw e; }
		if (Date.now() > end) throw new Error(`Timed out: ${what}`);
		await sleep(250);
	}
};

let browser;
let failed = 0;
const step = async (name, fn) => {
	try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message.split('\n').slice(0, 4).join('\n     ')}`); }
};
try {
	browser = await until('Joplin started', () => chromium.connectOverCDP(`http://127.0.0.1:${CDP}`), 60000);
	const page = await until('main window', () => browser.contexts()[0].pages().find((p) => p.url().includes('app.asar/index.html')));
	const errors = [];
	page.on('pageerror', (e) => { if (e.stack?.includes('io.supabird')) errors.push(e.message); }); // Joplin's own are not ours
	const data = async (path, init) => {
		const r = await fetch(`http://127.0.0.1:41184/${path}${path.includes('?') ? '&' : '?'}token=testtoken`, init);
		const t = await r.text();
		if (!r.ok) throw new Error(t);
		return t ? JSON.parse(t) : null;
	};
	await until('clipper server', () => data('folders'), 60000);
	await until('plugin started', () => readFileSync(join(profile, 'log.txt'), 'utf8').includes('Finished running onStart handler: io.supabird.joplin'), 60000);

	// Notes to work with. The welcome notebook goes, so screenshots show only these.
	for (const f of (await data('folders')).items) await data(`folders/${f.id}?permanent=1`, { method: 'DELETE' });
	const folder = await data('folders', { method: 'POST', body: JSON.stringify({ title: 'Writing' }) });
	const form = new FormData();
	form.append('data', new Blob([readFileSync(join(ROOT, 'test/sample.png'))], { type: 'image/png' }), 'first-screen.png');
	form.append('props', JSON.stringify({ title: 'first-screen.png' }));
	const picture = await data('resources', { method: 'POST', body: form });
	const note = (title, body) => data('notes', { method: 'POST', body: JSON.stringify({ parent_id: folder.id, title, body }) });
	await note('Ideas for next week', '- Behind the scenes of our onboarding\n- What we learned from 30 user calls');
	await note('Three hooks that work', 'Start with the **result**, then show how you got there.\n\n1. A number you did not expect\n2. A mistake you made');
	await note('Launch week notes', `# Launch week notes\n\nWe shipped the new onboarding today. **Three steps** instead of nine.\n\n- One screen to connect your account\n- A sample note to start from\n- No setup emails\n\n![The new first screen](:/${picture.id})`);
	const TEXT = 'We shipped the new onboarding today. Three steps instead of nine.\n\n• One screen to connect your account\n• A sample note to start from\n• No setup emails';

	await page.getByText('Writing', { exact: true }).first().click();
	await page.getByText('Launch week notes', { exact: true }).first().click();
	const banner = page.getByText('[ Keep it enabled ]');
	if (await banner.isVisible().catch(() => false)) await banner.click();
	await sleep(1500);

	const panelShown = () => page.evaluate(() => { const f = document.getElementById('plugin-view-io.supabird.joplin-supabirdPanel'); return !!f && f.getBoundingClientRect().width > 0; });
	const open = async () => {
		await page.locator('[title="Send to SupaBird"]').click();
		await until('panel shown', panelShown);
		await sleep(1200);
	};
	const frame = () => until('panel frame', async () => {
		for (const f of page.frames()) if (await f.evaluate(() => !!document.getElementById('sb-host')).catch(() => false)) return f;
		return null;
	});
	let ui;
	const text = () => ui.locator('.sb-txt').first().inputValue();
	const see = (t) => ui.getByText(t).first().waitFor({ timeout: 15000 });
	const button = (name) => ui.getByRole('button', { name, exact: true });
	// Every screenshot first checks that nothing sticks out of the panel.
	const overflow = () => ui.evaluate(() => [...document.querySelectorAll('#sb-host *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 0.5 || r.left < -0.5); }).map((e) => `${e.tagName}.${e.getAttribute('class')}`).slice(0, 5));
	const shot = async (name) => {
		if (ui && await panelShown()) assert.deepEqual(await overflow(), [], `${name}: outside the panel`);
		await page.screenshot({ path: join(SHOTS, `${name}.png`) });
	};
	const sent = async (method, path) => (await writes()).filter((w) => w.method === method && w.path === path);
	// Clicks the real application menu item (keyboard shortcuts of native menus don't reach a driven window).
	const menu = (label) => page.evaluate((name) => {
		const find = (items) => { for (const i of items) { if (i.label === name) return i; const sub = i.submenu && find(i.submenu.items); if (sub) return sub; } return null; };
		const item = find(require('@electron/remote').Menu.getApplicationMenu().items);
		if (!item) throw new Error(`No menu item ${name}`);
		item.click();
	}, label);

	await step('the toolbar button opens the panel with the welcome screen', async () => {
		await open();
		ui = await frame();
		await see('Welcome to SupaBird');
		await shot('01-welcome');
	});
	await step('connect: a free account is told to start a trial, a wrong key is refused', async () => {
		await ui.getByText('I already have an account').click();
		const key = ui.getByLabel('API key');
		await key.fill(KEYS.free);
		await button('Connect').click();
		await see('Start your trial to finish');
		await key.fill('sb_live_wrong');
		await button('Connect').click();
		await see("That key doesn't work");
		await key.fill(KEYS.ok);
		await button('Connect').click();
		await see('Post to');
	});
	await step('the note is in the composer: clean text, its picture, no post-now button', async () => {
		await until('text', async () => (await text()) === TEXT, 8000).catch(async () => assert.equal(await text(), TEXT));
		assert.equal(await ui.locator('.sb-thumb').count(), 1);
		assert.equal(await ui.locator('.sb-src .sb-t').innerText(), 'Launch week notes');
		assert.equal(await ui.getByRole('button', { name: /^Post( \d)?$/ }).count(), 0);
		assert.equal(await button('Save to drafts').innerText(), 'Save draft');
		await shot('02-composer-note');
	});
	await step('Save draft (the default): POST /v1/drafts with the picture uploaded, no time', async () => {
		await button('Save to drafts').click();
		await see('Saved to drafts');
		const [d] = await sent('POST', '/v1/drafts');
		assert.equal(d.body.text, TEXT);
		assert.equal(d.body.media_ids.length, 1);
		assert.deepEqual(Object.keys(d.body).filter((k) => ['post_now', 'next_slot', 'scheduled_at'].includes(k)), []);
		await shot('03-saved-draft');
	});
	await step('Schedule sends to the next free slot, Undo takes it back', async () => {
		await control({});
		await open();
		await ui.locator('.sb-sch-main:not([disabled])').click();
		await see('Scheduled');
		const [p] = await sent('POST', '/v1/posts');
		assert.equal(p.body.next_slot, true);
		assert.equal(p.body.post_now, undefined);
		await shot('04-scheduled');
		await button('Undo').click();
		await see('Unscheduled');
		assert.equal((await writes()).filter((w) => w.method === 'DELETE').length, 1);
	});
	await step('a chosen date and time', async () => {
		await control({});
		await open();
		await button('Pick a time').click();
		const day = ui.getByLabel('Day');
		await day.selectOption({ index: 2 });
		await ui.getByLabel('Time, 24-hour').fill('10:30');
		await shot('05-pick-a-time');
		await ui.locator('.sb-pop-c button').click();
		await see('Scheduled');
		const [p] = await sent('POST', '/v1/posts');
		assert.ok(Date.parse(p.body.scheduled_at) > Date.now() + 86400000);
		assert.equal(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(p.body.scheduled_at)), '10:30');
	});
	await step('429: says when to try again and does not send twice', async () => {
		await control({});
		await open();
		await ui.locator('.sb-sch-main:not([disabled])').waitFor();
		await control({ nextRateLimit: 1 });
		await button('Save to drafts').click();
		await see('Too many requests. Try again in 1s.');
		assert.equal((await sent('POST', '/v1/drafts')).length, 0);
	});
	await step('202: the job is polled until the post is scheduled', async () => {
		await control({ postMode: 'job' });
		await open();
		await ui.locator('.sb-sch-main:not([disabled])').click();
		await see('Scheduled');
		assert.equal((await sent('POST', '/v1/posts')).length, 1);
	});
	await step('402 while sending: says a plan is needed', async () => {
		await control({ nextPostError: { status: 402, error: 'plan_required', message: 'plan' } });
		await open();
		await ui.locator('.sb-sch-main:not([disabled])').click();
		await see('SupaBird Pro or trial needed.');
		await button('Start free trial').waitFor();
	});
	await step('several social sets: the set is chosen and sent', async () => {
		await control({ multiSet: true });
		await open();
		await ui.getByLabel('Posting as. Choose social set').waitFor();
		await ui.locator('.sb-sch-main:not([disabled])').click();
		await see('Scheduled');
		const [p] = await sent('POST', '/v1/posts');
		assert.ok(p.body.social_set);
	});
	await step('401: back to the connect screen, then reconnect', async () => {
		await control({ nextPostError: { status: 401, error: 'invalid_api_key', message: 'no' } });
		await open();
		await ui.locator('.sb-sch-main:not([disabled])').click();
		await see('This key no longer works');
		await ui.getByText('I already have an account').click();
		await ui.getByLabel('API key').fill(KEYS.ok);
		await button('Connect').click();
		await see('Post to');
	});
	await step('selected text only', async () => {
		await control({});
		await page.locator('.cm-line', { hasText: 'A sample note to start from' }).click();
		await page.keyboard.press('Meta+ArrowLeft');
		await page.keyboard.press('Meta+Shift+ArrowRight');
		await open();
		await until('selection in composer', async () => (await text()) === '• A sample note to start from', 8000).catch(async () => assert.equal(await text(), '• A sample note to start from'));
		assert.equal(await ui.locator('.sb-thumb').count(), 0);
		await shot('06-selection');
	});
	await step('Tools → Send to SupaBird opens the open note', async () => {
		await control({});
		await page.getByText('Three hooks that work', { exact: true }).first().click();
		await sleep(1000);
		await menu('Send to SupaBird');
		await until('note in composer', async () => (await text()).startsWith('Start with the result'), 8000);
		assert.equal(await ui.locator('.sb-src .sb-t').innerText(), 'Three hooks that work');
	});
	await step('the composer fills the panel: full height, the buttons on screen', async () => {
		assert.ok(await ui.evaluate(() => Math.abs(document.querySelector('.sb-root').getBoundingClientRect().height - innerHeight) < 2));
		for (const b of [button('Save to drafts'), button('Pick a time'), button('Close')]) {
			assert.ok(await b.evaluate((e) => { const r = e.getBoundingClientRect(); return r.right <= innerWidth && r.bottom <= innerHeight && r.width > 0; }));
		}
	});
	await step('the close button hides the panel', async () => {
		await button('Close').click();
		await until('hidden', async () => !(await panelShown()));
	});
	await step('Check connection shows who is connected', async () => {
		await control({});
		await menu('SupaBird: Check connection');
		await page.getByText('SupaBird: connected as Alex Rivera.').waitFor({ timeout: 10000 });
	});
	await step('settings: a secure API key field; a new key is checked and reported on the way back', async () => {
		const openSettings = async () => {
			await sleep(1500); // the menu is rebuilt after leaving a screen
			await until('Preferences menu item', () => menu('Preferences...').then(() => true));
			await page.getByRole('tab', { name: 'SupaBird' }).click();
			const f = page.locator('input[type="password"]:visible').first();
			await f.waitFor();
			return f;
		};
		const applyAndLeave = async (value) => {
			const f = await openSettings();
			await f.fill(value);
			await page.getByRole('button', { name: 'Apply' }).click();
			await sleep(1000);
			await page.getByRole('button', { name: 'Back' }).click();
		};
		await openSettings();
		await shot('07-settings');
		await page.getByRole('button', { name: 'Back' }).click();
		await applyAndLeave('sb_live_wrong');
		await page.getByText('SupaBird: This key no longer works').first().waitFor({ timeout: 10000 });
		await applyAndLeave(KEYS.ok);
		await page.getByText('SupaBird: connected as Alex Rivera.').first().waitFor({ timeout: 10000 });
	});
	await step('the key is not in any profile file as plain text', async () => {
		const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : []));
		const hits = walk(profile).filter((f) => statSync(f).size < 50e6 && readFileSync(f).includes(KEYS.ok));
		assert.deepEqual(hits, []);
	});
	await step('no errors from the plugin', async () => assert.equal(errors.join(' | '), ''));
} catch (e) {
	failed++;
	console.log(`FAIL setup: ${e.stack}`);
} finally {
	console.log(failed ? `${failed} failed` : 'all passed');
	if (!KEEP_OPEN) {
		// Only the app this run started: the one with this throwaway profile.
		const pids = () => { try { return execFileSync('pgrep', ['-f', `Joplin --profile ${profile}`]).toString().split('\n').filter(Boolean).map(Number); } catch { return []; } };
		for (const signal of ['SIGTERM', 'SIGKILL']) {
			for (const pid of pids()) process.kill(pid, signal);
			await sleep(4000);
		}
	}
	await browser?.close().catch(() => {});
	server.close();
	process.exit(failed ? 1 : 0);
}
