"""Isolated real-request rehearsal for private office-member photos."""
import argparse
import asyncio
import base64
import json
import os
import shlex
import subprocess
from datetime import datetime
from pathlib import Path
from secrets import token_hex, token_urlsafe
from zoneinfo import ZoneInfo
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import ProxyHandler, Request, build_opener

import asyncpg

ROOT = Path(__file__).resolve().parents[1]
PLATFORM = ROOT / "docs" / "platform"
BUCKET = "jamsilsari-member-photos"
BASE_JPEG = base64.b64decode("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EB//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EB//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EB//2Q==")

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--env-file", type=Path, required=True)
parser.add_argument("--host", choices=("host.docker.internal", "127.0.0.1", "localhost"), required=True)
parser.add_argument("--fixture-admin-field", required=True)
args = parser.parse_args()

values = {}
for line in args.env_file.read_text().splitlines():
    key, sep, raw = line.partition("=")
    if sep and key.startswith("JSL_"):
        parts = shlex.split(raw, comments=True)
        if len(parts) == 1:
            values[key] = parts[0]
required = {"JSL_SUPABASE_URL", "JSL_DB_URL", "JSL_ANON_KEY", "JSL_ADMIN_EMAIL", "JSL_ADMIN_PASSWORD", args.fixture_admin_field}
if not required <= values.keys():
    raise SystemExit("Required local fixture fields are missing")
configured = urlsplit(values["JSL_SUPABASE_URL"])
if configured.scheme not in {"http", "https"} or configured.hostname not in {"host.docker.internal", "localhost", "127.0.0.1"} or configured.port != 44321:
    raise SystemExit("Unexpected local API configuration; no request sent")
base = f"{configured.scheme}://{args.host}:44321"
key = values["JSL_ANON_KEY"]
service = values[args.fixture_admin_field]
opener = build_opener(ProxyHandler({}))


def transformed_jpeg_without_location():
    metadata = b"Exif\x00\x00II*\x00\x08\x00\x00\x00\x01\x00%\x88\x04\x00\x01\x00\x00\x00\x1a\x00\x00\x00\x00\x00\x00\x00\x00\x00GPS:SYNTHETIC-LOCATION"
    source = BASE_JPEG[:2] + b"\xff\xe1" + (len(metadata) + 2).to_bytes(2, "big") + metadata + BASE_JPEG[2:]
    result = subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-i", "pipe:0", "-frames:v", "1", "-map_metadata", "-1", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"],
        input=source, capture_output=True, timeout=20, check=False,
    )
    rendered = result.stdout
    if result.returncode or not rendered or b"GPS:SYNTHETIC-LOCATION" not in source or b"Exif" not in source or b"GPS:SYNTHETIC-LOCATION" in rendered or b"Exif" in rendered:
        raise RuntimeError("JPEG re-encoding did not remove location metadata")
    print("JPEG re-encoding removed synthetic EXIF/GPS metadata (pass)", flush=True)
    return rendered


JPEG = transformed_jpeg_without_location()


def request(method, path, *, token=None, api_key=key, body=None, content_type="application/json"):
    headers = {"apikey": api_key, "Authorization": "Bearer " + (token or api_key), "Content-Type": content_type}
    data = None if body is None else (json.dumps(body).encode() if content_type == "application/json" else body)
    try:
        with opener.open(Request(base + path, data=data, method=method, headers=headers), timeout=10) as response:
            raw = response.read()
            if response.headers.get_content_type() == "application/json" and raw:
                return response.status, json.loads(raw), response.headers
            return response.status, raw, response.headers
    except HTTPError as exc:
        return exc.code, exc.read(), exc.headers


def checked(label, response, statuses=(200,)):
    status, body, headers = response
    ok = status in statuses
    print(f"{label}: HTTP {status} ({'pass' if ok else 'fail'})", flush=True)
    if not ok:
        raise RuntimeError(label)
    return body, headers


def rpc(name, payload, token):
    return request("POST", "/rest/v1/rpc/" + name, token=token, body=payload)


def login(email, password):
    body, _ = checked("Synthetic login", request("POST", "/auth/v1/token?grant_type=password", body={"email": email, "password": password}))
    if not isinstance(body, dict) or not isinstance(body.get("access_token"), str):
        raise RuntimeError("synthetic login response invalid")
    return body["access_token"]


async def db_run(sql_name):
    dsn = values["JSL_DB_URL"]
    parsed = urlsplit(dsn)
    if parsed.hostname not in {"host.docker.internal", "localhost", "127.0.0.1"} or parsed.port != 44322 or parsed.path != "/postgres":
        raise RuntimeError("local DB required")
    connection = await asyncpg.connect(dsn, host=args.host, port=44322, timeout=8, command_timeout=30)
    try:
        return await connection.execute((PLATFORM / sql_name).read_text(encoding="utf-8"))
    finally:
        await connection.close()


