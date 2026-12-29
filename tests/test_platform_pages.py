from pathlib import Path
import re
import unittest

from tests.test_residual_security_hardening import OWNER_CHECK_CSP

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
PAGES = {'index.html', 'listing.html', 'request.html', 'login.html', 'me.html'}
CSP = re.compile(r'<meta http-equiv="Content-Security-Policy" content="([^"]+)">')

class PlatformPagesTest(unittest.TestCase):
    def test_pages_have_search_rules_csp_and_disclosures(self):
        files = {p.name:p for p in (PUBLIC / 'jamsilsari').glob('*.html')}
        self.assertTrue(PAGES.issubset(files), PAGES - files.keys())
        existing = CSP.search((PUBLIC / 'index.html').read_text()).group(1)
        for name, path in files.items():
            with self.subTest(name=name):
                text = path.read_text()
                robots = {'index.html':'index,follow','seek.html':'index,follow','guide.html':'index,follow','request.html':'index,follow','office-join.html':'index,follow','building.html':'index,follow','complex.html':'noindex,follow','listing.html':'noindex,follow'}.get(name,'noindex,nofollow')
                self.assertIn(f'<meta name="robots" content="{robots}">', text)
                sitemap = (PUBLIC / 'Sitemap.xml').read_text(encoding='utf-8')
                url = 'https://lottes.co.kr/jamsilsari/' + ('' if name == 'index.html' else name)
                self.assertEqual(f'<loc>{url}</loc>' in sitemap, robots == 'index,follow')
                expected = OWNER_CHECK_CSP if name in ('owner-check.html', 'status.html') else existing
                if name in ('index.html', 'listing.html'):  # Kakao Map script hosts, map pages only.
                    expected = expected.replace('https://wcs.pstatic.net;', 'https://wcs.pstatic.net https://dapi.kakao.com https://t1.kakaocdn.net;', 1).replace('.supabase.co ', '.supabase.co https://dapi.kakao.com ', 1)
                if name in ('listing.html', 'complex.html'):  # KakaoTalk sharing.
                    if name == 'complex.html':
                        expected = expected.replace('https://wcs.pstatic.net;', 'https://wcs.pstatic.net https://t1.kakaocdn.net/kakao_js_sdk/2.8.5/kakao.min.js;', 1)
                    expected = expected.replace('https://wcs.naver.com;', 'https://wcs.naver.com https://kapi.kakao.com/v2/api/kakaolink/talk/template/default;', 1).replace("form-action 'self';", "form-action 'self' https://sharer.kakao.com/picker/link;", 1)
                self.assertEqual(CSP.search(text).group(1), expected)
                for field in ('롯데공인중개사사무소', '11710-2018-00141', '서봉현', '백제고분로27길 27', '0507-1402-5055'):
                    self.assertIn(field, text)
                self.assertNotIn('보증', text.replace('보증금', ''))

    def test_offices_have_their_own_way_in(self):
        home = (PUBLIC / 'jamsilsari/index.html').read_text(encoding='utf-8')
        login = (PUBLIC / 'jamsilsari/login.html').read_text(encoding='utf-8')
        office = (PUBLIC / 'jamsilsari/office.html').read_text(encoding='utf-8')
        self.assertIn('href="office.html"', home)
        self.assertIn('href="login.html?return=%2Fjamsilsari%2Foffice.html" data-login-kind="office"', login)
        self.assertIn('data-login-kind="visitor"', login)
        self.assertNotIn('/admin', login + office)
        self.assertTrue((PUBLIC / 'downloads/jamsilsari-office-guide.pdf').is_file())
        guide = (PUBLIC / 'jamsilsari/guide.html').read_text(encoding='utf-8')
        for name in ('econtract-guide.pdf', 'econtract-office-guide.pdf', 'lease-guide.pdf', 'trade-guide.pdf', 'landlord-guide.pdf'):
            self.assertIn(f'href="../downloads/{name}"', guide)
            self.assertTrue((PUBLIC / 'downloads' / name).is_file())

    def test_no_default_activation(self):
        js = PUBLIC / 'jamsilsari/js'
        for name in ('ENABLE_EMAIL_SIGN_IN', 'ENABLE_CONTRACTS', 'MEMBER_PHOTOS_ENABLED', 'MEMBER_INQUIRY_ROUTING_ENABLED'):
            self.assertIn(f'const {name} = false', (js / 'config.mjs').read_text())

if __name__ == '__main__':
    unittest.main()
