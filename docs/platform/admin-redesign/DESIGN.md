---
version: alpha
name: Lotte Real Estate Admin Operations
description: A plain, high-legibility Korean operations interface for daily brokerage work.
colors:
  primary: "#1F45A6"
  on-primary: "#FFFFFF"
  background: "#F5F6F8"
  on-background: "#1B2430"
  surface: "#FFFFFF"
  on-surface: "#1B2430"
  border: "#DDE1E7"
  muted: "#56616F"
  input-border: "#8A94A1"
  danger: "#B42318"
  success: "#1E6B45"
  warning: "#8A5300"
  autofill: "#FFF4C2"
typography:
  title:
    fontFamily: Noto Sans KR
    fontSize: 24px
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: 0px
  title-mobile:
    fontFamily: Noto Sans KR
    fontSize: 22px
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: 0px
  section:
    fontFamily: Noto Sans KR
    fontSize: 18px
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: 0px
  body:
    fontFamily: Noto Sans KR
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: 0px
  secondary:
    fontFamily: Noto Sans KR
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: 0px
spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 24px
  xl: 32px
  xxl: 48px
rounded:
  none: 0px
  control: 6px
  floating: 10px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.control}"
    height: 44px
    padding: 16px
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.control}"
    height: 44px
    padding: 16px
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.control}"
    height: 44px
    padding: 12px
  nav-current:
    backgroundColor: "#E8EEFC"
    textColor: "{colors.primary}"
    rounded: "{rounded.control}"
    height: 44px
    padding: 12px
---

## Overview

The primary direction is **operational**: plain, stable, and quickly scannable for Korean-speaking staff, including people in their 50s and 60s using a phone. Hierarchy comes from alignment, the four-step type scale, spacing, and dividers rather than decoration. The contract applies only to administrator shells; the public website keeps its own design system.

## Signature Element

The selected 220px navigation rail and 44px task rows use the same strong blue position marker. This makes current location and the next actionable item visible without decorative icons or color-only state communication.

## Colors

White work surfaces sit on `#F5F6F8`; `#1F45A6` is reserved for actions, links, focus, and current location. Semantic colors always appear with text. `#FFF4C2` is reserved exclusively for fields populated from pasted text.

Body text and secondary text exceed 4.5:1 on the background. The prescribed `#8A94A1` input border is 3.07:1 against its white field interior but 2.84:1 against the page background, so fields must remain white and focus adds the separate 2px blue outline. Do not place that border directly on the gray page as the only component boundary.

## Typography

Use one family: hosted Noto Sans KR at weights 400, 500, 600, and 700, with Apple SD Gothic Neo and sans-serif fallbacks. The CSS imports the Google-hosted stylesheet; no font binary is redistributed. Korean text uses `word-break: keep-all`, body line-height 1.6, heading line-height 1.35, zero letter spacing, and a 14px absolute floor. Dates, amounts, and counts use tabular figures; amount cells align right.

## Layout

Spacing is limited to 4, 8, 12, 16, 24, 32, and 48px. Labels sit 8px above fields, fields are separated by 16px, and sections by 32px. List pages max at 1120px; single-column input flows max at 680px. The desktop navigation rail is 220px and every navigation row is 44px. At 360px and 200% zoom, content reflows without horizontal page scrolling; wide data tables become labeled lists.

## Elevation & Depth

The interface is flat. Sections and tables use 1px dividers with no shadow. Only floating modal and menu surfaces may use `--admin-floating-shadow`; glass, blur, card-lift hover, and gradients are prohibited.

## Shapes

Controls use 6px corners, floating modal/menu surfaces use 10px, and tables and sections use square corners. Circular avatars and brand marks are the only geometric exception.

## Components

Primary buttons are blue, 44px minimum, and limited to one per screen or modal. Secondary controls are white with an input-border outline; tertiary actions are text links. Inputs always have visible labels and white surroundings. Current navigation uses a light blue surface plus blue text and bold weight. Status messages use both semantic color and explicit Korean wording. Loading, empty, failed, search-empty, disabled-reason, saving, and validation-error states remain required at the markup/component layer.

## Motion & Interaction

No entrance or card-lift animation. State transitions must not move layout. `prefers-reduced-motion: reduce` reduces all scoped animation and transition durations to effectively zero. Every link, button, form field, select, textarea, and summary has a visible 2px blue focus outline with a 2px offset.

## Do's and Don'ts

- Do make the next action obvious through order, verb labels, and weight.
- Do use dividers and whitespace before adding containers.
- Do keep Korean support text to roughly 60 characters per line.
- Don't use gradients, beige or grid backgrounds, glass, serif headings, English eyebrow labels, nested cards, decorative icons, emoji, pill proliferation, or blanket shadows.
- Don't use a text size outside 24/22, 18, 16, and 14px.
- Don't use blue for non-interactive decoration.

## Accessibility Constraints & Accepted Debt

Touch controls are at least 44px. Body contrast targets WCAG AA, keyboard focus is always visible, state is never color-only, and reduced motion is honored. The exact input-border token is accepted only on white fields because its contrast against the gray page is below 3:1; the white field and blue focus outline are mandatory compensating boundaries. Rendered 360/390/1280px and 200% zoom verification remains an integration gate rather than source-test evidence.

## Research Log

No external visual reference was used. Direction, palette, type, spacing, and prohibited patterns came from the owner-provided admin UI requirements. Noto Sans KR uses the already approved Google Fonts hosts in the page CSP; browser font-resolution evidence is recorded separately when a runnable admin surface is available.
