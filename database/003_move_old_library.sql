-- Installs the transactional legacy copy and the provenance needed to undo it.
BEGIN;
SET LOCAL search_path = '';

CREATE TABLE library_internal.legacy_imports (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    legacy_id text NOT NULL UNIQUE CHECK (length(legacy_id) BETWEEN 1 AND 128),
    entry_id text NOT NULL,
    source_id uuid NOT NULL,
    imported_cursor bigint NOT NULL,
    PRIMARY KEY (user_id, entry_id)
);
ALTER TABLE library_internal.legacy_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE library_internal.legacy_imports FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE library_internal.legacy_imports FROM PUBLIC, anon, authenticated, service_role;
DO $$
BEGIN
    EXECUTE format('CREATE POLICY library_writer ON library_internal.legacy_imports TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;

-- Reads legacy chapter text exactly as core does. Numeric columns are normalized like JS numbers.
CREATE FUNCTION library_internal.legacy_chapter(value jsonb, optional boolean DEFAULT false) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE input text;
BEGIN
    IF jsonb_typeof(value) = 'number' THEN input := trim_scale(value::numeric)::text;
    ELSE input := regexp_replace(value #>> '{}', '^[[:space:]]+|[[:space:]]+$', '', 'g');
    END IF;
    IF optional AND coalesce(input, '') = '' THEN RETURN NULL; END IF;
    IF input IS NULL OR input COLLATE "C" !~ '^[0-9]{1,6}(\.[0-9]{1,3})?$' THEN
        RAISE EXCEPTION 'Invalid chapter' USING ERRCODE = '22023';
    END IF;
    RETURN input::numeric;
END
$$;

-- Matches core/status.js, including normalized aliases and numbered seasons.
CREATE FUNCTION library_internal.legacy_status(value text, OUT status text, OUT season integer)
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
    normalized text := regexp_replace(lower(regexp_replace(coalesce(value, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g')
        COLLATE "C"), '[_[:space:]]+', ' ', 'g');
    numbered text[];
BEGIN
    numbered := regexp_match(normalized, '^season ([0-9]{1,2}) (ended|completed|finished)$');
    IF numbered IS NOT NULL THEN
        status := 'season_ended';
        season := numbered[1]::integer;
        RETURN;
    END IF;
    status := CASE
        WHEN normalized IN ('ongoing','reading') THEN 'reading'
        WHEN normalized IN ('on break','hiatus','on hold') THEN 'on_break'
        WHEN normalized IN ('completed','finished') THEN 'completed'
        WHEN normalized IN ('axed','cancelled','canceled') THEN 'cancelled'
        WHEN normalized = 'season ended' THEN 'season_ended'
    END;
    IF status IS NULL THEN RAISE EXCEPTION 'Invalid status' USING ERRCODE = '22023'; END IF;
END
$$;

-- Copies both locked legacy tables in one transaction. Optional counts pin an approved input snapshot.
-- Errors identify every rejected source row. Any error rolls back entries, sightings and counters.
CREATE FUNCTION public.move_old_library(expected_entries bigint DEFAULT NULL, expected_sightings bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET timezone = 'UTC' AS $$
DECLARE
    legacy record;
    account_id uuid;
    tracking library_internal.legacy_imports%ROWTYPE;
    entry_key text;
    source_key uuid;
    import_cursor bigint;
    added timestamptz;
    checked timestamptz;
    chapter numeric;
    latest numeric;
    site text;
    saved_url text;
    saved_cover text;
    status_key text;
    season_number integer;
    errors jsonb := '[]'::jsonb;
    reason text;
    constraint_name text;
    entry_count bigint;
    sighting_count bigint;
    moved_entries bigint := 0;
    moved_sightings bigint := 0;
BEGIN
    LOCK TABLE public.manga, public.chapters IN SHARE MODE;
    LOCK TABLE library_internal.legacy_imports IN SHARE ROW EXCLUSIVE MODE;
    SELECT count(*) INTO entry_count FROM public.manga;
    SELECT count(*) INTO sighting_count FROM public.chapters;
    IF (expected_entries IS NOT NULL AND expected_entries <> entry_count) OR
        (expected_sightings IS NOT NULL AND expected_sightings <> sighting_count) THEN
        RAISE EXCEPTION 'Legacy input counts do not match' USING ERRCODE = '22023',
            DETAIL = jsonb_build_object('entries', entry_count, 'sightings', sighting_count)::text;
    END IF;
    FOR account_id IN SELECT DISTINCT m.user_id FROM public.manga m WHERE m.user_id IS NOT NULL ORDER BY m.user_id LOOP
        PERFORM library_internal.lock_account(account_id);
    END LOOP;

    FOR legacy IN SELECT m.id::text AS key, m.user_id, to_jsonb(m) AS data FROM public.manga m ORDER BY m.id LOOP
        BEGIN
            IF legacy.user_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = legacy.user_id) THEN
                RAISE EXCEPTION 'Invalid owner' USING ERRCODE = '22023';
            END IF;
            reason := 'chapter';
            chapter := library_internal.legacy_chapter(legacy.data->'chapter');
            reason := 'last known chapter';
            latest := library_internal.legacy_chapter(legacy.data->'last_known_chapter', true);
            reason := 'status';
            SELECT s.status, s.season INTO status_key, season_number FROM library_internal.legacy_status(legacy.data->>'status') s;
            reason := 'created date';
            added := (legacy.data->>'created_at')::timestamptz;
            IF added IS NULL OR NOT isfinite(added) OR added < '1970-01-01 UTC'::timestamptz THEN
                RAISE EXCEPTION 'Invalid added date' USING ERRCODE = '22023';
            END IF;
            reason := 'last checked date';
            checked := (legacy.data->>'last_checked_at')::timestamptz;
            IF checked IS NOT NULL AND (NOT isfinite(checked) OR checked < '1970-01-01 UTC'::timestamptz) THEN
                RAISE EXCEPTION 'Invalid last checked date' USING ERRCODE = '22023';
            END IF;
            IF latest IS NULL THEN checked := NULL; END IF;
            reason := 'saved URL or cover';
            saved_url := coalesce(btrim(legacy.data->>'url'), '');
            saved_cover := coalesce(btrim(legacy.data->>'cover_url'), '');
            IF NOT library_internal.web_link(saved_url) OR NOT library_internal.web_link(saved_cover, true) THEN
                RAISE EXCEPTION 'Invalid saved URL or cover' USING ERRCODE = '22023';
            END IF;
            reason := 'title or site metadata';
            site := coalesce(nullif(btrim(legacy.data->>'source'), ''),
                substring(saved_url from '^https?://([a-zA-Z0-9.-]+)'), '');
            IF length(btrim(legacy.data->>'title')) NOT BETWEEN 1 AND 300 OR
                length(legacy.data->>'title') > 300 OR legacy.data->>'title' IS NULL OR
                length(site) > 160 OR length(legacy.data->>'mangadex_id') > 160 THEN
                RAISE EXCEPTION 'Invalid title or site metadata' USING ERRCODE = '22023';
            END IF;

            reason := 'import provenance';
            SELECT i.* INTO tracking FROM library_internal.legacy_imports i WHERE i.legacy_id = legacy.key;
            IF FOUND THEN
                IF tracking.user_id <> legacy.user_id OR NOT EXISTS (
                    SELECT 1 FROM public.series_entries e WHERE e.user_id = tracking.user_id AND e.id = tracking.entry_id) THEN
                    RAISE EXCEPTION 'Prior import changed owner or was deleted' USING ERRCODE = '22023';
                END IF;
                CONTINUE;
            END IF;
            reason := 'entry quota';
            IF (SELECT count(*) FROM public.series_entries e WHERE e.user_id = legacy.user_id) >= 2000 OR
                (SELECT count(*) FROM library_internal.entry_versions v WHERE v.user_id = legacy.user_id) >= 10000 THEN
                RAISE EXCEPTION 'Entry limit reached' USING ERRCODE = '22023';
            END IF;
            reason := 'entry';
            entry_key := gen_random_uuid()::text;
            INSERT INTO public.series_entries (user_id, id, title, status, season, url, cover, site, added_at, updated_at, version)
                VALUES (legacy.user_id, entry_key, legacy.data->>'title', status_key, season_number, saved_url, saved_cover, site, added, added, 1);
            INSERT INTO public.progress (user_id, entry_id, chapter, base_chapter, version)
                VALUES (legacy.user_id, entry_key, chapter, chapter, 1);
            INSERT INTO public.source_links (user_id, entry_id, site, url, external_id, latest_chapter, checked_at)
                VALUES (legacy.user_id, entry_key, site, saved_url, legacy.data->>'mangadex_id', latest, checked)
                RETURNING id INTO source_key;
            INSERT INTO library_internal.entry_versions (user_id, id, version, cursor)
                VALUES (legacy.user_id, entry_key, 1, library_internal.next_cursor(legacy.user_id))
                RETURNING cursor INTO import_cursor;
            INSERT INTO library_internal.legacy_imports (user_id, legacy_id, entry_id, source_id, imported_cursor)
                VALUES (legacy.user_id, legacy.key, entry_key, source_key, import_cursor);
            moved_entries := moved_entries + 1;
        EXCEPTION WHEN data_exception OR integrity_constraint_violation THEN
            GET STACKED DIAGNOSTICS constraint_name = CONSTRAINT_NAME;
            errors := errors || jsonb_build_array(jsonb_build_object('table', 'manga', 'id', legacy.key,
                'field', CASE WHEN SQLERRM = 'Invalid owner' THEN 'owner' ELSE reason END,
                'constraint', nullif(constraint_name, '')));
        END;
    END LOOP;

    FOR legacy IN SELECT c.id::text AS key, c.manga_id::text AS manga_key, to_jsonb(c) AS data
        FROM public.chapters c ORDER BY c.id LOOP
        BEGIN
            reason := 'chapter number';
            chapter := library_internal.legacy_chapter(legacy.data->'chapter_number');
            reason := 'chapter dates';
            added := (legacy.data->>'created_at')::timestamptz;
            checked := (legacy.data->>'release_date')::timestamptz;
            IF (added IS NOT NULL AND NOT isfinite(added)) OR (checked IS NOT NULL AND NOT isfinite(checked)) THEN
                RAISE EXCEPTION 'Invalid chapter dates' USING ERRCODE = '22023';
            END IF;
            reason := 'chapter title';
            IF length(legacy.data->>'title') > 300 THEN RAISE EXCEPTION 'Invalid chapter title' USING ERRCODE = '22023'; END IF;
            reason := 'parent';
            SELECT i.* INTO tracking FROM library_internal.legacy_imports i WHERE i.legacy_id = legacy.manga_key;
            IF NOT FOUND THEN RAISE EXCEPTION 'Missing imported parent' USING ERRCODE = '22023'; END IF;
            IF EXISTS (SELECT 1 FROM public.sightings s WHERE s.user_id = tracking.user_id AND s.entry_id = tracking.entry_id
                AND s.legacy_id = legacy.key) THEN CONTINUE; END IF;
            reason := 'import provenance';
            IF NOT EXISTS (SELECT 1 FROM library_internal.entry_versions v WHERE v.user_id = tracking.user_id
                AND v.id = tracking.entry_id AND v.cursor = tracking.imported_cursor AND NOT v.deleted) THEN
                RAISE EXCEPTION 'Imported series has local changes' USING ERRCODE = '22023';
            END IF;
            reason := 'sighting quota';
            IF (SELECT count(*) FROM public.sightings s WHERE s.user_id = tracking.user_id) >= 50000 THEN
                RAISE EXCEPTION 'Sighting limit reached' USING ERRCODE = '22023';
            END IF;
            reason := 'sighting';
            INSERT INTO public.sightings (user_id, entry_id, source_id, chapter, title, released_at, observed_at, legacy_id)
                VALUES (tracking.user_id, tracking.entry_id, tracking.source_id, chapter, legacy.data->>'title', checked, added, legacy.key);
            PERFORM library_internal.touch_entry(tracking.user_id, tracking.entry_id);
            UPDATE library_internal.legacy_imports i SET imported_cursor = v.cursor
                FROM library_internal.entry_versions v
                WHERE i.user_id = tracking.user_id AND i.entry_id = tracking.entry_id
                    AND v.user_id = i.user_id AND v.id = i.entry_id;
            moved_sightings := moved_sightings + 1;
        EXCEPTION WHEN data_exception OR integrity_constraint_violation THEN
            GET STACKED DIAGNOSTICS constraint_name = CONSTRAINT_NAME;
            errors := errors || jsonb_build_array(jsonb_build_object('table', 'chapters', 'id', legacy.key,
                'field', reason, 'constraint', nullif(constraint_name, '')));
        END;
    END LOOP;

    IF jsonb_array_length(errors) > 0 THEN
        RAISE EXCEPTION 'Unreadable legacy library rows' USING ERRCODE = '22023', DETAIL = errors::text;
    END IF;
    IF (SELECT count(*) FROM library_internal.legacy_imports) <> entry_count OR
        (SELECT count(*) FROM public.sightings s WHERE s.legacy_id IS NOT NULL) <> sighting_count THEN
        RAISE EXCEPTION 'Legacy output counts do not match' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('entries', entry_count, 'sightings', sighting_count,
        'createdEntries', moved_entries, 'createdSightings', moved_sightings);
END
$$;

-- Reverses only pristine import rows. Later owner/checker data makes undo fail atomically.
-- Deleted imported entries leave change tombstones so local caches can remove them.
CREATE FUNCTION public.undo_old_library() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE account_id uuid; tracking library_internal.legacy_imports%ROWTYPE; removed bigint := 0;
BEGIN
    -- Move takes the same locks first, including when neither function has seen an account yet.
    LOCK TABLE public.manga, public.chapters IN SHARE MODE;
    LOCK TABLE library_internal.legacy_imports IN SHARE ROW EXCLUSIVE MODE;
    FOR account_id IN SELECT DISTINCT i.user_id FROM library_internal.legacy_imports i ORDER BY i.user_id LOOP
        PERFORM library_internal.lock_account(account_id);
    END LOOP;
    FOR tracking IN SELECT i.* FROM library_internal.legacy_imports i ORDER BY i.user_id, i.entry_id LOOP
        IF NOT EXISTS (SELECT 1 FROM library_internal.entry_versions v WHERE v.user_id = tracking.user_id
            AND v.id = tracking.entry_id AND v.cursor = tracking.imported_cursor AND NOT v.deleted) OR
            EXISTS (SELECT 1 FROM public.match_candidates m WHERE m.user_id = tracking.user_id AND m.entry_id = tracking.entry_id) OR
            EXISTS (SELECT 1 FROM public.source_links s WHERE s.user_id = tracking.user_id AND s.entry_id = tracking.entry_id
                AND s.id <> tracking.source_id) OR
            EXISTS (SELECT 1 FROM public.sightings s WHERE s.user_id = tracking.user_id AND s.entry_id = tracking.entry_id
                AND s.legacy_id IS NULL) THEN
            RAISE EXCEPTION 'An imported series has changed. Undo left the library intact.' USING ERRCODE = '55000';
        END IF;
        UPDATE library_internal.entry_versions v SET deleted = true, version = v.version + 1,
            cursor = library_internal.next_cursor(tracking.user_id) WHERE v.user_id = tracking.user_id AND v.id = tracking.entry_id;
        DELETE FROM public.series_entries e WHERE e.user_id = tracking.user_id AND e.id = tracking.entry_id;
        DELETE FROM library_internal.legacy_imports i WHERE i.user_id = tracking.user_id AND i.entry_id = tracking.entry_id;
        removed := removed + 1;
    END LOOP;
    RETURN removed;
END
$$;

REVOKE ALL ON FUNCTION library_internal.legacy_chapter(jsonb,boolean), library_internal.legacy_status(text)
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.move_old_library(bigint,bigint), public.undo_old_library()
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.move_old_library(bigint,bigint), public.undo_old_library() TO service_role;
COMMIT;
