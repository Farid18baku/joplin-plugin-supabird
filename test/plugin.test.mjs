// Unit tests: the note cleaner, the request bodies and the API client against the local mock. npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { noteText, pictures, postFromNote } from '../src/note.ts';
import { createApi, friendlyError } from '../webview/composer/api.js';
import { buildDraftBody, buildPostBody } from '../webview/composer/post-body.js';
import { start, reset, KEYS } from './mock-server.mjs';

const ID = 'a'.repeat(32);

test('headings, emphasis, lists, quotes and links become plain post text', () => {
	const md = '## Launch day\n\nWe **shipped** the *new* page, ~~finally~~ ==today==.\n\n> Keep it small.\n\n- [x] one\n- [ ] two\n* three\n\n[Read it](https://example.com/a_b_c) and [other note](:/' + ID + ')';
	assert.equal(noteText(md), 'Launch day\n\nWe shipped the new page, finally today.\n\nKeep it small.\n\n• one\n• two\n• three\n\nRead it https://example.com/a_b_c and other note');
});

test('code, escapes, addresses and underscores are left as written', () => {
	assert.equal(noteText('Use `a_b * c_d` in snake_case_names \\*not bold\\*'), 'Use a_b * c_d in snake_case_names *not bold*');
	assert.equal(noteText('```js\nconst x = `__y__`;\n# not a heading\n```'), 'const x = `__y__`;\n# not a heading');
	assert.equal(noteText('See https://example.com/__init__.py and <https://supabird.io>.'), 'See https://example.com/__init__.py and https://supabird.io.');
});

test('rich text leftovers: HTML, entities, comments, rules, table rows', () => {
	assert.equal(noteText('One<br>two&nbsp;&amp;&nbsp;three<!-- hidden -->\n\n---\n\n<sup>x</sup>'), 'One\ntwo & three\n\nx');
	assert.equal(noteText('| a | b |\n| --- | --- |\n| 1 | 2 |'), '| a | b |\n| 1 | 2 |');
});

test('pictures: note resources and https addresses, each once, at most 20', () => {
	const md = `![a](:/${ID})\n<img src=":/${'b'.repeat(32)}" width="100">\n![c](https://example.com/c.png "title")\n![again](:/${ID})\n![no](http://example.com/plain.png)\n\`![code](https://example.com/x.png)\``;
	assert.deepEqual(pictures(md), { resources: [ID, 'b'.repeat(32)], urls: ['https://example.com/c.png'] });
	assert.equal(pictures(Array.from({ length: 30 }, (_, i) => `![](https://e.com/${i}.png)`).join('\n')).urls.length, 20);
});

test('a whole note: the repeated title is dropped, an empty note sends its title', () => {
	assert.equal(postFromNote('My post', '# My post\n\nBody.').text, 'Body.');
	assert.equal(postFromNote('My post', '# Another heading\n\nBody.').text, 'Another heading\n\nBody.');
	assert.equal(postFromNote('Just a title', '').text, 'Just a title');
	assert.equal(postFromNote('Photo', `![](:/${ID})`).text, '');
});

test('a draft has no time; a scheduled post has a slot or a date; nothing posts right away', () => {
	const state = { parts: ['Hello'], networks: ['x'] };
	assert.deepEqual(buildDraftBody(state), { text: 'Hello', networks: ['x'] });
	assert.equal(buildPostBody(state, { mode: 'next_slot' }).next_slot, true);
	assert.equal(buildPostBody(state, { mode: 'at', iso: '2027-01-01T09:00:00.000Z' }).scheduled_at, '2027-01-01T09:00:00.000Z');
	assert.equal(buildPostBody(state, { mode: 'now' }).post_now, undefined);
	for (const f of ['composer.js', 'post-body.js', 'result.js']) assert.doesNotMatch(readFileSync(new URL(`../webview/composer/${f}`, import.meta.url), 'utf8'), /post_now|send\("now"/);
});

test('the API client against the mock', async (t) => {
	const server = await start(0);
	t.after(() => server.close());
	const baseUrl = `http://127.0.0.1:${server.address().port}`;
	const waits = [];
	const client = (key) => createApi({ getKey: async () => key, baseUrl, sleep: async (ms) => { waits.push(ms); } });
	const api = client(KEYS.ok);
	const fails = (p, status, code) => assert.rejects(p, (e) => e.status === status && (!code || e.code === code));

	await t.test('401 and 402', async () => {
		await fails(client('sb_live_wrong').me(), 401);
		await assert.rejects(client(KEYS.free).me(), (e) => friendlyError(e) === 'SupaBird Pro or trial needed.');
	});
	await t.test('429: a read waits Retry-After once, a write is never repeated', async () => {
		reset({ nextRateLimit: 1 });
		assert.equal((await api.me()).name, 'Alex Rivera');
		assert.deepEqual(waits, [1000]);
		reset({ nextRateLimit: 1 });
		await assert.rejects(api.saveDraft({ text: 'x' }), (e) => e.status === 429 && e.retryAfter === 1);
		assert.equal(waits.length, 1);
	});
	await t.test('202: the job is polled until it is done', async () => {
		reset({ postMode: 'job' });
		const res = await api.createPost({ text: 'Later', next_slot: true });
		assert.equal(res.kind, 'job');
		assert.ok((await api.waitForJob(res.jobId, { intervalMs: 1 })).scheduled_at);
	});
	await t.test('social_set_required is told apart', async () => {
		reset({ multiSet: true });
		await fails(api.createPost({ text: 'x', next_slot: true }), 409, 'social_set_required');
	});
	await t.test('a draft is saved', async () => {
		reset();
		assert.equal((await api.saveDraft({ text: 'A draft' })).content, 'A draft');
	});
});
