from contextlib import redirect_stderr, redirect_stdout
import io
import json
import tempfile
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import parse_qs

import scripts.platform_request_watch as watch
from platform_request_content import FALLBACK, preview, render_counts, render_detail
from platform_request_kakao import write_private_json

ID = '123e4567-e89b-42d3-a456-426614174000'
START = '2026-01-02T00:00:00Z'
NOW = int(watch._parse_timestamp(START).timestamp())
STAMP = [f'2026-01-02T00:00:0{i}Z' for i in range(1, 5)]
EMPTY = dict(listing_request=0, member_withdrawal=0, site_inquiry=0)


class Response(io.BytesIO):
    status = 200

    def __init__(self, obj):
        super().__init__(json.dumps(obj).encode())


class ContentTest(unittest.TestCase):
    def test_office_join_notifications_are_count_only(self):
        from platform_phone_alert import _payload
        counts = {'office_join_request': 2}
        text, destination = render_counts(counts)
        self.assertEqual(text, '사무소 이용 신청 2건')
        self.assertTrue(destination.endswith('#office-joins'))
        self.assertEqual(_payload(counts, False, True), {
            'title':'새 사무소 이용 신청 2건','route':'officeJoins','body':'관리자 화면에서 확인하세요'})
        with self.assertRaises(ValueError):
            render_detail(dict(kind='office_join_request', id=ID, phone='01000000000'))

    def test_fail_closed_on_mixed_text_and_unicode(self):
        for text in ('연락 주세요. +00 12 34 56 78', '⓪①② ③④⑤', '공 일 공 하나 둘 셋 넷',
                     '연락 주세요. 영일영 일이삼사 오육칠팔', '문의 test@example.invalid',
                     '시험로 12-3 1동 2호', '문의 hxxps [점] example', '문의 example.invalid',
                     '계좌: 123 456 789', '연락 주세요🙂', '연락 주세요\u200b', '가' * 3000):
            with self.subTest(text=text[:60]):
                self.assertEqual(preview(text), FALLBACK)
        self.assertEqual(preview(None), '')
        self.assertEqual(preview(' \n '), '')
        self.assertEqual(preview('저녁 7시 이후 연락 주세요.'), '저녁 7시 이후 연락 요청')
        long = '. '.join(['연락 주세요', '저녁에 연락 주세요', '오전에 연락 주세요', '오후에 연락 주세요',
                          '저녁 7시 이후 연락 주세요', '방문하고 싶어요', '방문 가능할까요',
                          '입주 가능일이 궁금합니다', '가격이 궁금합니다'])
        self.assertTrue(preview(long).endswith('…'))

    def test_listing_detail_uses_only_structured_fields(self):
        text, link = render_detail(dict(kind='listing_request', id=ID, transaction_type='월세',
                                  property_type='아파트', district='잠실동', price_manwon=None,
                                  deposit_manwon=10000, monthly_rent_manwon=280, area_m2=84,
                                  available_from='2026-01-15', message='저녁 7시 이후 연락 주세요'))
        self.assertEqual(text, '[집 내놓기] 월세 · 잠실동 아파트\n보증금 1억 / 월 280만 · 84㎡\n'
                               '입주 1월 중순\n저녁 7시 이후 연락 요청')
        self.assertTrue(link.endswith(f'#listing-requests/{ID}'))
        self.assertLessEqual(len(text.encode('utf-16-le')), 400)
        self.assertNotIn('시험길', render_detail(dict(kind='listing_request', id=ID, district='시험길 3'))[0])

    def test_seek_detail_omits_contact_and_unrequested_fields(self):
        text, link = render_detail(dict(kind='seek_request', id=ID, transaction_type='월세',
            places=['잠실동'], budget_manwon=10000, monthly_rent_manwon=100, rooms='2개',
            move_in='3개월 안', name='시험 이름', phone='01000000000', message='연락 주세요', needs=['주차']))
        self.assertEqual(text, '[집 구해요]\n월세 · 잠실동\n최대 10,000만원 · 월 100만\n방 2개 · 입주 3개월 안')
        self.assertTrue(link.endswith(f'#seek-requests/{ID}'))

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.state, self.roster, self.env = [self.root / item for item in ('state', 'roster', 'fake-env')]
        write_private_json(self.roster, {
            label: dict(refresh_token=label, obtained_at=NOW, expires_in=watch.WEEK * 4)
            for label in ('alpha', 'beta')})
        self.values = {'SUPABASE_URL': 'https://example.invalid', 'SUPABASE_SECRET_KEY': 'fake-key',
                       watch.PREFIX + 'REST_API_KEY': 'fake-id', watch.PREFIX + 'CLIENT_SECRET': 'fake-secret',
                       watch.CONTENT_SINCE: START}
        self.connections = {'alpha': START, 'beta': START}
        self.failures_to_simulate = {('alpha', '사이트 문의')}
        self.denied = set()
        self.disconnects, self.sent, self.requests = [], [], []

    def network(self, request, *, timeout):
        if request.full_url.endswith('/pf_feedback_watch_count'):
            raise HTTPError(request.full_url,404,'RPC unavailable',{},Response({'code':'PGRST202'}))
        if request.full_url.endswith('/alert_watch_connections'):
            return Response([dict(label=k, connected_at=v) for k, v in self.connections.items()])
        if request.full_url.endswith('/alert_watch_disconnect'):
            data = json.loads(request.data)
            self.disconnects.append(data)
            self.connections.pop(data['p_label'], None)
            return Response(True)
        if request.full_url.endswith('/pf_request_watch_batch_078'):
            raise HTTPError(request.full_url,404,'RPC unavailable',{},Response({'code':'PGRST202'}))
        if request.full_url.endswith('/pf_request_watch_batch'):
            args = json.loads(request.data)
            self.requests.append(args)
            pending = [(stamp, kind) for stamp, kind in zip(STAMP, ('listing_request', 'site_inquiry', 'member_withdrawal'))
                       if watch._parse_timestamp(stamp) > watch._parse_timestamp(args['p_since'])]
            if args['p_content_since'] is None:
                counts = dict(EMPTY)
                for _, kind in pending:
                    counts[kind] += 1
                return Response(dict(counts=counts, details=[], fence_at=STAMP[-1]))
            details = [dict(id=ID, event_at=stamp, kind=kind, message='private-text @example.invalid')
                       for stamp, kind in pending]
            return Response(dict(counts=dict(EMPTY, site_inquiry=int(args['p_since'] != STAMP[-1])),
                                 details=details, fence_at=STAMP[-1]))
        if request.full_url.endswith('/oauth/token'):
            label = parse_qs(request.data.decode())['refresh_token'][0]
            if label in self.denied:
                return Response(dict(error='invalid_grant'))
            return Response(dict(access_token=label, expires_in=300))
        if request.full_url.endswith('/memo/default/send'):
            label = request.get_header('Authorization').split()[-1]
            msg = json.loads(parse_qs(request.data.decode())['template_object'][0])
            if (label, msg['text'].split(']')[0].strip('[')) in self.failures_to_simulate:
                raise OSError('private-text')
            self.sent.append((label, msg))
            return Response(dict(result_code=0))
        self.fail(f'unexpected request: {request.full_url}')

    def run_watcher(self):
        output = io.StringIO()
        with redirect_stdout(output), redirect_stderr(output):
            result = watch.process(self.values, self.state, self.roster, self.env,
                                   send=True, now=NOW + 5, opener=self.network)
        self.assertNotIn('private-text', output.getvalue() + self.state.read_text())
        return result

    def test_each_successful_event_checkpointed_and_only_failure_retries(self):
        self.assertEqual(self.run_watcher(), 1)
        self.assertEqual([label for label, _ in self.sent], ['alpha', 'beta', 'beta', 'beta', 'beta'])
        self.assertTrue(self.sent[-1][1]['text'].startswith('외 1건'))
        self.assertEqual(self.sent[0][1]['button_title'], '요청 열기')
        self.assertEqual(watch.load_state(self.state)['recipients']['alpha']['cursor'], STAMP[0])
        self.failures_to_simulate.clear()
        self.sent.clear()
        self.assertEqual(self.run_watcher(), 0)
        self.assertEqual([label for label, _ in self.sent], ['alpha'] * 3)
        self.assertNotIn('[집 내놓기]', self.sent[0][1]['text'])

    def test_counts_only_and_sync_invalid_grant(self):
        self.values.pop(watch.CONTENT_SINCE)
        self.denied.add('alpha')
        self.assertEqual(self.run_watcher(), 0)
        self.assertEqual(self.disconnects, [dict(p_label='alpha', p_connected_at=START)])
        self.assertTrue(all(row['p_content_since'] is None for row in self.requests))
        self.assertIn('사이트 문의 1건', self.sent[0][1]['text'])
        self.assertEqual(self.sent[0][1]['button_title'], '관리자 화면 열기')
