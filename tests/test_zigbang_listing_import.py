from datetime import date
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from scripts import zigbang_listing_import as converter


TODAY = date(2026, 12, 28)


def listing(**changes):
    row = {
        "id": "10000001",
        "kind": "villa",
        "photos": 9,
        "addr": "[fictional] 1-1",
        "ho": "301호",
        "use": "다세대주택",
        "tx": "월세",
        "deposit": "1억 9,000만원",
        "rent": "10만원",
        "price": None,
        "area": "56.2㎡",
        "land": None,
        "approved": "2015",
        "move": "2027년 2월 22일 이후",
        "total": "5층",
        "floor": "3층",
        "rooms": "쓰리룸",
        "dir": "거실 기준, 동향",
        "bath": "2개",
        "park": "10",
        "units": "10",
        "lift": "없음",
        "fee": "70,000원",
        "opt": "에어컨, 인덕션",
        "title": "조용한 주택",
        "desc": "채광을 현장에서 확인하세요.",
        "source_registered_on": "2026-12-27",
    }
    row.update(changes)
    return row


class ConverterTests(unittest.TestCase):
    def test_normalizes_allowlisted_shape_without_guessing(self):
        output = converter.convert_rows([listing()], today=TODAY)
        self.assertEqual(len(output), 1)
        row = output[0]
        self.assertEqual(set(row), {"source", "source_ref", "facts", "unit_note", "checks"})
        self.assertEqual((row["source"], row["source_ref"], row["unit_note"]),
                         ("직방", "10000001", "301호"))
        self.assertEqual(row["facts"], {
            "address": "[fictional] 1-1",
            "use": "다세대주택",
            "transaction_type": "월세",
            "price": None,
            "deposit": 19000,
            "rent": 10,
            "area": 56.2,
            "land_area": None,
            "approved_on": "2015",
            "move_in": "2027년 2월 22일 이후",
            "floor": "3층",
            "total_floors": "5층",
            "rooms": "쓰리룸",
            "baths": 2,
            "parking": 10,
            "households": 10,
            "elevator": False,
            "direction": "동향",
            "direction_basis": "거실 기준",
            "fee": 70000,
            "options": ["에어컨", "인덕션"],
            "title": "조용한 주택",
            "description": "채광을 현장에서 확인하세요.",
            "source_registered_on": "2026-12-27",
        })
        self.assertEqual({check["field"] for check in row["checks"]}, {"approved_on", "parking", "households"})
        self.assertTrue(any("2015년" in check["reason"] for check in row["checks"]))

    def test_approval_formats_and_parking_impossibility(self):
        rows = converter.convert_rows([
            listing(id="1", approved="2016년도"),
            listing(id="2", kind="oneroom", approved="20221014", park="주차 불가능"),
            listing(id="3", approved="."),
        ], today=TODAY)
        self.assertEqual([row["facts"]["approved_on"] for row in rows],
                         ["2016", "2022-10-14", None])
        self.assertTrue(any("2016년" in check["reason"] for check in rows[0]["checks"]))
        self.assertEqual(rows[1]["facts"]["parking"], 0)
        self.assertFalse(any(check["field"] == "approved_on" for check in rows[1]["checks"]))
        self.assertIn("approved_on", {check["field"] for check in rows[2]["checks"]})

    def test_all_required_review_rules_are_field_specific(self):
        row = listing(
            tx="매매",
            price="3억 2,500만원",
            deposit=None,
            rent=None,
            move="2025년 1월 2일",
            floor="2층",
            fee="관리비 10만원",
            title="신축급 초역세권 급매",
            desc="세입자 승계, 투자 100% 성공",
        )
        converted = converter.convert_row(row, today=TODAY)
        self.assertEqual(converted["facts"]["price"], 32500)
        by_field = {}
        for check in converted["checks"]:
            by_field.setdefault(check["field"], []).append(check["reason"])
        self.assertIn("적힌 입주 가능일이 이미 지났어요.", by_field["move_in"])
        self.assertTrue(any("세입자" in reason for reason in by_field["move_in"]))
        self.assertEqual(by_field["floor"], ["적힌 층이 호수 앞자리와 달라요."])
        self.assertTrue(any("항목별 금액" in reason for reason in by_field["fee"]))
        self.assertTrue(all("새로 써 주세요" in reason
                            for field in ("title", "description") for reason in by_field[field]))

    def test_itemized_fee_does_not_trigger_high_fee_review(self):
        row = converter.convert_row(
            listing(fee="관리비 10만원 (수도 3만원, 인터넷 2만원)"), today=TODAY)
        self.assertEqual(row["facts"]["fee"], 100000)
        self.assertFalse(any(check["field"] == "fee" for check in row["checks"]))

    def test_unit_is_removed_from_address_but_preserved_separately(self):
        row = converter.convert_row(listing(addr="[fictional] 1-1, 301호"), today=TODAY)
        self.assertEqual(row["facts"]["address"], "[fictional] 1-1")
        self.assertEqual(row["unit_note"], "301호")

    def test_bad_rows_raise_generic_errors_without_row_values(self):
        secret = "private-personal-address"
        with self.assertRaisesRegex(converter.ConversionError, "invalid source id") as raised:
            converter.convert_rows([listing(id=secret)], today=TODAY)
        self.assertNotIn(secret, str(raised.exception))
        with self.assertRaisesRegex(converter.ConversionError, "JSON array"):
            getattr(converter, "convert_rows")({"id": "1"}, today=TODAY)


class CliTests(unittest.TestCase):
    SCRIPT = Path(__file__).parents[1] / "scripts" / "zigbang_listing_import.py"

    def run_cli(self, input_text, *arguments):
        return subprocess.run(
            [sys.executable, str(self.SCRIPT), *arguments],
            input=input_text,
            text=True,
            capture_output=True,
            check=False,
        )

    def test_cli_converts_stdin_to_stdout_offline(self):
        result = self.run_cli(json.dumps([listing()], ensure_ascii=False), "--today", TODAY.isoformat())
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, "")
        output = json.loads(result.stdout)
        self.assertEqual(output[0]["source_ref"], "10000001")
        self.assertEqual(output[0]["facts"]["deposit"], 19000)

    def test_cli_supports_files(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.json"
            target = Path(directory) / "output.json"
            source.write_text(json.dumps([listing()], ensure_ascii=False), encoding="utf-8")
            result = self.run_cli("", str(source), "-o", str(target), "--today", TODAY.isoformat())
            self.assertEqual((result.returncode, result.stdout, result.stderr), (0, "", ""))
            self.assertEqual(json.loads(target.read_text(encoding="utf-8"))[0]["source"], "직방")

    def test_cli_error_does_not_echo_raw_input(self):
        private = "private-personal-field"
        result = self.run_cli(json.dumps([listing(id=private)]), "--today", TODAY.isoformat())
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, "")
        self.assertNotIn(private, result.stderr)
        self.assertEqual(result.stderr, "zigbang conversion failed: invalid input or file\n")


if __name__ == "__main__":
    unittest.main()
