"""Negative checks for the paired Host parity gate. No child process or account required."""
import runpy
import tempfile
import unittest
from pathlib import Path

CODE = runpy.run_path(str(Path(__file__).with_name("run-route-parity.py")))
HEADERS = {"cache-control": "no-store", "referrer-policy": "no-referrer",
           "x-content-type-options": "nosniff"}


class RouteParityTests(unittest.TestCase):
    def test_cleanup_request_must_reach_the_stale_scan_guard(self):
        with self.assertRaises(RuntimeError):
            CODE["validate_route"]("POST", "/api/storage/clean", "Storage",
                                   {"headers": HEADERS, "status": 400, "json": {"code": "BAD_INPUT"}})

    def test_equal_errors_are_not_success(self):
        for path, code, group in (("/api/state", 500, "Host & Apps"), ("/apps", 404, "Static Asset"),
                                  ("/api/views/{viewId}", 404, "System Views"),
                                  ("/api/terminal/follow", 200, "Terminal NDJSON")):
            with self.subTest(path=path), self.assertRaises(RuntimeError):
                CODE["validate_route"]("GET", path, group, {"headers": HEADERS, "status": code})

    def test_duplicate_or_unparsed_rows_do_not_count(self):
        doc = CODE["ROUTES_MD"]
        rows = CODE["parse_routes_md"](doc)
        self.assertGreater(len(rows), 100)
        table = doc.read_text()
        live = [row for row in table.splitlines() if row.startswith("| " + chr(96) + "GET")]
        with tempfile.TemporaryDirectory() as tmp:
            mutated = Path(tmp) / "ROUTES.md"
            for bad in [live[0], "", live[1].replace("covered", "broken")]:
                mutated.write_text(table.replace(live[1], bad, 1))
                with self.assertRaises(ValueError):
                    CODE["parse_routes_md"](mutated)

    def test_truncated_inventory_and_bool_vs_number(self):
        base = {"route": True, "session": 2, "state": {}, "pipe": 0, "auth": 1, "binding": 400}
        self.assertEqual(["route"], CODE["compare"](base, {**base, "route": 1}, ["route"]))
        with self.assertRaises(RuntimeError):
            CODE["compare"]({}, {}, ["route"])

    def test_keep_the_first_launch(self):
        result = CODE["summarize"]([1823, 88, 91])
        self.assertEqual((1823, [88, 91], 1823, 89.5),
                         (result["first"], result["repeat"], result["maximum"], result["repeatMedian"]))

    def test_do_not_mask_a_session_or_token_with_an_invalid_type(self):
        for name, route in (("ticket", "/api/ticket"), ("session", "/api/session")):
            with self.assertRaises(RuntimeError):
                CODE["norm_json"]({name: []}, route)
        self.assertEqual({"session": 1}, CODE["norm_json"]({"session": 1}, "/api/state"))


if __name__ == "__main__":
    unittest.main()
