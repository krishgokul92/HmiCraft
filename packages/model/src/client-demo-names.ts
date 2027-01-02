/** The words of the client demo (07 § 7.25): names of fields, documents and states as a client reads them. */

/** What the end of a field's name says about its unit. */
const UNITS: readonly (readonly [RegExp, string])[] = [
  [/[a-z]Kmh$/, 'km/h'],
  [/[a-z]Mph$/, 'mph'],
  [/[a-z]Rpm$|^rpm$/, 'rpm'],
  [/[a-z](Pct|Percent)$/, '%'],
  [/[a-z]Km$/, 'km'],
  [/[a-z]Kw$/i, 'kW'],
  [/[a-z]Kwh$/i, 'kWh'],
  [/[a-z](Bar)$/, 'bar'],
  [/[a-z](Min|Minutes)$/, 'min'],
  [/[a-z]Ms$/, 'ms'],
  [/[a-z]M$/, 'm'],
  [/[a-z]S$/, 's'],
  [/[a-z]C$/, '°C'],
  [/^soc$/, '%'],
];

export function unitOf(field: string): string | undefined {
  return UNITS.find(([re]) => re.test(field))?.[1];
}

/** `battery12v` → `Battery 12v`, `lowBeam` → `Low beam`, `HUD_on` → `HUD on`. */
export function wordsOf(name: string): string {
  const words = name
    .replace(/_+/g, ' ')
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim()
    .split(/\s+/)
    .map((w) => (/^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase()));
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const ABBREVIATIONS = /^([a-z]{2}|soc|eta|adas|acc|abs|esc|esp|hud|dab|lka|fcw)$/;
const WRITTEN: Readonly<Record<string, string>> = { kmh: 'km/h', mph: 'mph', kph: 'km/h' };
/** Short names of data documents, as a client reads them. */
export const GROUPS: Readonly<Record<string, string>> = {
  nav: 'Navigation',
  tell: 'Warning lamps',
  telltales: 'Warning lamps',
  ui: 'Views',
  hvac: 'Climate',
};
export const COLOR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;

/** As `wordsOf`, with what is an abbreviation or a unit by itself. */
export const titled = (name: string): string =>
  WRITTEN[name] ?? (ABBREVIATIONS.test(name) ? name.toUpperCase() : wordsOf(name));

/** `batteryPct` → `Battery`: the unit is shown beside the number. */
export function withoutUnit(field: string): string {
  if (unitOf(field) === undefined) return field;
  const short = field.replace(
    /(Kmh|Mph|Rpm|Pct|Percent|Km|Kw|KW|Kwh|KWh|Bar|Min|Minutes|Ms|M|S|C)$/,
    '',
  );
  return short === '' ? field : short;
}

export const languageName = (code: string): string => {
  try {
    return new Intl.DisplayNames([code], { type: 'language', languageDisplay: 'standard' })
      .of(code.split('-')[0] ?? code)!
      .replace(/^./, (c) => c.toUpperCase());
  } catch {
    return code;
  }
};
