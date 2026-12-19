/**
 * The standard token set (02 § 2.10): every color, radius, spacing and font size the standard
 * components use, with `day` and `night` values for colors. Dark-first: night is the reference
 * look; day keeps the same roles with light surfaces.
 */
import { cloneJson, type JsonObject } from './json';

/** The themes every standard color token defines. */
export const STD_THEMES = ['day', 'night'] as const;

/** A color with one value per theme. */
function color(day: string, night: string, description: string): JsonObject {
  return { type: 'color', values: { day, night }, description };
}

/** A theme-independent number. */
function num(value: number, description: string): JsonObject {
  return { type: 'number', value, description };
}

const STD_TOKENS: JsonObject = {
  'color.surface': color('#F2F4F7FF', '#0B0F14FF', 'Screen background'),
  'color.surfaceRaised': color(
    '#FFFFFFFF',
    '#161C24FF',
    'Cards, dialogs, bars and secondary buttons above the surface',
  ),
  'color.onSurface': color('#111720FF', '#E8EDF3FF', 'Main text and icons on surfaces'),
  'color.onSurfaceMuted': color('#5B6675FF', '#8E99A8FF', 'Secondary text, inactive icons'),
  'color.accent': color('#0A66D9FF', '#4DAFFFFF', 'Primary actions, selection, active values'),
  'color.onAccent': color('#FFFFFFFF', '#03111FFF', 'Text and icons on the accent color'),
  'color.accentSubtle': color('#E1ECFBFF', '#12283FFF', 'Quiet highlight behind selected items'),
  'color.track': color('#DCE1E8FF', '#252D38FF', 'Unfilled part of tracks, bars and gauges'),
  'color.outline': color('#A3ADBBFF', '#4A5566FF', 'Borders of boxes, rings and outlined buttons'),
  'color.divider': color('#E2E6ECFF', '#1E252FFF', 'Hairlines between rows and around panels'),
  'color.knob': color('#FFFFFFFF', '#E8EDF3FF', 'Slider thumbs'),
  'color.pressOverlay': color('#0B0F141A', '#FFFFFF1F', 'Translucent layer shown while pressed'),
  'color.danger': color('#D3302FFF', '#FF6B5EFF', 'Errors and destructive actions'),
  'color.onDanger': color('#FFFFFFFF', '#1E0605FF', 'Text on the danger color'),
  'color.warning': color('#B85C00FF', '#FFB547FF', 'Warnings and limits'),
  'color.success': color('#1C8A4CFF', '#45D48FFF', 'Success and positive states'),
  'color.scrim': color('#0B0F1466', '#000000A3', 'Backdrop behind modal overlays'),
  'radius.s': num(8, 'Small corners: boxes, chips'),
  'radius.m': num(14, 'Buttons and controls'),
  'radius.l': num(20, 'Cards and toasts'),
  'radius.xl': num(28, 'Dialogs and sheets'),
  'radius.full': num(999, 'Pills and circles (clamped to half the shorter side)'),
  'space.xs': num(4, 'Tightest gap'),
  'space.s': num(8, 'Gap inside controls'),
  'space.m': num(16, 'Gap between related items'),
  'space.l': num(24, 'Gap between groups, control padding'),
  'space.xl': num(32, 'Panel padding'),
  'space.xxl': num(48, 'Section spacing'),
  'font.default': {
    type: 'string',
    value: 'Inter',
    description: 'Family used by text nodes without a fontFamily',
  },
  'font.size.xs': num(18, 'Fine print'),
  'font.size.s': num(22, 'Captions, secondary text, tabs'),
  'font.size.m': num(26, 'Body text and control labels'),
  'font.size.l': num(32, 'Titles'),
  'font.size.xl': num(44, 'Headlines'),
  'font.size.display': num(72, 'Large readouts such as gauge values'),
  'opacity.disabled': num(0.38, 'Opacity of disabled components'),
};

/**
 * The standard tokens (`themes/tokens.json` → `tokens`): `color.*` with day and night values,
 * `radius.*`, `space.*`, `font.size.*`, `opacity.disabled` and `font.default` = "Inter".
 * Returns a fresh copy on every call.
 */
export function stdTokens(): JsonObject {
  return cloneJson(STD_TOKENS);
}

/** A complete `themes/tokens.json` document holding the standard tokens. */
export function stdTokensDocument(): JsonObject {
  return { format: 'hmicraft.tokens', formatVersion: 1, tokens: stdTokens() };
}
