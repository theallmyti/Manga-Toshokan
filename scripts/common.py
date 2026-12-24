import os
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

API = "https://api.mangadex.org"
USER_AGENT = "Manga-Toshokan/1.1 (library metadata checker)"


def database():
    from dotenv import load_dotenv
    from supabase import create_client

    load_dotenv()
    return create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])


def retry_delay(response, attempt):
    value = response.headers.get("Retry-After", "").strip()
    delay = 2 ** attempt
    if value.isdecimal():
        delay = max(delay, int(value))
    elif value:
        try:
            until = parsedate_to_datetime(value)
            delay = max(delay, (until - datetime.now(timezone.utc)).total_seconds())
        except (TypeError, ValueError, OverflowError):
            pass
    if delay > 60:
        response.raise_for_status()
    return delay


def api_data(client, path, params):
    import httpx

    for attempt in range(3):
        time.sleep(0.5)
        try:
            response = client.get(API + path, params=params)
        except httpx.TransportError:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)
            continue
        if attempt < 2 and (response.status_code == 429 or 500 <= response.status_code < 600):
            time.sleep(retry_delay(response, attempt))
            continue
        response.raise_for_status()
        return response.json()["data"]


def manga_rows(db, columns, ongoing):
    last_id = None
    while True:
        query = db.table("manga").select(columns)
        if ongoing:
            query = query.ilike("status", "ongoing")
        if last_id is not None:
            query = query.gt("id", last_id)
        page = query.order("id").range(0, 199).execute().data
        if not page:
            return
        yield from page
        last_id = page[-1]["id"]


def update_manga(db, row, changes, guard_columns):
    query = db.table("manga").update(changes).eq("id", row["id"])
    for column in guard_columns:
        value = row[column]
        query = query.is_(column, "null") if value is None else query.eq(column, value)
    if not query.execute().data:
        print(f"Row {row['id']} changed during processing. Skipped.")


def run_rows(columns, process, *, ongoing=False, skip_duplicates=False):
    import httpx

    db = database()
    count = ignored = warnings = errors = 0
    with httpx.Client(headers={"User-Agent": USER_AGENT}, timeout=15) as client:
        for row in manga_rows(db, columns, ongoing):
            count += 1
            try:
                if process(db, client, row) is False:
                    ignored += 1
            except Exception as error:
                code = getattr(error, "code", None)
                recoverable = False
                if code == "23505":
                    recoverable = skip_duplicates
                    reason = "unique constraint conflict"
                elif isinstance(error, httpx.HTTPStatusError):
                    status = error.response.status_code
                    recoverable = ongoing and error.request.url.host == "api.mangadex.org" and 400 <= status < 500
                    reason = f"HTTP {status}"
                else:
                    reason = type(error).__name__
                if recoverable:
                    warnings += 1
                else:
                    errors += 1
                print(f"Row {row['id']} failed ({reason}).")
    attempted = count - ignored
    print(f"Scanned {count} rows, {ignored} ineligible, {warnings} row warnings, {errors} errors.")
    return int(errors > 0 or (attempted > 0 and warnings == attempted))
