import { unzipSync } from 'fflate';
import { GAME_BUCKET, GAME_INDEX_FILE } from '#lib/projects.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseBrowserClient } from '../supabase/client.js';

/* ---------------------------------------------------------------
   Client-side Construct 3 export upload
--------------------------------------------------------------- */

interface ZipEntry {
	path: string;
	data: Uint8Array;
}

const CONTENT_TYPES: Record<string, string> = {
	html: 'text/html; charset=utf-8',
	htm: 'text/html; charset=utf-8',
	js: 'text/javascript; charset=utf-8',
	mjs: 'text/javascript; charset=utf-8',
	css: 'text/css; charset=utf-8',
	json: 'application/json; charset=utf-8',
	txt: 'text/plain; charset=utf-8',
	xml: 'application/xml; charset=utf-8',
	webmanifest: 'application/manifest+json',
	svg: 'image/svg+xml',
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	avif: 'image/avif',
	bmp: 'image/bmp',
	ico: 'image/x-icon',
	mp3: 'audio/mpeg',
	ogg: 'audio/ogg',
	oga: 'audio/ogg',
	m4a: 'audio/mp4',
	aac: 'audio/aac',
	wav: 'audio/wav',
	mp4: 'video/mp4',
	webm: 'video/webm',
	woff: 'font/woff',
	woff2: 'font/woff2',
	ttf: 'font/ttf',
	otf: 'font/otf',
	wasm: 'application/wasm'
};

/** Best-effort content type for a file inside an export, based on its extension. */
export function contentTypeFor(path: string): string {
	const dot = path.lastIndexOf('.');
	const ext = dot === -1 ? '' : path.slice(dot + 1).toLowerCase();
	return CONTENT_TYPES[ext] ?? 'application/octet-stream';
}

/**
 * Turns the raw flat map from `unzipSync` into a clean list of file paths,
 * dropping directory entries, macOS junk and unsafe paths, and stripping a
 * single wrapping folder when the archive was zipped that way.
 */
function normalizeZipEntries(entries: Record<string, Uint8Array>): ZipEntry[] {
	let files: ZipEntry[] = [];

	for (const [rawName, data] of Object.entries(entries)) {
		const normalized = rawName.replace(/\\/g, '/');
		if (normalized.endsWith('/')) continue; // directory
		const segments = normalized.split('/').filter(Boolean);
		if (segments.length === 0) continue;
		if (segments.some((segment) => segment === '..' || segment === '.')) continue; // traversal
		if (segments[0] === '__MACOSX' || segments[segments.length - 1] === '.DS_Store') continue;
		files.push({ path: segments.join('/'), data });
	}

	if (files.length === 0) {
		throw new Error('The .zip file is empty.');
	}

	// No top-level entry point: if everything shares one wrapping folder, strip it.
	if (!files.some((file) => file.path.toLowerCase() === GAME_INDEX_FILE)) {
		const roots = new Set(files.map((file) => file.path.split('/')[0]));
		if (roots.size === 1) {
			const prefix = `${[...roots][0]}/`;
			const stripped = files
				.filter((file) => file.path.startsWith(prefix))
				.map((file) => ({ path: file.path.slice(prefix.length), data: file.data }))
				.filter((file) => file.path.length > 0);
			if (stripped.some((file) => file.path.toLowerCase() === GAME_INDEX_FILE)) {
				files = stripped;
			}
		}
	}

	return files;
}

/**
 * Progress callback invoked once per extracted file.
 */
export interface UploadProgress {
	/** Current file index (1-based). */
	current: number;
	/** Total files to upload. */
	total: number;
	/** Whether the full extraction+upload is complete. */
	done: boolean;
}

/**
 * Extracts a "Web (HTML5)" .zip in the browser and uploads every file directly
 * to Supabase Storage under <userId>/<uuid>/.  Returns the storage prefix
 * (game_path) suitable for /projects/[id]/play routing.
 *
 * @param zip       – the File chosen by the user (< 10 MB).
 * @param userId    – the current user's UUID (enforced by RLS policies).
 * @param onProgress – optional callback called once per file.
 */
export async function uploadGameExportDirect(
	zip: File,
	userId: string,
	onProgress?: (p: UploadProgress) => void
): Promise<{ game_path: string }> {
	let entries: Record<string, Uint8Array>;
	try {
		entries = unzipSync(new Uint8Array(await zip.arrayBuffer()));
	} catch {
		throw new Error('Could not read the .zip file — is it a valid archive?');
	}

	const files = normalizeZipEntries(entries);

	if (files.length > 4_000) {
		throw new Error(`The export contains too many files (max 4000).`);
	}

	const totalBytes = files.reduce((sum, f) => sum + f.data.byteLength, 0);
	if (totalBytes > 300 * 1024 * 1024) {
		throw new Error('The unpacked export is too large.');
	}

	const indexEntry = files.find((f) => f.path.toLowerCase() === GAME_INDEX_FILE);
	if (!indexEntry) {
		throw new Error(
			`The .zip has no ${GAME_INDEX_FILE}. Zip the *contents* of the exported game folder.`
		);
	}
	indexEntry.path = GAME_INDEX_FILE;

	const gamePath = `${userId}/${crypto.randomUUID()}`;
	const supabase = createSupabaseBrowserClient();
	const uploaded: string[] = [];

	for (let i = 0; i < files.length; i++) {
		const file = files[i];
		const objectPath = `${gamePath}/${file.path}`;
		const contentType = contentTypeFor(file.path);

		const { error } = await supabase.storage
			.from(GAME_BUCKET)
			.upload(objectPath, new Blob([new Uint8Array(file.data)], { type: contentType }), {
				contentType,
				upsert: false
			});

		if (error) {
			// Roll back anything already stored so we don't leave a half-uploaded game.
			try {
				await supabase.storage.from(GAME_BUCKET).remove(uploaded);
			} catch {
				// ignore
			}
			throw new Error(error.message);
		}

		uploaded.push(objectPath);

		if (onProgress) {
			onProgress({ current: i + 1, total: files.length, done: false });
		}
	}

	if (onProgress) {
		onProgress({ current: files.length, total: files.length, done: true });
	}

	return { game_path: gamePath };
}
