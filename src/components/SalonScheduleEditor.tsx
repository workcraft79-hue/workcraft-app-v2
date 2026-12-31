import React from 'react';
import { CalendarOff, Clock, Plus, Save, Trash2 } from 'lucide-react';
import type {
  DayOperatingHours,
  SalonBreakWindow,
  SalonOperatingHours,
  SalonTemporaryClosure,
  WeekdayKey,
} from '../types/concierge';

const DAYS: Array<{ key: WeekdayKey; label: string; short: string }> = [
  { key: 'mon', label: 'Monday', short: 'Mon' },
  { key: 'tue', label: 'Tuesday', short: 'Tue' },
  { key: 'wed', label: 'Wednesday', short: 'Wed' },
  { key: 'thu', label: 'Thursday', short: 'Thu' },
  { key: 'fri', label: 'Friday', short: 'Fri' },
  { key: 'sat', label: 'Saturday', short: 'Sat' },
  { key: 'sun', label: 'Sunday', short: 'Sun' },
];

const HOURS_12 = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
const MINUTES = ['00', '15', '30', '45'];

function splitTime(value: string, fallback = '11:00 AM'): { hour: string; minute: string; period: 'AM' | 'PM' } {
  const match = (value || fallback).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return splitTime(fallback, '11:00 AM');
  const hour = String(Math.min(12, Math.max(1, parseInt(match[1], 10)))).padStart(2, '0');
  const minute = MINUTES.includes(match[2]) ? match[2] : match[2];
  const period = match[3].toUpperCase() === 'PM' ? 'PM' : 'AM';
  return { hour, minute, period };
}

function formatTime(parts: { hour: string; minute: string; period: 'AM' | 'PM' }): string {
  return `${parts.hour}:${parts.minute} ${parts.period}`;
}

export function normalizeWeeklyFromLegacy(hours: SalonOperatingHours): Record<WeekdayKey, DayOperatingHours> {
  const existing = hours.weeklyHours || {};
  const fallback = (key: WeekdayKey): DayOperatingHours => {
    if (key === 'fri') {
      return {
        open: hours.fridayOpen || '11:00 AM',
        close: hours.fridayClose || '11:30 PM',
        closed: Boolean(hours.fridayClosed),
      };
    }
    if (key === 'sat' || key === 'sun') {
      return {
        open: hours.satSunOpen || '10:30 AM',
        close: hours.satSunClose || '11:30 PM',
        closed: Boolean(hours.satSunClosed),
      };
    }
    return {
      open: hours.monThuOpen || '11:00 AM',
      close: hours.monThuClose || '11:00 PM',
      closed: Boolean(hours.monThuClosed),
    };
  };
  return {
    mon: existing.mon ? { ...existing.mon } : fallback('mon'),
    tue: existing.tue ? { ...existing.tue } : fallback('tue'),
    wed: existing.wed ? { ...existing.wed } : fallback('wed'),
    thu: existing.thu ? { ...existing.thu } : fallback('thu'),
    fri: existing.fri ? { ...existing.fri } : fallback('fri'),
    sat: existing.sat ? { ...existing.sat } : fallback('sat'),
    sun: existing.sun ? { ...existing.sun } : fallback('sun'),
  };
}

interface TimeSelectGroupProps {
  label: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  accent?: 'cyan' | 'amber';
}

