"""Git-backed workflow guides, profile overlays and bounded reference reads."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
from pathlib import Path
import re
from typing import Any, Callable


OVERLAY_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS kanban_guide_overlays (
    owner_key text NOT NULL,
    slug text NOT NULL,
    ordinal integer,
    stage text,
    title text,
    summary text,
    body_md text,
    base_git_sha256 text NOT NULL DEFAULT '',
    rev_no integer NOT NULL DEFAULT 2,
    change_note text NOT NULL DEFAULT '',
    updated_by text NOT NULL,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (owner_key, slug)
);
"""


def _format_ts(val: Any) -> str:
    if isinstance(val, datetime):
        if val.tzinfo is None:
            val = val.replace(tzinfo=timezone.utc)
        return val.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    return str(val or '')


def _is_overlay_active(row: tuple[Any, ...], git_doc: dict[str, Any] | None) -> bool:
    # row: (ordinal, stage, title, summary, body_md, base_git_sha256, rev_no, change_note, updated_by, updated_at)
    _, _, ov_title, ov_summary, ov_body, base_sha, _, _, _, _ = row
    if git_doc is not None:
        if (base_sha or '') != git_doc['sha256']:
            return False
        eff_title = (ov_title if ov_title is not None else git_doc['title']).strip()
        eff_summary = (ov_summary if ov_summary is not None else git_doc['summary']).strip()
        eff_body = (ov_body if ov_body is not None else git_doc['body_md']).strip()
        if (
            eff_title == git_doc['title'].strip()
            and eff_summary == git_doc['summary'].strip()
            and eff_body == git_doc['body_md'].strip()
        ):
            return False
    return True


def _compose_combined_markdown(
    *,
    slug: str,
    owner: str,
    source_path: str,
    owner_path: str,
    common_path: str,
    common_md: str,
    personal_md: str,
    has_overlay: bool,
    rev_no: int,
) -> str:
    sections: list[str] = []
    if has_overlay:
        sections.append(
            f"> **[当前含未入库临时更新 · rev {rev_no}]** 本节个人工程理念含盘中临时覆写；验证稳定后请持久化至 `{owner_path}` 提交 Git。"
        )
    if common_md and slug != 'overview':
        sections.append(common_md)
    if personal_md:
        if common_md and slug != 'overview':
            sections.append(f"## 个人工程理念（`@{owner}` · `{source_path}`）\n\n{personal_md}")
        else:
            sections.append(personal_md)
    return '\n\n'.join(sections).strip()


def _raise_ref_error(error_cls: type[Exception], status: int, code: str, message: str) -> None:
    if error_cls is ValueError:
        raise ValueError(message)
    raise error_cls(status, code, message)


def _resolve_profile_reference_file(
    profiles_root: Path,
    profile_name: str,
    rel_subpath: Path,
    *,
    error_cls: type[Exception],
) -> tuple[Path, Path, str] | None:
    forbidden_msg = '仅允许读取 Harness profile references 目录下的 Markdown 参考文档'
    profile_raw = profiles_root / profile_name
    if profile_raw.is_symlink():
        _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
    if not profile_raw.exists():
        return None
    if not profile_raw.is_dir():
        _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
    profile_dir = profile_raw.resolve()
    try:
        prof_rel = profile_dir.relative_to(profiles_root)
    except ValueError:
        _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
    if prof_rel.parts != (profile_name,):
        _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)

    refs_raw = profile_dir / 'references'
    if refs_raw.is_symlink():
        _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
    if not refs_raw.exists():
        return None
    if not refs_raw.is_dir():
        _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)

    refs_root = refs_raw.resolve()
    try:
        refs_rel = refs_root.relative_to(profiles_root)
    except ValueError:
        _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
    if refs_rel.parts != (profile_name, 'references'):
        _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)

    # Walk intermediate segments strictly so broken, cyclic, escaping, or non-dir nodes raise 403
    cur = refs_root
    for part in rel_subpath.parts[:-1]:
        cur = cur / part
        if cur.is_symlink():
            try:
                cur_res = cur.resolve(strict=True)
            except (OSError, RuntimeError):
                _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
            try:
                cur_res.relative_to(refs_root)
            except ValueError:
                _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
            if not cur_res.is_dir():
                _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
            cur = cur_res
        elif not cur.exists():
            return None
        elif not cur.is_dir():
            _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)

    candidate_raw = cur / rel_subpath.parts[-1]
    if candidate_raw.is_symlink():
        try:
            candidate = candidate_raw.resolve(strict=True)
        except (OSError, RuntimeError):
            _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
    elif not candidate_raw.exists():
        return None
    else:
        try:
            candidate = candidate_raw.resolve(strict=True)
        except (OSError, RuntimeError):
            _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)

    try:
        candidate.relative_to(refs_root)
        resolved_rel = candidate.relative_to(profiles_root)
    except ValueError:
        _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
    if len(resolved_rel.parts) < 3 or resolved_rel.parts[0] != profile_name or resolved_rel.parts[1] != 'references':
        _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
    if candidate.suffix.lower() != '.md':
        _raise_ref_error(error_cls, 403, 'forbidden_reference_path', '仅支持预览 Markdown (.md) 参考文档')
    if not candidate.is_file():
        _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
    return candidate, resolved_rel, profile_name


