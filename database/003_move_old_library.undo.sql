-- Rolls back a pristine legacy copy and removes the migration's RPCs and provenance table.
BEGIN;
SET LOCAL search_path = '';
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM library_internal.legacy_imports) THEN
        PERFORM public.undo_old_library();
    END IF;
END
$$;
DROP FUNCTION public.move_old_library(bigint,bigint), public.undo_old_library(),
    library_internal.legacy_chapter(jsonb,boolean), library_internal.legacy_status(text);
DROP TABLE library_internal.legacy_imports;
COMMIT;
