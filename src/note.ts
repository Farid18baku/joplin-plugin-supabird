// Turns a Joplin note body (markdown, sometimes with a bit of HTML) into post text and a list of its pictures.
// Pure functions with no Joplin calls, so they are unit-tested on their own.

export const MAX_FILES = 20;

export interface Pictures {
	// Joplin resource ids (pictures stored in the note), in order.
	resources: string[];
	// Public https pictures, which SupaBird fetches itself.
	urls: string[];
}

const RESOURCE = /^:\/([0-9a-f]{32})$/i;

export function pictures(body: string): Pictures {
	const resources: string[] = [];
	const urls: string[] = [];
	const source = body.replace(/^(```|~~~)[\s\S]*?^\1\s*$/gm, '').replace(/`[^`\n]*`/g, '');
	const found = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)|<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
	for (const m of source.matchAll(found)) {
		if (resources.length + urls.length >= MAX_FILES) break;
		const src = m[1] ?? m[2];
		const res = RESOURCE.exec(src);
		if (res) {
			if (!resources.includes(res[1])) resources.push(res[1]);
		} else if (/^https:\/\//i.test(src) && !urls.includes(src)) {
			urls.push(src);
		}
	}
	return { resources, urls };
}

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };

export function noteText(body: string): string {
	// Code and backslash escapes are set aside first, so none of the rules below touch them.
	const kept: string[] = [];
	const keep = (s: string) => `\u0000${kept.push(s) - 1}\u0000`;

	let text = body.replace(/\r\n?/g, '\n').replace(/[\u200b\ufeff\u0000]/g, '');
	text = text
		.replace(/^(```|~~~)[^\n]*\n([\s\S]*?)\n?^\1[ \t]*$/gm, (_m, _f, code: string) => keep(code))
		.replace(/`([^`\n]+)`/g, (_m, code: string) => keep(code))
		.replace(/\\([\\`*_{}[\]()#+\-.!|~=<>$^])/g, (_m, c: string) => keep(c))
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, '') // pictures are attached, not written into the text
		.replace(/<((?:https?|mailto):[^>\s]+)>/g, (_m, url: string) => keep(url.replace(/^mailto:/, '')))
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<\/?[a-z][^>]*>/gi, '')
		.replace(/\[([^\]]*)\]\(:\/[^)]*\)/g, '$1') // links to notes and attachments keep their label
		.replace(/\[([^\]]*)\]\(\s*<?(https?:[^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g, (_m, label: string, url: string) =>
			(!label || label === url ? keep(url) : `${label} ${keep(url)}`))
		.replace(/\bhttps?:\/\/[^\s<>()]+[^\s<>().,;:!?"']/g, (url) => keep(url))
		.replace(/^\[(?:toc|\[toc\])\][ \t]*$/gim, '')
		.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
		.replace(/^[ \t]{0,3}(?:>[ \t]?)+/gm, '')
		.replace(/^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/gm, '')
		.replace(/^([ \t]*)[-*+][ \t]+\[[ xX]\][ \t]+/gm, '$1• ')
		.replace(/^([ \t]*)[-*+][ \t]+/gm, '$1• ')
		.replace(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*\n/gm, '') // table rule row
		.replace(/(\*\*\*|\*\*|~~|==|\+\+)(?=\S)([\s\S]*?\S)\1/g, '$2')
		.replace(/(?<![\w])__(?=\S)([\s\S]*?\S)__(?![\w])/g, '$1')
		.replace(/(?<![*\w])\*(?![\s*])([^*\n]*?[^\s*])\*(?![*\w])/g, '$1')
		.replace(/(?<![\w])_(?![\s_])([^_\n]*?[^\s_])_(?![\w])/g, '$1')
		.replace(/&(nbsp|amp|lt|gt|quot|apos|#39);/g, (_m, e: string) => ENTITIES[e])
		.replace(/[ \t\u00a0]+$/gm, '')
		.replace(/\n{3,}/g, '\n\n');
	// A kept piece can sit inside another one (an escape inside a link label), so restore until none are left.
	for (let i = 0; i < 3 && text.includes('\u0000'); i++) text = text.replace(/\u0000(\d+)\u0000/g, (_m, n: string) => kept[Number(n)] ?? '');
	return text.trim();
}

// The post text for a whole note: its body, without a first heading that only repeats the title.
// A note with neither words nor pictures sends its title.
export function postFromNote(title: string, body: string): { text: string; pictures: Pictures } {
	const pics = pictures(body);
	const lines = body.replace(/^\s+/, '').split('\n');
	const first = /^#{1,6}[ \t]+(.*?)[ \t]*$/.exec(lines[0] ?? '');
	const rest = first && first[1] === title.trim() ? lines.slice(1).join('\n') : body;
	let text = noteText(rest);
	if (!text && !pics.resources.length && !pics.urls.length) text = noteText(title);
	return { text, pictures: pics };
}
