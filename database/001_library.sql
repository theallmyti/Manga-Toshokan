-- New library tables, bounds and default-deny permissions. Leaves the legacy schema alone.
BEGIN;
SET LOCAL search_path = '';

CREATE SCHEMA library_internal;
REVOKE ALL ON SCHEMA library_internal FROM PUBLIC, anon, authenticated, service_role;

-- The accepted URL syntax excludes credentials, non-web schemes and embedded whitespace.
CREATE FUNCTION library_internal.web_link(value text, https_only boolean DEFAULT false)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT value = '' OR (length(value) <= 2048 AND value ~* CASE WHEN https_only
        THEN '^https://[a-z0-9.-]+(:[0-9]{1,5})?([/?#][^[:cntrl:] ]*)?$'
        ELSE '^https?://[a-z0-9.-]+(:[0-9]{1,5})?([/?#][^[:cntrl:] ]*)?$' END)
$$;

-- A bounded list must contain only nonempty strings of the requested maximum length.
CREATE FUNCTION library_internal.text_list(value text[], items integer, size integer)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT cardinality(value) <= items AND NOT EXISTS (
        SELECT 1 FROM unnest(value) AS item WHERE item IS NULL OR length(item) NOT BETWEEN 1 AND size)
$$;

CREATE TABLE public.profiles (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120 AND length(name) <= 120),
    username text NOT NULL CHECK (username COLLATE "C" ~ '^[a-zA-Z0-9]([a-zA-Z0-9._]{1,22}[a-zA-Z0-9])$'
        AND position('..' in username) = 0),
    adult boolean
);
CREATE UNIQUE INDEX profiles_username_casefold ON public.profiles (lower(username COLLATE "C"));

CREATE TABLE public.settings (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    preferences jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(preferences) = 'object'
        AND octet_length(preferences::text) <= 12288 AND NOT (preferences ? 'aiKey')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    changed_cursor bigint NOT NULL CHECK (changed_cursor > 0)
);

CREATE TABLE public.series_entries (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    id text NOT NULL CHECK (id COLLATE "C" ~ '^[a-zA-Z0-9_-]{1,128}$'),
    title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300 AND length(title) <= 300),
    aliases text[] NOT NULL DEFAULT '{}' CHECK (library_internal.text_list(aliases, 20, 300)),
    author text NOT NULL DEFAULT '' CHECK (length(author) <= 200),
    genres text[] NOT NULL DEFAULT '{}' CHECK (library_internal.text_list(genres, 20, 80)),
    status text NOT NULL CHECK (status IN ('reading', 'on_break', 'season_ended', 'completed', 'cancelled')),
    season integer CHECK (season BETWEEN 0 AND 999),
    url text NOT NULL DEFAULT '' CHECK (library_internal.web_link(url)),
    site text NOT NULL DEFAULT '' CHECK (length(site) <= 160),
    cover text NOT NULL DEFAULT '' CHECK (library_internal.web_link(cover, true)),
    new_cover text NOT NULL DEFAULT '' CHECK (library_internal.web_link(new_cover, true)),
    check_state text NOT NULL DEFAULT '' CHECK (check_state IN ('', 'failed', 'match', 'missing')),
    private boolean NOT NULL DEFAULT false,
    trashed_at timestamptz,
    added_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    version bigint NOT NULL CHECK (version > 0),
    PRIMARY KEY (user_id, id)
);
CREATE INDEX series_entries_trash ON public.series_entries (trashed_at) WHERE trashed_at IS NOT NULL;

CREATE TABLE public.progress (
    user_id uuid NOT NULL,
    entry_id text NOT NULL,
    base_chapter numeric NOT NULL CHECK (base_chapter BETWEEN 0 AND 999999.999 AND scale(base_chapter) <= 3),
    chapter numeric NOT NULL CHECK (chapter BETWEEN 0 AND 999999999.999 AND scale(chapter) <= 3),
    version bigint NOT NULL CHECK (version > 0),
    PRIMARY KEY (user_id, entry_id),
    FOREIGN KEY (user_id, entry_id) REFERENCES public.series_entries ON DELETE CASCADE
);

CREATE TABLE public.operations (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    id text NOT NULL CHECK (id COLLATE "C" ~ '^[a-zA-Z0-9_-]{1,128}$'),
    entry_id text,
    incarnation uuid,
    payload_hash bytea NOT NULL CHECK (length(payload_hash) = 32),
    operation_type text NOT NULL CHECK (operation_type IN ('create','edit','delete','settings','add','set','undo')),
    occurred_at_ms bigint NOT NULL CHECK (occurred_at_ms BETWEEN 0 AND 253402300799999),
    reading_type text CHECK (reading_type IN ('add', 'set', 'undo')),
    amount numeric CHECK (amount BETWEEN 0 AND 999999.999 AND scale(amount) <= 3),
    target_id text,
    undone boolean NOT NULL DEFAULT false,
    version bigint NOT NULL CHECK (version > 0),
    chain_base bigint NOT NULL CHECK (chain_base BETWEEN 0 AND version - 1),
    cursor bigint NOT NULL CHECK (cursor > 0),
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, cursor)
);
CREATE INDEX operations_entry_order ON public.operations (user_id, entry_id, incarnation, cursor);

