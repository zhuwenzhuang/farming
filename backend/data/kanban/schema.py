"""Reusable PostgreSQL tables and idempotent upgrades for an embedded Kanban board."""
from .contributions import DDL as CONTRIBUTION_DDL
from .harness import OVERLAY_SCHEMA_SQL

KANBAN_DDL = '''
CREATE TABLE IF NOT EXISTS kanban_counters (
    domain text PRIMARY KEY,
    last_seq integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS kanban_items (
    id text PRIMARY KEY,
    domain text NOT NULL,
    seq integer NOT NULL,
    title text NOT NULL,
    column_key text NOT NULL DEFAULT 'backlog',
    stage text NOT NULL DEFAULT '',
    stage_usage jsonb NOT NULL DEFAULT '{}'::jsonb,
    outcome text,
    priority text NOT NULL DEFAULT 'medium',
    value_score integer NOT NULL DEFAULT 50,
    impact_metric text NOT NULL DEFAULT '',
    value_reason text NOT NULL DEFAULT '',
    agent text NOT NULL DEFAULT '',
    owner text NOT NULL DEFAULT '',
    assignee text NOT NULL DEFAULT '',
    assignee_id text NOT NULL DEFAULT '',
    tags jsonb NOT NULL DEFAULT '[]'::jsonb,
    flag text NOT NULL DEFAULT '',
    branch text NOT NULL DEFAULT '',
    summary text NOT NULL DEFAULT '',
    review_md text NOT NULL DEFAULT '',
    context_md text NOT NULL DEFAULT '',
    close_reason text NOT NULL DEFAULT '',
    external_links jsonb NOT NULL DEFAULT '[]'::jsonb,
    cr_locked boolean NOT NULL DEFAULT false,
    cr_lock_reason text NOT NULL DEFAULT '',
    archived boolean NOT NULL DEFAULT false,
    rev_no integer NOT NULL DEFAULT 1,
    version bigint NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    UNIQUE (domain, seq)
);

CREATE TABLE IF NOT EXISTS kanban_revisions (
    id bigserial PRIMARY KEY,
    item_id text NOT NULL REFERENCES kanban_items(id) ON DELETE CASCADE,
    rev_no integer NOT NULL,
    author text NOT NULL,
    change_note text NOT NULL DEFAULT '',
    title text NOT NULL,
    summary text NOT NULL DEFAULT '',
    review_md text NOT NULL DEFAULT '',
    context_md text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL,
    UNIQUE (item_id, rev_no)
);

CREATE TABLE IF NOT EXISTS kanban_comments (
    id bigserial PRIMARY KEY,
    item_id text NOT NULL REFERENCES kanban_items(id) ON DELETE CASCADE,
    kind text NOT NULL DEFAULT 'comment',
    author text NOT NULL,
    body_md text NOT NULL,
    pinned boolean NOT NULL DEFAULT false,
    resolved boolean NOT NULL DEFAULT false,
    archived boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS kanban_links (
    src_id text NOT NULL REFERENCES kanban_items(id) ON DELETE CASCADE,
    rel text NOT NULL,
    dst_id text NOT NULL REFERENCES kanban_items(id) ON DELETE CASCADE,
    note text NOT NULL DEFAULT '',
    created_by text NOT NULL,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (src_id, rel, dst_id)
);

CREATE TABLE IF NOT EXISTS kanban_events (
    id bigserial PRIMARY KEY,
    item_id text NOT NULL REFERENCES kanban_items(id) ON DELETE CASCADE,
    event_type text NOT NULL,
    actor text NOT NULL,
    summary text NOT NULL,
    diff jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS kanban_guides (
    slug text PRIMARY KEY,
    ordinal integer NOT NULL DEFAULT 10,
    stage text NOT NULL,
    title text NOT NULL,
    summary text NOT NULL DEFAULT '',
    body_md text NOT NULL,
    rev_no integer NOT NULL DEFAULT 1,
    updated_by text NOT NULL DEFAULT 'system',
    updated_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS kanban_guide_revisions (
    id bigserial PRIMARY KEY,
    slug text NOT NULL REFERENCES kanban_guides(slug) ON DELETE CASCADE,
    rev_no integer NOT NULL,
    author text NOT NULL,
    change_note text NOT NULL DEFAULT '',
    title text NOT NULL,
    summary text NOT NULL DEFAULT '',
    body_md text NOT NULL,
    created_at timestamptz NOT NULL,
    UNIQUE (slug, rev_no)
);

CREATE TABLE IF NOT EXISTS kanban_link_checks (
    kind text NOT NULL,
    ref_key text NOT NULL,
    status text NOT NULL,
    status_label text NOT NULL,
    is_closed boolean NOT NULL DEFAULT false,
    is_merged boolean NOT NULL DEFAULT false,
    detail text NOT NULL DEFAULT '',
    assignee text NOT NULL DEFAULT '',
    assignee_id text NOT NULL DEFAULT '',
    checked_at timestamptz NOT NULL,
    checked_by text NOT NULL DEFAULT 'system',
    PRIMARY KEY (kind, ref_key)
);

CREATE TABLE IF NOT EXISTS kanban_user_item_prefs (
    user_key text NOT NULL,
    item_id text NOT NULL REFERENCES kanban_items(id) ON DELETE CASCADE,
    muted boolean NOT NULL DEFAULT false,
    reason text NOT NULL DEFAULT '',
    pinned boolean NOT NULL DEFAULT false,
    pinned_at timestamptz,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (user_key, item_id)
);
DO $$
BEGIN
    IF to_regclass('kanban_items_board_idx') IS NULL THEN
        CREATE INDEX kanban_items_board_idx ON kanban_items(archived, column_key, priority, updated_at DESC, id ASC);
    END IF;
    IF to_regclass('kanban_items_domain_idx') IS NULL THEN
        CREATE INDEX kanban_items_domain_idx ON kanban_items(domain, seq DESC);
    END IF;
    IF to_regclass('kanban_revisions_item_idx') IS NULL THEN
        CREATE INDEX kanban_revisions_item_idx ON kanban_revisions(item_id, rev_no DESC);
    END IF;
    IF to_regclass('kanban_comments_item_idx') IS NULL THEN
        CREATE INDEX kanban_comments_item_idx ON kanban_comments(item_id, archived, pinned DESC, created_at ASC, id ASC);
    END IF;
    IF to_regclass('kanban_links_dst_idx') IS NULL THEN
        CREATE INDEX kanban_links_dst_idx ON kanban_links(dst_id, rel);
    END IF;
    IF to_regclass('kanban_events_item_idx') IS NULL THEN
        CREATE INDEX kanban_events_item_idx ON kanban_events(item_id, created_at DESC, id DESC);
    END IF;
    IF to_regclass('kanban_user_item_prefs_user_idx') IS NULL THEN
        CREATE INDEX kanban_user_item_prefs_user_idx ON kanban_user_item_prefs(user_key, muted, updated_at DESC);
    END IF;
END $$;
'''


