import express from 'express';
import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { kanbanGuide, kanbanGuideScope, kanbanGuideUpdate, type KanbanGuide, type KanbanGuideScope } from '../shared/kanban-guides.js';
import { atomicWriteJsonAsync } from './atomic-json-store.cjs';

const identity = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/).refine(value => !value.includes('..'), 'Invalid identifier');
const overlay = z.object({
  guide: kanbanGuide, base_sha256: z.string(),
});
const overlays = z.record(z.string(), overlay);
const maxBytes = 262144;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

class GuideError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

function setNoStoreHeader(_request: express.Request, response: express.Response, next: express.NextFunction) {
  response.set('Cache-Control', 'no-store');
  next();
}

function handleKanbanGuideError(error: unknown, _request: express.Request, response: express.Response, next: express.NextFunction) {
  if (error instanceof GuideError) response.status(error.status).json({ error: error.message });
  else if (error instanceof z.ZodError) response.status(400).json({ error: 'Invalid Harness request: ' + error.issues[0]?.message });
  else next(error);
}

async function markdown(root: string, relative: string): Promise<string | null> {
  const parts = relative.split('/');
  if (parts.some(part => !part || part === '.' || part === '..') || !relative.endsWith('.md'))
    throw new GuideError(400, 'Only a relative Markdown path inside the Harness is allowed.');
  let current = root;
  for (const part of ['', ...parts]) {
    current = part ? path.join(current, part) : current;
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) throw new GuideError(403, 'Harness paths must not contain symbolic links.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  const resolved = await realpath(current);
  const rootPath = await realpath(root);
  if (!resolved.startsWith(rootPath + path.sep)) throw new GuideError(403, 'Harness path escapes its root.');
  const handle = await open(resolved, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > maxBytes) throw new GuideError(413, 'Harness Markdown must be a file of at most 256 KiB.');
    const buffer = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > maxBytes) throw new GuideError(413, 'Harness Markdown exceeds 256 KiB.');
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally { await handle.close(); }
}

function inferScope(slug: string, stage: string, explicit?: string): KanbanGuideScope {
  if (explicit === 'general' || explicit === 'kanban') return explicit;
  if (stage === 'all' || stage === 'review' || slug === 'general' || slug === 'review') return 'general';
  return 'kanban';
}

function parseMarkdown(text: string, slug: string) {
  const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  const fields = new Map<string, string>();
  for (const line of header?.[1].split('\n') ?? []) {
    const split = line.indexOf(':');
    if (split > 0) fields.set(line.slice(0, split).trim(), line.slice(split + 1).trim());
  }
  const body = header ? text.slice(header[0].length).trim() : text.trim();
  const stage = fields.get('stage') || slug;
  return {
    title: fields.get('title') || body.match(/^#\s+(.+)$/m)?.[1] || slug,
    summary: fields.get('summary') || '', stage,
    scope: inferScope(slug, stage, fields.get('scope')),
    ordinal: Number(fields.get('ordinal') || 100), body,
  };
}

export interface KanbanGuideServiceOptions {
  harnessRoot?: string;
  overlayStorePath?: string;
  layout?: 'kanban' | 'markdown-dir';
  defaultScope?: KanbanGuideScope;
}

export interface KanbanGuideService {
  listGuides(owner?: string, scope?: KanbanGuideScope | 'all'): Promise<KanbanGuide[]>;
  combinedDigest(owner?: string, scope?: KanbanGuideScope | 'all'): Promise<string>;
  saveGuideOverlay(slug: string, update: z.input<typeof kanbanGuideUpdate>): Promise<KanbanGuide>;
  readReference(relPath: string): Promise<{ path: string; title: string; body_md: string; sha256: string }>;
  applyDistilledProposal(params: {
    owner: string;
    slug: string;
    title: string;
    summary: string;
    scope: KanbanGuideScope;
    stage?: string;
    bodyMd: string;
    changeNote: string;
    updatedBy?: string;
  }): Promise<KanbanGuide>;
}

function slugFromMarkdownRelative(relative: string): string {
  const withoutExt = relative.replace(/\.md$/i, '');
  const normalized = withoutExt.replace(/[\\/]+/g, '__').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^\.+/, '');
  return normalized.slice(0, 64) || 'guide';
}

