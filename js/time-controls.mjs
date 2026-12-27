import { resolveMadridCivilTime } from './astronomy-time.mjs';

// Non toca o renderer nin PMREM. A confirmación pertence ao frame que actualiza o ceo.
export function createTimeControls({ document, initialDate, initialHour, setTime }) {
  const get = id => document.getElementById(id);
  const panel = get('civilTimePanel'), button = get('civilTimeBtn');
  const date = get('civilDate'), hour = get('civilHour'), occurrence = get('civilOccurrence');
  const occurrenceBox = get('civilOccurrenceBox'), feedback = get('civilTimeFeedback');
  const applied = get('civilTimeApplied');
  const form = get('civilTimeForm'), quickHour = get('civilQuickHour'), quickOutput = get('civilQuickOutput');
  let pending = null, revision = 0;
  const minutes = Math.round(Number(initialHour) * 60);
  date.value = initialDate;
  hour.value = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const syncQuick = () => {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hour.value)) return;
    const [h, m] = hour.value.split(':').map(Number);
    quickHour.value = String(h * 60 + m);
    quickOutput.textContent = hour.value;
    quickHour.setAttribute('aria-valuetext', hour.value);
  };
  const syncHour = () => {
    const value = Number(quickHour.value);
    hour.value = `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
    syncQuick();
  };
  syncQuick();
  applied.textContent = `Aplicada inicialmente: ${initialDate} ${hour.value} (Europe/Madrid).`;
  const resolve = () => resolveMadridCivilTime(date.value, hour.value, occurrence.value || undefined);
  const refreshChoice = () => occurrenceBox.classList.toggle('hidden', resolve().status !== 'ambiguous');
  let lastAppliedUtc = Number(initialHour) * 60 === minutes ? resolve().selected?.utc : undefined;
  let previousDate = date.value, previousHour = hour.value;
  const queue = () => {
    const result = resolve();
    refreshChoice();
    if (result.status === 'invalid') { pending = null; feedback.textContent = 'Data ou hora inválida; usa anos 2026–2030.'; return; }
    if (result.status === 'nonexistent') { pending = null; feedback.textContent = 'Esta hora non existe en Europe/Madrid polo cambio horario.'; return; }
    if (!result.selected) { pending = null; feedback.textContent = 'Hora repetida: escolle a primeira ou a segunda ocorrencia.'; return; }
    if (result.selected.utc === lastAppliedUtc) { pending = null; feedback.textContent = 'Cambio aplicado.'; return; }
    pending = { utc: result.selected.utc, offset: result.selected.offset, date: date.value, hour: hour.value, revision };
    feedback.textContent = 'Cambio validado e pendente do seguinte frame.';
  };
  const edited = () => {
    if (date.value !== previousDate || hour.value !== previousHour) {
      revision++;
      occurrence.value = '';
      previousDate = date.value;
      previousHour = hour.value;
    }
    queue();
  };
  for (const type of ['input', 'change']) {
    date.addEventListener(type, edited);
    hour.addEventListener(type, () => { syncQuick(); edited(); });
    quickHour.addEventListener(type, () => { syncHour(); edited(); });
  }
  for (const [id, value] of [['civilPresetNight', 0], ['civilPresetMorning', 360], ['civilPresetNoon', 720], ['civilPresetAfternoon', 1080]]) {
    get(id).addEventListener('click', () => {
      quickHour.value = String(value);
      syncHour();
      edited();
    });
  }
  for (const [id, delta] of [['civilBackTen', -10], ['civilBackMinute', -1], ['civilForwardMinute', 1], ['civilForwardTen', 10]]) {
    get(id).addEventListener('click', event => {
      event.stopPropagation();
      if (resolveMadridCivilTime(date.value, hour.value).status === 'invalid') { queue(); return; }
      const civil = new Date(`${date.value}T${hour.value}:00.000Z`);
      civil.setUTCMinutes(civil.getUTCMinutes() + delta);
      if (civil.getUTCFullYear() < 2026 || civil.getUTCFullYear() > 2030) {
        revision++;
        pending = null;
        feedback.textContent = 'Data fóra do intervalo permitido 2026–2030.';
        return;
      }
      const iso = civil.toISOString();
      date.value = iso.slice(0, 10);
      hour.value = iso.slice(11, 16);
      syncQuick();
      edited();
    });
  }
  occurrence.addEventListener('change', () => { revision++; queue(); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    edited();
  });
  button.addEventListener('click', () => {
    const open = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !open);
    button.setAttribute('aria-expanded', String(open));
    if (open) date.focus();
  });
  get('civilTimeClose').addEventListener('click', () => {
    panel.classList.add('hidden');
    button.setAttribute('aria-expanded', 'false');
    button.focus();
  });
  for (const type of ['keydown', 'keypress', 'keyup']) panel.addEventListener(type, event => event.stopPropagation());
  return {
    applyPending() {
      const change = pending;
      pending = null;
      if (change) {
        setTime(new Date(change.utc));
        lastAppliedUtc = change.utc;
      }
      return change;
    },
    confirmApplied(change) {
      if (!change) return;
      applied.textContent = `Aplicada: ${change.date} ${change.hour} (Europe/Madrid, UTC${change.offset}).`;
      feedback.textContent = change.revision === revision ? 'Cambio aplicado.' : 'Cambio aplicado; hai edicións pendentes.';
    },
  };
}
