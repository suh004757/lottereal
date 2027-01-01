import re
from pathlib import Path
import unittest

REPO = Path(__file__).resolve().parents[1]
PUBLIC = REPO / "public"


class InquiryMvpPageTest(unittest.TestCase):
    def test_database_migration_rejects_null_and_unconsented_inquiries(self):
        migration = (REPO / 'supabase/migrations/006_validate_inquiry_rows.sql').read_text(encoding='utf-8')
        self.assertIn('phone is not null', migration.lower())
        self.assertIn("metadata @> '{\"privacy_consent\": true}'::jsonb", migration)
        self.assertIn("metadata->>'inquiry_type'", migration)
        self.assertIn("metadata->>'source_channel'", migration)
        self.assertIn("metadata->>'callback_time'", migration)
        self.assertIn("cmd in ('ALL', 'INSERT')", migration)
        self.assertIn('create policy inquiries_public_insert', migration)
        self.assertIn('with check (', migration)
        self.assertIn("metadata->>'source' = 'public-inquiry-mvp'", migration)
        self.assertIn("phone ~ '^[0-9]{9,11}$'", migration)
        self.assertIn('octet_length(metadata::text) <= 4000', migration)

    def test_korean_pages_send_written_inquiries_to_jamsilsari(self):
        for path in PUBLIC.rglob('*.html'):
            html = path.read_text(encoding='utf-8')
            if re.search(r'<html[^>]*lang="(en|ja)', html):
                continue
            self.assertNotIn('#inquiry-options', html, path.name)
            self.assertNotIn('data-inquiry-mvp-form', html, path.name)
        self.assertGreaterEqual((PUBLIC / 'index.html').read_text(encoding='utf-8').count('href="jamsilsari/inquiry.html"'), 3)

    def test_contact_page_keeps_phone_and_directions_and_forwards_old_links(self):
        html = (PUBLIC / 'contact.html').read_text(encoding='utf-8')
        for part in ('href="tel:050714025055"', 'id="map"', '백제고분로27길 27', 'href="jamsilsari/inquiry.html"', 'js/contactMoved.mjs'):
            self.assertIn(part, html)
        self.assertNotIn('<form', html)

    def test_public_inquiry_insert_does_not_request_customer_row_back(self):
        adapter = (PUBLIC / 'js/services/backendAdapter.js').read_text(encoding='utf-8')
        start = adapter.index('async function createInquirySupabase')
        end = adapter.index('async function createInquiryMock', start)
        inquiry_insert = adapter[start:end]
        self.assertIn(".from('inquiries')", inquiry_insert)
        self.assertIn('.insert([', inquiry_insert)
        self.assertNotIn('.select()', inquiry_insert)
        self.assertNotIn('createInquiryMock', inquiry_insert)
        self.assertIn('throw new Error', inquiry_insert)

        mock_start = adapter.index('async function createInquiryMock')
        mock_end = adapter.index('async function listListingsPublicSupabase', mock_start)
        self.assertNotIn("console.log('[Mock Backend] createInquiry payload', payload)", adapter[mock_start:mock_end])

    def test_privacy_policy_matches_minimal_inquiry_collection(self):
        policy = (PUBLIC / 'privacy.html').read_text(encoding='utf-8')
        self.assertIn('전화 요청·매물 문의·일반 상담', policy)
        self.assertIn('전화번호, 문의 유형, 유입 경로, 희망 연락시간, 수집·이용 동의', policy)
        self.assertIn('이름, 외부 매물번호 또는 사이트 내 매물, 문의 내용', policy)
        self.assertIn('수집일로부터 1년', policy)
        self.assertIn('광고 발송이나 AI 학습 목적으로 이용하지 않습니다', policy)

    def test_home_mobile_actionbar_includes_direct_inquiry_action(self):
        html = (PUBLIC / 'index.html').read_text(encoding='utf-8')
        css = (PUBLIC / 'style.css').read_text(encoding='utf-8')
        self.assertRegex(html, r'<a href="jamsilsari/inquiry\.html"><span><svg class="lr-icon"[^>]*aria-hidden="true"[^>]*>.*?</svg></span><strong>문의하기</strong></a>')
        self.assertNotIn('💬', html)
        self.assertIn('grid-auto-columns: minmax(0, 1fr);', css)

    def test_listing_detail_uses_guided_chat_with_automatic_listing_context(self):
        html = (PUBLIC / 'listing-detail.html').read_text(encoding='utf-8')
        detail = (PUBLIC / 'js/listingDetail.js').read_text(encoding='utf-8')
        widget = (PUBLIC / 'js/knowledgeWidget.js').read_text(encoding='utf-8')
        chat = (PUBLIC / 'js/inquiryChat.js').read_text(encoding='utf-8')
        self.assertNotIn('data-inquiry-form', html)
        self.assertGreaterEqual(html.count('data-listing-chat-open'), 2)
        self.assertNotIn('createInquiry', detail)
        self.assertIn("lottereal:open-inquiry", detail)
        self.assertIn('listingId: listing.id', detail)
        self.assertRegex(detail, r'listingTitle:\s*\[listingNumberLabel\(listing\),\s*listing\.title\b')
        self.assertIn("addEventListener('lottereal:open-inquiry'", widget)
        self.assertIn("openPanel('inquiry')", widget)
        self.assertIn("addEventListener('inquiry-chat-context'", chat)
        self.assertIn('payload.listingId = state.listingContext.listingId', chat)
        self.assertIn('payload.listingTitle = state.listingContext.listingTitle', chat)
        analytics_start = chat.index("window.gtag('event'")
        analytics_end = chat.index('state.complete = true', analytics_start)
        analytics_call = chat[analytics_start:analytics_end]
        self.assertNotIn('listingId', analytics_call)
        self.assertNotIn('listingTitle', analytics_call)


if __name__ == '__main__':
    unittest.main()
