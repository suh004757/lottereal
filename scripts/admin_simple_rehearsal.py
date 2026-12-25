"""Exercise the simple admin screens against the existing synthetic browser fixture."""
from __future__ import annotations

import argparse
from pathlib import Path

from admin_one_listing_rehearsal import (
    CHROME_ARGS, FORM_SELECTOR, choose_step, fill_editor, new_page, open_new_editor,
)

WIDTHS = (360, 390, 768, 1024, 1280, 1440)


def assert_fits(page, surface):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), surface
    assert page.locator(surface).evaluate('n => n.scrollWidth <= n.clientWidth + 1'), surface


def check_removal(page, cards, out, width):
    status = page.locator('[data-listing-list-status]')
    filters = page.locator('#listingVisibilityFilter')
    row = cards.filter(has_text='기존 잠실 전세')
    row.locator('summary').click()
    page.evaluate("__oneListingFixture.set({archive:'fail'})")
    row.get_by_role('button', name='삭제', exact=True).click()
    status.get_by_text('변경을 확인하지 못했습니다.', exact=False).wait_for()
    row.locator('summary').click()
    assert row.get_by_role('button', name='삭제', exact=True).is_visible()
    page.evaluate("__oneListingFixture.set({archive:'lost'})")
    row.get_by_role('button', name='삭제', exact=True).click()
    status.get_by_text('삭제했습니다.', exact=False).wait_for()
    assert row.count() == 0
    filters.select_option(label='삭제한 매물')
    restore = row.get_by_role('button', name='복구', exact=True)
    restore.wait_for()
    assert not row.get_by_role('button', name='다시 공개', exact=True).count()
    assert restore.evaluate('n => n.offsetWidth >= 44 && n.offsetHeight >= 44')
    assert_fits(page, '[data-admin-listings]')
    restore.evaluate("n => n.scrollIntoView({block:'center'})")
    assert restore.evaluate("n => { const r=n.getBoundingClientRect(); const hit=document.elementFromPoint(r.x+r.width/2,r.bottom-2); return n.contains(hit); }")
    if width in (390, 1280):
        page.screenshot(path=str(out / f'{width}-deleted.png'))
    restore.click()
    status.get_by_text('복구했습니다.', exact=False).wait_for()
    assert status.evaluate('n => n === document.activeElement')
    filters.select_option(value='')
    row.get_by_text('잠실살이', exact=True).wait_for()
    assert page.evaluate("__oneListingFixture.calls.filter(c => c.name === 'admin_set_listing_deleted').length") == 3


