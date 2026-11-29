import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import type { SalonRegionCode } from '../types/concierge';

export interface CountryDialOption {
  code: string;
  iso: string;
  name: string;
  example: string;
}

export const COUNTRY_DIAL_OPTIONS: CountryDialOption[] = [
  { code: '+971', iso: 'AE', name: 'UAE', example: '50 123 4567' },
  { code: '+92', iso: 'PK', name: 'Pakistan', example: '300 1234567' },
  { code: '+966', iso: 'SA', name: 'Saudi Arabia', example: '50 123 4567' },
  { code: '+974', iso: 'QA', name: 'Qatar', example: '5512 3456' },
  { code: '+973', iso: 'BH', name: 'Bahrain', example: '3612 3456' },
  { code: '+968', iso: 'OM', name: 'Oman', example: '9212 3456' },
  { code: '+965', iso: 'KW', name: 'Kuwait', example: '5012 3456' },
  { code: '+44', iso: 'GB', name: 'United Kingdom', example: '7700 900123' },
  { code: '+1', iso: 'US', name: 'USA / Canada', example: '415 555 0142' },
  { code: '+91', iso: 'IN', name: 'India', example: '98765 43210' },
  { code: '+49', iso: 'DE', name: 'Germany', example: '151 23456789' },
  { code: '+33', iso: 'FR', name: 'France', example: '6 12 34 56 78' },
  { code: '+39', iso: 'IT', name: 'Italy', example: '312 345 6789' },
  { code: '+34', iso: 'ES', name: 'Spain', example: '612 34 56 78' },
  { code: '+7', iso: 'RU', name: 'Russia', example: '912 345 6789' },
  { code: '+61', iso: 'AU', name: 'Australia', example: '412 345 678' },
  { code: '+90', iso: 'TR', name: 'Turkey', example: '532 123 4567' },
  { code: '+20', iso: 'EG', name: 'Egypt', example: '100 123 4567' },
  { code: '+60', iso: 'MY', name: 'Malaysia', example: '12 345 6789' },
  { code: '+65', iso: 'SG', name: 'Singapore', example: '8123 4567' },
  { code: '+62', iso: 'ID', name: 'Indonesia', example: '812 3456 7890' },
  { code: '+31', iso: 'NL', name: 'Netherlands', example: '6 12345678' },
  { code: '+41', iso: 'CH', name: 'Switzerland', example: '79 123 45 67' },
  { code: '+353', iso: 'IE', name: 'Ireland', example: '85 123 4567' },
  { code: '+351', iso: 'PT', name: 'Portugal', example: '912 345 678' },
];

const SORTED_DIAL_CODES = [...COUNTRY_DIAL_OPTIONS].sort(
  (a, b) => b.code.length - a.code.length
);

export interface PhoneE164ChangePayload {
  e164: string;
  countryCode: string;
  nationalDigits: string;
  isValid: boolean;
}

interface PhoneE164InputProps {
  value: string;
  onChange: (payload: PhoneE164ChangePayload) => void;
  defaultRegion?: SalonRegionCode;
  salonContactPhone?: string;
  required?: boolean;
  disabled?: boolean;
  compact?: boolean;
  inputId?: string;
  countryCodeLabel?: string;
  localNumberLabel?: string;
}

export function deriveDefaultDialCode(
  region?: SalonRegionCode,
  salonContactPhone?: string
): string {
  const cleanContact = (salonContactPhone || '').replace(/[^\d+]/g, '');
  if (cleanContact.startsWith('+')) {
    const matched = SORTED_DIAL_CODES.find((opt) => cleanContact.startsWith(opt.code));
    if (matched) return matched.code;
  }
  if (region === 'MENA') return '+971';
  if (region === 'PK') return '+92';
  return '+44';
}