@dataclass(frozen=True)
class GitHarness:
    source_prefix: str
    root: Path
    aliases: dict
    guide_order: tuple
    reverse_aliases: dict
    stage_files: dict
    references: dict
    domain_references: dict
    relative_path: Callable
    matches_filter: Callable
    resolve_profile: Callable
    runtime_revision: Callable

    def normalize_guide_slug(self, raw_slug: str | None) -> str:
        cleaned = re.sub(r'[^a-z0-9_-]', '', str(raw_slug or '').strip().lower())
        return self.aliases.get(cleaned, cleaned)

    def parse_markdown_file(self, path: Path) -> dict[str, Any]:
        raw_bytes = path.read_bytes()
        sha256 = hashlib.sha256(raw_bytes).hexdigest()
        raw_text = raw_bytes.decode('utf-8')
        meta: dict[str, str] = {}
        body = raw_text
        if raw_text.startswith('---\n'):
            end = raw_text.find('\n---\n', 4)
            if end != -1:
                header = raw_text[4:end]
                body = raw_text[end + 5:]
                for line in header.splitlines():
                    if ':' in line:
                        k, v = line.split(':', 1)
                        meta[k.strip().lower()] = v.strip()
        ordinal = 100
        if meta.get('ordinal'):
            try:
                ordinal = int(meta['ordinal'])
            except ValueError:
                ordinal = 100
        mtime_iso = datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        return {
            'title': meta.get('title') or path.stem,
            'summary': meta.get('summary') or '',
            'stage': self.normalize_guide_slug(meta.get('stage') or 'all') or 'all',
            'ordinal': ordinal,
            'body_md': body.strip(),
            'sha256': sha256,
            'source_path': self.relative_path(path),
            'mtime_iso': mtime_iso,
        }

    def load_common_markdown(self, filename: str, *, harness_root: Path | None = None) -> tuple[str, str]:
        root = harness_root or self.root
        path = root / 'common' / filename
        if not path.is_file():
            return '', ''
        return path.read_text(encoding='utf-8').strip(), self.relative_path(path)

    def _discover_git_guides_for_owner(self, owner_key: str, *, harness_root: Path | None = None) -> dict[str, dict[str, Any]]:
        root = harness_root or self.root
        profiles_dir = root / 'profiles'
        default_dir = profiles_dir / 'default'
        owner_dir = profiles_dir / owner_key if owner_key and owner_key != 'default' else None

        slugs: list[str] = list(self.guide_order)
        for d in (default_dir, owner_dir):
            if d is not None and d.is_dir():
                for md in sorted(d.glob('*.md')):
                    s = self.normalize_guide_slug(md.stem)
                    if s and s not in slugs:
                        slugs.append(s)

        docs: dict[str, dict[str, Any]] = {}
        for slug in slugs:
            chosen_path: Path | None = None
            if owner_dir is not None and (owner_dir / f'{slug}.md').is_file():
                chosen_path = owner_dir / f'{slug}.md'
            elif (default_dir / f'{slug}.md').is_file():
                chosen_path = default_dir / f'{slug}.md'
            if chosen_path is None:
                continue
            parsed = self.parse_markdown_file(chosen_path)
            if owner_dir is not None and chosen_path.parent != owner_dir:
                parsed['expected_owner_path'] = self.relative_path(owner_dir / f'{slug}.md')
            else:
                parsed['expected_owner_path'] = parsed['source_path']
            docs[slug] = parsed
        return docs

    def list_harness_guides_in_tx(
        self,
        cur,
        user: Any,
        *,
        stage: str | None = None,
        slug: str | None = None,
        explicit_owner: str | None = None,
        harness_root: Path | None = None,
    ) -> dict[str, Any]:
        profile = self.resolve_profile(user, explicit_owner=explicit_owner, harness_root=harness_root)
        owner_key = profile['owner']
        git_docs = self._discover_git_guides_for_owner(owner_key, harness_root=harness_root)

        cur.execute(
            """
            SELECT slug, ordinal, stage, title, summary, body_md, base_git_sha256, rev_no, change_note, updated_by, updated_at
            FROM kanban_guide_overlays
            WHERE owner_key = %s
            """,
            (owner_key,),
        )
        overlays: dict[str, tuple[Any, ...]] = {}
        for r in cur.fetchall():
            overlays[self.normalize_guide_slug(r[0])] = r[1:]

        all_slugs = list(git_docs.keys())
        for ov_slug in sorted(overlays.keys()):
            if ov_slug not in all_slugs:
                all_slugs.append(ov_slug)

        target_slug = self.normalize_guide_slug(slug) if slug else None
        assembled: list[dict[str, Any]] = []

        for s in all_slugs:
            if target_slug and s != target_slug:
                continue
            git_doc = git_docs.get(s)
            ov_row = overlays.get(s)
            active_ov = bool(ov_row and _is_overlay_active(ov_row, git_doc))
            if git_doc is None and not active_ov:
                continue

            common_file = self.stage_files.get(s, '')
            common_md, common_path = self.load_common_markdown(common_file, harness_root=harness_root) if common_file else ('', '')

            if active_ov and ov_row is not None:
                ov_ord, ov_stage, ov_title, ov_summary, ov_body, _, ov_rev, ov_note, ov_by, ov_at = ov_row
                ordinal = int(ov_ord) if ov_ord is not None else (git_doc['ordinal'] if git_doc else 100)
                g_stage = self.normalize_guide_slug(ov_stage) if ov_stage else (git_doc['stage'] if git_doc else 'all')
                title = (ov_title if ov_title is not None else (git_doc['title'] if git_doc else s)).strip()
                summary = (ov_summary if ov_summary is not None else (git_doc['summary'] if git_doc else '')).strip()
                personal_md = (ov_body if ov_body is not None else (git_doc['body_md'] if git_doc else '')).strip()
                rev_no = max(2, int(ov_rev or 2))
                updated_by = str(ov_by or owner_key)
                updated_at = _format_ts(ov_at)
                change_note = str(ov_note or '')
                owner_path = (
                    git_doc['expected_owner_path']
                    if git_doc
                    else f"{profile['profile_dir']}/{s}.md"
                )
                source_path = git_doc['source_path'] if git_doc else owner_path
            else:
                assert git_doc is not None
                ordinal = int(git_doc['ordinal'])
                g_stage = git_doc['stage']
                title = git_doc['title']
                summary = git_doc['summary']
                personal_md = git_doc['body_md']
                rev_no = 1
                updated_by = 'git'
                updated_at = git_doc['mtime_iso']
                change_note = ''
                source_path = git_doc['source_path']
                owner_path = git_doc['expected_owner_path']

            if not target_slug and stage and not self.matches_filter(g_stage, stage):
                continue

            combined_md = _compose_combined_markdown(
                slug=s,
                owner=owner_key,
                source_path=source_path,
                owner_path=owner_path,
                common_path=common_path,
                common_md=common_md,
                personal_md=personal_md,
                has_overlay=active_ov,
                rev_no=rev_no,
            )
            assembled.append({
                'slug': s,
                'aliases': self.reverse_aliases.get(s, []),
                'owner': owner_key,
                'source_path': source_path,
                'owner_path': owner_path,
                'common_path': common_path,
                'ordinal': ordinal,
                'stage': g_stage,
                'title': title,
                'summary': summary,
                'common_md': common_md,
                'personal_md': personal_md,
                'body_md': personal_md,
                'combined_md': combined_md,
                'has_overlay': active_ov,
                'change_note': change_note,
                'rev_no': rev_no,
                'updated_by': updated_by,
                'updated_at': updated_at,
            })

        if target_slug and not assembled and target_slug in self.references:
            rel_ref, ref_title, ref_summary, ref_ordinal = self.references[target_slug]
            root = harness_root or self.root
            owner_ref = root / 'profiles' / owner_key / rel_ref
            default_ref = root / 'profiles' / 'default' / rel_ref
            ref_path = owner_ref if owner_ref.is_file() else default_ref
            if ref_path.is_file():
                parsed = self.parse_markdown_file(ref_path)
                assembled.append({
                    'slug': target_slug,
                    'aliases': self.reverse_aliases.get(target_slug, []),
                    'owner': owner_key,
                    'source_path': parsed['source_path'],
                    'owner_path': self.relative_path(owner_ref),
                    'common_path': '',
                    'ordinal': ref_ordinal,
                    'stage': 'agent_review',
                    'title': ref_title,
                    'summary': ref_summary,
                    'common_md': '',
                    'personal_md': parsed['body_md'],
                    'body_md': parsed['body_md'],
                    'combined_md': parsed['body_md'],
                    'has_overlay': False,
                    'change_note': '',
                    'rev_no': 1,
                    'updated_by': 'git',
                    'updated_at': parsed['mtime_iso'],
                })

        assembled.sort(key=lambda x: (x['ordinal'], x['slug']))
        return {
            'owner': owner_key,
            'profile': profile,
            'server_git_sha': self.runtime_revision(harness_root),
            'guides': assembled,
        }

    def upsert_harness_guide_overlay_in_tx(
        self,
        cur,
        *,
        user: Any,
        actor: str,
        raw_slug: str,
        body: dict[str, Any],
        now_ts: str,
        error_cls: Any,
        harness_root: Path | None = None,
    ) -> dict[str, Any]:
        cur.execute(OVERLAY_SCHEMA_SQL)
        clean_slug = self.normalize_guide_slug(raw_slug)
        if not clean_slug or len(clean_slug) > 64:
            raise error_cls(422, 'invalid_slug', 'guide slug 仅允许小写字母、数字、下划线与连字符')

        profile = self.resolve_profile(user, harness_root=harness_root)
        owner_key = profile['owner']
        git_docs = self._discover_git_guides_for_owner(owner_key, harness_root=harness_root)
        git_doc = git_docs.get(clean_slug)

        if bool(body.get('reset')):
            cur.execute(
                'DELETE FROM kanban_guide_overlays WHERE owner_key = %s AND slug = %s',
                (owner_key, clean_slug),
            )
            if git_doc is None:
                return {'slug': clean_slug, 'owner': owner_key, 'reset': True, 'deleted': True}
            return self.list_harness_guides_in_tx(cur, user, slug=clean_slug, harness_root=harness_root)['guides'][0]

        cur.execute(
            """
            SELECT ordinal, stage, title, summary, body_md, base_git_sha256, rev_no, change_note, updated_by, updated_at
            FROM kanban_guide_overlays
            WHERE owner_key = %s AND slug = %s
            FOR UPDATE
            """,
            (owner_key, clean_slug),
        )
        existing = cur.fetchone()
        active_existing = existing if (existing and _is_overlay_active(existing, git_doc)) else None
        current_rev = int(active_existing[6]) if active_existing else 1

        expected_rev = body.get('expected_rev')
        if expected_rev is not None:
            try:
                exp_int = int(expected_rev)
            except (TypeError, ValueError):
                raise error_cls(422, 'invalid_expected_rev', f'expected_rev 必须为正整数，收到: {expected_rev!r}') from None
            if exp_int != current_rev:
                raise error_cls(
                    409,
                    'guide_rev_conflict',
                    f'指南 {clean_slug} (@{owner_key}) 当前版本为 rev {current_rev}，与预期 rev {exp_int} 不一致；请先执行 kanban guide {clean_slug} 读取最新内容。',
                    details={'slug': clean_slug, 'owner': owner_key, 'current_rev': current_rev, 'expected_rev': exp_int},
                )

        base_ord = int(active_existing[0]) if (active_existing and active_existing[0] is not None) else (git_doc['ordinal'] if git_doc else 100)
        base_stage = str(active_existing[1]) if (active_existing and active_existing[1]) else (git_doc['stage'] if git_doc else 'all')
        base_title = str(active_existing[2]) if (active_existing and active_existing[2] is not None) else (git_doc['title'] if git_doc else clean_slug)
        base_summary = str(active_existing[3]) if (active_existing and active_existing[3] is not None) else (git_doc['summary'] if git_doc else '')
        base_body = str(active_existing[4]) if (active_existing and active_existing[4] is not None) else (git_doc['body_md'] if git_doc else '')

        ordinal = int(body['ordinal']) if 'ordinal' in body and body['ordinal'] is not None else base_ord
        stage = self.normalize_guide_slug(str(body['stage'])) if 'stage' in body and body['stage'] is not None else base_stage
        title = str(body['title']).strip() if 'title' in body and body['title'] is not None else base_title
        summary = str(body['summary']).strip() if 'summary' in body and body['summary'] is not None else base_summary
        body_md = str(body['body_md']).rstrip() if 'body_md' in body and body['body_md'] is not None else base_body
        if not body_md and git_doc is None:
            raise error_cls(422, 'empty_guide', '指南 body_md 不能为空')

        base_sha = git_doc['sha256'] if git_doc else ''
        new_rev = current_rev + 1
        note = str(body.get('change_note') or '盘中临时更新 Harness 指南').strip()

        cur.execute(
            """
            INSERT INTO kanban_guide_overlays (
                owner_key, slug, ordinal, stage, title, summary, body_md,
                base_git_sha256, rev_no, change_note, updated_by, updated_at
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (owner_key, slug) DO UPDATE SET
                ordinal = EXCLUDED.ordinal,
                stage = EXCLUDED.stage,
                title = EXCLUDED.title,
                summary = EXCLUDED.summary,
                body_md = EXCLUDED.body_md,
                base_git_sha256 = EXCLUDED.base_git_sha256,
                rev_no = EXCLUDED.rev_no,
                change_note = EXCLUDED.change_note,
                updated_by = EXCLUDED.updated_by,
                updated_at = EXCLUDED.updated_at
            """,
            (owner_key, clean_slug, ordinal, stage, title, summary, body_md, base_sha, new_rev, note, actor, now_ts),
        )

        res_list = self.list_harness_guides_in_tx(cur, user, slug=clean_slug, harness_root=harness_root)['guides']
        if not res_list:
            raise error_cls(404, 'guide_not_found', f'未找到看板 Harness 指南: {clean_slug}')
        return res_list[0]

    def build_stage_harness_in_tx(
        self,
        cur,
        user: Any,
        stage_key: str,
        *,
        domain: str = '',
        harness_root: Path | None = None,
    ) -> dict[str, Any] | None:
        norm_stage = self.normalize_guide_slug(stage_key)
        if not norm_stage:
            return None
        res = self.list_harness_guides_in_tx(cur, user, slug=norm_stage, harness_root=harness_root)
        guides = res.get('guides') or []
        if not guides:
            return None
        g = guides[0]
        combined_md = g['combined_md']
        domain_ref = ''
        dom_up = str(domain or '').strip().upper()
        if dom_up in self.domain_references and norm_stage in ('design', 'implement', 'refine', 'agent_review'):
            ref_path, hint_line = self.domain_references[dom_up]
            domain_ref = ref_path
            combined_md = f"{combined_md}\n\n> {hint_line}".strip()
        return {
            'owner': g['owner'],
            'slug': g['slug'],
            'stage': g['stage'],
            'title': g['title'],
            'summary': g['summary'],
            'source_path': g['source_path'],
            'owner_path': g['owner_path'],
            'common_path': g['common_path'],
            'domain_reference': domain_ref,
            'has_overlay': g['has_overlay'],
            'rev_no': g['rev_no'],
            'common_md': g['common_md'],
            'body_md': g['body_md'],
            'combined_md': combined_md,
        }

    def read_harness_reference_doc(
        self,
        rel_path: str,
        *,
        harness_root: Path | None = None,
        error_cls: type[Exception] = ValueError,
    ) -> dict[str, Any]:
        forbidden_msg = '仅允许读取 Harness profile references 目录下的 Markdown 参考文档'
        raw = str(rel_path or '').strip().replace('\\', '/')
        if not raw or '\x00' in raw:
            _raise_ref_error(error_cls, 422, 'invalid_reference_path', '参考文档路径不能为空')
        while raw.startswith('./'):
            raw = raw[2:]
        prefix = self.source_prefix.rstrip('/') + '/'
        if raw.startswith(prefix):
            raw = raw[len(prefix):]
        raw_path = Path(raw)
        raw_parts = raw_path.parts
        if raw.startswith('/') or '..' in raw_parts or '.' in raw_parts:
            _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
        if (
            len(raw_parts) < 4
            or raw_parts[0] != 'profiles'
            or raw_parts[2] != 'references'
            or not re.fullmatch(r'[A-Za-z0-9._-]+', raw_parts[1])
        ):
            _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
        if not raw_parts[-1].lower().endswith('.md'):
            _raise_ref_error(error_cls, 403, 'forbidden_reference_path', '仅支持预览 Markdown (.md) 参考文档')

        req_profile = raw_parts[1]
        rel_subpath = Path(*raw_parts[3:])
        root = (harness_root or self.root).resolve()
        profiles_raw = root / 'profiles'
        if profiles_raw.is_symlink() or not profiles_raw.is_dir():
            _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
        profiles_root = profiles_raw.resolve()
        try:
            profiles_rel = profiles_root.relative_to(root)
        except ValueError:
            _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)
        if profiles_rel.parts != ('profiles',):
            _raise_ref_error(error_cls, 403, 'forbidden_reference_path', forbidden_msg)

        resolved = _resolve_profile_reference_file(
            profiles_root, req_profile, rel_subpath, error_cls=error_cls,
        )
        if resolved is None and req_profile != 'default':
            resolved = _resolve_profile_reference_file(
                profiles_root, 'default', rel_subpath, error_cls=error_cls,
            )
        if resolved is None:
            _raise_ref_error(error_cls, 404, 'reference_not_found', f'未找到参考文档: {rel_path}')

        candidate, resolved_rel, resolved_profile = resolved
        raw_bytes = candidate.read_bytes()
        body_md = raw_bytes.decode('utf-8')
        sha256 = hashlib.sha256(raw_bytes).hexdigest()
        mtime_iso = datetime.fromtimestamp(candidate.stat().st_mtime, tz=timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        heading_match = re.search(r'^#\s+(.+)$', body_md, re.M)
        title = heading_match.group(1).strip() if heading_match else candidate.stem
        return {
            'path': f'{prefix}profiles/{resolved_rel.as_posix()}',
            'profile': resolved_profile,
            'filename': candidate.name,
            'title': title,
            'body_md': body_md,
            'sha256': sha256,
            'updated_at': mtime_iso,
        }