export function createKanbanGuideService(configDir: string, options: KanbanGuideServiceOptions = {}): KanbanGuideService {
  const configuredRoot = options.harnessRoot ? path.resolve(options.harnessRoot) : path.join(configDir, 'kanban', 'harness');
  const defaultRoot = path.join(__dirname, 'data', 'kanban', 'harness');
  const storePath = options.overlayStorePath ? path.resolve(options.overlayStorePath) : path.join(configDir, 'kanban', 'guide-overlays.json');
  const layout = options.layout || 'kanban';
  const defaultScope = options.defaultScope || (layout === 'markdown-dir' ? 'general' : 'kanban');
  let writes: Promise<unknown> = Promise.resolve();

  async function root() {
    try {
      const info = await lstat(configuredRoot);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new GuideError(403, 'The configured Harness must be an ordinary directory.');
      return configuredRoot;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return options.harnessRoot ? configuredRoot : defaultRoot;
      throw error;
    }
  }
  async function readOverlays() {
    try { return overlays.parse(JSON.parse(await readFile(storePath, 'utf8'))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw error; }
  }
  async function guides(owner: string, saved?: z.output<typeof overlays>): Promise<KanbanGuide[]> {
    const store = saved ?? await readOverlays();
    const directory = await root();
    if (layout === 'markdown-dir') {
      const files: Array<{ rel: string; slug: string; ordinal: number }> = [];
      try {
        const rootEntries = await readdir(directory);
        for (const entry of rootEntries) {
          if (!entry.endsWith('.md')) continue;
          const lower = entry.toLowerCase();
          const ordinal = lower === 'skill.md' ? 1 : lower === 'agents.md' ? 2 : lower === 'readme.md' ? 3 : 20;
          files.push({ rel: entry, slug: slugFromMarkdownRelative(entry), ordinal });
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      try {
        const docsEntries = await readdir(path.join(directory, 'docs'));
        for (const entry of docsEntries) {
          if (!entry.endsWith('.md')) continue;
          files.push({ rel: `docs/${entry}`, slug: slugFromMarkdownRelative(`docs/${entry}`), ordinal: 40 });
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      const seen = new Set<string>();
      const result: KanbanGuide[] = [];
      for (const item of files.slice(0, 64)) {
        if (seen.has(item.slug)) continue;
        seen.add(item.slug);
        let commonText = '';
        try {
          commonText = (await markdown(directory, item.rel)) || '';
        } catch {
          continue;
        }
        const parsed = parseMarkdown(commonText, item.slug);
        const digest = hash(commonText + '\u0000');
        const existing = store[owner + '/' + item.slug];
        const active = existing?.base_sha256 === digest;
        const guide = kanbanGuide.parse({
          slug: item.slug, owner, title: parsed.title, summary: parsed.summary || item.rel,
          stage: parsed.stage || 'all', scope: defaultScope, ordinal: item.ordinal,
          body_md: parsed.body, common_md: parsed.body, personal_md: '',
          source_path: item.rel, owner_path: `overlays/${owner}/${item.slug}.md`, common_path: item.rel,
          sha256: digest, rev_no: 1, has_overlay: false, updated_by: 'source', updated_at: '', change_note: '',
        });
        result.push(active ? { ...existing.guide, common_md: parsed.body, body_md: [parsed.body, existing.guide.personal_md].filter(Boolean).join('\n\n') } : guide);
      }
      for (const [entryKey, savedOverlay] of Object.entries(store)) {
        if (!entryKey.startsWith(owner + '/')) continue;
        const extraSlug = entryKey.slice(owner.length + 1);
        if (seen.has(extraSlug)) continue;
        seen.add(extraSlug);
        result.push(savedOverlay.guide);
      }
      return result.sort((first, second) => first.ordinal - second.ordinal || first.slug.localeCompare(second.slug));
    }
    const slugs = new Set<string>();
    for (const subpath of ['common', 'profiles/default', 'profiles/' + owner]) {
      const folder = path.join(directory, subpath);
      try {
        const info = await lstat(folder);
        if (!info.isDirectory() || info.isSymbolicLink()) throw new GuideError(403, 'Harness profile directories must not be symbolic links.');
        const entries = await readdir(folder);
        if (entries.length > 128) throw new GuideError(413, 'A Harness directory supports at most 128 entries.');
        for (const entry of entries) if (/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}\.md$/.test(entry) && !entry.includes('..')) slugs.add(entry.slice(0, -3));
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    if (slugs.size > 128) throw new GuideError(413, 'A Harness supports at most 128 guide chapters.');
    const result: KanbanGuide[] = [];
    for (const slug of slugs) {
      const commonPath = 'common/' + slug + '.md';
      const ownerPath = 'profiles/' + owner + '/' + slug + '.md';
      const personal = await markdown(directory, ownerPath);
      const fallbackPath = 'profiles/default/' + slug + '.md';
      const defaultText = personal === null ? await markdown(directory, fallbackPath) : null;
      const commonText = await markdown(directory, commonPath) || '';
      const personalText = personal ?? defaultText ?? '';
      const parsed = parseMarkdown(personalText || commonText, slug);
      const commonBody = parseMarkdown(commonText, slug).body;
      const personalBody = personalText ? parseMarkdown(personalText, slug).body : '';
      const digest = hash(commonText + '\u0000' + personalText);
      const existing = store[owner + '/' + slug];
      const active = existing?.base_sha256 === digest;
      const guide = kanbanGuide.parse({
        slug, owner, title: parsed.title, summary: parsed.summary, stage: parsed.stage, scope: parsed.scope, ordinal: parsed.ordinal,
        body_md: [commonBody, personalBody].filter(Boolean).join('\n\n'), common_md: commonBody, personal_md: personalBody,
        source_path: personal !== null ? ownerPath : defaultText !== null ? fallbackPath : commonPath,
        owner_path: ownerPath, common_path: commonText ? commonPath : '', sha256: digest,
        rev_no: 1, has_overlay: false, updated_by: 'source', updated_at: '', change_note: '',
      });
      result.push(active ? { ...existing.guide, common_md: commonBody, body_md: [commonBody, existing.guide.personal_md].filter(Boolean).join('\n\n') } : guide);
    }
    return result.sort((first, second) => first.ordinal - second.ordinal || first.slug.localeCompare(second.slug));
  }

  return {
    async listGuides(owner = 'default', scope: KanbanGuideScope | 'all' = 'all'): Promise<KanbanGuide[]> {
      const safeOwner = identity.parse(owner);
      const list = await guides(safeOwner);
      return scope === 'all' ? list : list.filter(g => g.scope === scope);
    },
    async combinedDigest(owner = 'default', scope: KanbanGuideScope | 'all' = 'all'): Promise<string> {
      const list = await this.listGuides(owner, scope);
      return hash(list.map(g => `${g.slug}:${g.rev_no}:${g.body_md}`).join('\n---\n'));
    },
    async saveGuideOverlay(slugRaw: string, updateRaw: z.input<typeof kanbanGuideUpdate>): Promise<KanbanGuide> {
      const slug = identity.parse(slugRaw);
      const input = kanbanGuideUpdate.parse(updateRaw);
      const pending = writes.then(async () => {
        const saved = await readOverlays();
        const current = (await guides(input.owner, saved)).find(guide => guide.slug === slug);
        if (!current) throw new GuideError(404, 'Harness guide not found.');
        if (current.rev_no !== input.expected_rev || current.sha256 !== input.expected_sha256) {
          throw new GuideError(409, 'Harness guide revision or source changed. Read the current guide before editing.');
        }
        const entry = input.owner + '/' + slug;
        if (input.reset) {
          const source = (await guides(input.owner, {})).find(guide => guide.slug === slug);
          if (!source) {
            delete saved[entry];
            await atomicWriteJsonAsync(storePath, saved, { mode: 0o600 });
            throw new GuideError(404, 'Harness guide source not found.');
          }
          saved[entry] = {
            guide: {
              ...source,
              rev_no: Math.max(current.rev_no, saved[entry]?.guide.rev_no || 1) + 1,
              updated_by: 'user',
              updated_at: new Date().toISOString(),
              change_note: input.change_note,
            },
            base_sha256: source.sha256,
          };
        } else {
          const personalBody = input.body_md ?? current.personal_md;
          const next: KanbanGuide = {
            ...current,
            title: input.title ?? current.title,
            summary: input.summary ?? current.summary,
            stage: input.stage ?? current.stage,
            ordinal: input.ordinal ?? current.ordinal,
            personal_md: personalBody,
            body_md: [current.common_md, personalBody].filter(Boolean).join('\n\n'),
            rev_no: Math.max(current.rev_no, saved[entry]?.guide.rev_no || 1) + 1,
            has_overlay: true,
            updated_by: 'user',
            updated_at: new Date().toISOString(),
            change_note: input.change_note,
          };
          saved[entry] = { guide: next, base_sha256: current.sha256 };
        }
        await atomicWriteJsonAsync(storePath, saved, { mode: 0o600 });
        return (await guides(input.owner, saved)).find(guide => guide.slug === slug)!;
      });
      writes = pending.catch(() => undefined);
      return pending;
    },
    async readReference(relPath: string): Promise<{ path: string; title: string; body_md: string; sha256: string }> {
      if (!/^profiles\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}\/references\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.md$/.test(relPath) || relPath.includes('..')) {
        throw new GuideError(400, 'Read Markdown only from a Harness profile references directory.');
      }
      const text = await markdown(await root(), relPath);
      if (text === null) throw new GuideError(404, 'Harness reference not found.');
      const parsed = parseMarkdown(text, path.basename(relPath, '.md'));
      return { path: relPath, title: parsed.title, body_md: parsed.body, sha256: hash(text) };
    },
    async applyDistilledProposal(params): Promise<KanbanGuide> {
      const safeOwner = identity.parse(params.owner || 'default');
      const safeSlug = identity.parse(params.slug);
      const pending = writes.then(async () => {
        const saved = await readOverlays();
        const existingList = await guides(safeOwner, saved);
        const current = existingList.find(g => g.slug === safeSlug);
        if (current) {
          const entry = safeOwner + '/' + safeSlug;
          const next: KanbanGuide = {
            ...current,
            title: params.title || current.title,
            summary: params.summary || current.summary,
            scope: params.scope || current.scope,
            personal_md: params.bodyMd,
            body_md: [current.common_md, params.bodyMd].filter(Boolean).join('\n\n'),
            rev_no: Math.max(current.rev_no, saved[entry]?.guide.rev_no || 1) + 1,
            has_overlay: true,
            updated_by: params.updatedBy || 'harness-loop',
            updated_at: new Date().toISOString(),
            change_note: params.changeNote.slice(0, 2048),
          };
          saved[entry] = { guide: next, base_sha256: current.sha256 };
          await atomicWriteJsonAsync(storePath, saved, { mode: 0o600 });
          return (await guides(safeOwner, saved)).find(g => g.slug === safeSlug)!;
        }
        if (layout === 'markdown-dir' || options.harnessRoot) {
          // For external scenario roots (which may be read-only), persist new distilled chapters safely in the overlay store.
          const entry = safeOwner + '/' + safeSlug;
          const digest = hash(safeSlug + '\u0000' + params.bodyMd);
          const next = kanbanGuide.parse({
            slug: safeSlug,
            owner: safeOwner,
            title: params.title || safeSlug,
            summary: params.summary || params.title || safeSlug,
            stage: params.stage || (params.scope === 'general' ? 'all' : safeSlug),
            scope: params.scope || defaultScope,
            ordinal: params.scope === 'general' ? 50 : 60,
            body_md: params.bodyMd,
            common_md: '',
            personal_md: params.bodyMd,
            source_path: `overlays/${safeOwner}/${safeSlug}.md`,
            owner_path: `overlays/${safeOwner}/${safeSlug}.md`,
            common_path: '',
            sha256: digest,
            rev_no: 2,
            has_overlay: true,
            updated_by: params.updatedBy || 'harness-loop',
            updated_at: new Date().toISOString(),
            change_note: params.changeNote.slice(0, 2048),
          });
          saved[entry] = { guide: next, base_sha256: digest };
          await atomicWriteJsonAsync(storePath, saved, { mode: 0o600 });
          return next;
        }
        // New chapter: materialize configured harness directory (copying default common chapters if absent) and write owner chapter.
        const currentRoot = await root();
        if (currentRoot === defaultRoot) {
          await mkdir(path.join(configuredRoot, 'common'), { recursive: true, mode: 0o700 });
          const defaultCommon = await readdir(path.join(defaultRoot, 'common')).catch(() => []);
          for (const file of defaultCommon) {
            if (!file.endsWith('.md')) continue;
            const src = await readFile(path.join(defaultRoot, 'common', file), 'utf8');
            await writeFile(path.join(configuredRoot, 'common', file), src, { encoding: 'utf8', mode: 0o600 });
          }
          const defaultProfileDir = path.join(defaultRoot, 'profiles', 'default');
          const defaultProfileFiles = await readdir(defaultProfileDir).catch(() => []);
          if (defaultProfileFiles.length) {
            await mkdir(path.join(configuredRoot, 'profiles', 'default'), { recursive: true, mode: 0o700 });
            for (const file of defaultProfileFiles) {
              if (!file.endsWith('.md')) continue;
              const src = await readFile(path.join(defaultProfileDir, file), 'utf8');
              await writeFile(path.join(configuredRoot, 'profiles', 'default', file), src, { encoding: 'utf8', mode: 0o600 });
            }
          }
        }
        const ownerDir = path.join(configuredRoot, 'profiles', safeOwner);
        await mkdir(ownerDir, { recursive: true, mode: 0o700 });
        const stageVal = params.stage || (params.scope === 'general' ? 'all' : safeSlug);
        const ordinalVal = params.scope === 'general' ? 50 : 60;
        const frontmatter = [
          '---',
          `title: ${params.title.replace(/\r?\n/g, ' ')}`,
          `summary: ${params.summary.replace(/\r?\n/g, ' ')}`,
          `stage: ${stageVal}`,
          `scope: ${params.scope}`,
          `ordinal: ${ordinalVal}`,
          '---',
          '',
          params.bodyMd.trim(),
          '',
        ].join('\n');
        await writeFile(path.join(ownerDir, `${safeSlug}.md`), frontmatter, { encoding: 'utf8', mode: 0o600 });
        return (await guides(safeOwner, saved)).find(g => g.slug === safeSlug)!;
      });
      writes = pending.catch(() => undefined);
      return pending;
    },
  };
}

export function createKanbanGuidesRouter(configDir: string) {
  const router = express.Router();
  router.use(setNoStoreHeader);
  const configuredRoot = path.join(configDir, 'kanban', 'harness');
  const defaultRoot = path.join(__dirname, 'data', 'kanban', 'harness');
  const storePath = path.join(configDir, 'kanban', 'guide-overlays.json');
  let writes: Promise<unknown> = Promise.resolve();

  async function root() {
    try {
      const info = await lstat(configuredRoot);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new GuideError(403, 'The configured Harness must be an ordinary directory.');
      return configuredRoot;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaultRoot;
      throw error;
    }
  }
  async function readOverlays() {
    try { return overlays.parse(JSON.parse(await readFile(storePath, 'utf8'))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw error; }
  }
  async function guides(owner: string, saved?: z.output<typeof overlays>): Promise<KanbanGuide[]> {
    const store = saved ?? await readOverlays();
    const directory = await root();
    const slugs = new Set<string>();
    for (const subpath of ['common', 'profiles/default', 'profiles/' + owner]) {
      const folder = path.join(directory, subpath);
      try {
        const info = await lstat(folder);
        if (!info.isDirectory() || info.isSymbolicLink()) throw new GuideError(403, 'Harness profile directories must not be symbolic links.');
        const entries = await readdir(folder);
        if (entries.length > 128) throw new GuideError(413, 'A Harness directory supports at most 128 entries.');
        for (const entry of entries) if (/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}\.md$/.test(entry)) slugs.add(entry.slice(0, -3));
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    if (slugs.size > 128) throw new GuideError(413, 'A Harness supports at most 128 guide chapters.');
    const result: KanbanGuide[] = [];
    for (const slug of slugs) {
      const commonPath = 'common/' + slug + '.md';
      const ownerPath = 'profiles/' + owner + '/' + slug + '.md';
      const personal = await markdown(directory, ownerPath);
      const fallbackPath = 'profiles/default/' + slug + '.md';
      const defaultText = personal === null ? await markdown(directory, fallbackPath) : null;
      const commonText = await markdown(directory, commonPath) || '';
      const personalText = personal ?? defaultText ?? '';
      const parsed = parseMarkdown(personalText || commonText, slug);
      const commonBody = parseMarkdown(commonText, slug).body;
      const personalBody = personalText ? parseMarkdown(personalText, slug).body : '';
      const digest = hash(commonText + '\u0000' + personalText);
      const existing = store[owner + '/' + slug];
      const active = existing?.base_sha256 === digest;
      const guide = kanbanGuide.parse({
        slug, owner, title: parsed.title, summary: parsed.summary, stage: parsed.stage, scope: parsed.scope, ordinal: parsed.ordinal,
        body_md: [commonBody, personalBody].filter(Boolean).join('\n\n'), common_md: commonBody, personal_md: personalBody,
        source_path: personal !== null ? ownerPath : defaultText !== null ? fallbackPath : commonPath,
        owner_path: ownerPath, common_path: commonText ? commonPath : '', sha256: digest,
        rev_no: 1, has_overlay: false, updated_by: 'source', updated_at: '', change_note: '',
      });
      result.push(active ? { ...existing.guide, common_md: commonBody, body_md: [commonBody, existing.guide.personal_md].filter(Boolean).join('\n\n') } : guide);
    }
    return result.sort((first, second) => first.ordinal - second.ordinal || first.slug.localeCompare(second.slug));
  }
  const query = z.object({ owner: identity.default('default'), slug: identity.optional(), stage: identity.optional(), scope: z.union([kanbanGuideScope, z.literal('all')]).optional() }).strict();
  router.get('/guides', async (req, res) => {
    const input = query.parse(req.query);
    const entries = await guides(input.owner);
    res.json({ owner: input.owner, guides: entries.filter(guide =>
      (!input.slug || input.slug === guide.slug)
      && (!input.stage || guide.stage === input.stage || guide.stage === 'all')
      && (!input.scope || input.scope === 'all' || guide.scope === input.scope)) });
  });
  router.get('/prime', async (req, res) => {
    const input = query.pick({ owner: true, scope: true }).parse(req.query);
    const entries = await guides(input.owner);
    const filtered = !input.scope || input.scope === 'all' ? entries : entries.filter(g => g.scope === input.scope);
    res.json({ owner: input.owner, guides: filtered, workflow: ['design', 'implement', 'verify'],
      usage: 'Read the card and its current revision before writing. Claim work exclusively, append evidence, resolve required substeps, request independent review, and reconcile conflicts before retrying.' });
  });
  router.get('/harness-reference', async (req, res) => {
    const input = z.object({ path: z.string().max(512) }).strict().parse(req.query);
    if (!/^profiles\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}\/references\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.md$/.test(input.path))
      throw new GuideError(400, 'Read Markdown only from a Harness profile references directory.');
    const text = await markdown(await root(), input.path);
    if (text === null) throw new GuideError(404, 'Harness reference not found.');
    const parsed = parseMarkdown(text, path.basename(input.path, '.md'));
    res.json({ path: input.path, title: parsed.title, body_md: parsed.body, sha256: hash(text) });
  });
  router.put('/guides/:slug', express.json({ limit: '512kb' }), async (req, res) => {
    const slug = identity.parse(req.params.slug);
    const input = kanbanGuideUpdate.parse(req.body);
    const pending = writes.then(async () => {
      const saved = await readOverlays();
      const current = (await guides(input.owner, saved)).find(guide => guide.slug === slug);
      if (!current) throw new GuideError(404, 'Harness guide not found.');
      if (current.rev_no !== input.expected_rev || current.sha256 !== input.expected_sha256)
        throw new GuideError(409, 'Harness guide revision or source changed. Read the current guide before editing.');
      const entry = input.owner + '/' + slug;
      if (input.reset) {
        const source = (await guides(input.owner, {})).find(guide => guide.slug === slug)!;
        saved[entry] = { guide: { ...source, rev_no: Math.max(current.rev_no, saved[entry]?.guide.rev_no || 1) + 1,
          updated_by: 'user', updated_at: new Date().toISOString(), change_note: input.change_note }, base_sha256: source.sha256 };
      } else {
        const personalBody = input.body_md ?? current.personal_md;
        const next: KanbanGuide = { ...current,
          title: input.title ?? current.title, summary: input.summary ?? current.summary,
          stage: input.stage ?? current.stage, ordinal: input.ordinal ?? current.ordinal,
          personal_md: personalBody, body_md: [current.common_md, personalBody].filter(Boolean).join('\n\n'),
          rev_no: Math.max(current.rev_no, saved[entry]?.guide.rev_no || 1) + 1,
          has_overlay: true, updated_by: 'user', updated_at: new Date().toISOString(), change_note: input.change_note,
        };
        saved[entry] = { guide: next, base_sha256: current.sha256 };
      }
      await atomicWriteJsonAsync(storePath, saved, { mode: 0o600 });
      return (await guides(input.owner, saved)).find(guide => guide.slug === slug)!;
    });
    writes = pending.catch(() => undefined);
    res.json(await pending);
  });
  router.use(handleKanbanGuideError);
  return router;
}
