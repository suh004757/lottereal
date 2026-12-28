#!/usr/bin/env python3
"""Convert manually exported Zigbang listing JSON without network access.

Input and output are JSON arrays.  The converter deliberately keeps ambiguous
values as ``null`` and adds a review check instead of inventing data.
"""

from __future__ import annotations

import argparse
from datetime import date, datetime, timedelta, timezone
import json
from pathlib import Path
import re
import sys
from typing import Any


_FACT_FIELDS = (
    "address", "use", "transaction_type", "price", "deposit", "rent",
    "area", "land_area", "approved_on", "move_in", "floor",
    "total_floors", "rooms", "baths", "parking", "households",
    "elevator", "direction", "direction_basis", "fee", "options", "title",
    "description", "source_registered_on",
)
_ALLOWED_KINDS = {"villa", "oneroom"}
_PROMOTIONAL = re.compile(
    r"신축급|급매|[AaＡａ]급|초역세권|투자|100\s*%|수익\s*보장|"
    r"무조건|확실한\s*수익|최고급|최상급"
)
_TENANT = re.compile(r"세입자|임차인|전세\s*(?:안고|승계)|tenant", re.IGNORECASE)
_DATE_KO = re.compile(r"(?P<year>\d{4})\s*년(?:도)?(?:\s*(?P<month>\d{1,2})\s*월(?:\s*(?P<day>\d{1,2})\s*일)?)?")


class ConversionError(ValueError):
    """Safe, non-row-reflecting input error."""


def _text(value: Any) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value or None


def _add_check(checks: list[dict[str, str]], field: str, reason: str) -> None:
    item = {"field": field, "reason": reason}
    if item not in checks:
        checks.append(item)


