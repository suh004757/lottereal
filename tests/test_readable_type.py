"""잠실살이 reading text stays at 15px or more; only marks, labels and chart ticks may be smaller."""
from pathlib import Path
import re
import unittest

CSS = Path(__file__).resolve().parents[1] / 'public' / 'jamsilsari'
MARKS = ('stamp', '.brand', 'color:var(--seal)', '.eyebrow', '.trade-chart', '.stay-calendar')


class ReadableTypeTests(unittest.TestCase):
    def test_no_rule_shrinks_reading_text(self):
        small = []
        for path in CSS.glob('*.css'):
            for line in path.read_text(encoding='utf-8').splitlines():
                for size in re.findall(r'font-size:\s*(0?\.\d+)rem', line):
                    if float(size) < .875 and not any(mark in line for mark in MARKS):
                        small.append((path.name, line.strip()[:80]))
        self.assertEqual(small, [])

    def test_shared_sizes_are_fifteen_and_fourteen_pixels(self):
        css = (CSS / 'platform.css').read_text(encoding='utf-8')
        self.assertIn('--small:.9375rem; --tiny:.875rem;', css)


if __name__ == '__main__':
    unittest.main()
