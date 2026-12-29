"""Best-effort phone delivery using an SQL-owned, independently claimed cursor."""
from functools import partial
import sys
from urllib.error import HTTPError


KINDS = {
    'listing_request': ('새 집 내놓기 접수', 'listings'),
    'seek_request': ('새 집 구해요 접수', 'seeks'),
    'visit_request': ('새 집 보기 접수', 'seeks'),
    'office_join_request': ('새 사무소 이용 신청', 'officeJoins'),
    'site_inquiry': ('새 사이트 문의', 'inquiries'),
    'member_withdrawal': ('새 회원 탈퇴 요청', 'withdrawals'),
    'match_intro': ('새 소개할 손님', 'intros'),
    'site_feedback': ('사이트 의견', 'feedback'),
}


def configured_sender():
    from platform_web_push import load_sender
    return load_sender()


def _payload(counts, test_due, kakao_ok):
    if not isinstance(counts, dict) or any(
        key not in KINDS or type(n) is not int or n < 1 for key, n in counts.items()
    ):
        raise ValueError('invalid phone counts')
    if not counts and test_due is True:
        return {'title': '폰 알림 시험', 'body': '이 폰으로 알림을 받을 수 있습니다.', 'route': 'members'}
    if not counts or test_due is not False:
        raise ValueError('invalid phone claim')
    if counts.keys() == {'site_feedback'}:
        return {'title': f'사이트 의견 {counts["site_feedback"]}건', 'route': 'feedback', 'body': ''}
    title, route = KINDS[next(iter(counts))] if len(counts) == 1 else ('새 관리자 알림', 'requests')
    if 'office_join_request' in counts:
        route = 'officeJoins'
    elif 'visit_request' in counts:
        route = 'seeks'
    return {'title': f'{title} {sum(counts.values())}건', 'route': route,
            'body': '카카오톡 나와의 채팅에서 내용을 확인하세요' if kakao_ok and not {'visit_request', 'office_join_request'} & counts.keys() else '관리자 화면에서 확인하세요'}


class PhoneRun:
    def __init__(self, rpc, loader=None, *, warn=partial(print, file=sys.stderr)):
        self.rpc = rpc
        self.loader = loader or configured_sender
        self.warn = warn
        self.sender = None
        self.rows = []
        self.kakao = {}

    def claim(self, candidate_digests=None):
        try:
            self.sender = self.loader()
            if self.sender is None or self.rpc('pf_phone_ready', {}) is not True:
                return
            intros = None
            if candidate_digests is not None:
                try:
                    intros = sorted(set(candidate_digests()))
                except Exception:
                    self.warn('폰 알림 소개 후보를 확인하지 못했습니다.')
            rows = self.rpc('pf_phone_claim', {'p_intros': intros})
            if not isinstance(rows, list):
                raise ValueError('invalid phone claims')
            self.rows = rows
        except HTTPError as exc:
            with exc:
                if exc.code != 404:
                    self.warn('폰 알림 발송 대기를 확인하지 못했습니다.')
        except Exception:
            self.warn('폰 알림 발송 대기를 확인하지 못했습니다.')
        else:
            try:
                feedback = self.rpc('pf_phone_claim_feedback', {})
                if not isinstance(feedback, list):
                    raise ValueError('invalid feedback claims')
                self.rows.extend(feedback)
            except HTTPError as exc:
                with exc:
                    if exc.code != 404:
                        self.warn('사이트 의견 폰 알림을 확인하지 못했습니다.')
            except Exception:
                self.warn('사이트 의견 폰 알림을 확인하지 못했습니다.')

    def note_kakao(self, label, intro, succeeded):
        key = (label, intro)
        self.kakao[key] = self.kakao.get(key, True) and succeeded

    def deliver(self):
        failed = False
        for row in self.rows:
            try:
                counts = row['counts']
                label = row['label']
                intro_ok = 'match_intro' not in counts or self.kakao.get((label, True), False)
                intake_ok = not (counts.keys() - {'match_intro'}) or self.kakao.get((label, False), False)
                payload = _payload(counts, row['test_due'], intro_ok and intake_ok)
                if self.rpc('pf_phone_ready', {'p_id': row['id']}) is not True:
                    continue
                status = self.sender.send({key: row[key] for key in ('endpoint', 'p256dh', 'auth')}, payload)
                if type(status) is not int or not (200 <= status < 300 or status in (404, 410)):
                    failed = True
                    continue
                self.rpc('pf_phone_result', {'p_id': row['id'], 'p_status': status})
            except Exception:
                failed = True
        if failed:
            self.warn('일부 폰 알림 발송에 실패했습니다.')