async def photo_storage_installed():
    connection = await asyncpg.connect(values["JSL_DB_URL"], host=args.host, port=44322, timeout=8, command_timeout=15)
    try:
        return await connection.fetchval("select exists(select 1 from storage.buckets where id='jamsilsari-member-photos')")
    finally:
        await connection.close()


async def age_listing(listing_id, office_id):
    parsed = urlsplit(values["JSL_DB_URL"])
    connection = await asyncpg.connect(values["JSL_DB_URL"], host=args.host, port=44322, timeout=8, command_timeout=15)
    try:
        result = await connection.execute("update public.pf_member_listings set last_confirmed_at=clock_timestamp()-interval '31 days' where id=$1::uuid and office_id=$2::uuid", listing_id, office_id)
        if result != "UPDATE 1":
            raise RuntimeError("fixture listing age failed")
    finally:
        await connection.close()


if asyncio.run(photo_storage_installed()):
    asyncio.run(db_run("verify-office-member-photos.sql"))
    asyncio.run(db_run("rollback-office-member-photos.sql"))
    print("Existing empty synthetic photo boundary verified and reset", flush=True)
asyncio.run(db_run("apply-office-member-photos.sql"))
asyncio.run(db_run("verify-office-member-photos.sql"))
asyncio.run(db_run("rollback-office-member-photos.sql"))
asyncio.run(db_run("apply-office-member-photos.sql"))
asyncio.run(db_run("verify-office-member-photos.sql"))
print("SQL apply -> verify -> rollback -> reapply -> verify: pass", flush=True)