function splitInitialValue(
  rawValue: string,
  fallbackDialCode: string
): { countryCode: string; nationalDigits: string } {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) {
    return { countryCode: fallbackDialCode, nationalDigits: '' };
  }
  let normalized = trimmed.replace(/[^\d+]/g, '');
  if (normalized.startsWith('00')) {
    normalized = `+${normalized.slice(2)}`;
  }
  if (normalized.startsWith('+')) {
    const matched = SORTED_DIAL_CODES.find((opt) => normalized.startsWith(opt.code));
    if (matched) {
      const rest = normalized.slice(matched.code.length).replace(/^0+/, '');
      return { countryCode: matched.code, nationalDigits: rest };
    }
    const generic = normalized.match(/^(\+\d{1,3})(\d*)$/);
    if (generic) {
      return {
        countryCode: generic[1],
        nationalDigits: generic[2].replace(/^0+/, ''),
      };
    }
  }
  return {
    countryCode: fallbackDialCode,
    nationalDigits: normalized.replace(/\D/g, '').replace(/^0+/, ''),
  };
}

function normalizeDialQuery(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4);
  return digits ? `+${digits}` : '+';
}

function validateParts(countryCode: string, nationalDigits: string): boolean {
  const ccDigits = countryCode.replace(/\D/g, '');
  const localDigits = nationalDigits.replace(/\D/g, '');
  const total = ccDigits.length + localDigits.length;
  return ccDigits.length >= 1 && ccDigits.length <= 3 && localDigits.length >= 6 && total >= 8 && total <= 15;
}

