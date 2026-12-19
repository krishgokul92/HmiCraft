/**
 * Built-in locale tables for `formatNumber` and `formatTime` (06 § 6.5). They are fixed data, not
 * `Intl` output, so every engine formats identically. Values follow CLDR (abbreviated names are
 * the stand-alone forms).
 *
 * Lookup of a BCP 47 tag: exact match (case-insensitive), then the first table with the same
 * language subtag (`de-AT` → `de-DE`, `en-AU` → `en-US`), then `en-US`.
 */

export interface LocaleData {
  readonly tag: string;
  readonly decimal: string;
  readonly group: string;
  /** Minimum integer digits before grouping applies (CLDR minimumGroupingDigits + 3). */
  readonly groupFrom: number;
  readonly am: string;
  readonly pm: string;
  /** January first. */
  readonly months: readonly string[];
  readonly monthsShort: readonly string[];
  /** Sunday first. */
  readonly weekdays: readonly string[];
  readonly weekdaysShort: readonly string[];
}

const NNBSP = ' ';
const NBSP = ' ';

const numberedMonths = (suffix: string): string[] =>
  Array.from({ length: 12 }, (_, i) => `${i + 1}${suffix}`);

const EN_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const EN_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const EN_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const EN_WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The built-in tables, in lookup order. The first table of a language is its default. */
export const LOCALES: readonly LocaleData[] = [
  {
    tag: 'en-US',
    decimal: '.',
    group: ',',
    groupFrom: 4,
    am: 'AM',
    pm: 'PM',
    months: EN_MONTHS,
    monthsShort: EN_MONTHS_SHORT,
    weekdays: EN_WEEKDAYS,
    weekdaysShort: EN_WEEKDAYS_SHORT,
  },
  {
    tag: 'en-GB',
    decimal: '.',
    group: ',',
    groupFrom: 4,
    am: 'am',
    pm: 'pm',
    months: EN_MONTHS,
    // British English shortens September to four letters (CLDR).
    monthsShort: EN_MONTHS_SHORT.map((m) => (m === 'Sep' ? 'Sept' : m)),
    weekdays: EN_WEEKDAYS,
    weekdaysShort: EN_WEEKDAYS_SHORT,
  },
  {
    tag: 'de-DE',
    decimal: ',',
    group: '.',
    groupFrom: 4,
    am: 'AM',
    pm: 'PM',
    months: [
      'Januar',
      'Februar',
      'März',
      'April',
      'Mai',
      'Juni',
      'Juli',
      'August',
      'September',
      'Oktober',
      'November',
      'Dezember',
    ],
    monthsShort: [
      'Jan',
      'Feb',
      'Mär',
      'Apr',
      'Mai',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Okt',
      'Nov',
      'Dez',
    ],
    weekdays: ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'],
    weekdaysShort: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'],
  },
  {
    tag: 'fr-FR',
    decimal: ',',
    group: NNBSP,
    groupFrom: 4,
    am: 'AM',
    pm: 'PM',
    months: [
      'janvier',
      'février',
      'mars',
      'avril',
      'mai',
      'juin',
      'juillet',
      'août',
      'septembre',
      'octobre',
      'novembre',
      'décembre',
    ],
    monthsShort: [
      'janv.',
      'févr.',
      'mars',
      'avr.',
      'mai',
      'juin',
      'juil.',
      'août',
      'sept.',
      'oct.',
      'nov.',
      'déc.',
    ],
    weekdays: ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'],
    weekdaysShort: ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'],
  },
  {
    tag: 'es-ES',
    decimal: ',',
    group: '.',
    groupFrom: 5,
    am: 'a. m.',
    pm: 'p. m.',
    months: [
      'enero',
      'febrero',
      'marzo',
      'abril',
      'mayo',
      'junio',
      'julio',
      'agosto',
      'septiembre',
      'octubre',
      'noviembre',
      'diciembre',
    ],
    monthsShort: [
      'ene',
      'feb',
      'mar',
      'abr',
      'may',
      'jun',
      'jul',
      'ago',
      'sept',
      'oct',
      'nov',
      'dic',
    ],
    weekdays: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'],
    weekdaysShort: ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'],
  },
  {
    tag: 'it-IT',
    decimal: ',',
    group: '.',
    // Italian groups from five digits on (CLDR): 1234, 12.345.
    groupFrom: 5,
    am: 'AM',
    pm: 'PM',
    months: [
      'gennaio',
      'febbraio',
      'marzo',
      'aprile',
      'maggio',
      'giugno',
      'luglio',
      'agosto',
      'settembre',
      'ottobre',
      'novembre',
      'dicembre',
    ],
    monthsShort: [
      'gen',
      'feb',
      'mar',
      'apr',
      'mag',
      'giu',
      'lug',
      'ago',
      'set',
      'ott',
      'nov',
      'dic',
    ],
    weekdays: ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'],
    weekdaysShort: ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'],
  },
  {
    tag: 'ru-RU',
    decimal: ',',
    group: NBSP,
    groupFrom: 4,
    am: 'AM',
    pm: 'PM',
    months: [
      'январь',
      'февраль',
      'март',
      'апрель',
      'май',
      'июнь',
      'июль',
      'август',
      'сентябрь',
      'октябрь',
      'ноябрь',
      'декабрь',
    ],
    monthsShort: [
      'янв.',
      'февр.',
      'март',
      'апр.',
      'май',
      'июнь',
      'июль',
      'авг.',
      'сент.',
      'окт.',
      'нояб.',
      'дек.',
    ],
    weekdays: ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'],
    weekdaysShort: ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'],
  },
  {
    tag: 'ja-JP',
    decimal: '.',
    group: ',',
    groupFrom: 4,
    am: '午前',
    pm: '午後',
    months: numberedMonths('月'),
    monthsShort: numberedMonths('月'),
    weekdays: ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'],
    weekdaysShort: ['日', '月', '火', '水', '木', '金', '土'],
  },
  {
    tag: 'zh-CN',
    decimal: '.',
    group: ',',
    groupFrom: 4,
    am: '上午',
    pm: '下午',
    months: [
      '一月',
      '二月',
      '三月',
      '四月',
      '五月',
      '六月',
      '七月',
      '八月',
      '九月',
      '十月',
      '十一月',
      '十二月',
    ],
    monthsShort: numberedMonths('月'),
    weekdays: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'],
    weekdaysShort: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
  },
  {
    tag: 'ko-KR',
    decimal: '.',
    group: ',',
    groupFrom: 4,
    am: '오전',
    pm: '오후',
    months: numberedMonths('월'),
    monthsShort: numberedMonths('월'),
    weekdays: ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'],
    weekdaysShort: ['일', '월', '화', '수', '목', '금', '토'],
  },
];

/** The fallback for unknown locales. */
export const FALLBACK_LOCALE: LocaleData = LOCALES[0] as LocaleData;

const cache = new Map<string, LocaleData>();

/** Table for a BCP 47 tag: exact, then same language, then `en-US`. */
export function resolveLocale(tag: string): LocaleData {
  const cached = cache.get(tag);
  if (cached !== undefined) return cached;
  const lower = tag.toLowerCase();
  const language = lower.split(/[-_]/)[0] ?? '';
  const found =
    LOCALES.find((l) => l.tag.toLowerCase() === lower.replace('_', '-')) ??
    LOCALES.find((l) => l.tag.toLowerCase().split('-')[0] === language) ??
    FALLBACK_LOCALE;
  if (cache.size < 256) cache.set(tag, found);
  return found;
}