const TimeSelectGroup: React.FC<TimeSelectGroupProps> = ({
  label,
  value,
  onChange,
  disabled,
  accent = 'cyan',
}) => {
  const parts = splitTime(value, '11:00 AM');
  const minuteOptions = MINUTES.includes(parts.minute) ? MINUTES : [...MINUTES, parts.minute].sort();
  const textColor = accent === 'amber' ? 'text-[#D29922]' : 'text-[#F0F6FC]';

  const update = (patch: Partial<{ hour: string; minute: string; period: 'AM' | 'PM' }>) => {
    onChange(formatTime({ ...parts, ...patch }));
  };

  return (
    <div className="space-y-1">
      <span className="text-[11px] font-mono text-[#8B949E] block">{label}</span>
      <div dir="ltr" className="grid grid-cols-3 gap-1.5">
        <select
          aria-label={`${label} hour`}
          disabled={disabled}
          value={parts.hour}
          onChange={(e) => update({ hour: e.target.value })}
          className={`min-h-[42px] rounded-lg border border-[#30363D] bg-[#161B22] px-2 text-xs font-mono ${textColor} focus:outline-none focus:border-[#06B6D4]`}
        >
          {HOURS_12.map((h) => (
            <option key={h} value={h}>{h}</option>
          ))}
        </select>
        <select
          aria-label={`${label} minute`}
          disabled={disabled}
          value={parts.minute}
          onChange={(e) => update({ minute: e.target.value })}
          className={`min-h-[42px] rounded-lg border border-[#30363D] bg-[#161B22] px-2 text-xs font-mono ${textColor} focus:outline-none focus:border-[#06B6D4]`}
        >
          {minuteOptions.map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>
        <select
          aria-label={`${label} AM/PM`}
          disabled={disabled}
          value={parts.period}
          onChange={(e) => update({ period: e.target.value as 'AM' | 'PM' })}
          className={`min-h-[42px] rounded-lg border border-[#30363D] bg-[#161B22] px-2 text-xs font-mono font-bold ${textColor} focus:outline-none focus:border-[#06B6D4]`}
        >
          <option value="AM">AM</option>
          <option value="PM">PM</option>
        </select>
      </div>
    </div>
  );
};

interface SalonScheduleEditorProps {
  value: SalonOperatingHours;
  onChange: (next: SalonOperatingHours) => void;
  onSave: (e: React.FormEvent) => void;
  saving?: boolean;
  saveLabel: string;
  description: string;
  todayDate: string;
}

export const SalonScheduleEditor: React.FC<SalonScheduleEditorProps> = ({
  value,
  onChange,
  onSave,
  saving,
  saveLabel,
  description,
  todayDate,
}) => {
  const weekly = normalizeWeeklyFromLegacy(value);
  const breaks = value.breaks || [];
  const closures = value.temporaryClosures || [];

  const applyWeekly = (nextWeekly: Record<WeekdayKey, DayOperatingHours>, extra?: Partial<SalonOperatingHours>) => {
    onChange({
      ...value,
      monThuOpen: nextWeekly.mon.open,
      monThuClose: nextWeekly.mon.close,
      monThuClosed: Boolean(
        nextWeekly.mon.closed && nextWeekly.tue.closed && nextWeekly.wed.closed && nextWeekly.thu.closed
      ),
      fridayOpen: nextWeekly.fri.open,
      fridayClose: nextWeekly.fri.close,
      fridayClosed: Boolean(nextWeekly.fri.closed),
      satSunOpen: nextWeekly.sat.open,
      satSunClose: nextWeekly.sat.close,
      satSunClosed: Boolean(nextWeekly.sat.closed && nextWeekly.sun.closed),
      weeklyHours: nextWeekly,
      ...extra,
    });
  };

  const updateDay = (dayKey: WeekdayKey, patch: Partial<DayOperatingHours>) => {
    applyWeekly({
      ...weekly,
      [dayKey]: {
        ...weekly[dayKey],
        ...patch,
      },
    });
  };

  const copyMondayToAll = () => {
    const mon = weekly.mon;
    applyWeekly(
      {
        mon: { ...mon },
        tue: { ...mon },
        wed: { ...mon },
        thu: { ...mon },
        fri: { ...mon },
        sat: { ...mon },
        sun: { ...mon },
      },
      { fridayBreakStart: value.fridayBreakStart ?? '', fridayBreakEnd: value.fridayBreakEnd ?? '' }
    );
  };

  const addBreak = (preset: 'PRAYER' | 'LUNCH' | 'CUSTOM') => {
    const id = `brk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newBreak: SalonBreakWindow =
      preset === 'PRAYER'
        ? { id, label: 'Prayer Break', days: ['fri'], start: '01:00 PM', end: '02:30 PM', enabled: true }
        : preset === 'LUNCH'
        ? { id, label: 'Lunch Break', days: [], start: '01:30 PM', end: '02:15 PM', enabled: true }
        : { id, label: 'Custom Break', days: [], start: '04:00 PM', end: '04:30 PM', enabled: true };
    onChange({ ...value, breaks: [...breaks, newBreak] });
  };

  const updateBreak = (id: string, patch: Partial<SalonBreakWindow>) => {
    onChange({
      ...value,
      breaks: breaks.map((b) => (b.id === id ? { ...b, ...patch } : b)),
    });
  };

  const toggleBreakDay = (brk: SalonBreakWindow, dayKey: WeekdayKey) => {
    const current = brk.days || [];
    const nextDays = current.includes(dayKey)
      ? current.filter((d) => d !== dayKey)
      : [...current, dayKey];
    updateBreak(brk.id, { days: nextDays });
  };

  const removeBreak = (id: string) => {
    onChange({ ...value, breaks: breaks.filter((b) => b.id !== id) });
  };

  const addClosure = () => {
    const id = `cls-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newClosure: SalonTemporaryClosure = {
      id,
      startDate: todayDate,
      endDate: todayDate,
      fullDay: true,
      startTime: '02:00 PM',
      endTime: '06:00 PM',
      reason: 'Maintenance / Holiday',
    };
    onChange({ ...value, temporaryClosures: [...closures, newClosure] });
  };

  const updateClosure = (id: string, patch: Partial<SalonTemporaryClosure>) => {
    onChange({
      ...value,
      temporaryClosures: closures.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const removeClosure = (id: string) => {
    onChange({
      ...value,
      temporaryClosures: closures.filter((c) => c.id !== id),
    });
  };

  return (
    <form onSubmit={onSave} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#8B949E] font-sans max-w-xl">{description}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={copyMondayToAll}
            className="min-h-[38px] rounded-xl border border-[#30363D] bg-[#0D1117] hover:border-[#06B6D4] px-3 text-[11px] font-mono font-bold text-[#06B6D4] transition"
          >
            Copy Monday to All Days
          </button>
          <button
            type="button"
            onClick={() => onChange({ ...value, fridayBreakStart: '', fridayBreakEnd: '' })}
            className="min-h-[38px] rounded-xl border border-[#30363D] bg-[#0D1117] hover:border-[#D29922] px-3 text-[11px] font-mono font-bold text-[#D29922] transition"
          >
            Clear Friday Break
          </button>
        </div>
      </div>

      {/* A. Independent Weekly Operating Hours (Mon–Sun) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[#06B6D4] flex items-center gap-1.5">
            <Clock className="size-3.5" />
            <span>Weekly Hours (Independent Mon–Sun)</span>
          </h4>
          <span className="text-[11px] font-mono text-[#8B949E]">
            Supports midnight (12:00 AM) &amp; past-midnight closes
          </span>
        </div>

        <div className="space-y-2">
          {DAYS.map(({ key, label }) => {
            const day = weekly[key];
            const isFriday = key === 'fri';
            return (
              <div
                key={key}
                className={`rounded-xl border p-3.5 space-y-3 ${
                  isFriday
                    ? 'border-[#9E6A03]/70 bg-[#0D1117]'
                    : 'border-[#30363D] bg-[#0D1117]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`text-sm font-bold ${isFriday ? 'text-[#D29922]' : 'text-[#F0F6FC]'}`}>
                    {label}
                  </span>
                  <label className="inline-flex items-center gap-2 text-xs font-mono text-[#C9D1D9] cursor-pointer min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={!day.closed}
                      onChange={(e) => updateDay(key, { closed: !e.target.checked })}
                      className="size-4 accent-[#06B6D4]"
                    />
                    <span>{day.closed ? 'Closed' : 'Open'}</span>
                  </label>
                </div>

                {!day.closed && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <TimeSelectGroup
                      label="Opening"
                      value={day.open}
                      onChange={(open) => updateDay(key, { open })}
                    />
                    <TimeSelectGroup
                      label="Closing"
                      value={day.close}
                      onChange={(close) => updateDay(key, { close })}
                    />
                  </div>
                )}

                {isFriday && !day.closed && (
                  <div className="border-t border-[#21262D] pt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <TimeSelectGroup
                      label="Friday Prayer Break Start (Optional)"
                      value={value.fridayBreakStart || '01:00 PM'}
                      accent="amber"
                      onChange={(next) => onChange({ ...value, fridayBreakStart: next })}
                    />
                    <TimeSelectGroup
                      label="Friday Prayer Break End (Optional)"
                      value={value.fridayBreakEnd || '02:30 PM'}
                      accent="amber"
                      onChange={(next) => onChange({ ...value, fridayBreakEnd: next })}
                    />
                    {(!value.fridayBreakStart && !value.fridayBreakEnd) && (
                      <p className="sm:col-span-2 text-[11px] font-mono text-[#8B949E]">
                        Friday prayer break is currently cleared (no break blocked). Change either dropdown to restore it.
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* B. Multiple Salon-Wide Break Windows */}
      <div className="space-y-2.5 border-t border-[#21262D] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[#D29922]">
              Salon-Wide Breaks (Prayer, Lunch, Custom)
            </h4>
            <p className="text-[11px] text-[#8B949E]">
              Blocks booking slots during each break across all stylists without altering existing appointments.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => addBreak('PRAYER')}
              className="min-h-[34px] rounded-lg border border-[#30363D] bg-[#0D1117] hover:border-[#D29922] px-2.5 text-[11px] font-mono text-[#D29922] inline-flex items-center gap-1"
            >
              <Plus className="size-3" /> Prayer
            </button>
            <button
              type="button"
              onClick={() => addBreak('LUNCH')}
              className="min-h-[34px] rounded-lg border border-[#30363D] bg-[#0D1117] hover:border-[#06B6D4] px-2.5 text-[11px] font-mono text-[#06B6D4] inline-flex items-center gap-1"
            >
              <Plus className="size-3" /> Lunch
            </button>
            <button
              type="button"
              onClick={() => addBreak('CUSTOM')}
              className="min-h-[34px] rounded-lg border border-[#30363D] bg-[#0D1117] hover:border-[#3FB950] px-2.5 text-[11px] font-mono text-[#3FB950] inline-flex items-center gap-1"
            >
              <Plus className="size-3" /> Custom
            </button>
          </div>
        </div>

        {breaks.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#30363D] bg-[#0D1117] p-3 text-xs text-[#8B949E]">
            No extra salon-wide breaks configured. Use the buttons above to add Prayer, Lunch, or Custom breaks.
          </p>
        ) : (
          <div className="space-y-2.5">
            {breaks.map((brk) => (
              <div
                key={brk.id}
                className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={brk.label}
                    onChange={(e) => updateBreak(brk.id, { label: e.target.value })}
                    placeholder="Break reason"
                    className="flex-1 min-w-[160px] min-h-[38px] rounded-lg border border-[#30363D] bg-[#161B22] px-3 text-xs text-[#F0F6FC] focus:outline-none focus:border-[#06B6D4]"
                  />
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#C9D1D9] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={brk.enabled !== false}
                      onChange={(e) => updateBreak(brk.id, { enabled: e.target.checked })}
                      className="size-4 accent-[#D29922]"
                    />
                    Active
                  </label>
                  <button
                    type="button"
                    onClick={() => removeBreak(brk.id)}
                    aria-label="Remove break"
                    className="min-h-[36px] rounded-lg border border-[#30363D] px-2.5 text-[#F85149] hover:bg-[#F85149]/10 inline-flex items-center gap-1 text-[11px] font-mono"
                  >
                    <Trash2 className="size-3.5" /> Remove
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <TimeSelectGroup
                    label="Break Start"
                    value={brk.start}
                    accent="amber"
                    onChange={(start) => updateBreak(brk.id, { start })}
                  />
                  <TimeSelectGroup
                    label="Break End"
                    value={brk.end}
                    accent="amber"
                    onChange={(end) => updateBreak(brk.id, { end })}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-mono text-[#8B949E] mr-1">
                    Applies on (none selected = every open day):
                  </span>
                  {DAYS.map(({ key, short }) => {
                    const selected = (brk.days || []).includes(key);
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => toggleBreakDay(brk, key)}
                        className={`min-h-[28px] px-2 rounded-md border text-[11px] font-mono transition ${
                          selected
                            ? 'border-[#D29922] bg-[#D29922]/20 text-[#D29922] font-bold'
                            : 'border-[#30363D] bg-[#161B22] text-[#8B949E] hover:border-[#8B949E]'
                        }`}
                      >
                        {short}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* C. Temporary Salon Closures (Entire Salon — distinct from Stylist Leave) */}
      <div className="space-y-2.5 border-t border-[#21262D] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-[#F85149] flex items-center gap-1.5">
              <CalendarOff className="size-3.5" />
              <span>Temporary Salon Closures (All Stylists)</span>
            </h4>
            <p className="text-[11px] text-[#8B949E]">
              For entire-salon closures (holidays, maintenance, selected hours, or multi-day). Individual stylist leave stays in the Stylists &amp; Leave tab. Existing bookings are never deleted.
            </p>
          </div>
          <button
            type="button"
            onClick={addClosure}
            className="min-h-[34px] rounded-lg border border-[#F85149]/60 bg-[#0D1117] hover:bg-[#F85149]/10 px-3 text-[11px] font-mono font-bold text-[#F85149] inline-flex items-center gap-1"
          >
            <Plus className="size-3" /> Add Closure
          </button>
        </div>

        {closures.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#30363D] bg-[#0D1117] p-3 text-xs text-[#8B949E]">
            No temporary salon closures scheduled.
          </p>
        ) : (
          <div className="space-y-2.5">
            {closures.map((cls) => (
              <div
                key={cls.id}
                className="rounded-xl border border-[#F85149]/40 bg-[#0D1117] p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={cls.reason}
                    onChange={(e) => updateClosure(cls.id, { reason: e.target.value })}
                    placeholder="Reason (e.g. Eid Holiday, Renovation)"
                    className="flex-1 min-w-[180px] min-h-[38px] rounded-lg border border-[#30363D] bg-[#161B22] px-3 text-xs text-[#F0F6FC] focus:outline-none focus:border-[#F85149]"
                  />
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#C9D1D9] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cls.fullDay}
                      onChange={(e) => updateClosure(cls.id, { fullDay: e.target.checked })}
                      className="size-4 accent-[#F85149]"
                    />
                    Full Day
                  </label>
                  <button
                    type="button"
                    onClick={() => removeClosure(cls.id)}
                    aria-label="Remove temporary closure"
                    className="min-h-[36px] rounded-lg border border-[#30363D] px-2.5 text-[#F85149] hover:bg-[#F85149]/10 inline-flex items-center gap-1 text-[11px] font-mono"
                  >
                    <Trash2 className="size-3.5" /> Remove
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 block">
                    <span className="text-[11px] font-mono text-[#8B949E]">Start Date</span>
                    <input
                      type="date"
                      value={cls.startDate}
                      onChange={(e) =>
                        updateClosure(cls.id, {
                          startDate: e.target.value,
                          endDate: cls.endDate < e.target.value ? e.target.value : cls.endDate,
                        })
                      }
                      className="w-full min-h-[40px] rounded-lg border border-[#30363D] bg-[#161B22] px-3 text-xs font-mono text-[#F0F6FC]"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] font-mono text-[#8B949E]">End Date</span>
                    <input
                      type="date"
                      min={cls.startDate}
                      value={cls.endDate}
                      onChange={(e) => updateClosure(cls.id, { endDate: e.target.value })}
                      className="w-full min-h-[40px] rounded-lg border border-[#30363D] bg-[#161B22] px-3 text-xs font-mono text-[#F0F6FC]"
                    />
                  </label>
                </div>

                {!cls.fullDay && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <TimeSelectGroup
                      label="Closed From"
                      value={cls.startTime || '02:00 PM'}
                      accent="amber"
                      onChange={(startTime) => updateClosure(cls.id, { startTime })}
                    />
                    <TimeSelectGroup
                      label="Closed Until"
                      value={cls.endTime || '06:00 PM'}
                      accent="amber"
                      onChange={(endTime) => updateClosure(cls.id, { endTime })}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex justify-end pt-2">
        <button
          type="submit"
          disabled={saving}
          className="min-h-[48px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-60 text-[#0D1117] px-6 py-2.5 text-xs font-mono font-black uppercase transition flex items-center gap-2"
        >
          <Save className="size-4" />
          <span>{saving ? 'Saving...' : saveLabel}</span>
        </button>
      </div>
    </form>
  );
};