def ensure_board_schema(cur):
    """Install the shared schema in the caller's transaction, serialized with other initializers."""
    cur.execute('SELECT pg_advisory_xact_lock(%s)', (728194029,))
    cur.execute(KANBAN_DDL)
    cur.execute(OVERLAY_SCHEMA_SQL)
    cur.execute(CONTRIBUTION_DDL)
    cur.execute(
        """
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_items'::regclass AND attname = 'review_md' AND NOT attisdropped) THEN
                ALTER TABLE kanban_items ADD COLUMN review_md text NOT NULL DEFAULT '';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_items'::regclass AND attname = 'value_score' AND NOT attisdropped) THEN
                ALTER TABLE kanban_items ADD COLUMN value_score integer NOT NULL DEFAULT 50;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_items'::regclass AND attname = 'impact_metric' AND NOT attisdropped) THEN
                ALTER TABLE kanban_items ADD COLUMN impact_metric text NOT NULL DEFAULT '';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_items'::regclass AND attname = 'value_reason' AND NOT attisdropped) THEN
                ALTER TABLE kanban_items ADD COLUMN value_reason text NOT NULL DEFAULT '';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_items'::regclass AND attname = 'transition_reason' AND NOT attisdropped) THEN
                ALTER TABLE kanban_items ADD COLUMN transition_reason text NOT NULL DEFAULT '';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_items'::regclass AND attname = 'review_scope' AND NOT attisdropped) THEN
                ALTER TABLE kanban_items ADD COLUMN review_scope text NOT NULL DEFAULT '';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_items'::regclass AND attname = 'assignee' AND NOT attisdropped) THEN
                ALTER TABLE kanban_items ADD COLUMN assignee text NOT NULL DEFAULT '';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_items'::regclass AND attname = 'assignee_id' AND NOT attisdropped) THEN
                ALTER TABLE kanban_items ADD COLUMN assignee_id text NOT NULL DEFAULT '';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_items'::regclass AND attname = 'stage' AND NOT attisdropped) THEN
                ALTER TABLE kanban_items ADD COLUMN stage text NOT NULL DEFAULT '';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_items'::regclass AND attname = 'stage_usage' AND NOT attisdropped) THEN
                ALTER TABLE kanban_items ADD COLUMN stage_usage jsonb NOT NULL DEFAULT '{}'::jsonb;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_items'::regclass AND attname = 'cr_locked' AND NOT attisdropped) THEN
                ALTER TABLE kanban_items ADD COLUMN cr_locked boolean NOT NULL DEFAULT false;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_items'::regclass AND attname = 'cr_lock_reason' AND NOT attisdropped) THEN
                ALTER TABLE kanban_items ADD COLUMN cr_lock_reason text NOT NULL DEFAULT '';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_link_checks'::regclass AND attname = 'assignee' AND NOT attisdropped) THEN
                ALTER TABLE kanban_link_checks ADD COLUMN assignee text NOT NULL DEFAULT '';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_link_checks'::regclass AND attname = 'assignee_id' AND NOT attisdropped) THEN
                ALTER TABLE kanban_link_checks ADD COLUMN assignee_id text NOT NULL DEFAULT '';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_revisions'::regclass AND attname = 'review_md' AND NOT attisdropped) THEN
                ALTER TABLE kanban_revisions ADD COLUMN review_md text NOT NULL DEFAULT '';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_user_item_prefs'::regclass AND attname = 'pinned' AND NOT attisdropped) THEN
                ALTER TABLE kanban_user_item_prefs ADD COLUMN pinned boolean NOT NULL DEFAULT false;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_user_item_prefs'::regclass AND attname = 'pinned_at' AND NOT attisdropped) THEN
                ALTER TABLE kanban_user_item_prefs ADD COLUMN pinned_at timestamptz;
            END IF;
        END $$;
        CREATE INDEX IF NOT EXISTS kanban_user_item_prefs_pin_idx
            ON kanban_user_item_prefs(user_key, pinned, pinned_at DESC);
        """
    )
