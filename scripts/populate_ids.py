import argparse
from functools import partial

from common import api_data, run_rows, update_manga

RATINGS = ("safe", "suggestive")


def exact_match(title, candidates):
    wanted = title.strip().casefold()
    if not wanted:
        return None
    matches = set()
    for candidate in candidates:
        attrs = candidate["attributes"]
        if attrs.get("contentRating") not in RATINGS:
            continue
        titles = [attrs["title"], *attrs.get("altTitles", [])]
        if any(name.strip().casefold() == wanted for group in titles for name in group.values()):
            matches.add(candidate["id"])
    return matches.pop() if len(matches) == 1 else None


def populate_row(db, client, row, *, dry_run):
    md_id = row["mangadex_id"]
    if md_id and (row["url"] or "").strip():
        return False
    changes = {}
    guards = ["mangadex_id"]
    if not md_id:
        candidates = api_data(client, "/manga", {
            "title": row["title"], "limit": 100,
            "order[relevance]": "desc", "contentRating[]": list(RATINGS),
        })
        md_id = exact_match(row["title"], candidates)
        if not md_id:
            print(f"Row {row['id']}: no confident match")
            return
        changes["mangadex_id"] = md_id
        guards.append("title")
    if not (row["url"] or "").strip():
        changes.update(url=f"https://mangadex.org/title/{md_id}", source="mangadex.org")
        guards.append("url")
    if changes:
        if dry_run:
            print(f"Row {row['id']}: would update {', '.join(changes)} for {md_id}")
        else:
            update_manga(db, row, changes, guards)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Fill missing MangaDex IDs and reading links.")
    parser.add_argument("--dry-run", action="store_true", help="Report proposed changes without writing.")
    args = parser.parse_args()
    raise SystemExit(run_rows("id,title,url,mangadex_id", partial(populate_row, dry_run=args.dry_run),
                              skip_duplicates=True))
