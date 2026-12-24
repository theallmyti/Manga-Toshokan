-- Removes the library RPCs and client read access, preserving the new tables.
BEGIN;
SET LOCAL search_path = '';

DROP POLICY library_own_profile ON public.profiles;
DROP POLICY library_own_settings ON public.settings;
DROP POLICY library_own_entries ON public.series_entries;
DROP POLICY library_own_discoveries ON public.discoveries;
DROP POLICY library_own_feedback ON public.feedback;
DROP POLICY library_own_child ON public.progress;
DROP POLICY library_own_child ON public.source_links;
DROP POLICY library_own_child ON public.sightings;
DROP POLICY library_own_child ON public.match_candidates;
REVOKE SELECT ON public.profiles, public.settings, public.series_entries, public.progress, public.source_links,
    public.sightings, public.match_candidates, public.discoveries, public.feedback FROM authenticated;
REVOKE USAGE ON SCHEMA library_internal FROM authenticated;

DROP FUNCTION public.try_private_unlock(uuid,boolean), public.lock_private(uuid), public.save_profile(text,text,boolean),
    public.apply_operation(jsonb,uuid), public.pull_library(bigint,uuid), public.decide_match(text,uuid,text,uuid),
    public.give_discovery_feedback(uuid,boolean), public.issue_private_proof(uuid,uuid,text),
    public.record_source(uuid,text,text,text,numeric,text), public.record_sighting(uuid,text,uuid,numeric,text,timestamptz),
    public.propose_match(uuid,text,text,text,text), public.record_discovery(uuid,text,text), public.clear_old_trash();

DROP FUNCTION library_internal.can_read_private(uuid), library_internal.has_private_access(uuid,uuid),
    library_internal.request_session(), library_internal.read_uuid(text), library_internal.require_user(),
    library_internal.touch_entry(uuid,text), library_internal.lock_account(uuid), library_internal.next_cursor(uuid),
    library_internal.entry_snapshot(public.series_entries), library_internal.entry_metadata(public.series_entries),
    library_internal.write_entry(uuid,text,jsonb,timestamptz,bigint), library_internal.replay_chapter(uuid,text,uuid,numeric),
    library_internal.string_array(jsonb,integer), library_internal.check_settings(jsonb),
    library_internal.only_keys(jsonb,text[]), library_internal.from_ms(jsonb), library_internal.to_ms(timestamptz),
    library_internal.uint(jsonb,bigint), library_internal.chapter(jsonb);
COMMIT;