export const PhoneE164Input: React.FC<PhoneE164InputProps> = ({
  value,
  onChange,
  defaultRegion,
  salonContactPhone,
  required = false,
  disabled = false,
  compact = false,
  inputId,
  countryCodeLabel = 'Code',
  localNumberLabel = 'Mobile Number',
}) => {
  const fallbackDial = useMemo(
    () => deriveDefaultDialCode(defaultRegion, salonContactPhone),
    [defaultRegion, salonContactPhone]
  );

  const initialParts = useMemo(
    () => splitInitialValue(value, fallbackDial),
    [value, fallbackDial]
  );

  const [countryInput, setCountryInput] = useState<string>(initialParts.countryCode);
  const [localDigits, setLocalDigits] = useState<string>(initialParts.nationalDigits);
  const [showSuggestions, setShowSuggestions] = useState<boolean>(false);
  const [strippedZeroHint, setStrippedZeroHint] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const localInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!value) {
      setCountryInput((prev) => (prev && prev !== '+' ? prev : fallbackDial));
      setLocalDigits('');
      return;
    }
    const next = splitInitialValue(value, fallbackDial);
    const currentCombined = `${normalizeDialQuery(countryInput)}${localDigits}`;
    const nextCombined = `${next.countryCode}${next.nationalDigits}`;
    if (currentCombined !== nextCombined) {
      setCountryInput(next.countryCode);
      setLocalDigits(next.nationalDigits);
    }
  }, [value, fallbackDial]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const normalizedCode = useMemo(() => normalizeDialQuery(countryInput), [countryInput]);

  const activeOption = useMemo(
    () => COUNTRY_DIAL_OPTIONS.find((opt) => opt.code === normalizedCode) || null,
    [normalizedCode]
  );

  const matchingSuggestions = useMemo(() => {
    const rawTrimmed = countryInput.trim();
    const digitsOnly = rawTrimmed.replace(/\D/g, '');
    const alphaOnly = rawTrimmed.replace(/[^a-zA-Z\s]/g, '').trim().toLowerCase();

    if (alphaOnly.length > 0) {
      return COUNTRY_DIAL_OPTIONS.filter(
        (opt) =>
          opt.name.toLowerCase().includes(alphaOnly) ||
          opt.iso.toLowerCase() === alphaOnly
      ).slice(0, 6);
    }

    if (!digitsOnly) {
      return COUNTRY_DIAL_OPTIONS.slice(0, 8);
    }

    const prefix = `+${digitsOnly}`;
    const prefixMatches = COUNTRY_DIAL_OPTIONS.filter((opt) =>
      opt.code.startsWith(prefix)
    );
    if (prefixMatches.length > 0) {
      return prefixMatches.slice(0, 6);
    }
    return COUNTRY_DIAL_OPTIONS.slice(0, 6);
  }, [countryInput]);

  const emitChange = (nextCode: string, nextLocalDigits: string) => {
    const cleanCode = normalizeDialQuery(nextCode);
    const cleanLocal = nextLocalDigits.replace(/\D/g, '').replace(/^0+/, '').slice(0, 14);
    const isValid = validateParts(cleanCode, cleanLocal);
    const e164 = cleanLocal ? `${cleanCode}${cleanLocal}` : '';
    onChange({
      e164,
      countryCode: cleanCode,
      nationalDigits: cleanLocal,
      isValid,
    });
  };

  const handleSelectDialOption = (opt: CountryDialOption) => {
    setCountryInput(opt.code);
    setShowSuggestions(false);
    emitChange(opt.code, localDigits);
    localInputRef.current?.focus();
  };

  const handleCountryInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setShowSuggestions(true);

    // Allow searching by country name temporarily (e.g. typing "UAE" or "Pak")
    if (/[a-zA-Z]/.test(raw)) {
      setCountryInput(raw.slice(0, 20));
      return;
    }

    const digits = raw.replace(/\D/g, '').slice(0, 4);
    const formatted = digits ? `+${digits}` : '+';
    setCountryInput(formatted);
    if (digits.length >= 1) {
      emitChange(formatted, localDigits);
    }
  };

  const handleCountryInputBlur = () => {
    // Wait briefly so click on suggestion chips resolves before collapsing
    setTimeout(() => {
      setCountryInput((prev) => {
        if (/[a-zA-Z]/.test(prev)) {
          const alpha = prev.replace(/[^a-zA-Z\s]/g, '').trim().toLowerCase();
          const matched = COUNTRY_DIAL_OPTIONS.find(
            (opt) =>
              opt.name.toLowerCase().includes(alpha) ||
              opt.iso.toLowerCase() === alpha
          );
          if (matched) {
            emitChange(matched.code, localDigits);
            return matched.code;
          }
          emitChange(fallbackDial, localDigits);
          return fallbackDial;
        }
        const digits = prev.replace(/\D/g, '');
        if (!digits) {
          emitChange(fallbackDial, localDigits);
          return fallbackDial;
        }
        const nextCode = `+${digits.slice(0, 3)}`;
        emitChange(nextCode, localDigits);
        return nextCode;
      });
    }, 150);
  };

  const handleLocalChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const stripped = raw.replace(/[^\d+]/g, '');

    // If user pasted a full international number (e.g. +971501234567 or 00971501234567)
    if (stripped.startsWith('+') || stripped.startsWith('00')) {
      const asPlus = stripped.startsWith('00') ? `+${stripped.slice(2)}` : stripped;
      const matched = SORTED_DIAL_CODES.find((opt) => asPlus.startsWith(opt.code));
      if (matched) {
        const restRaw = asPlus.slice(matched.code.length);
        const hadLeadingZero = restRaw.startsWith('0');
        const cleanRest = restRaw.replace(/^0+/, '').slice(0, 14);
        setCountryInput(matched.code);
        setLocalDigits(cleanRest);
        setStrippedZeroHint(hadLeadingZero);
        setShowSuggestions(false);
        emitChange(matched.code, cleanRest);
        return;
      }
    }

    const digitsOnly = raw.replace(/\D/g, '');
    const hadLeadingZero = digitsOnly.startsWith('0');
    const cleanLocal = digitsOnly.replace(/^0+/, '').slice(0, 14);
    setStrippedZeroHint(hadLeadingZero);
    setLocalDigits(cleanLocal);
    emitChange(normalizedCode, cleanLocal);
  };

  const heightCls = compact ? 'min-h-[40px]' : 'min-h-[44px]';
  const showQuickPrefixChips =
    showSuggestions && matchingSuggestions.length > 0;

  return (
    <div ref={containerRef} dir="ltr" className="space-y-1.5 relative">
      <div className="flex items-stretch gap-2">
        {/* Country Code Input + Dropdown Trigger */}
        <div className="relative w-[108px] shrink-0">
          <div
            className={`flex items-center rounded-xl border border-[#30363D] bg-[#0D1117] focus-within:border-[#06B6D4] focus-within:ring-1 focus-within:ring-[#06B6D4]/40 ${heightCls}`}
          >
            <input
              type="text"
              inputMode="tel"
              aria-label={countryCodeLabel}
              disabled={disabled}
              value={countryInput}
              onFocus={() => setShowSuggestions(true)}
              onChange={handleCountryInputChange}
              onBlur={handleCountryInputBlur}
              placeholder="+971"
              className="w-full bg-transparent pl-2.5 pr-1 text-xs font-mono font-bold text-[#06B6D4] placeholder:text-[#8B949E]/60 focus:outline-none tabular-nums"
            />
            <button
              type="button"
              disabled={disabled}
              aria-label="Choose country code"
              onClick={() => setShowSuggestions((v) => !v)}
              className="px-1.5 h-full text-[#8B949E] hover:text-[#F0F6FC] flex items-center justify-center shrink-0"
            >
              <ChevronDown className="size-3.5" />
            </button>
          </div>
          {activeOption && (
            <span className="mt-0.5 block text-[10px] font-mono text-[#8B949E] truncate px-1">
              {activeOption.iso} · {activeOption.name}
            </span>
          )}
        </div>

        {/* Local National Number Input */}
        <div className="flex-1 min-w-0">
          <input
            ref={localInputRef}
            id={inputId}
            type="tel"
            inputMode="numeric"
            aria-label={localNumberLabel}
            required={required}
            disabled={disabled}
            value={localDigits}
            onChange={handleLocalChange}
            placeholder={activeOption?.example || '50 123 4567'}
            className={`w-full rounded-xl border border-[#30363D] bg-[#0D1117] px-3 text-sm font-mono text-[#F0F6FC] placeholder:text-[#8B949E]/50 focus:outline-none focus:border-[#06B6D4] focus:ring-1 focus:ring-[#06B6D4]/40 tabular-nums ${heightCls}`}
          />
          <div className="mt-0.5 flex items-center justify-between gap-2 px-1 text-[10px] font-mono">
            <span className="text-[#8B949E] truncate tabular-nums">
              {localDigits
                ? `${normalizedCode} ${localDigits}`
                : `Format: ${normalizedCode} ${activeOption?.example || '501234567'}`}
            </span>
            {strippedZeroHint && (
              <span className="text-[#3FB950] shrink-0">Leading 0 removed</span>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Country Prefix Hint Chips (e.g., typing +97 suggests +971 UAE, +974 QA, +973 BH) */}
      {showQuickPrefixChips && (
        <div
          role="listbox"
          aria-label="Country code suggestions"
          className="rounded-xl border border-[#30363D] bg-[#161B22] p-2 shadow-lg space-y-1.5 z-30"
        >
          <p className="text-[10px] font-mono text-[#8B949E] px-1">
            Tap a country code to confirm format:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {matchingSuggestions.map((opt) => {
              const isSelected = opt.code === normalizedCode;
              return (
                <button
                  key={`${opt.code}-${opt.iso}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelectDialOption(opt);
                  }}
                  onClick={() => handleSelectDialOption(opt)}
                  className={`min-h-[34px] rounded-lg border px-2.5 py-1 text-xs font-mono flex items-center gap-1.5 transition ${
                    isSelected
                      ? 'border-[#06B6D4] bg-[#06B6D4]/15 text-[#F0F6FC]'
                      : 'border-[#30363D] bg-[#0D1117] text-[#C9D1D9] hover:border-[#06B6D4] hover:text-[#F0F6FC]'
                  }`}
                >
                  <span className="font-bold text-[#06B6D4] tabular-nums">{opt.code}</span>
                  <span className="font-sans text-[11px]">{opt.name}</span>
                  {isSelected && <Check className="size-3 text-[#3FB950]" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
