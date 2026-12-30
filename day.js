// Dates for the daily prayer, always in the group's own timezone, so that members
// in Addis Ababa, Johannesburg and New York all see the same day and the same psalms.

export const DAYS = ['ሰኞ', 'ማክሰኞ', 'ረቡዕ', 'ሐሙስ', 'ዓርብ', 'ቅዳሜ', 'እሑድ'];

const toUtc = (iso) => Date.parse(iso + 'T00:00:00Z');
const addDays = (iso, n) => new Date(toUtc(iso) + n * 86400000).toISOString().slice(0, 10);

// 1 = ሰኞ … 7 = እሑድ, the same numbering as prayer_texts.weekday
export const weekday = (iso) => new Date(toUtc(iso)).getUTCDay() || 7;

function groupClock(group, now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: group.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export const today = (group, now = new Date()) => groupClock(group, now).date;

// The day the sign-up is for: tomorrow once day_switch_time (22:30) has passed.
export function serviceDay(group, now = new Date()) {
  const { date, time } = groupClock(group, now);
  const next = time >= group.day_switch_time.slice(0, 5);
  return { date: next ? addDays(date, 1) : date, next };
}

// Numbers of a rotating poll for a day, e.g. psalms 121–130 on the anchor day, 131–140 the next.
export function rotationNumbers(rot, iso) {
  const total = rot.last - rot.first + 1;
  const days = Math.round((toUtc(iso) - toUtc(rot.anchor_day)) / 86400000);
  const start = rot.anchor_start - rot.first + days * rot.size;
  return Array.from({ length: rot.size }, (_, i) => rot.first + ((((start + i) % total) + total) % total));
}