def _number(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if value >= 0 else None
    text = _text(value)
    if text and re.fullmatch(r"\d[\d,]*", text):
        return int(text.replace(",", ""))
    return None


def _money_manwon(value: Any) -> int | float | None:
    """Return a Korean money expression in 만원 units."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return value if value >= 0 else None
    text = _text(value)
    if not text:
        return None
    compact = re.sub(r"[\s,원]", "", text)
    if not re.fullmatch(r"(?:(?:\d+(?:\.\d+)?)억)?(?:(?:\d+(?:\.\d+)?)만)?", compact):
        return None
    if not compact:
        return None
    total = 0.0
    billion = re.search(r"(\d+(?:\.\d+)?)억", compact)
    man = re.search(r"(\d+(?:\.\d+)?)만", compact)
    if billion:
        total += float(billion.group(1)) * 10_000
    if man:
        total += float(man.group(1))
    if not billion and not man:
        return None
    return int(total) if total.is_integer() else total


def _fee_won(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if value >= 0 else None
    text = _text(value)
    if not text:
        return None
    match = re.search(r"(\d[\d,]*(?:\.\d+)?)\s*(만원|원)", text)
    if not match:
        return None
    amount = float(match.group(1).replace(",", ""))
    if match.group(2) == "만원":
        amount *= 10_000
    return int(amount) if amount.is_integer() else None


def _area(value: Any) -> int | float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return value if value >= 0 else None
    text = _text(value)
    if not text:
        return None
    match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(?:㎡|m2|m²)?", text, re.IGNORECASE)
    if not match:
        return None
    result = float(match.group(1))
    return int(result) if result.is_integer() else result


def _approval(value: Any, checks: list[dict[str, str]]) -> str | None:
    text = _text(value)
    if not text or text == ".":
        _add_check(checks, "approved_on", "사용승인일이 없거나 날짜가 맞지 않아요.")
        return None
    full = re.fullmatch(r"(\d{4})(?:\s*년\s*|[-./]\s*)(\d{1,2})(?:\s*월\s*|[-./]\s*)(\d{1,2})(?:\s*일|\.)?", text)
    if full or re.fullmatch(r"[0-9]{8}", text):
        try:
            if full:
                year, month, day = map(int, full.groups())
                return date(year, month, day).isoformat()
            return datetime.strptime(text, "%Y%m%d").date().isoformat()
        except ValueError:
            _add_check(checks, "approved_on", "사용승인일이 올바른 날짜가 아니에요.")
            return None
    year_match = re.fullmatch(r"(\d{4})(?:\s*년(?:도)?)?", text)
    if year_match:
        year = year_match.group(1)
        _add_check(checks, "approved_on", f"{year}년만 적혀 있어요. 월과 일을 확인해 주세요.")
        return year
    _add_check(checks, "approved_on", "사용승인일의 연도, 월, 일을 확인해 주세요.")
    return None


def _date_from_text(value: Any) -> date | None:
    text = _text(value)
    if not text:
        return None
    match = _DATE_KO.search(text)
    if match and match.group("month") and match.group("day"):
        try:
            return date(int(match.group("year")), int(match.group("month")), int(match.group("day")))
        except ValueError:
            return None
    compact = re.sub(r"\D", "", text)
    if len(compact) == 8:
        try:
            return datetime.strptime(compact, "%Y%m%d").date()
        except ValueError:
            return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _registered_on(value: Any, checks: list[dict[str, str]]) -> str | None:
    if value is None or value == "":
        return None
    parsed = _date_from_text(value)
    if parsed is None:
        _add_check(checks, "source_registered_on", "직방에 올린 날짜가 올바르지 않아요.")
        return None
    return parsed.isoformat()


def _boolean(value: Any) -> bool | None:
    if isinstance(value, bool):
        return value
    text = _text(value)
    if text in {"있음", "유", "예", "Y", "yes", "Yes"}:
        return True
    if text in {"없음", "무", "아니오", "N", "no", "No"}:
        return False
    return None


def _direction(value: Any) -> tuple[str | None, str | None]:
    text = _text(value)
    if not text:
        return None, None
    parts = [part.strip() for part in text.split(",") if part.strip()]
    if len(parts) >= 2 and "기준" in parts[0]:
        return parts[-1], parts[0]
    match = re.match(r"(.+?\s*기준)\s+(.+)$", text)
    if match:
        return match.group(2).strip(), match.group(1).strip()
    return text, None


def _options(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, list):
        return [item.strip() for item in value if isinstance(item, str) and item.strip()]
    text = _text(value)
    if not text:
        return []
    return [part.strip() for part in re.split(r"[,、]", text) if part.strip()]


def _address_without_unit(address: Any, unit: str | None) -> str | None:
    text = _text(address)
    if not text:
        return None
    if unit:
        text = re.sub(rf"(?:\s|,)*{re.escape(unit)}(?:\s*)$", "", text).strip(" ,")
    return text or None


def _unit_floor(unit: str | None) -> int | None:
    if not unit:
        return None
    match = re.search(r"(?:^|\s)(\d{3,5})\s*호?$", unit)
    if not match:
        return None
    digits = match.group(1)
    return int(digits[:-2])


def _stated_floor(value: Any) -> int | None:
    text = _text(value)
    if not text:
        return None
    match = re.fullmatch(r"(지하\s*)?(-?\d+)\s*층?", text)
    return (-abs(int(match.group(2))) if match.group(1) else int(match.group(2))) if match else None


def _itemized_fee(text: str | None) -> bool:
    if not text:
        return False
    return bool(re.search(r"(?:공용|전기|수도|가스|난방|인터넷|TV|기타|청소|승강기)\s*[:=]?\s*\d[\d,]*(?:\.\d+)?\s*(?:만원|원)", text))


def convert_row(row: dict[str, Any], *, today: date) -> dict[str, Any]:
    """Convert one allowlisted export row; ambiguous values produce checks."""
    if not isinstance(row, dict):
        raise ConversionError("each input row must be an object")
    source_ref = _text(row.get("id"))
    kind = _text(row.get("kind"))
    if not source_ref or not re.fullmatch(r"[0-9]{1,64}", source_ref):
        raise ConversionError("a row has an invalid source id")
    if kind not in _ALLOWED_KINDS:
        raise ConversionError("a row has an unsupported listing kind")

    checks: list[dict[str, str]] = []
    unit = _text(row.get("ho"))
    direction, direction_basis = _direction(row.get("dir"))
    fee_text = _text(row.get("fee"))
    fee = _fee_won(row.get("fee"))
    if row.get("fee") not in (None, "") and fee is None:
        _add_check(checks, "fee", "관리비 금액을 확인해 주세요.")
    if fee is not None and fee >= 100_000 and not _itemized_fee(fee_text):
        _add_check(checks, "fee", "관리비가 10만원 이상인데 항목별 금액이 없어요.")

    move_text = _text(row.get("move"))
    move_date = _date_from_text(move_text)
    if move_date and move_date < today:
        _add_check(checks, "move_in", "적힌 입주 가능일이 이미 지났어요.")

    unit_floor = _unit_floor(unit)
    stated_floor = _stated_floor(row.get("floor"))
    if unit_floor is not None and stated_floor is not None and unit_floor != stated_floor:
        _add_check(checks, "floor", "적힌 층이 호수 앞자리와 달라요.")

    transaction = _text(row.get("tx"))
    title = _text(row.get("title"))
    description = _text(row.get("desc"))
    if transaction == "매매" and _TENANT.search(" ".join(filter(None, (title, description)))):
        _add_check(checks, "move_in", "세입자가 있다는 내용이 있어 실제 입주 가능일을 확인해 주세요.")
    for field, value in (("title", title), ("description", description)):
        match = _PROMOTIONAL.search(value or "")
        if match:
            _add_check(checks, field, f"‘{match.group(0)}’처럼 확인이 필요한 말이 있어요. 손님에게 보일 글을 새로 써 주세요.")

    parking_text = _text(row.get("park"))
    parking = 0 if parking_text == "주차 불가능" else _number(row.get("park"))
    if row.get("park") not in (None, "", "주차 불가능") and parking is None:
        _add_check(checks, "parking", "주차대수를 확인해 주세요.")
    households = _number(row.get("units"))
    if row.get("units") not in (None, "") and households is None:
        _add_check(checks, "households", "세대수를 확인해 주세요.")
    if parking == households == 10:
        for field in ("parking", "households"):
            _add_check(checks, field, "주차대수와 세대수가 모두 10이라 처음부터 들어 있던 값일 수 있어요.")

    facts = {
        "address": _address_without_unit(row.get("addr"), unit),
        "use": _text(row.get("use")),
        "transaction_type": transaction,
        "price": _money_manwon(row.get("price")),
        "deposit": _money_manwon(row.get("deposit")),
        "rent": _money_manwon(row.get("rent")),
        "area": _area(row.get("area")),
        "land_area": _area(row.get("land")),
        "approved_on": _approval(row.get("approved"), checks),
        "move_in": move_text,
        "floor": _text(row.get("floor")),
        "total_floors": _text(row.get("total")),
        "rooms": _text(row.get("rooms")),
        "baths": _number(re.sub(r"\s*개$", "", _text(row.get("bath")) or "")) if isinstance(row.get("bath"), str) else _number(row.get("bath")),
        "parking": parking,
        "households": households,
        "elevator": _boolean(row.get("lift")),
        "direction": direction,
        "direction_basis": direction_basis,
        "fee": fee,
        "options": _options(row.get("opt")),
        "title": title,
        "description": description,
        "source_registered_on": _registered_on(row.get("source_registered_on", row.get("registered")), checks),
    }
    assert tuple(facts) == _FACT_FIELDS
    return {
        "source": "직방",
        "source_ref": source_ref,
        "facts": facts,
        "unit_note": unit,
        "checks": checks,
    }


def convert_rows(rows: list[dict[str, Any]], *, today: date) -> list[dict[str, Any]]:
    if not isinstance(rows, list):
        raise ConversionError("input must be a JSON array")
    return [convert_row(row, today=today) for row in rows]


def _read_json(path: str) -> Any:
    if path == "-":
        return json.load(sys.stdin)
    with Path(path).open("r", encoding="utf-8") as stream:
        return json.load(stream)


def _write_json(path: str, value: Any) -> None:
    payload = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    if path == "-":
        sys.stdout.write(payload)
    else:
        Path(path).write_text(payload, encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Offline Zigbang listing JSON converter")
    parser.add_argument("input", nargs="?", default="-", help="input JSON array file (default: stdin)")
    parser.add_argument("-o", "--output", default="-", help="output JSON file (default: stdout)")
    parser.add_argument("--today", help="review date in YYYY-MM-DD form")
    args = parser.parse_args(argv)
    try:
        review_day = date.fromisoformat(args.today) if args.today else datetime.now(timezone(timedelta(hours=9))).date()
        converted = convert_rows(_read_json(args.input), today=review_day)
        _write_json(args.output, converted)
    except (ConversionError, json.JSONDecodeError, OSError, UnicodeError, ValueError):
        print("zigbang conversion failed: invalid input or file", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
