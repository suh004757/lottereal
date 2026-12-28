from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'
PLATFORM = ROOT / 'docs' / 'platform'


class RequestHardeningStaticTest(unittest.TestCase):
    def test_complex_name_disclosure_matches_location_collection(self):
        request = (PUBLIC / 'jamsilsari/js/requestPage.mjs').read_text()
        policy = (PUBLIC / 'privacy.html').read_text()
        self.assertRegex(request, r'필수: [^\n]+단지 이름')
        self.assertIn('단지 이름', policy.split('잠실살이 집 내놓기</td><td data-label="필수">', 1)[1].split('</td>', 1)[0])

    def test_personal_forms_default_to_post_and_static_submits_start_disabled(self):
        pages = {
            'seek.html': '조건 보내기',
            'feedback.html': '보내기',
            'building.html': '조회하기',
            'owner-check.html': '입력한 내용 확인',
        }
        for name, label in pages.items():
            html = (PUBLIC / 'jamsilsari' / name).read_text(encoding='utf-8')
            with self.subTest(name=name):
                self.assertIn('method="post"', html)
                self.assertRegex(html, rf'<button[^>]+type="submit"[^>]+disabled[^>]*>{label}</button>')
        request = (PUBLIC / 'jamsilsari/request.html').read_text(encoding='utf-8')
        self.assertIn('id="request-form"', request)
        self.assertIn('method="post"', request)

    def test_bootstrap_enables_buttons_only_after_submit_guards_exist(self):
        seek = (PUBLIC / 'jamsilsari/js/seekPage.mjs').read_text(encoding='utf-8')
        self.assertLess(seek.index("form.addEventListener('submit',async"), seek.index('void loadComplexes()'))
        for name in ('seekPage.mjs', 'requestPage.mjs', 'feedbackPage.mjs', 'ownerCheck.mjs', 'buildingPage.mjs'):
            text = (PUBLIC / 'jamsilsari/js' / name).read_text(encoding='utf-8')
            with self.subTest(name=name):
                self.assertIn('disabled = false', text)

    def test_066_migration_preserves_complex_and_six_decimal_area(self):
        for kind, ending in (('apply', 'commit;'), ('rollback', 'commit;'), ('verify', 'rollback;')):
            path = PLATFORM / f'{kind}-066-request-complex-area.sql'
            sql = path.read_text(encoding='utf-8').lower()
            self.assertTrue(sql.lstrip().startswith('begin;'), path.name)
            self.assertTrue(sql.rstrip().endswith(ending), path.name)
            self.assertIn('complex_name', sql)
            self.assertIn('area_m2', sql)
        apply = (PLATFORM / 'apply-066-request-complex-area.sql').read_text(encoding='utf-8').lower()
        self.assertIn('numeric(11,6)', apply)
        verify = (PLATFORM / 'verify-066-request-complex-area.sql').read_text(encoding='utf-8').lower()
        self.assertIn('84.123456', verify)
        self.assertIn('numeric_scale = 6', verify)


if __name__ == '__main__':
    unittest.main()
