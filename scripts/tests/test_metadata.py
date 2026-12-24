from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from check_updates import is_newer, latest_chapter
from populate_ids import exact_match
from fetch_covers import classify_status


class ChapterTests(unittest.TestCase):
    def test_numeric_comparison(self):
        for new, old, expected in [
            ("10.1", "9.9", True), ("10.10", "10.1", False),
            ("12", "12.5", False), ("0", None, True),
            ("10000000000000001", "10000000000000000", True),
            ("4", "Oneshot", True), ("Oneshot", None, False),
            ("NaN", "1", False), ("Infinity", None, False), ("-1", None, False),
        ]:
            with self.subTest(new=new, old=old):
                self.assertEqual(is_newer(new, old), expected)

    def test_highest_usable_entry(self):
        def entries(values):
            return [{"attributes": {"chapter": value}} for value in values]

        self.assertEqual(latest_chapter(entries([None, "extra", "3.8", "11", "10"]))["chapter"], "11")
        self.assertIsNone(latest_chapter(entries([None, "bonus"])))


class TitleTests(unittest.TestCase):
    series = {"id": "a", "attributes": {
        "title": {"ja": "Series A"}, "altTitles": [{"en": "Another name"}],
        "contentRating": "safe",
    }}

    def test_localized_and_alternate_titles(self):
        for title in (" series a ", "ANOTHER NAME"):
            self.assertEqual(exact_match(title, [self.series]), "a")

    def test_partial_empty_and_ambiguous(self):
        for title in ("Series", "", "Another"):
            self.assertIsNone(exact_match(title, [self.series]))
        self.assertIsNone(exact_match("Series A", [self.series, dict(self.series, id="b")]))

    def test_excluded_ratings(self):
        for rating in ("erotica", "pornographic"):
            candidate = dict(self.series, attributes=dict(self.series["attributes"], contentRating=rating))
            self.assertIsNone(exact_match("Series A", [candidate]))


class CoverStatusTests(unittest.TestCase):
    def test_gone_or_missing(self):
        for status in (404, 410):
            self.assertEqual(classify_status(status), "broken")

    def test_success(self):
        for status in (200, 206):
            self.assertEqual(classify_status(status), "available")

    def test_inconclusive(self):
        for status in (301, 400, 401, 403, 405, 429, 451, 500, 502, 503, 504):
            with self.subTest(status=status):
                self.assertEqual(classify_status(status), "unknown")