CREATE TABLE public.source_links (
    user_id uuid NOT NULL,
    entry_id text NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    site text NOT NULL CHECK (length(site) <= 160),
    url text NOT NULL DEFAULT '' CHECK (library_internal.web_link(url)),
    external_id text CHECK (length(external_id) <= 160),
    latest_chapter numeric CHECK (latest_chapter BETWEEN 0 AND 999999.999 AND scale(latest_chapter) <= 3),
    checked_at timestamptz,
    PRIMARY KEY (user_id, entry_id, id),
    UNIQUE (user_id, entry_id, site, url),
    FOREIGN KEY (user_id, entry_id) REFERENCES public.series_entries ON DELETE CASCADE
);

CREATE TABLE public.sightings (
    user_id uuid NOT NULL,
    entry_id text NOT NULL,
    source_id uuid NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    chapter numeric NOT NULL CHECK (chapter BETWEEN 0 AND 999999.999 AND scale(chapter) <= 3),
    title text CHECK (length(title) <= 300),
    released_at timestamptz,
    observed_at timestamptz,
    legacy_id text CHECK (length(legacy_id) BETWEEN 1 AND 128),
    PRIMARY KEY (user_id, entry_id, source_id, id),
    UNIQUE (user_id, entry_id, legacy_id),
    FOREIGN KEY (user_id, entry_id, source_id) REFERENCES public.source_links ON DELETE CASCADE
);

CREATE TABLE public.match_candidates (
    user_id uuid NOT NULL,
    entry_id text NOT NULL,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    site text NOT NULL CHECK (length(btrim(site)) BETWEEN 1 AND 160 AND length(site) <= 160),
    url text NOT NULL CHECK (url <> '' AND library_internal.web_link(url)),
    title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300 AND length(title) <= 300),
    decision text CHECK (decision IN ('accepted', 'dismissed')),
    PRIMARY KEY (user_id, entry_id, id),
    UNIQUE (user_id, entry_id, site, url),
    FOREIGN KEY (user_id, entry_id) REFERENCES public.series_entries ON DELETE CASCADE
);

CREATE TABLE public.discoveries (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300 AND length(title) <= 300),
    url text NOT NULL CHECK (url <> '' AND library_internal.web_link(url)),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, url)
);

CREATE TABLE public.feedback (
    user_id uuid NOT NULL,
    discovery_id uuid NOT NULL,
    interested boolean NOT NULL,
    PRIMARY KEY (user_id, discovery_id),
    FOREIGN KEY (user_id, discovery_id) REFERENCES public.discoveries ON DELETE CASCADE
);

CREATE TABLE public.private_unlocks (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    wrong integer NOT NULL DEFAULT 0 CHECK (wrong BETWEEN 0 AND 2),
    waits_used integer NOT NULL DEFAULT 0 CHECK (waits_used BETWEEN 0 AND 4),
    locked_until timestamptz
);

-- Proofs, grants, tombstones and cursors are internal. UUIDs are opaque capability values.
CREATE TABLE library_internal.private_proofs (
    token uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    session_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('signin', 'password_recovery', 'email_code')),
    expires_at timestamptz NOT NULL
);
CREATE INDEX private_proofs_owner ON library_internal.private_proofs (user_id);

CREATE TABLE library_internal.private_grants (
    token uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    session_id uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    UNIQUE (user_id, session_id)
);

CREATE TABLE library_internal.library_clocks (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    cursor bigint NOT NULL CHECK (cursor > 0)
);

CREATE TABLE library_internal.entry_versions (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    id text NOT NULL CHECK (id COLLATE "C" ~ '^[a-zA-Z0-9_-]{1,128}$'),
    incarnation uuid NOT NULL DEFAULT gen_random_uuid(),
    version bigint NOT NULL CHECK (version > 0),
    cursor bigint NOT NULL CHECK (cursor > 0),
    deleted boolean NOT NULL DEFAULT false,
    private boolean NOT NULL DEFAULT false,
    PRIMARY KEY (user_id, id)
);
CREATE INDEX entry_versions_changes ON library_internal.entry_versions (user_id, cursor);

-- FORCE RLS also applies to the migration/function owner. Only that trusted role has a write policy.
DO $$
DECLARE relation regclass;
BEGIN
    FOREACH relation IN ARRAY ARRAY[
        'public.profiles', 'public.settings', 'public.series_entries', 'public.progress', 'public.operations',
        'public.source_links', 'public.sightings', 'public.match_candidates', 'public.discoveries',
        'public.feedback', 'public.private_unlocks', 'library_internal.private_proofs',
        'library_internal.private_grants', 'library_internal.library_clocks', 'library_internal.entry_versions'
    ]::regclass[] LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', relation);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', relation);
        EXECUTE format('REVOKE ALL ON TABLE %s FROM PUBLIC, anon, authenticated, service_role', relation);
        EXECUTE format('CREATE POLICY library_writer ON %s TO %I USING (true) WITH CHECK (true)', relation, current_user);
    END LOOP;
END
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA library_internal FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
