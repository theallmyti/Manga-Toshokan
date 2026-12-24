from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation

from common import api_data, run_rows, update_manga


def chapter_number(value):
    try:
        number = Decimal(str(value))
    except InvalidOperation:
        return None
    return number if number.is_finite() and number >= 0 else None


def is_newer(candidate, previous):
    new = chapter_number(candidate)
    old = chapter_number(previous)
    return new is not None and (old is None or new > old)


def latest_chapter(entries):
    latest = None
    for entry in entries:
        attrs = entry["attributes"]
        if is_newer(attrs.get("chapter"), latest["chapter"] if latest else None):
            latest = attrs
    return latest


def check_row(db, client, row):
    if not row["mangadex_id"]:
        return False
    chapters = api_data(client, "/chapter", {
        "manga": row["mangadex_id"], "limit": 100, "order[chapter]": "desc",
        "translatedLanguage[]": ["en"], "includeFutureUpdates": "0",
        "contentRating[]": ["safe", "suggestive", "erotica", "pornographic"],
    })
    latest = latest_chapter(chapters)
    changes = {"last_checked_at": datetime.now(timezone.utc).isoformat()}
    if latest and is_newer(latest["chapter"], row["last_known_chapter"]):
        number = str(latest["chapter"])
        # Write history first so a retry can finish updating the parent.
        db.table("chapters").upsert({
            "manga_id": row["id"], "chapter_number": number,
            "title": latest.get("title"), "release_date": latest.get("publishedAt"),
        }, on_conflict="manga_id,chapter_number", ignore_duplicates=True).execute()
        changes["last_known_chapter"] = number
    update_manga(db, row, changes, ("mangadex_id", "last_known_chapter"))


if __name__ == "__main__":
    raise SystemExit(run_rows("id,mangadex_id,last_known_chapter", check_row, ongoing=True))
