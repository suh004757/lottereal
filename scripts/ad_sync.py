#!/usr/bin/env python3
"""073: review normalized external advertisements before applying private sync operations."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from datetime import date, datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys
import unicodedata
from uuid import uuid4
from zoneinfo import ZoneInfo

from lottereal_supabase import ENV_PATH, load_env, supabase_request

SEOUL = ZoneInfo('Asia/Seoul')
SOURCES = {'직방': {'매매': ('price',), '전세': ('deposit',), '월세': ('deposit', 'rent')}}
DONGS = frozenset('잠실 신천 삼전 석촌 송파 방이 가락 문정 장지 위례 오금 오륜 마천 거여 풍납'.split())
TERMS = ('price', 'deposit', 'rent', 'fee', 'move_in')
REGISTER = ('area', 'floor', 'total_floors', 'approved_on', 'parking')
KINDS = ('same', 'changed', 'renewed', 'new', 'missing', 'conflict')
REASONS = {
    'reference': '광고 번호가 없거나 형식이 맞지 않습니다.',
    'identity': '동·지번 또는 호수를 확인할 수 없습니다.',
    'building': '건물 동 확인 필요',
    'unit': '호수 미확인',
    'address': '같은 광고 번호의 주소 또는 집 식별 정보가 다릅니다.',
    'ambiguous': '같은 광고 번호 또는 집의 후보가 여럿이거나 식별 정보가 부족합니다.',
    'historical': '이미 사용된 이전 광고 번호입니다.',
    'ineligible': '자동 갱신할 수 없는 매물입니다.',
    'transaction': '거래 종류를 확인하거나 변경 여부를 결정해 주세요.',
    'dates': '새 광고의 등록일과 종료일을 확인해 주세요.',
    'terms': '광고 조건의 값 또는 단위를 확인해 주세요.',
    'missing': '전체 광고 목록에 없습니다. 거래 종료로 보지 않습니다.',
    'scope': '전체 활성 광고 목록이 아닙니다.',
    'count': '고유 광고 번호 수와 신고 건수가 다르거나 유효하지 않은 번호가 있습니다.',
}
PARCEL = re.compile(r'(?:(?:서울특별시|서울)\s+)?(?:송파구\s+)?([가-힣]+)동\s+(산\s*)?([0-9]{1,4})(?:\s*-\s*([0-9]{1,4}))?(?:\s*번지)?(?:\s+([0-9A-Za-z가-힣-]{1,18}동))?')
REF = re.compile(r'[0-9]{1,64}')
PHONE_REF = re.compile(r'(?:0(?:1[016789]|2|[3-6][1-5]|70)|8210)[0-9]{7,8}')
DRAFT_FIELDS = (*TERMS, *REGISTER, 'households', 'rooms', 'baths', 'direction', 'direction_basis', 'elevator')
INPUT_REQUIRED = '선택한 new/learn 항목에 원본 --input 파일이 필요합니다.'


class InputRequired(ValueError):
    pass


def text(v):
    return unicodedata.normalize('NFKC', v).strip() if isinstance(v, str) else str(v) if type(v) is int else ''


def ref(v):
    value = str(v) if type(v) is int else v if isinstance(v, str) else ''
    return value if REF.fullmatch(value) and not PHONE_REF.fullmatch(value) else None


def parcel(v):
    m = PARCEL.fullmatch(text(v))
    if not m or m[1] not in DONGS:
        return None, None
    return (f'{m[1]}동 {"산" if m[2] else ""}{int(m[3])}' + (f'-{int(m[4])}' if m[4] else ''), m[5])


def building(v):
    m = re.fullmatch(r'([0-9A-Za-z가-힣-]{1,18}?)(?:\s*동)?', text(v))
    if not m:
        return None
    stem = m[1]
    return (str(int(stem)) if stem.isascii() and stem.isdigit() else stem.upper()) + '동'


def unit(v):
    m = re.fullmatch(r'([A-Za-z]?[0-9]{1,6})(?:\s*호)?', text(v))
    if not m:
        return None
    stem = m[1].upper()
    return str(int(stem)) if stem.isdigit() else stem[0] + str(int(stem[1:]))


def number(v):
    if type(v) in (int, float) and abs(v) <= 1_000_000_000:
        return v
    return None


def day(v):
    if not isinstance(v, str) or not re.fullmatch(r'[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}', v):
        return None
    try:
        return date.fromisoformat(v).isoformat()
    except ValueError:
        return None


def known(field, value):
    if field == 'approved_on':
        return day(value)
    if field == 'move_in':
        value = text(value)
        match = re.fullmatch(r'([1-9][0-9]{3})년\s*([0-9]{1,2})월\s*([0-9]{1,2})일(?:\s*이후)?', value)
        if match:
            return day(f'{match[1]}-{match[2].zfill(2)}-{match[3].zfill(2)}')
        if re.fullmatch(r'즉시(?:\s*입주(?:\s*가능)?)?', value):
            return '즉시입주'
        return day(value) or (value if value in ('협의', '입주 협의', '협의 가능') else None)
    if field == 'direction':
        return text(value) if text(value) in ('동', '서', '남', '북', '동향', '서향', '남향', '북향', '남동향', '남서향', '북동향', '북서향') else None
    if field == 'direction_basis':
        return text(value) if text(value) in ('거실', '거실 기준', '주실', '주실 기준', '현관', '현관 기준', '안방', '안방 기준') else None
    if field == 'elevator':
        return value if type(value) is bool else None
    return number(value)


def envelope(raw):
    if not isinstance(raw, dict) or not isinstance(raw.get('source'), str) or raw['source'] not in SOURCES:
        raise ValueError('unsupported source')
    timestamp = raw.get('observed_at')
    if not isinstance(timestamp, str):
        raise ValueError('observed_at requires a timezone')
    stamp = datetime.fromisoformat(timestamp)
    if stamp.utcoffset() is None:
        raise ValueError('observed_at requires a timezone')
    if type(raw.get('declared_total')) is not int or raw['declared_total'] < 0:
        raise ValueError('invalid declared_total')
    if not isinstance(raw.get('ads'), list) or any(not isinstance(x, dict) for x in raw['ads']):
        raise ValueError('invalid ads')
    return stamp.astimezone(SEOUL)


def identify(raw, *, db=False):
    address, suffix = parcel(raw.get('address'))
    explicit = building(raw.get('building_dong'))
    dong = explicit or building(suffix)
    # Input addresses must be parcel-only; legacy private DB facts sometimes include the building suffix.
    if (suffix and (not db or (explicit and building(suffix) != explicit))
            or (raw.get('building_dong') not in (None, '') and explicit is None)):
        address = None
    return address, dong, unit(raw.get('unit'))


def make_plan(raw, snapshot, input_sha256):
    stamp = envelope(raw)
    txs = SOURCES[raw['source']]
    ads = raw['ads']
    counts = Counter(ref(ad.get('ref')) for ad in ads)
    rows = snapshot['rows']
    by_ref, by_parcel = defaultdict(list), defaultdict(list)
    identities = {r['id']: identify(r, db=True) for r in rows}
    for r in rows:
        for key in set(r['refs']):
            by_ref[key].append(r)
        by_parcel[identities[r['id']][0]].append(r)
    house_counts = Counter(identify(ad) for ad in ads)
    items, handled = [], set()

    def finish(item, kind, reason=None):
        items.append({**item, 'kinds': [kind], **({'reason': REASONS[reason]} if reason else {})})

    for ad in ads:
        ad_ref = ref(ad.get('ref'))
        house = identify(ad)
        addr, dong, room = house
        item = {'ref': ad_ref, 'address': addr, 'building_dong': dong, 'unit': '***' if room else None}
        ref_hits = by_ref.get(ad_ref, [])
        # Unknown parts are possible matches, never proof of identity. An unlinked public
        # listing cannot be used to infer a unit or attached to an import automatically.
        at_parcel = [r for r in by_parcel.get(addr, []) if addr and (r['active'] or r['refs'])]
        candidates = [r for r in at_parcel if not room or all(
            not x or not y or x == y for x, y in zip(house[1:], identities[r['id']][1:]))]
        exact = [r for r in candidates if room and identities[r['id']] == house and r['refs']]
        hit = ref_hits[0] if len(ref_hits) == 1 else None
        old_addr, old_dong, old_room = identities[hit['id']] if hit else (None, None, None)
        if ref_hits:
            handled.update(r['id'] for r in ref_hits)
        else:
            handled.update(r['id'] for r in candidates)
        if not ad_ref:
            finish(item, 'conflict', 'reference')
        elif len(ref_hits) > 1 or counts[ad_ref] > 1:
            finish(item, 'conflict', 'ambiguous')
        elif hit and ad_ref != hit['current_ref']:
            finish(item, 'conflict', 'historical')
        elif not addr or (hit and not old_addr):
            finish(item, 'conflict', 'identity')
        elif hit and (addr != old_addr or (room and old_room and room != old_room)
                      or (dong and old_dong and dong != old_dong)):
            finish(item, 'conflict', 'address')
        elif (hit and old_dong and not dong) or (not hit and any(
                r['refs'] and bool(dong) != bool(identities[r['id']][1]) for r in candidates)):
            finish(item, 'conflict', 'building')
        elif not hit and not room and at_parcel:
            finish(item, 'conflict', 'identity')
        elif not hit and ((room and house_counts[house] > 1) or len(exact) > 1 or len(candidates) > len(exact)
                          or (exact and exact[0]['current_ref'] in counts)):
            finish(item, 'conflict', 'ambiguous')
        else:
            r = (ref_hits or exact or [None])[0]
            tx = ad.get('transaction_type')
            if not isinstance(tx, str) or tx not in txs or (r and tx != r['transaction_type']):
                finish(item, 'conflict', 'transaction')
                continue
            if r and not r['eligible']:
                finish(item, 'conflict', 'ineligible')
                continue
            keys = (*txs[tx], 'fee', 'move_in')
            values = {k: known(k, ad.get(k)) for k in keys}
            if any(ad.get(k) is not None and not valid_term(k, v) for k, v in values.items()):
                finish(item, 'conflict', 'terms')
                continue
            registered, expires = day(ad.get('registered_on')), day(ad.get('expires_on'))
            observed_day = stamp.date().isoformat()
            if not hit and ((ad.get('registered_on') is not None and not registered)
                or (ad.get('expires_on') is not None and not expires)
                or (registered and (registered > observed_day or (expires and expires < registered)))
                or (r and (not registered or not expires or expires < observed_day
                           or (r['registered_on'] and registered < r['registered_on'])))):
                finish(item, 'conflict', 'dates')
                continue
            item['transaction_type'] = tx
            if not r:
                item['facts'] = {k: values.get(k) if k in TERMS else known(k, ad.get(k)) for k in DRAFT_FIELDS}
                item['facts'].update(address=addr, transaction_type=tx, source_registered_on=registered, source_expires_on=expires)
                finish(item, 'new', None if room else 'unit')
                continue
            item['id'] = r['id']
            if hit:
                learn = [field for field, value, saved in (
                    ('unit', room, hit.get('unit')),
                    ('building_dong', dong, old_dong),
                ) if value and not text(saved)]
                if learn:
                    item['learn'] = learn
                    if 'building_dong' in learn:
                        item['building_dong'] = '***'
            # A null observation is unknown, not permission to erase a verified value.
            item['changes'] = {k: {'before': r['site'].get(k), 'after': v} for k, v in values.items()
                               if v is not None and v != known(k, r['site'].get(k))}
            register_diff = {}
            for k in REGISTER:
                shown_key = 'floor_band' if k == 'floor' and r['site'].get('floor_band') else k
                if k in r['register'] or shown_key in r['register']:
                    seen, shown = known(k, ad.get(k)), r['site'].get(shown_key)
                    if shown_key != 'floor_band':
                        shown = known(k, shown) if not isinstance(shown, str) else shown
                    if seen is not None and seen != shown:
                        register_diff[k] = {'ad': seen, 'site': shown}
            item['register_diff'] = register_diff
            if not ref_hits:
                item['renewal'] = {'before': {'ref': r['current_ref'], 'registered_on': r['registered_on'], 'expires_on': r['expires_on']},
                                   'after': {'ref': ad_ref, 'registered_on': registered, 'expires_on': expires}}
                item['kinds'] = ['renewed'] + (['changed'] if item['changes'] else [])
                items.append(item)
            else:
                finish(item, 'changed' if item['changes'] else 'same')

    unique = len(counts) - (None in counts)
    suppression = ('scope' if raw.get('scope') != 'all_active' else
                   'count' if unique != raw['declared_total'] or None in counts else None)
    if not suppression:
        for r in rows:
            if r['refs'] and r['active'] and r['id'] not in handled:
                addr, dong, room = identities[r['id']]
                finish({'id': r['id'], 'ref': r['current_ref'], 'address': addr, 'building_dong': dong,
                        'unit': '***' if room else None}, 'missing', 'missing')
    return {'version': 2, 'plan_id': str(uuid4()), 'source': raw['source'], 'observed_at': stamp.isoformat(),
            'input_sha256': input_sha256,
            'scope': 'all_active' if raw.get('scope') == 'all_active' else 'partial',
            'declared_total': raw['declared_total'], 'unique_refs': unique, 'snapshot': snapshot['version'],
            'missing_suppressed': REASONS[suppression] if suppression else None,
            'counts': dict(Counter(k for row in items for k in row['kinds'])), 'items': items}


def dump(data):
    return json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2)


def valid_term(field, value):
    if field == 'move_in':
        return isinstance(value, str)
    if not isinstance(value, (int, float)) or value < 0:
        return False
    return field != 'fee' or value == int(value)


def payload_for_apply(plan, only, input_path):
    if not isinstance(plan, dict) or {'private_units', 'private_buildings'} & plan.keys():
        raise ValueError('invalid plan file')
    needed = {item['ref']: item for item in plan['items']
              if set(only).intersection(item['kinds']) and ('new' in item['kinds'] or item.get('learn'))}
    if not needed:
        return plan
    if input_path is None:
        raise InputRequired(INPUT_REQUIRED)
    body = input_path.read_bytes()
    if sha256(body).hexdigest() != plan['input_sha256']:
        raise ValueError('original input does not match plan')
    raw = json.loads(body)
    by_ref = {ref(ad.get('ref')): ad for ad in raw['ads']}
    private_units = {}
    private_buildings = {}
    for key, item in needed.items():
        addr, dong, room = identify(by_ref[key])
        learn = item.get('learn', [])
        if (addr, '***' if 'building_dong' in learn else dong, '***' if room else None) != (
                item['address'], item['building_dong'], item['unit']):
            raise ValueError('input identity does not match plan')
        if room and ('new' in item['kinds'] or 'unit' in learn):
            private_units[key] = room
        if dong and 'building_dong' in learn:
            private_buildings[key] = dong
    return {**plan, 'private_units': private_units, 'private_buildings': private_buildings}


def save_plan(path, data):
    # Serialize before creating the file; never overwrite an existing plan or input.
    body = dump(data) + '\n'
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w', encoding='utf-8') as out:
        out.write(body)


def main(argv=None, *, request=supabase_request):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--env-file', type=Path, default=ENV_PATH)
    sub = parser.add_subparsers(dest='command', required=True)
    plan = sub.add_parser('plan')
    plan.add_argument('--input', type=Path, required=True)
    plan.add_argument('--out', type=Path, required=True)
    apply = sub.add_parser('apply')
    apply.add_argument('--plan', type=Path, required=True)
    apply.add_argument('--input', type=Path, help='original input; required for selected new/learn items')
    apply.add_argument('--only', required=True)
    apply.add_argument('--commit', action='store_true')
    args = parser.parse_args(argv)
    only = sorted(set(args.only.split(','))) if args.command == 'apply' else []
    if set(only) - set(KINDS):
        parser.error('--only must contain known classifications')
    try:
        body = (args.input if args.command == 'plan' else args.plan).read_bytes()
        raw = json.loads(body)
        if args.command == 'apply':
            raw = payload_for_apply(raw, only, args.input)
        env = load_env(args.env_file)
        if not (env.get('SUPABASE_SECRET_KEY') or env.get('SUPABASE_SERVICE_ROLE_KEY')) and request is supabase_request:
            raise ValueError('service credentials required')
        if args.command == 'plan':
            envelope(raw)
            _, snapshot = request('POST', 'rpc/pf_ad_sync_snapshot', env, {'p_source': raw['source'], 'p_units': None})
            result = make_plan(raw, snapshot, sha256(body).hexdigest())
            save_plan(args.out, result)
            print(dump({'counts': result['counts'], 'missing_suppressed': result['missing_suppressed']}))
        else:
            _, result = request('POST', 'rpc/pf_ad_sync_apply', env,
                                {'p_plan': raw, 'p_only': only, 'p_commit': args.commit})
            print(dump(result))
            if any(r['status'] == 'failed' for r in result['items']):
                return 1
    except InputRequired:
        print(f'ad-sync: {INPUT_REQUIRED}', file=sys.stderr)
        return 2
    except (ValueError, RuntimeError, KeyError, TypeError, OSError, OverflowError) as exc:
        # Existing HTTP helper exceptions may contain server data. Print only fixed diagnostics.
        print(f'ad-sync: {type(exc).__name__}; 입력, 권한, 계획 시점 또는 DB 연결을 확인해 주세요.', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
