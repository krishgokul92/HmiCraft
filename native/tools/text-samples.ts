/**
 * The texts of the width comparison (Docs/plans/native-engine.md, stage 0): what an HMI shows, in
 * several languages, with every weight, small to very large sizes, letter spacing and wrapping.
 * The same list on every run.
 */
export interface TextSample {
  style: {
    fontFamily: string;
    fontSize: number;
    fontWeight: number;
    fontStyle: 'normal' | 'italic';
    lineHeight: number;
    letterSpacing: number;
    tabularNumbers: boolean;
  };
  text: string;
  maxWidth: number | null;
}

const TEXTS = [
  '0',
  '86',
  '123 km/h',
  '1,234.5 mi',
  '−12 °C',
  '7:45 PM',
  '00:03:59',
  '100 %',
  '3.14159',
  'AVATAR To We Ty',
  'WAVE Yo. Ta, P. F,',
  'fi fl ffi office waffle',
  'iiiii WWWWW',
  'LT AV VA Tj',
  'Navigation',
  'Media',
  'Climate',
  'Seat heating',
  'Driver assistance',
  'Lane keeping assist is on',
  'Turn left in 300 m',
  'Tire pressure low: front right',
  'Charging, 42 min to 80 %',
  'Please keep your hands on the steering wheel',
  'Range 412 km · Consumption 16.8 kWh/100 km',
  'Geschwindigkeitsbegrenzung',
  'Nächste Ausfahrt: München-Süd',
  'Füllstand prüfen! Öl',
  'Température extérieure',
  'Ça va être l’été à l’île',
  'Próxima salida: A-7 Málaga',
  'Configuración del vehículo',
  'Öğle güneşi ışıldıyor',
  'Žluťoučký kůň úpěl',
  'Zażółć gęślą jaźń',
  'Скорость 90 км/ч',
  'Поверните налево через 300 м',
  'Ταχύτητα και θερμοκρασία',
  'Đường Nguyễn Huệ',
  'Smörgåsbord på kön',
  '“Quoted” – dashed — text…',
  'a\tb\tc',
  '  spaced  out  ',
  'AutoHold (P) [R] {N} <D>',
  'user@example.test #42 & more',
  '→ ↑ ← ↓',
  '1/2 ½ ¾ x²',
  'Å é ñ',
] as const;

const SIZES = [8, 10, 11.5, 12, 13, 14, 16, 17.3, 18, 20, 24, 28, 32, 36, 48, 64, 80, 96, 120, 200];
const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];
const SPACING = [0, 0, 0, 0.5, 2, -0.5, 4];

export function textSamples(count: number): TextSample[] {
  let seed = 20261214;
  const random = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const out: TextSample[] = [];
  for (let i = 0; i < count; i++) {
    const text = TEXTS[i % TEXTS.length]!;
    const fontSize = pick(SIZES);
    const wraps = text.length > 12 && random() < 0.35;
    out.push({
      style: {
        fontFamily: 'Inter',
        fontSize,
        fontWeight: pick(WEIGHTS),
        fontStyle: random() < 0.1 ? 'italic' : 'normal',
        lineHeight: 1.2,
        letterSpacing: pick(SPACING),
        tabularNumbers: random() < 0.15,
      },
      text,
      maxWidth: wraps ? Math.round(fontSize * (3 + random() * 8)) : null,
    });
  }
  return out;
}