admin = login(values["JSL_ADMIN_EMAIL"], values["JSL_ADMIN_PASSWORD"])
run = token_hex(6)
user_ids, offices, tokens = [], [], []
listing = None
object_path = None
edge = None
try:
    for suffix in ("owner", "other"):
        email = f"photo-{run}-{suffix}@example.com"
        password = token_urlsafe(32)
        body, _ = checked("Create isolated identity", request("POST", "/auth/v1/admin/users", token=service, api_key=service, body={"email": email, "password": password, "email_confirm": True}), (200, 201))
        if not isinstance(body, dict) or not isinstance(body.get("id"), str):
            raise RuntimeError("fixture identity response invalid")
        user_ids.append(body["id"])
        tokens.append(login(email, password))
        office_payload = {"registration_no": f"PHOTO-{run}-{suffix}", "office_name": f"합성 사진 {run} {suffix}", "address": "서울 송파구 합성로 1", "representative": "합성 검증인", "registered_phone": "02-000-0000", "documents_checked": True, "representative_checked": True}
        office, _ = checked("Create isolated office", rpc("admin_create_office", {"payload": office_payload}, admin))
        offices.append(office)
        checked("Record synthetic registry", rpc("admin_record_office_registry", {"office_id": office, "registry_status": "영업", "source": "land_seoul", "sanction_type": None, "sanction_from": None, "sanction_to": None, "note": None}, admin), (200, 204))
        checked("Activate synthetic office", rpc("admin_set_office_status", {"office_id": office, "new_status": "active", "reason": "사진 합성 검증"}, admin), (200, 204))
        invite, _ = checked("Issue isolated invite", rpc("admin_issue_office_invite", {"office_id": office, "role": "대표", "display_name": "합성 검증인", "checked_source": "land_seoul"}, admin))
        checked("Claim isolated invite", rpc("claim_office_invite", {"token": invite, "declaration": "2026-12-28"}, tokens[-1]))

    photo_id = f"{run[:8].ljust(8, '0')}-0000-4000-8000-{run[-12:].rjust(12, '0')}"
    object_path = f"member/{offices[0]}/{photo_id}.jpg"
    encoded = "/".join(quote(part, safe="") for part in object_path.split("/"))
    checked("Upload transformed JPEG as owning office", request("POST", f"/storage/v1/object/{BUCKET}/{encoded}", token=tokens[0], body=JPEG, content_type="image/jpeg"), (200, 201))
    if b"Exif" in JPEG or b"GPS" in JPEG:
        raise RuntimeError("synthetic transformed JPEG retained metadata")
    status, _, _ = request("GET", f"/storage/v1/object/authenticated/{BUCKET}/{encoded}")
    if status not in (400, 401, 403, 404):
        raise RuntimeError("anonymous direct object read was not blocked")
    print(f"Anonymous direct object read: HTTP {status} (pass)")
    status, _, _ = request("GET", f"/storage/v1/object/authenticated/{BUCKET}/{encoded}", token=tokens[1])
    if status not in (400, 401, 403, 404):
        raise RuntimeError("other-office direct object read was not blocked")
    print(f"Other-office direct object read: HTTP {status} (pass)")
    listed, _ = checked("Anonymous bucket listing request", request("POST", f"/storage/v1/object/list/{BUCKET}", body={"prefix": "", "limit": 100, "offset": 0}))
    if not isinstance(listed, list) or listed:
        raise RuntimeError("anonymous bucket listing exposed object metadata")

    today = datetime.now(ZoneInfo("Asia/Seoul")).date().isoformat()
    payload = {"title": "합성 사진 매물", "transaction_type": "월세", "legal_display": {"location": "잠실동 40, 합성 101동", "area": 39, "use": "공동주택", "floor": 3, "total_floors": 8, "rooms": 2, "baths": 1, "direction": "남향", "direction_basis": "거실", "approved_on": "2011-01-01", "move_in": "즉시", "parking": 1.2, "parking_basis": "세대당", "fee": 0, "fee_basis": "관리비 없음", "deposit": 0, "rent": 90}, "mandate_basis": {"client_role": "소유자", "requested_on": today, "scope": "월세 광고 허락"}, "price_basis": {"kind": "의뢰인 제시", "checked_on": today}, "co_brokerage": False, "photo_paths": [object_path]}
    listing, _ = checked("Publish photo listing", rpc("member_post_listing", {"payload": payload}, tokens[0]))

    env = {**os.environ, "SUPABASE_URL": base, "SUPABASE_ANON_KEY": key, "SUPABASE_SERVICE_ROLE_KEY": service}
    edge = subprocess.Popen(["node", str(ROOT / "scripts" / "member_photo_edge_fixture.mjs")], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if edge.stdout is None:
        raise RuntimeError("edge fixture stdout unavailable")
    port = int(edge.stdout.readline().strip())
    edge_url = f"http://127.0.0.1:{port}/member-photo/{listing}/{photo_id}"
    with build_opener(ProxyHandler({})).open(Request(edge_url), timeout=10) as response:
        delivered = response.read()
        if response.status != 200 or delivered != JPEG or "no-store" not in response.headers.get("Cache-Control", ""):
            raise RuntimeError("active photo delivery mismatch")
    print("Active listing edge photo request: HTTP 200, exact bytes, no-store (pass)")

    checked("Pause listing from synthetic report", rpc("report_member_listing", {"listing_id": listing, "kind": "허위·과장"}, key), (200, 204))
    try:
        build_opener(ProxyHandler({})).open(Request(edge_url), timeout=10)
        raise RuntimeError("paused photo remained visible")
    except HTTPError as exc:
        if exc.code != 404:
            raise
    print("Paused listing edge photo request: HTTP 404 (pass)")

    checked("Resume exact synthetic listing", rpc("admin_resume_member_listing", {"listing_id": listing, "reason": "30일 경계 검증"}, admin), (200, 204))
    asyncio.run(age_listing(listing, offices[0]))
    try:
        build_opener(ProxyHandler({})).open(Request(edge_url), timeout=10)
        raise RuntimeError("31-day photo remained visible")
    except HTTPError as exc:
        if exc.code != 404:
            raise
    print("31-day listing edge photo request: HTTP 404 (pass)")
finally:
    if edge:
        edge.terminate()
        edge.wait(timeout=5)
    if listing:
        checked("Unlist exact synthetic listing", rpc("member_close_listing", {"listing_id": listing, "new_status": "unlisted", "source": "member"}, tokens[0]), (200, 204))
    if object_path:
        checked("Remove exact synthetic object", request("DELETE", f"/storage/v1/object/{BUCKET}", token=service, api_key=service, body={"prefixes": [object_path]}), (200, 204))
        remaining, _ = checked("Read back exact object cleanup", request("POST", f"/storage/v1/object/list/{BUCKET}", token=service, api_key=service, body={"prefix": object_path, "limit": 2, "offset": 0}))
        if not isinstance(remaining, list) or remaining:
            raise RuntimeError("exact synthetic object cleanup was not verified")
    for office in offices:
        checked("Disable exact synthetic office", rpc("admin_set_office_status", {"office_id": office, "new_status": "left", "reason": "사진 합성 검증 종료"}, admin), (200, 204))
    if offices:
        office_rows, _ = checked("Read back exact office cleanup", rpc("admin_list_offices", {}, admin))
        if not isinstance(office_rows, list) or {row.get("id") for row in office_rows if row.get("status") == "left" and row.get("id") in offices} != set(offices):
            raise RuntimeError("exact synthetic office cleanup was not verified")
    for user_id in user_ids:
        checked("Delete isolated synthetic identity", request("DELETE", f"/auth/v1/admin/users/{user_id}", token=service, api_key=service), (200, 204))
        status, _, _ = request("GET", f"/auth/v1/admin/users/{user_id}", token=service, api_key=service)
        if status != 404:
            raise RuntimeError("exact synthetic identity cleanup was not verified")

print("Private office photo real-request lifecycle: pass")
