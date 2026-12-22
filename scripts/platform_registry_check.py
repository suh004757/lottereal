"""Offline, dry-run registry comparison. No network or database access.

Input: office rows with id and registration_no; a synthetic Seoul-style
RESULT/row response (optionally wrapped by one service name). Row keys are
Korean metadata labels pending verification of actual OA-15550 API fields.
Output updates are candidate RPC arguments only, never executed.
"""
import argparse
from datetime import date, datetime, timedelta, timezone
import json
from pathlib import Path
import re


STATUS = {'영업중': '영업', '업무정지': '영업', '휴업': '휴업', '폐업': '폐업'}


def response_rows(response):
    if not isinstance(response, dict):
        return None
    if 'RESULT' not in response:
        if len(response) != 1:
            return None
        response = next(iter(response.values()))
    if not isinstance(response, dict):
        return None
    result = response.get('RESULT')
    rows = response.get('row')
    if not isinstance(result, dict) or result.get('CODE') != 'INFO-000':
        return None
    if not isinstance(rows, list) or not rows or not all(isinstance(r, dict) for r in rows):
        return None
    if 'list_total_count' in response and response['list_total_count'] != len(rows):
        return None
    return rows


def valid_date(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
        return False
    try:
        date.fromisoformat(value)
        return True
    except ValueError:
        return False


def compare_registry(offices, response, today=None):
    today = today or datetime.now(timezone(timedelta(hours=9))).date().isoformat()
    if not isinstance(offices, list) or not all(isinstance(o, dict) for o in offices):
        raise ValueError('invalid office list')
    rows = response_rows(response)
    updates, manual = [], []
    for office in offices:
        office_id = office.get('id')
        number = office.get('registration_no')
        reason = None
        if not isinstance(office_id, str) or not office_id or not isinstance(number, str) or not number.strip():
            reason = 'invalid_office'
        elif rows is None:
            reason = 'api_error_empty_or_incomplete'
        else:
            matches = [r for r in rows if r.get('중개업등록번호') == number]
            if len(matches) != 1:
                reason = 'no_match' if not matches else 'duplicate_match'
            else:
                row = matches[0]
                state = row.get('상태구분')
                start = row.get('행정처분 시작일')
                end = row.get('행정처분 종료일')
                if not isinstance(state, str) or state not in STATUS:
                    reason = 'unknown_status'
                elif state == '업무정지' and (not valid_date(start) or not valid_date(end) or start > end):
                    reason = 'invalid_sanction_dates'
                elif state == '업무정지' and not start <= today <= end:
                    # The source still says suspended but the dates say otherwise. Writing it
                    # would reopen the office, because the public rule trusts an ended sanction.
                    reason = 'sanction_dates_not_current'
                elif state != '업무정지' and (start not in (None, '') or end not in (None, '')):
                    reason = 'unclassified_sanction'
                else:
                    updates.append(dict(office_id=office_id, registry_status=STATUS[state], source='seoul_api',
                                        sanction_type='업무정지' if state == '업무정지' else None,
                                        sanction_from=start if state == '업무정지' else None,
                                        sanction_to=end if state == '업무정지' else None))
        if reason:
            manual.append({'office_id': office_id, 'reason': reason})
    return {'updates': updates, 'manual_review': manual}


async def run_registry(rpc, response, *, apply=False, today=None):
    """Run against an injected trusted backend; the CLI remains offline.

    For write rehearsals supply an RPC adapter bound to a disposable transaction.
    Failed calls propagate immediately and are never retried here.
    """
    targets = await rpc('pf_registry_targets', {})
    if not isinstance(targets, list) or not all(isinstance(o, dict) for o in targets):
        raise ValueError('invalid target response')
    ids = [o.get('id') for o in targets]
    numbers = [o.get('registration_no') for o in targets]
    if (any(not isinstance(v, str) or not v.strip() for v in ids + numbers)
            or len(set(ids)) != len(ids) or len(set(numbers)) != len(numbers)):
        raise ValueError('invalid or duplicated target identity')
    result = compare_registry(targets, response, today=today)
    written = 0
    if apply is True:
        for args in result['updates']:
            await rpc('admin_record_office_registry', args)
            written += 1
    return {'dry_run': apply is not True, 'written': written, **result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('offices', type=Path)
    parser.add_argument('response', type=Path)
    args = parser.parse_args()
    try:
        result = compare_registry(json.loads(args.offices.read_text(encoding='utf-8')), json.loads(args.response.read_text(encoding='utf-8')))
    except (OSError, ValueError):
        parser.exit(2, 'Invalid or unreadable input JSON; no updates produced.\n')
    print(json.dumps({'dry_run': True, **result}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
