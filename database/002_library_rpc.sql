-- Narrow library RPCs, replay-safe progress and account/private row policies.
BEGIN;
SET LOCAL search_path = '';

-- A request without an authenticated subject never enters an account-scoped RPC.
CREATE FUNCTION library_internal.require_user() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE owner_id uuid := auth.uid();
BEGIN
    IF owner_id IS NULL THEN RAISE EXCEPTION 'Sign-in required' USING ERRCODE = '42501'; END IF;
    RETURN owner_id;
END
$$;

-- Malformed optional capabilities are treated as absent.
CREATE FUNCTION library_internal.read_uuid(value text) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT CASE WHEN value COLLATE "C" ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN value::uuid END
$$;

-- Supabase's gateway supplies these signed session claims. The phone cannot issue them.
CREATE FUNCTION library_internal.request_session() RETURNS uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT library_internal.read_uuid(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id')
$$;

-- Takes the same account-scoped transaction lock for writes, proof attempts and coherent pulls.
CREATE FUNCTION library_internal.lock_account(owner_id uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path = '' AS $$
    SELECT pg_advisory_xact_lock(hashtextextended(owner_id::text, 671240))
$$;

-- Allocates a cursor under the account lock. An aborted write does not advance it.
CREATE FUNCTION library_internal.next_cursor(owner_id uuid) RETURNS bigint
LANGUAGE sql VOLATILE SET search_path = '' AS $$
    INSERT INTO library_internal.library_clocks AS c (user_id, cursor) VALUES (owner_id, 1)
    ON CONFLICT (user_id) DO UPDATE SET cursor = c.cursor + 1 RETURNING cursor
$$;

-- A private grant must match the current subject, signed session, token and expiry.
CREATE FUNCTION library_internal.has_private_access(owner_id uuid, access_token uuid) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path = '' AS $$
    SELECT owner_id = auth.uid() AND EXISTS (
        SELECT 1 FROM library_internal.private_grants AS g
        WHERE g.user_id = owner_id AND g.session_id = library_internal.request_session()
            AND g.token = access_token AND g.expires_at > clock_timestamp())
$$;

-- Used by SELECT policies. It reveals no foreign user or token information.
CREATE FUNCTION library_internal.can_read_private(owner_id uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
    SELECT library_internal.has_private_access(owner_id, library_internal.read_uuid(
        nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-private-access'))
$$;

-- Trusted Auth integration calls this only after fresh sign-in or independently verifying recovery.
-- The phone has no execution grant. Proofs are short-lived, single-use and bound to one signed session.
CREATE FUNCTION public.issue_private_proof(owner_id uuid, session_id uuid, proof_kind text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE issued uuid;
BEGIN
    IF owner_id IS NULL OR session_id IS NULL OR proof_kind IS NULL OR
        proof_kind NOT IN ('signin', 'password_recovery', 'email_code') THEN
        RAISE EXCEPTION 'Invalid private proof request' USING ERRCODE = '22023';
    END IF;
    PERFORM library_internal.lock_account(owner_id);
    DELETE FROM library_internal.private_proofs p WHERE p.user_id = owner_id AND p.expires_at <= clock_timestamp();
    IF (SELECT count(*) FROM library_internal.private_proofs p WHERE p.user_id = owner_id) >= 20 THEN
        RAISE EXCEPTION 'Private proof limit reached' USING ERRCODE = '54000';
    END IF;
    INSERT INTO library_internal.private_proofs (user_id, session_id, kind, expires_at)
        VALUES (owner_id, session_id, proof_kind, clock_timestamp() + interval '2 minutes') RETURNING token INTO issued;
    RETURN issued;
END
$$;

-- Tries one proof using the server clock and the core wait ladder. Verified recovery can reset a wait.
CREATE FUNCTION public.try_private_unlock(proof_token uuid DEFAULT NULL, require_recovery boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    owner_id uuid := library_internal.require_user();
    session_key uuid := library_internal.request_session();
    state public.private_unlocks%ROWTYPE;
    proof library_internal.private_proofs%ROWTYPE;
    checked_at timestamptz;
    grant_token uuid;
    expiry timestamptz;
BEGIN
    IF session_key IS NULL THEN RAISE EXCEPTION 'Sign-in session required' USING ERRCODE = '42501'; END IF;
    PERFORM library_internal.lock_account(owner_id);
    checked_at := clock_timestamp();
    INSERT INTO public.private_unlocks (user_id) VALUES (owner_id) ON CONFLICT DO NOTHING;
    SELECT u.* INTO state FROM public.private_unlocks u WHERE u.user_id = owner_id FOR UPDATE;
    SELECT p.* INTO proof FROM library_internal.private_proofs p
        WHERE p.user_id = owner_id AND p.session_id = session_key AND p.token = proof_token AND p.expires_at > checked_at
            AND (NOT coalesce(require_recovery, false) OR p.kind IN ('password_recovery', 'email_code'));

    IF state.locked_until > checked_at AND coalesce(proof.kind, 'signin') = 'signin' THEN
        RETURN jsonb_build_object('ok', false, 'triesLeft', 0, 'waitUntil', state.locked_until);
    END IF;
    IF proof.token IS NOT NULL THEN
        DELETE FROM library_internal.private_proofs p WHERE p.token = proof.token;
        DELETE FROM library_internal.private_grants g WHERE g.user_id = owner_id
            AND (g.expires_at <= checked_at OR g.session_id = session_key);
        IF (SELECT count(*) FROM library_internal.private_grants g WHERE g.user_id = owner_id) >= 20 THEN
            RAISE EXCEPTION 'Private session limit reached' USING ERRCODE = '54000';
        END IF;
        UPDATE public.private_unlocks SET wrong = 0, waits_used = 0, locked_until = NULL WHERE user_id = owner_id;
        expiry := checked_at + interval '5 minutes';
        INSERT INTO library_internal.private_grants (user_id, session_id, expires_at)
            VALUES (owner_id, session_key, expiry) RETURNING token INTO grant_token;
        RETURN jsonb_build_object('ok', true, 'token', grant_token, 'expiresAt', expiry);
    END IF;

    state.wrong := state.wrong + 1;
    IF state.waits_used > 0 OR state.wrong >= 3 THEN
        state.locked_until := checked_at + CASE state.waits_used
            WHEN 0 THEN interval '5 minutes' WHEN 1 THEN interval '15 minutes'
            WHEN 2 THEN interval '30 minutes' ELSE interval '1 day' END;
        state.waits_used := least(4, state.waits_used + 1);
        state.wrong := 0;
    ELSE
        state.locked_until := NULL;
    END IF;
    UPDATE public.private_unlocks SET wrong = state.wrong, waits_used = state.waits_used, locked_until = state.locked_until
        WHERE user_id = owner_id;
    RETURN jsonb_build_object('ok', false, 'triesLeft', CASE WHEN state.locked_until IS NULL THEN 3 - state.wrong ELSE 0 END,
        'waitUntil', state.locked_until);
END
$$;

-- Revokes only the caller's token on the caller's current signed session.
CREATE FUNCTION public.lock_private(access_token uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE owner_id uuid := library_internal.require_user();
BEGIN
    PERFORM library_internal.lock_account(owner_id);
    DELETE FROM library_internal.private_grants g WHERE g.user_id = owner_id
        AND g.session_id = library_internal.request_session() AND g.token = access_token;
END
$$;

-- Updates only the caller's profile. The unique case-folded index arbitrates concurrent claims.
CREATE FUNCTION public.save_profile(display_name text, desired_username text, is_adult boolean DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE owner_id uuid := library_internal.require_user();
BEGIN
    INSERT INTO public.profiles (user_id, name, username, adult)
        VALUES (owner_id, btrim(display_name), btrim(desired_username), is_adult)
    ON CONFLICT (user_id) DO UPDATE SET name = excluded.name, username = excluded.username, adult = excluded.adult;
    RETURN jsonb_build_object('name', btrim(display_name), 'username', btrim(desired_username), 'adult', is_adult);
END
$$;

-- Validates a JSON object against a fixed allowlist.
CREATE FUNCTION library_internal.only_keys(data jsonb, allowed text[]) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
    IF coalesce(jsonb_typeof(data), '') <> 'object' THEN RETURN false; END IF;
    RETURN NOT EXISTS (SELECT 1 FROM jsonb_object_keys(data) AS field WHERE NOT field = ANY(allowed));
END
$$;

-- Validates a bounded integer expressed as a JSON number.
CREATE FUNCTION library_internal.uint(data jsonb, maximum bigint) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE value numeric;
BEGIN
    IF data IS NULL OR jsonb_typeof(data) <> 'number' THEN
        RAISE EXCEPTION 'Invalid integer' USING ERRCODE = '22023';
    END IF;
    value := data::numeric;
    IF value < 0 OR value > maximum OR trunc(value) <> value THEN
        RAISE EXCEPTION 'Invalid integer' USING ERRCODE = '22023';
    END IF;
    RETURN value::bigint;
END
$$;

-- Converts an optional app millisecond timestamp without accepting strings.
CREATE FUNCTION library_internal.from_ms(data jsonb) RETURNS timestamptz
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT CASE WHEN data IS NULL OR data = 'null'::jsonb THEN NULL
        ELSE to_timestamp(library_internal.uint(data, 253402300799999)::double precision / 1000) END
$$;

-- Formats a stored timestamp for the shared app entry shape.
CREATE FUNCTION library_internal.to_ms(data timestamptz) RETURNS bigint
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT trunc(extract(epoch FROM data) * 1000)::bigint
$$;

-- Reads numeric chapters accepted by app operations. SQL numeric arithmetic keeps decimals exact.
CREATE FUNCTION library_internal.chapter(data jsonb) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE value numeric;
BEGIN
    IF data IS NULL OR jsonb_typeof(data) <> 'number' THEN
        RAISE EXCEPTION 'Invalid chapter number' USING ERRCODE = '22023';
    END IF;
    value := trim_scale(data::numeric);
    IF value NOT BETWEEN 0 AND 999999.999 OR scale(value) > 3 THEN
        RAISE EXCEPTION 'Invalid chapter number' USING ERRCODE = '22023';
    END IF;
    RETURN value;
END
$$;

-- Reads and bounds a JSON string list before an entry is stored.
CREATE FUNCTION library_internal.string_array(data jsonb, max_length integer) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
    IF data IS NULL THEN RETURN '{}'::text[]; END IF;
    IF jsonb_typeof(data) <> 'array' OR jsonb_array_length(data) > 20 OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(data) AS item WHERE jsonb_typeof(item) <> 'string' OR
            length(item #>> '{}') NOT BETWEEN 1 AND max_length
    ) THEN RAISE EXCEPTION 'Invalid entry list' USING ERRCODE = '22023'; END IF;
    RETURN ARRAY(SELECT jsonb_array_elements_text(data));
END
$$;

-- Validates every locally syncable preference. The phone-only AI key is excluded.
CREATE FUNCTION library_internal.check_settings(data jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE site_row jsonb;
BEGIN
    IF NOT library_internal.only_keys(data, ARRAY['theme','background','bar','vibration','coverLimit','quiet','icon','blurredSearch','sites'])
        OR octet_length(data::text) > 12288 OR EXISTS (
            SELECT 1 FROM jsonb_each(data) AS f(key, value)
            WHERE key = ANY(ARRAY['theme','background','bar','vibration','icon'])
                AND (jsonb_typeof(value) <> 'string' OR length(value #>> '{}') > 128)
        ) OR (data ? 'theme' AND (data->>'theme') NOT IN ('system','light','dark'))
          OR (data ? 'bar' AND (data->>'bar') NOT IN ('floating','attached'))
          OR (data ? 'vibration' AND (data->>'vibration') NOT IN ('off','light','medium','normal','strong'))
          OR (data ? 'blurredSearch' AND jsonb_typeof(data->'blurredSearch') NOT IN ('boolean','null')) THEN
        RAISE EXCEPTION 'Invalid preferences' USING ERRCODE = '22023';
    END IF;
    IF data ? 'coverLimit' AND library_internal.uint(data->'coverLimit', 524288000) < 52428800 THEN
        RAISE EXCEPTION 'Invalid cover limit' USING ERRCODE = '22023';
    END IF;
    IF data ? 'quiet' THEN
        IF NOT library_internal.only_keys(data->'quiet', ARRAY['on','start','end']) OR
            NOT (data->'quiet' ?& ARRAY['on','start','end']) OR jsonb_typeof(data#>'{quiet,on}') <> 'boolean' THEN
            RAISE EXCEPTION 'Invalid quiet hours' USING ERRCODE = '22023';
        END IF;
        PERFORM library_internal.uint(data#>'{quiet,start}', 1439), library_internal.uint(data#>'{quiet,end}', 1439);
    END IF;
    IF data ? 'sites' THEN
        IF jsonb_typeof(data->'sites') <> 'array' OR jsonb_array_length(data->'sites') > 20 THEN
            RAISE EXCEPTION 'Invalid saved sites' USING ERRCODE = '22023';
        END IF;
        FOR site_row IN SELECT jsonb_array_elements(data->'sites') LOOP
            IF NOT library_internal.only_keys(site_row, ARRAY['name','url']) OR NOT (site_row ?& ARRAY['name','url'])
                OR jsonb_typeof(site_row->'name') <> 'string' OR jsonb_typeof(site_row->'url') <> 'string'
                OR length(site_row->>'name') NOT BETWEEN 1 AND 160 OR site_row->>'url' = ''
                OR NOT library_internal.web_link(site_row->>'url') THEN
                RAISE EXCEPTION 'Invalid saved site' USING ERRCODE = '22023';
            END IF;
        END LOOP;
    END IF;
END
$$;

-- Returns the app's editable metadata and dates without adding chapter or checker payloads.
CREATE FUNCTION library_internal.entry_metadata(item public.series_entries) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT jsonb_build_object('id', item.id, 'title', item.title, 'aliases', item.aliases, 'author', item.author,
        'genres', item.genres, 'status', item.status, 'season', item.season, 'url', item.url, 'site', item.site,
        'cover', item.cover, 'newCover', item.new_cover, 'private', item.private, 'check', item.check_state,
        'addedAt', library_internal.to_ms(item.added_at), 'updatedAt', library_internal.to_ms(item.updated_at),
        'trashedAt', library_internal.to_ms(item.trashed_at), 'version', item.version)
$$;

-- Persists validated entry metadata. Existing checker status is passed only by trusted internal callers.
CREATE FUNCTION library_internal.write_entry(owner_id uuid, entry_id text, data jsonb, at_time timestamptz, new_version bigint)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM jsonb_each(data) AS f(key, value)
        WHERE key = ANY(ARRAY['title','author','status','url','site','cover','newCover','check']) AND jsonb_typeof(value) <> 'string'
    ) OR (data ? 'private' AND jsonb_typeof(data->'private') <> 'boolean') THEN
        RAISE EXCEPTION 'Invalid entry fields' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.series_entries (user_id, id, title, aliases, author, genres, status, season, url, site, cover,
        new_cover, check_state, private, trashed_at, added_at, updated_at, version)
    VALUES (owner_id, entry_id, data->>'title', library_internal.string_array(data->'aliases', 300),
        coalesce(data->>'author', ''), library_internal.string_array(data->'genres', 80), coalesce(data->>'status', 'reading'),
        CASE WHEN data->>'season' IS NOT NULL THEN library_internal.uint(data->'season', 999)::int END,
        coalesce(data->>'url', ''), coalesce(data->>'site', ''), coalesce(data->>'cover', ''), coalesce(data->>'newCover', ''),
        coalesce(data->>'check', ''), coalesce((data->>'private')::boolean, false),
        CASE WHEN data->>'trashedAt' IS NOT NULL THEN least(library_internal.from_ms(data->'trashedAt'), clock_timestamp()) END,
        coalesce(library_internal.from_ms(data->'addedAt'), at_time), at_time, new_version)
    ON CONFLICT (user_id, id) DO UPDATE SET title = excluded.title, aliases = excluded.aliases, author = excluded.author,
        genres = excluded.genres, status = excluded.status, season = excluded.season, url = excluded.url,
        site = excluded.site, cover = excluded.cover, new_cover = excluded.new_cover, check_state = excluded.check_state,
        private = excluded.private, trashed_at = excluded.trashed_at, added_at = excluded.added_at,
        updated_at = excluded.updated_at, version = excluded.version;
END
$$;

-- Produces the current visible entry, including checker-owned site numbers.
CREATE FUNCTION library_internal.entry_snapshot(item public.series_entries) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT library_internal.entry_metadata(item) ||
        jsonb_build_object('chapter', p.chapter,
            'sources', coalesce((SELECT jsonb_agg(jsonb_build_object('site', s.site, 'url', s.url, 'chapter', s.latest_chapter,
                'checkedAt', library_internal.to_ms(s.checked_at)) ORDER BY s.site, s.url)
                FROM public.source_links s WHERE s.user_id = item.user_id AND s.entry_id = item.id), '[]'::jsonb),
            'known', coalesce((SELECT jsonb_agg(DISTINCT s.chapter ORDER BY s.chapter) FROM public.sightings s
                WHERE s.user_id = item.user_id AND s.entry_id = item.id), '[]'::jsonb))
    FROM public.progress p WHERE p.user_id = item.user_id AND p.entry_id = item.id
$$;

-- Replays after undo using the last surviving Set and every later surviving Add.
CREATE FUNCTION library_internal.replay_chapter(owner_id uuid, for_entry text, generation uuid, base numeric)
RETURNS numeric LANGUAGE sql STABLE SET search_path = '' AS $$
    WITH latest_set AS (
        SELECT o.amount, o.cursor FROM public.operations o
        WHERE o.user_id = owner_id AND o.entry_id = for_entry AND o.incarnation = generation
            AND o.reading_type = 'set' AND NOT o.undone ORDER BY o.cursor DESC LIMIT 1
    )
    SELECT coalesce((SELECT amount FROM latest_set), base) + coalesce((
        SELECT sum(o.amount) FROM public.operations o
        WHERE o.user_id = owner_id AND o.entry_id = for_entry AND o.incarnation = generation AND NOT o.undone
            AND o.reading_type = 'add' AND o.cursor > coalesce((SELECT cursor FROM latest_set), 0)), 0)
$$;

-- Applies one app operation or returns an owner-visible conflict. Rejected IDs are not reserved.
CREATE FUNCTION public.apply_operation(op jsonb, private_access uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    owner_id uuid := library_internal.require_user();
    op_id text := op->>'id';
    entry_key text := op->>'entryId';
    op_type text := op->>'type';
    op_time_ms bigint;
    op_time timestamptz;
    operation_hash bytea;
    previous public.operations%ROWTYPE;
    predecessor public.operations%ROWTYPE;
    tracker library_internal.entry_versions%ROWTYPE;
    item public.series_entries%ROWTYPE;
    version_expected bigint;
    version_next bigint;
    chain_base bigint;
    cursor_next bigint;
    generation uuid;
    editable text[] := ARRAY['title','aliases','author','genres','status','season','url','site','cover','newCover','private','trashedAt','addedAt'];
    patch jsonb;
    reading jsonb;
    reading_type text;
    reading_amount numeric;
    reading_target text;
    baseline numeric;
    settings_doc jsonb;
    is_private boolean;
BEGIN
    IF op_id IS NULL OR op_id COLLATE "C" !~ '^[a-zA-Z0-9_-]{1,128}$'
        OR jsonb_typeof(op->'id') <> 'string' OR octet_length(op::text) > 24576 OR op_type IS NULL
        OR op_type NOT IN ('create','edit','delete','settings','add','set','undo') THEN
        RAISE EXCEPTION 'Invalid operation' USING ERRCODE = '22023';
    END IF;
    IF NOT library_internal.only_keys(op, ARRAY['id','entryId','type','at','version','after'] || CASE op_type
        WHEN 'create' THEN ARRAY['entry'] WHEN 'edit' THEN ARRAY['patch','progress']
        WHEN 'settings' THEN ARRAY['patch'] WHEN 'delete' THEN '{}'::text[]
        ELSE ARRAY['value','targetId'] END) OR (op->>'after' IS NOT NULL AND
        (jsonb_typeof(op->'after') <> 'string' OR (op->>'after') COLLATE "C" !~ '^[a-zA-Z0-9_-]{1,128}$')) THEN
        RAISE EXCEPTION 'Invalid operation fields' USING ERRCODE = '22023';
    END IF;
    version_expected := library_internal.uint(op->'version', 9007199254740991);
    op_time_ms := library_internal.uint(op->'at', 253402300799999);
    op_time := to_timestamp(op_time_ms::double precision / 1000);
    operation_hash := sha256(convert_to(op::text, 'UTF8'));

    PERFORM library_internal.lock_account(owner_id);
    SELECT o.* INTO previous FROM public.operations o WHERE o.user_id = owner_id AND o.id = op_id;
    IF FOUND THEN
        IF previous.payload_hash <> operation_hash THEN RAISE EXCEPTION 'Operation ID reused' USING ERRCODE = '22023'; END IF;
        RETURN jsonb_build_object('ok', true);
    END IF;

    IF op_type = 'settings' THEN
        IF NOT (op ? 'entryId') OR op->'entryId' <> 'null'::jsonb THEN
            RAISE EXCEPTION 'Invalid settings operation' USING ERRCODE = '22023';
        END IF;
        PERFORM library_internal.check_settings(op->'patch');
        SELECT s.preferences, s.version INTO settings_doc, version_next FROM public.settings s WHERE s.user_id = owner_id;
        settings_doc := coalesce(settings_doc, '{}'::jsonb) || (op->'patch');
        PERFORM library_internal.check_settings(settings_doc);
        version_next := coalesce(version_next, 0) + 1;
        chain_base := version_next - 1;
    ELSE
        IF entry_key IS NULL OR jsonb_typeof(op->'entryId') <> 'string'
            OR entry_key COLLATE "C" !~ '^[a-zA-Z0-9_-]{1,128}$' THEN
            RAISE EXCEPTION 'Invalid entry ID' USING ERRCODE = '22023';
        END IF;
        SELECT v.* INTO tracker FROM library_internal.entry_versions v WHERE v.user_id = owner_id AND v.id = entry_key FOR UPDATE;
        SELECT e.* INTO item FROM public.series_entries e WHERE e.user_id = owner_id AND e.id = entry_key FOR UPDATE;

        IF item.private AND NOT library_internal.has_private_access(owner_id, private_access) THEN
            RETURN jsonb_build_object('conflict', true, 'entry', NULL);
        END IF;
        patch := CASE op_type WHEN 'create' THEN op->'entry' WHEN 'edit' THEN op->'patch' END;
        IF op_type = 'create' AND (NOT library_internal.only_keys(patch,
                editable || ARRAY['id','chapter','version','updatedAt','check','known','sources']) OR
                (patch ? 'id' AND patch->>'id' IS DISTINCT FROM entry_key) OR
                coalesce(patch->'check', '""'::jsonb) <> '""'::jsonb OR
                coalesce(patch->'known', '[]'::jsonb) <> '[]'::jsonb OR coalesce(patch->'sources', '[]'::jsonb) <> '[]'::jsonb) THEN
            RAISE EXCEPTION 'Invalid new entry fields' USING ERRCODE = '22023';
        ELSIF op_type = 'edit' AND NOT library_internal.only_keys(patch, editable) THEN
            RAISE EXCEPTION 'Invalid editable fields' USING ERRCODE = '22023';
        END IF;
        IF patch->'private' = 'true'::jsonb AND
            (op_type = 'create' OR patch <> '{"private":true}'::jsonb OR
                (op ? 'progress' AND op->'progress' <> 'null'::jsonb)) AND
            NOT library_internal.has_private_access(owner_id, private_access) THEN
            RETURN jsonb_build_object('conflict', true, 'entry', NULL);
        END IF;
        SELECT o.* INTO predecessor FROM public.operations o
            WHERE o.user_id = owner_id AND o.entry_id = entry_key AND o.id = op->>'after';
        IF version_expected BETWEEN predecessor.chain_base AND predecessor.version THEN
            version_expected := predecessor.version;
        END IF;
        IF (op_type = 'create' AND item.id IS NOT NULL) OR (op_type <> 'create' AND item.id IS NULL) OR
            (op_type NOT IN ('add','undo') AND version_expected <> coalesce(tracker.version, 0)) THEN
            RETURN jsonb_build_object('conflict', true, 'entry', library_internal.entry_snapshot(item));
        END IF;
        version_next := coalesce(tracker.version, 0) + 1;
        -- Only an uninterrupted local chain can carry a version across multiple queued changes.
        chain_base := CASE WHEN predecessor.version = version_next - 1 THEN predecessor.chain_base ELSE version_next - 1 END;
        generation := tracker.incarnation;
        IF op_type = 'create' THEN
            IF (SELECT count(*) FROM public.series_entries e WHERE e.user_id = owner_id) >= 2000 OR
                (tracker.id IS NULL AND (SELECT count(*) FROM library_internal.entry_versions v WHERE v.user_id = owner_id) >= 10000) THEN
                RAISE EXCEPTION 'Entry limit reached' USING ERRCODE = '54000';
            END IF;
            generation := gen_random_uuid();
            baseline := library_internal.chapter(coalesce(patch->'chapter', '0'::jsonb));
        ELSIF op_type = 'edit' AND op ? 'progress' AND op->'progress' <> 'null'::jsonb THEN
            reading := op->'progress';
            IF NOT library_internal.only_keys(reading, ARRAY['id','entryId','at','type','value','targetId'])
                OR reading->>'id' IS DISTINCT FROM op_id OR reading->>'entryId' IS DISTINCT FROM entry_key
                OR reading->'at' IS DISTINCT FROM op->'at' OR coalesce(reading->>'type', '') NOT IN ('set','undo') THEN
                RAISE EXCEPTION 'Invalid edit progress' USING ERRCODE = '22023';
            END IF;
        ELSIF op_type IN ('add','set','undo') THEN
            reading := op;
        END IF;
        reading_type := reading->>'type';
        IF reading_type IN ('add','set') THEN
            reading_amount := library_internal.chapter(reading->'value');
            IF reading->>'targetId' IS NOT NULL THEN RAISE EXCEPTION 'Unexpected undo target' USING ERRCODE = '22023'; END IF;
        ELSIF reading_type = 'undo' THEN
            reading_target := reading->>'targetId';
            IF reading->>'value' IS NOT NULL OR jsonb_typeof(reading->'targetId') IS DISTINCT FROM 'string'
                OR NOT EXISTS (SELECT 1 FROM public.operations o WHERE o.user_id = owner_id AND o.id = reading_target
                    AND o.entry_id = entry_key AND o.incarnation = generation AND o.reading_type IN ('add','set')) THEN
                RETURN jsonb_build_object('conflict', true, 'entry', library_internal.entry_snapshot(item));
            END IF;
        END IF;
    END IF;

    IF (SELECT count(*) FROM public.operations o WHERE o.user_id = owner_id) >= 100000 THEN
        RAISE EXCEPTION 'Operation limit reached' USING ERRCODE = '54000';
    END IF;
    cursor_next := library_internal.next_cursor(owner_id);
    INSERT INTO public.operations (user_id, id, entry_id, incarnation, payload_hash, operation_type, occurred_at_ms,
        reading_type, amount, target_id, version, chain_base, cursor)
        VALUES (owner_id, op_id, entry_key, generation, operation_hash, op_type, op_time_ms,
            reading_type, reading_amount, reading_target, version_next, chain_base, cursor_next);

    IF op_type = 'settings' THEN
        INSERT INTO public.settings (user_id, preferences, version, changed_cursor)
            VALUES (owner_id, settings_doc, version_next, cursor_next)
        ON CONFLICT (user_id) DO UPDATE SET preferences = excluded.preferences, version = excluded.version,
            changed_cursor = excluded.changed_cursor;
        RETURN jsonb_build_object('ok', true);
    END IF;

    IF op_type = 'delete' THEN
        is_private := item.private;
        DELETE FROM public.series_entries e WHERE e.user_id = owner_id AND e.id = entry_key;
    ELSE
        IF op_type IN ('create','edit') THEN
            PERFORM library_internal.write_entry(owner_id, entry_key, CASE WHEN op_type = 'edit'
                THEN library_internal.entry_metadata(item) || patch ELSE patch END, op_time, version_next);
        ELSE
            UPDATE public.series_entries e SET version = version_next, updated_at = op_time WHERE e.user_id = owner_id AND e.id = entry_key;
        END IF;
        SELECT e.private INTO is_private FROM public.series_entries e WHERE e.user_id = owner_id AND e.id = entry_key;
        IF op_type = 'create' THEN
            INSERT INTO public.progress (user_id, entry_id, base_chapter, chapter, version)
                VALUES (owner_id, entry_key, baseline, baseline, version_next);
        ELSE
            IF reading_type = 'undo' THEN
                UPDATE public.operations o SET undone = true WHERE o.user_id = owner_id AND o.id = reading_target;
            END IF;
            UPDATE public.progress p SET version = version_next, chapter = CASE reading_type
                WHEN 'add' THEN p.chapter + reading_amount WHEN 'set' THEN reading_amount
                WHEN 'undo' THEN library_internal.replay_chapter(owner_id, entry_key, generation, p.base_chapter)
                ELSE p.chapter END WHERE p.user_id = owner_id AND p.entry_id = entry_key;
        END IF;
    END IF;
    INSERT INTO library_internal.entry_versions (user_id, id, incarnation, version, cursor, deleted, private)
        VALUES (owner_id, entry_key, generation, version_next, cursor_next, op_type = 'delete', is_private)
    ON CONFLICT (user_id, id) DO UPDATE SET incarnation = excluded.incarnation, version = excluded.version,
        cursor = excluded.cursor, deleted = excluded.deleted, private = excluded.private;
    RETURN jsonb_build_object('ok', true);
END
$$;

-- Returns one account's committed changes, coalesced by entry, with locked private rows redacted.
CREATE FUNCTION public.pull_library(since_cursor bigint DEFAULT NULL, private_access uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    owner_id uuid := library_internal.require_user();
    current_cursor bigint;
    start_cursor bigint := coalesce(since_cursor, 0);
    unlocked boolean;
    changes jsonb;
    prefs jsonb;
BEGIN
    PERFORM library_internal.lock_account(owner_id);
    current_cursor := coalesce((SELECT c.cursor FROM library_internal.library_clocks c WHERE c.user_id = owner_id), 0);
    IF start_cursor NOT BETWEEN 0 AND current_cursor THEN RAISE EXCEPTION 'Invalid library cursor' USING ERRCODE = '22023'; END IF;
    unlocked := library_internal.has_private_access(owner_id, private_access);
    WITH visible AS (
        SELECT v.*, coalesce(v.private AND NOT unlocked, true) AS redact
        FROM library_internal.entry_versions v WHERE v.user_id = owner_id AND v.cursor > start_cursor
    ), snapshots AS (
        SELECT v.cursor, v.id,
            jsonb_build_object('id', v.id, 'version', v.version, 'entry',
                CASE WHEN v.deleted OR v.redact THEN NULL ELSE library_internal.entry_snapshot(e) END,
                'applied', CASE WHEN v.redact THEN '[]'::jsonb ELSE coalesce((
                    SELECT jsonb_agg(o.id ORDER BY o.cursor) FROM public.operations o
                    WHERE o.user_id = owner_id AND o.entry_id = v.id AND o.cursor > start_cursor), '[]'::jsonb) END)
            || CASE WHEN v.deleted THEN '{}'::jsonb WHEN v.redact THEN '{"hidden":true}'::jsonb ELSE
                jsonb_build_object('base', p.base_chapter, 'progress', coalesce((
                    SELECT jsonb_agg(jsonb_build_object('id', o.id, 'entryId', o.entry_id, 'type', o.reading_type,
                        'value', o.amount, 'targetId', o.target_id, 'at', o.occurred_at_ms) ORDER BY o.cursor)
                    FROM public.operations o WHERE o.user_id = owner_id AND o.entry_id = v.id
                        AND o.incarnation = v.incarnation AND o.reading_type IS NOT NULL), '[]'::jsonb)) END AS doc
        FROM visible v LEFT JOIN public.series_entries e ON e.user_id = v.user_id AND e.id = v.id
        LEFT JOIN public.progress p ON p.user_id = v.user_id AND p.entry_id = v.id
    )
    SELECT coalesce(jsonb_agg(doc ORDER BY cursor, id), '[]'::jsonb) INTO changes FROM snapshots;
    SELECT jsonb_build_object('id', NULL, 'version', s.version, 'settings', s.preferences, 'applied', coalesce((
        SELECT jsonb_agg(o.id ORDER BY o.cursor) FROM public.operations o
        WHERE o.user_id = owner_id AND o.entry_id IS NULL AND o.cursor > start_cursor), '[]'::jsonb))
    INTO prefs FROM public.settings s WHERE s.user_id = owner_id AND s.changed_cursor > start_cursor;
    IF prefs IS NOT NULL THEN changes := changes || jsonb_build_array(prefs); END IF;
    RETURN jsonb_build_object('changes', changes, 'cursor', current_cursor);
END
$$;

-- Makes a checker update visible to pull without changing the owner's edit precondition.
CREATE FUNCTION library_internal.touch_entry(owner_id uuid, for_entry text) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    UPDATE library_internal.entry_versions v SET cursor = library_internal.next_cursor(owner_id)
        WHERE v.user_id = owner_id AND v.id = for_entry AND NOT v.deleted;
    IF NOT FOUND THEN RAISE EXCEPTION 'Series unavailable' USING ERRCODE = '42501'; END IF;
END
$$;

-- Testable service endpoint for a check result. It never changes the owner's series link.
-- A failed/uncertain check keeps the last good timestamp and chapter instead of freshening either.
CREATE FUNCTION public.record_source(owner_id uuid, for_entry text, source_site text, source_url text,
    latest numeric, result text DEFAULT '') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE source_key uuid;
BEGIN
    PERFORM library_internal.lock_account(owner_id);
    IF NOT EXISTS (SELECT 1 FROM public.series_entries e WHERE e.user_id = owner_id AND e.id = for_entry)
        THEN RAISE EXCEPTION 'Series unavailable' USING ERRCODE = '42501'; END IF;
    IF result IS NULL OR result NOT IN ('','failed','missing','match') OR
        ((result = '') <> (latest IS NOT NULL)) OR source_site IS NULL OR btrim(source_site) = '' OR
        length(source_site) > 160 OR source_url IS NULL OR NOT library_internal.web_link(source_url) THEN
        RAISE EXCEPTION 'Invalid checker result' USING ERRCODE = '22023';
    END IF;
    SELECT s.id INTO source_key FROM public.source_links s
        WHERE s.user_id = owner_id AND s.entry_id = for_entry AND s.site = source_site AND s.url = source_url;
    IF source_key IS NULL AND latest IS NOT NULL THEN
        IF (SELECT count(*) FROM public.source_links s WHERE s.user_id = owner_id AND s.entry_id = for_entry) >= 16 THEN
            RAISE EXCEPTION 'Source limit reached' USING ERRCODE = '54000';
        END IF;
        INSERT INTO public.source_links (user_id, entry_id, site, url, latest_chapter, checked_at)
            VALUES (owner_id, for_entry, source_site, source_url, latest, CASE WHEN latest IS NOT NULL THEN clock_timestamp() END)
            RETURNING id INTO source_key;
    ELSIF latest IS NOT NULL THEN
        UPDATE public.source_links s SET latest_chapter = latest, checked_at = clock_timestamp()
            WHERE s.user_id = owner_id AND s.entry_id = for_entry AND s.id = source_key;
    END IF;
    UPDATE public.series_entries e SET check_state = result WHERE e.user_id = owner_id AND e.id = for_entry;
    PERFORM library_internal.touch_entry(owner_id, for_entry);
    RETURN source_key;
END
$$;

-- Records a checker sighting only under the correct entry/source pair, within the owner's quota.
CREATE FUNCTION public.record_sighting(owner_id uuid, for_entry text, for_source uuid,
    number numeric, chapter_title text DEFAULT NULL, released timestamptz DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE sighting_key uuid;
BEGIN
    PERFORM library_internal.lock_account(owner_id);
    IF NOT EXISTS (SELECT 1 FROM public.source_links s WHERE s.user_id = owner_id AND s.entry_id = for_entry
        AND s.id = for_source) THEN RAISE EXCEPTION 'Source unavailable' USING ERRCODE = '42501'; END IF;
    SELECT s.id INTO sighting_key FROM public.sightings s WHERE s.user_id = owner_id AND s.entry_id = for_entry
        AND s.source_id = for_source AND s.chapter = number AND s.legacy_id IS NULL;
    IF sighting_key IS NOT NULL THEN RETURN sighting_key; END IF;
    IF (SELECT count(*) FROM public.sightings s WHERE s.user_id = owner_id) >= 50000 THEN
        RAISE EXCEPTION 'Sighting limit reached' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.sightings (user_id, entry_id, source_id, chapter, title, released_at, observed_at)
        VALUES (owner_id, for_entry, for_source, number, chapter_title, released, clock_timestamp()) RETURNING id INTO sighting_key;
    PERFORM library_internal.touch_entry(owner_id, for_entry);
    RETURN sighting_key;
END
$$;

-- Records an uncertain match for review. Only the owner can decide it.
CREATE FUNCTION public.propose_match(owner_id uuid, for_entry text, source_site text, source_url text,
    candidate_title text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE candidate uuid;
BEGIN
    PERFORM library_internal.lock_account(owner_id);
    IF NOT EXISTS (SELECT 1 FROM public.series_entries e WHERE e.user_id = owner_id AND e.id = for_entry) THEN
        RAISE EXCEPTION 'Series unavailable' USING ERRCODE = '42501';
    END IF;
    SELECT m.id INTO candidate FROM public.match_candidates m WHERE m.user_id = owner_id AND m.entry_id = for_entry
        AND m.site = source_site AND m.url = source_url;
    IF candidate IS NOT NULL THEN RETURN candidate; END IF;
    IF (SELECT count(*) FROM public.match_candidates m WHERE m.user_id = owner_id) >= 2000 THEN
        RAISE EXCEPTION 'Match limit reached' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.match_candidates (user_id, entry_id, site, url, title)
        VALUES (owner_id, for_entry, source_site, source_url, candidate_title) RETURNING id INTO candidate;
    RETURN candidate;
END
$$;

-- Records an explicit owner decision, with no automatic replacement of the saved series link.
CREATE FUNCTION public.decide_match(for_entry text, candidate uuid, choice text, private_access uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE owner_id uuid := library_internal.require_user();
BEGIN
    IF choice IS NULL OR choice NOT IN ('accepted','dismissed') THEN
        RAISE EXCEPTION 'Invalid match decision' USING ERRCODE = '22023';
    END IF;
    PERFORM library_internal.lock_account(owner_id);
    UPDATE public.match_candidates m SET decision = choice WHERE m.user_id = owner_id AND m.entry_id = for_entry
        AND m.id = candidate AND EXISTS (SELECT 1 FROM public.series_entries e WHERE e.user_id = owner_id AND e.id = for_entry
            AND (NOT e.private OR library_internal.has_private_access(owner_id, private_access)));
    RETURN FOUND;
END
$$;

-- Adds one bounded discovery for an account without making it public.
CREATE FUNCTION public.record_discovery(owner_id uuid, discovery_title text, discovery_url text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE discovery_key uuid;
BEGIN
    PERFORM library_internal.lock_account(owner_id);
    SELECT d.id INTO discovery_key FROM public.discoveries d WHERE d.user_id = owner_id AND d.url = discovery_url;
    IF discovery_key IS NOT NULL THEN RETURN discovery_key; END IF;
    IF (SELECT count(*) FROM public.discoveries d WHERE d.user_id = owner_id) >= 2000 THEN
        RAISE EXCEPTION 'Discovery limit reached' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.discoveries (user_id, title, url) VALUES (owner_id, discovery_title, discovery_url)
        RETURNING id INTO discovery_key;
    RETURN discovery_key;
END
$$;

-- Stores the caller's feedback on a discovery the caller can read.
CREATE FUNCTION public.give_discovery_feedback(for_discovery uuid, interest boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE owner_id uuid := library_internal.require_user();
BEGIN
    INSERT INTO public.feedback (user_id, discovery_id, interested)
        SELECT d.user_id, d.id, interest FROM public.discoveries d WHERE d.user_id = owner_id AND d.id = for_discovery
    ON CONFLICT (user_id, discovery_id) DO UPDATE SET interested = excluded.interested;
    RETURN FOUND;
END
$$;

-- Clears due Trash and emits tombstones. Account locks are acquired in a consistent order.
CREATE FUNCTION public.clear_old_trash() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    cutoff timestamptz := clock_timestamp() - interval '720 hours';
    account_id uuid;
    entry_key text;
    removed bigint := 0;
BEGIN
    FOR account_id IN SELECT DISTINCT e.user_id FROM public.series_entries e WHERE e.trashed_at <= cutoff ORDER BY e.user_id LOOP
        PERFORM library_internal.lock_account(account_id);
        FOR entry_key IN SELECT e.id FROM public.series_entries e
            WHERE e.user_id = account_id AND e.trashed_at <= cutoff FOR UPDATE LOOP
            UPDATE library_internal.entry_versions v SET deleted = true, version = v.version + 1,
                cursor = library_internal.next_cursor(account_id) WHERE v.user_id = account_id AND v.id = entry_key;
            DELETE FROM public.series_entries e WHERE e.user_id = account_id AND e.id = entry_key;
            removed := removed + 1;
        END LOOP;
    END LOOP;
    RETURN removed;
END
$$;

-- Authenticated queries only see their own data. Entry child policies inherit the parent's visibility.
CREATE POLICY library_own_profile ON public.profiles FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY library_own_settings ON public.settings FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY library_own_entries ON public.series_entries FOR SELECT TO authenticated USING
    (user_id = (SELECT auth.uid()) AND (NOT private OR library_internal.can_read_private(user_id)));
CREATE POLICY library_own_discoveries ON public.discoveries FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY library_own_feedback ON public.feedback FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
DO $$
DECLARE relation regclass;
BEGIN
    FOREACH relation IN ARRAY ARRAY['public.progress','public.source_links','public.sightings','public.match_candidates']::regclass[] LOOP
        EXECUTE format('CREATE POLICY library_own_child ON %s FOR SELECT TO authenticated USING (
            user_id = (SELECT auth.uid()) AND EXISTS (SELECT 1 FROM public.series_entries e
            WHERE e.user_id = %s.user_id AND e.id = %s.entry_id))', relation, relation, relation);
    END LOOP;
END
$$;

GRANT SELECT ON public.profiles, public.settings, public.series_entries, public.progress, public.source_links,
    public.sightings, public.match_candidates, public.discoveries, public.feedback TO authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA library_internal FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA library_internal TO authenticated;
GRANT EXECUTE ON FUNCTION library_internal.can_read_private(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.try_private_unlock(uuid,boolean), public.lock_private(uuid), public.save_profile(text,text,boolean),
    public.apply_operation(jsonb,uuid), public.pull_library(bigint,uuid), public.decide_match(text,uuid,text,uuid),
    public.give_discovery_feedback(uuid,boolean), public.issue_private_proof(uuid,uuid,text),
    public.record_source(uuid,text,text,text,numeric,text), public.record_sighting(uuid,text,uuid,numeric,text,timestamptz),
    public.propose_match(uuid,text,text,text,text), public.record_discovery(uuid,text,text), public.clear_old_trash()
    FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.try_private_unlock(uuid,boolean), public.lock_private(uuid), public.save_profile(text,text,boolean),
    public.apply_operation(jsonb,uuid), public.pull_library(bigint,uuid), public.decide_match(text,uuid,text,uuid),
    public.give_discovery_feedback(uuid,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.issue_private_proof(uuid,uuid,text), public.record_source(uuid,text,text,text,numeric,text),
    public.record_sighting(uuid,text,uuid,numeric,text,timestamptz), public.propose_match(uuid,text,text,text,text),
    public.record_discovery(uuid,text,text), public.clear_old_trash() TO service_role;
COMMIT;
