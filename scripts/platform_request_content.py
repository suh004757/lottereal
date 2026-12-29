"""Bounded, server-side rendering for administrator Kakao alerts."""
from datetime import date
import re
import unicodedata

ADMIN = 'https://lottes.co.kr/admin/dashboard.html'
ROUTES = {'listing_request': 'listing-requests', 'site_inquiry': 'site-inquiries',
          'office_join_request': 'office-joins',
          'seek_request': 'seek-requests',
          'member_withdrawal': 'member-withdrawals'}
TITLES = {'listing_request': '집 내놓기', 'site_inquiry': '사이트 문의',
          'office_join_request': '사무소 이용 신청',
          'seek_request': '집 구해요',
          'member_withdrawal': '회원 탈퇴 요청'}
UUID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', re.ASCII)
FALLBACK = '자세한 내용은 관리자 화면에서'
# Only recognized intent phrases become fixed output. Arbitrary text is never
# copied, even when it looks harmless or contains a recognized phrase.
PHRASES = {
    '연락 주세요': '연락 요청', '저녁에 연락 주세요': '저녁 연락 요청',
    '오전에 연락 주세요': '오전 연락 요청', '오후에 연락 주세요': '오후 연락 요청',
    '저녁 7시 이후 연락 주세요': '저녁 7시 이후 연락 요청',
    '방문하고 싶어요': '방문 요청', '방문 가능할까요': '방문 가능 여부 문의',
    '입주 가능일이 궁금합니다': '입주 가능일 문의', '가격이 궁금합니다': '가격 문의',
    'please call me': '연락 요청', 'can i visit': '방문 가능 여부 문의',
}


def preview(value):
    if not isinstance(value, str) or not value.strip():
        return ''
    if len(value) > 1200:
        return FALLBACK
    value = unicodedata.normalize('NFKC', value).casefold().strip()
    parts = re.split(r'[.!?]+(?:\s+|$)|\n+', value)
    intents = []
    for part in parts:
        part = ' '.join(part.split())
        if not part:
            continue
        intent = PHRASES.get(part)
        if intent is None:
            return FALLBACK
        if intent not in intents:
            intents.append(intent)
    result = ' · '.join(intents)
    return (result[:79] + '…') if len(result) > 80 else result or FALLBACK


def _pick(value, options):
    return value if isinstance(value, str) and value in options else ''


def _mapped(value, options):
    return options.get(value, '') if isinstance(value, str) else ''


def _money(value):
    if type(value) is not int or not 0 <= value <= 100_000_000:
        return ''
    eok, man = divmod(value, 10000)
    return ' '.join(part for part in (f'{eok:,}억' if eok else '',
                                      f'{man:,}만' if man or not eok else '') if part)


def _move_in(value):
    if isinstance(value, str) and re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', value):
        try:
            day = date.fromisoformat(value)
        except ValueError:
            return ''
        return f'입주 {day.month}월 {"초" if day.day <= 10 else "중순" if day.day <= 20 else "말"}'
    return ''


def render_detail(row):
    if row.get('kind') == 'office_join_request':
        raise ValueError('office applications are count-only')
    kind, identifier = row['kind'], row['id']
    if not isinstance(identifier, str) or not UUID.fullmatch(identifier):
        raise ValueError('invalid alert identifier')
    title = f'[{TITLES[kind]}]'
    lines = []
    if kind == 'listing_request':
        tx = _pick(row.get('transaction_type'), ('매매', '전세', '월세', '단기임대'))
        district = _pick(row.get('district'), ('잠실동', '신천동', '삼전동', '석촌동', '송파동', '방이동'))
        category = _pick(row.get('property_type'), ('아파트', '빌라', '오피스텔', '주택', '사무실', '상가', '기타'))
        market = ' · '.join(filter(None, (tx, ' '.join(filter(None, (district, category))))))
        if market:
            title += ' ' + market
        numbers = []
        for key, label in (('price_manwon', '매매'), ('deposit_manwon', '보증금'), ('monthly_rent_manwon', '월')):
            amount = _money(row.get(key))
            if amount:
                numbers.append(f'{label} {amount}')
        area = row.get('area_m2')
        area = f'{area:g}㎡' if type(area) in (int, float) and 0 < area <= 10000 else ''
        lines.append(' · '.join(filter(None, (' / '.join(numbers), area))))
        lines.append(_move_in(row.get('available_from')))
    elif kind == 'seek_request':
        tx = _pick(row.get('transaction_type'), ('매매', '전세', '월세', '단기임대'))
        places = row.get('places')
        # The RPC only emits names from the validated catalog; reject malformed values.
        regions = ', '.join(p for p in places[:3] if isinstance(p, str) and
                            re.fullmatch(r'[가-힣A-Za-z0-9· ()-]{1,32}', p)) if isinstance(places, list) else ''
        budget = row.get('budget_manwon')
        budget = f'최대 {budget:,}만원' if type(budget) is int and 1 <= budget <= 999999999 else ''
        rent = _money(row.get('monthly_rent_manwon'))
        rooms = _pick(row.get('rooms'), ('상관없어요', '1개', '2개', '3개', '4개 이상'))
        move = _pick(row.get('move_in'), ('빨리', '3개월 안', '6개월 안', '아직 몰라요'))
        lines = [title, ' · '.join(filter(None, (tx, regions))), ' · '.join(filter(None, (budget, f'월 {rent}' if rent else ''))),
                 ' · '.join(filter(None, (f'방 {rooms}' if rooms else '', f'입주 {move}' if move else '')))]
        return '\n'.join(filter(None, lines)), f'{ADMIN}#{ROUTES[kind]}/{identifier}'
    elif kind == 'site_inquiry':
        inquiry = _mapped(row.get('inquiry_type'), {'callback': '전화 요청', 'listing': '매물 문의', 'consultation': '일반 상담'})
        if inquiry:
            title += ' ' + inquiry
        callback = _mapped(row.get('callback_time'), {'anytime': '시간 무관', 'today-morning': '오늘 오전',
                         'today-afternoon': '오늘 오후', 'weekday-evening': '평일 저녁', 'tomorrow': '내일'})
        if callback:
            lines.append(f'희망 연락시간: {callback}')
    lines.append(preview(row.get('message')) or FALLBACK)
    message = '\n'.join(filter(None, [title, *lines]))
    # Stay under Kakao's 200-character limit even when counted as UTF-16 units.
    if len(message.encode('utf-16-le')) > 400:
        message = '\n'.join(filter(None, [title, *lines[:-1], FALLBACK]))
    return message, f'{ADMIN}#{ROUTES[kind]}/{identifier}'


def render_counts(counts, *, overflow=False):
    kinds = [kind for kind in TITLES if counts.get(kind, 0)]
    if not kinds:
        return '', ADMIN
    lines = ' · '.join(f'{TITLES[kind]} {counts[kind]}건' for kind in kinds)
    if overflow:
        lines = f'외 {sum(counts.values())}건\n{lines}'
    return lines, f'{ADMIN}#{ROUTES[kinds[0]]}' if len(kinds) == 1 else ADMIN