def run(browser, public, out, width):
    page, blocked, errors = new_page(browser, public, width)
    try:
        page.set_default_timeout(5000)
        cards = page.locator('[data-admin-listings] > li')
        cards.first.wait_for()
        page.evaluate('''() => {
          const {listings} = __oneListingFixture;
          const base = listings[0];
          listings.push(...Array.from({length:29}, (_,i) => ({...base,
            id:`00000000-0000-4000-8000-${String(i+1000).padStart(12,'0')}`,
            title:i === 0 ? '합성긴매물이름'.repeat(22) : `합성 매물 ${i+1}`,
            last_verified_at:i === 0 ? '2000-01-01T00:00:00Z' : new Date().toISOString()
          })));
          listings.forEach(row => { row.admin_deleted_at = null; });
          location.hash = 'dashboard';
        }''')
        today = page.locator('#dashboard-section')
        page.wait_for_function("document.querySelector('[data-site-count=lotte]').textContent === '29건'")
        assert_fits(page, '#dashboard-section')
        if width <= 1024:
            assert page.locator('.shared-admin-nav__tabs > :is(a,button)').count() == 5
            more = page.locator('.shared-admin-nav__toggle')
            more.focus()
            page.keyboard.press('Enter')
            assert more.get_attribute('aria-expanded') == 'true'
            page.keyboard.press('Escape')
            assert more.get_attribute('aria-expanded') == 'false'
            assert more.evaluate('n => n === document.activeElement')
        page.locator('[data-admin-navigation] [href="#properties"]:visible').click()
        page.locator('#listingSearch').fill('합성긴매물이름')
        cards.first.get_by_text('아직 있음', exact=True).wait_for()
        assert cards.count() == 1
        page.locator('#listingSearch').clear()
        cards.nth(29).wait_for()
        assert_fits(page, '[data-admin-listings]')
        if width in (390, 1280):
            page.screenshot(path=str(out / f'{width}-list.png'))
        check_removal(page, cards, out, width)
        open_new_editor(page)
        form = page.locator(FORM_SELECTOR)
        assert form.locator('[data-listing-steps] button').count() == 5
        assert not form.locator('[type=submit]').is_visible()
        choose_step(form, 5)
        form.locator('[type=submit]').click()
        assert form.locator('[name=listingChannel]').first.evaluate('n => n === document.activeElement')
        fill_editor(page, '롯데부동산', '월세')
        choose_step(form, 2)
        assert_fits(page, FORM_SELECTOR)
        if width in (390, 1280):
            page.screenshot(path=str(out / f'{width}-form.png'))
        choose_step(form, 5)
        page.evaluate("__oneListingFixture.set({insert:'fail'})")
        form.locator('[type=submit]').click()
        form.locator('#propertyFormMessage[data-status=error]').wait_for()
        assert page.evaluate('__oneListingFixture.listings.length') == 30
        page.locator('#closeModal').click()
        if width == 390:
            page.evaluate('''() => {
                __oneListingFixture.set({insert:'ok',link:'fail'});
                __oneListingFixture.requests.push({id:'00000000-0000-4000-8000-000000001999',
                  district:'잠실동',transaction_type:'월세',owner_role:'owner',status:'new',
                  deposit_manwon:3000,monthly_rent_manwon:95});
                location.hash = 'pf-requests';
            }''')
            page.get_by_role('button',name='매물로 만들기',exact=True).first.click()
            fill_editor(page, '롯데부동산', '월세')
            form.locator('[type=submit]').click()
            form.locator('[data-retry-request-link]').wait_for()
            assert page.evaluate('__oneListingFixture.listings.length') == 31
            page.evaluate("__oneListingFixture.set({link:'ok'})")
            form.locator('[data-retry-request-link]').click()
            page.wait_for_function("__oneListingFixture.calls.filter(c => c.name === 'pf_admin_link_listing_request').length === 2")
            assert page.evaluate('__oneListingFixture.listings.length') == 31
            page.locator('#closeModal').click()
            page.evaluate('__oneListingFixture.requests.splice(0)')
            page.evaluate("__oneListingFixture.set({listRead:'fail'}); location.hash = 'dashboard'")
            today.locator('[data-site-count=lotte]').get_by_text('수를 확인하지 못했습니다.').wait_for()
            page.evaluate("location.hash = 'properties'")
            page.locator('#listingSearch').fill('다시 확인')
            page.locator('[data-listing-list-status]').get_by_text('다시 불러오기').wait_for()
            page.evaluate("__oneListingFixture.set({listRead:'ok'})")
            page.locator('#listingSearch').clear()
            card = cards.filter(has_text='기존 잠실 전세')
            card.locator('[data-edit]').click()
            choose_step(form, 3)
            assert form.locator('[name=title]').input_value() == '기존 잠실 전세'
            choose_step(form, 1)
            form.locator('[name=listingChannel][value=lotte]').check()
            choose_step(form, 5)
            form.locator('[type=submit]').click()
            form.get_by_text('수정한 내용을 저장했습니다', exact=False).wait_for()
            page.locator('#closeModal').click()
            card.get_by_text('롯데부동산', exact=True).wait_for()
        page.evaluate("__oneListingFixture.listings.splice(0); location.hash = 'dashboard'")
        today.get_by_text('급한 일이 없습니다.', exact=False).wait_for()
        assert today.locator('[data-site-count=lotte]').inner_text() == '0건'
        today.locator('[data-today-add-listing]').click()
        form.wait_for()
        assert not errors and not blocked, (len(errors), len(blocked))
    finally:
        page.context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chromium', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--width', type=int, choices=WIDTHS, action='append')
    args = parser.parse_args()
    args.out.mkdir(mode=0o700, parents=True, exist_ok=True)
    public = Path(__file__).resolve().parents[1] / 'public'
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(args.chromium), args=list(CHROME_ARGS))
        for width in args.width or WIDTHS:
            run(browser, public, args.out, width)
            print(f'PASS {width}px', flush=True)
        browser.close()
    for capture in args.out.glob('*.png'):
        capture.chmod(0o600)


if __name__ == '__main__':
    main()
