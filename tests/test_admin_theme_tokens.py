from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]
CSS_DIR = ROOT / "public" / "css"
THEME_PATH = CSS_DIR / "admin-theme.css"
ADMIN_STYLES = tuple(sorted(CSS_DIR.glob("admin*.css")))

EXPECTED_TOKENS = {
    "admin-bg": "#F5F6F8",
    "admin-card": "#FFFFFF",
    "admin-surface": "#FFFFFF",
    "admin-border": "#DDE1E7",
    "admin-text": "#1B2430",
    "admin-muted": "#56616F",
    "admin-input-border": "#8A94A1",
    "admin-accent": "#1F45A6",
    "admin-danger": "#B42318",
    "admin-success": "#1E6B45",
    "admin-warning": "#8A5300",
    "admin-autofill": "#FFF4C2",
}

TOKEN_PATTERN = re.compile(r"--(admin-[\w-]+)\s*:\s*(#[0-9A-Fa-f]{6})\s*;")
PX_FONT_PATTERN = re.compile(r"font-size\s*:\s*([0-9.]+)px", re.I)
REM_FONT_PATTERN = re.compile(r"font-size\s*:\s*([0-9.]+)rem", re.I)


class AdminThemeTokenTests(unittest.TestCase):
    def test_shared_theme_owns_the_exact_admin_palette(self):
        theme = THEME_PATH.read_text(encoding="utf-8")
        found = dict(TOKEN_PATTERN.findall(theme))
        for name, value in EXPECTED_TOKENS.items():
            self.assertEqual(found.get(name), value, name)

        for path in ADMIN_STYLES:
            if path == THEME_PATH:
                continue
            duplicates = set(dict(TOKEN_PATTERN.findall(path.read_text(encoding="utf-8")))) & EXPECTED_TOKENS.keys()
            self.assertEqual(duplicates, set(), f"duplicate tokens in {path.name}")

    def test_real_korean_font_and_supported_weights_are_loaded_once(self):
        theme = THEME_PATH.read_text(encoding="utf-8")
        self.assertIn(
            "https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;600;700&display=swap",
            theme,
        )
        self.assertIn('"Noto Sans KR"', theme)
        self.assertNotIn("Noto Serif", theme)
        self.assertNotIn("Inter", theme)
        self.assertEqual(
            sum("fonts.googleapis.com" in path.read_text(encoding="utf-8") for path in ADMIN_STYLES),
            1,
        )

    def test_dashboard_editor_and_login_receive_the_shared_theme(self):
        workspace = (CSS_DIR / "admin-workspace.css").read_text(encoding="utf-8")
        login = (CSS_DIR / "admin-login.css").read_text(encoding="utf-8")
        self.assertTrue(workspace.startswith('@import url("./admin-theme.css");'))
        self.assertTrue(login.startswith('@import url("./admin-theme.css");'))

    def test_admin_css_has_no_gradients_glass_or_sub_14px_text(self):
        for path in ADMIN_STYLES:
            css = path.read_text(encoding="utf-8")
            lowered = css.lower()
            self.assertNotIn("gradient(", lowered, path.name)
            self.assertNotIn("backdrop-filter", lowered, path.name)
            for size in PX_FONT_PATTERN.findall(css):
                self.assertGreaterEqual(float(size), 14, (path.name, size))
            for size in REM_FONT_PATTERN.findall(css):
                self.assertGreaterEqual(float(size) * 16, 14, (path.name, size))

    def test_admin_css_uses_only_the_contract_type_scale_and_shapes(self):
        allowed_font_sizes = {14, 16, 18, 22, 24}
        allowed_radii = {"0", "6px", "10px", "50%"}
        for path in ADMIN_STYLES:
            css = path.read_text(encoding="utf-8")
            pixel_sizes = {round(float(value), 4) for value in PX_FONT_PATTERN.findall(css)}
            rem_sizes = {round(float(value) * 16, 4) for value in REM_FONT_PATTERN.findall(css)}
            self.assertTrue(pixel_sizes | rem_sizes <= allowed_font_sizes, (path.name, pixel_sizes | rem_sizes))
            radii = set(re.findall(r"border-radius\s*:\s*([^;]+)", css))
            variable_radii = {value for value in radii if value.startswith("var(")}
            self.assertTrue(radii - variable_radii <= allowed_radii, (path.name, radii))

    def test_palette_literals_are_centralized_in_the_theme(self):
        for path in ADMIN_STYLES:
            if path == THEME_PATH:
                continue
            css = path.read_text(encoding="utf-8")
            self.assertEqual(re.findall(r"#[0-9A-Fa-f]{3,8}", css), [], path.name)
            non_overlay_rgba = [
                value for value in re.findall(r"rgba?\([^)]*\)", css)
                if not value.startswith("rgba(0, 0, 0,")
            ]
            self.assertEqual(non_overlay_rgba, [], path.name)

    def test_shared_type_scale_controls_and_focus_are_explicit(self):
        theme = THEME_PATH.read_text(encoding="utf-8")
        for declaration in (
            "--admin-font-size-title: 24px;",
            "--admin-font-size-section: 18px;",
            "--admin-font-size-body: 17px;",
            "--admin-font-size-body: 20px;",
            "--admin-font-size-secondary: 17px;",
            "--admin-control-height: 48px;",
            "--admin-sidebar-width: 220px;",
            "outline: 2px solid var(--admin-accent);",
            "word-break: keep-all;",
            "font-variant-numeric: tabular-nums;",
        ):
            self.assertIn(declaration, theme)
        self.assertIn("font-size: 22px;", theme)

    def test_theme_is_scoped_to_admin_shells(self):
        theme = THEME_PATH.read_text(encoding="utf-8")
        applied_selectors = [
            selector.strip()
            for selector in re.findall(r"(?:^|\})\s*([^@][^{]+)\{", theme, re.M)
            if not selector.strip().startswith(":root")
        ]
        for selector in applied_selectors:
            if "@media" in selector or ":" in selector.splitlines()[0] and "font-size" in selector:
                continue
            self.assertRegex(selector, r"admin-|\.shared-admin-nav", selector)


if __name__ == "__main__":
    unittest.main()
