-- Removes the new library after undoing migrations 003 and 002. Legacy tables are untouched.
BEGIN;
DROP TABLE public.feedback, public.discoveries, public.match_candidates, public.sightings,
    public.source_links, public.operations, public.progress, public.series_entries,
    public.settings, public.profiles, public.private_unlocks;
DROP SCHEMA library_internal CASCADE;
COMMIT;
