const MIN_YEAR = 2026;
const MAX_YEAR = 2030;
const MINUTE_MS = 60_000;

function lastSunday(year, monthIndex) {
  return 31 - new Date(Date.UTC(year, monthIndex, 31)).getUTCDay();
}

// Regras UE conxeladas para este contrato; cambios legais futuros non están garantidos.
function madridOffsetMinutes(utcMillis) {
  const year = new Date(utcMillis).getUTCFullYear();
  const summerStart = Date.UTC(year, 2, lastSunday(year, 2), 1);
  const summerEnd = Date.UTC(year, 9, lastSunday(year, 9), 1);
  return utcMillis >= summerStart && utcMillis < summerEnd ? 120 : 60;
}

/**
 * Resolve unha hora civil de Madrid no intervalo 2026-2030, inclusive.
 * `selected` é null ata que se elixa earlier/later nunha hora ambigua;
 * ambas alternativas permanecen dispoñibles e ordenadas polo instante UTC.
 * A ocorrencia só admite undefined, earlier ou later; para horas non ambiguas
 * os valores earlier/later non alteran o resultado.
 */
export function resolveMadridCivilTime(date, time, occurrence) {
  const empty = status => ({ status, alternatives: [], selected: null });
  if (occurrence !== undefined && occurrence !== 'earlier' && occurrence !== 'later') {
    return empty('invalid');
  }
  if (typeof date !== 'string' || date.length !== 10 ||
      !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) ||
      typeof time !== 'string' || time.length !== 5 ||
      !/^[0-9]{2}:[0-9]{2}$/.test(time)) {
    return empty('invalid');
  }

  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const hour = Number(time.slice(0, 2));
  const minute = Number(time.slice(3, 5));
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 ||
      day < 1 || hour > 23 || minute > 59) {
    return empty('invalid');
  }

  const civilMillis = Date.UTC(year, month - 1, day, hour, minute);
  const civil = new Date(civilMillis);
  if (civil.getUTCFullYear() !== year || civil.getUTCMonth() !== month - 1 ||
      civil.getUTCDate() !== day || civil.getUTCHours() !== hour ||
      civil.getUTCMinutes() !== minute) {
    return empty('invalid');
  }

  const alternatives = [];
  for (const offsetMinutes of [120, 60]) {
    const utcMillis = civilMillis - offsetMinutes * MINUTE_MS;
    const actualOffset = madridOffsetMinutes(utcMillis);
    const roundTrip = new Date(utcMillis + actualOffset * MINUTE_MS);
    if (actualOffset === offsetMinutes && roundTrip.getUTCFullYear() === year &&
        roundTrip.getUTCMonth() === month - 1 && roundTrip.getUTCDate() === day &&
        roundTrip.getUTCHours() === hour && roundTrip.getUTCMinutes() === minute) {
      alternatives.push({
        utc: new Date(utcMillis).toISOString(),
        offset: offsetMinutes === 120 ? '+02:00' : '+01:00',
      });
    }
  }

  if (alternatives.length === 0) return empty('nonexistent');
  if (alternatives.length === 1) {
    return { status: 'valid', alternatives, selected: alternatives[0] };
  }
  const selected = occurrence === 'earlier' ? alternatives[0]
    : occurrence === 'later' ? alternatives[1] : null;
  return { status: 'ambiguous', alternatives, selected };
}