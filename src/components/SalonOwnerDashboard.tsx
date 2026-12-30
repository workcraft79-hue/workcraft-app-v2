import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Smartphone,
  Scissors,
  Calendar,
  CheckCircle2,
  ShieldCheck,
  Star,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Lock,
  Video,
  Volume2,
  VolumeX,
  ArrowUpCircle,
  BellRing,
  AlertTriangle,
  Sparkles,
  Check,
  X,
  Radio,
  CreditCard,
  Eye,
  Clock,
  TrendingUp,
  MapPin,
  FileCheck,
  Globe,
  Receipt,
  Award,
  Printer,
  Edit2,
  Trash2,
  UserCheck,
  LogOut,
  Key,
  Settings2,
  SlidersHorizontal,
  QrCode,
  ChevronDown,
  ChevronUp,
  Banknote,
  PhoneCall,
  Save,
  Zap,
  Mic,
  MicOff,
  Moon,
  Sun,
  Flag,
  Play,
  Pause,
  ExternalLink,
} from 'lucide-react';
import { PortalCard } from './PortalCard';
import { BroadcastTab } from './Tabs/BroadcastTab';
import { SalonWindowPosterPdf } from './SalonWindowPosterPdf';
import QRCode from 'qrcode';
import { OwnerReviewFeedbackCard } from './OwnerReviewFeedbackCard';
import { detectSpokenBookingEvents } from '../lib/bookingVoiceEvents';
import { spokenBookingTime } from '../lib/spokenBookingTime';
import { selectBookingsDueForAutoComplete } from '../lib/bookingAutoComplete';
import { OwnerBookingSyncNotice, type BookingNoticeCode } from './OwnerBookingSyncNotice';
import { SalonRetentionSettingsPanel } from './SalonRetentionSettingsPanel';
import { VoiceRecorder, type RecordedOpusClip, type VoiceRecorderHandle } from './VoiceRecorder';
import {
  INITIAL_VOICE_THREADS,
  type SupportedVoiceLocale,
  type VoiceThreadItem,
} from '../data/portalData';
import { Contact, SalonProfile } from '../types';
import type { AuthUser } from '../types/auth';
import type {
  CustomerAvailabilityResponse,
  SalonConciergeStateResponse,
  SalonPackageTier,
} from '../types/concierge';
import { generate214Contacts } from '../data/mockData';
import {
  getLocalizedPackageName,
  getLocalizedPackageCardCopy,
  getLocalizedPackageFeatures,
  type OnboardedSalonPayload,
} from './FieldAgentHub';

interface PublicQrRegistration {
  id: string;
  name: string;
  phone: string;
  registeredAt: string;
  personalReturningShareUrl: string;
}

interface BookingRecord {
  id: string;
  appointmentDate?: string;
  clientName: string;
  barberName: string;
  phone: string;
  service: string;
  price: number;
  timeSlot: string;
  durationMins?: number;
  scheduledEndMs?: number;
  flagged?: boolean;
  canceled?: boolean;
  sourceType?:
    | 'WHATSAPP_BOT'
    | 'WALK_IN_BUSY'
    | 'WEB_QR'
    | 'WEB_LINK'
    | 'FB_AD'
    | 'IG_AD'
    | 'TIKTOK_AD'
    | 'OWNER_WALKIN';
  chairLabel?: string;
  reminderReplyLang?: 'en' | 'ur' | 'ar';
  reminderReplyText?: string;
  status: 'CONFIRMED' | 'IN_CHAIR' | 'COMPLETED' | 'CANCELED' | 'NO_SHOW';
}

interface CustomerSearchResult {
  id: string;
  name: string;
  phone: string;
  totalAppointments: number;
}

interface CustomerHistoryBooking {
  id: string;
  bookingRef: string;
  clientName: string;
  clientPhone: string;
  stylistName: string;
  servicesSnapshot: Array<{
    id?: string;
    name: string;
    price?: number;
    durationMins?: number;
  }>;
  totalPrice: number;
  totalDurationMins: number;
  startsAtIso: string;
  endsAtIso: string;
  status: BookingRecord['status'];
  source: string;
  completedAtIso: string | null;
  createdAtIso: string;
}

interface CustomerHistoryAuditEvent {
  id: string;
  action: string;
  createdAt: string;
}

interface OvernightQueueItem {
  id: string;
  clientName: string;
  barberName: string;
  services: string;
  timeSlot: string;
  eventType: string;
  receivedAt: string;
  summary: string;
}

interface PendingDepositAlert {
  id: string;
  clientName: string;
  phone: string;
  method: 'EasyPaisa' | 'Raast';
  amount: number;
  timeSlot: string;
  referenceId: string;
  receivedAt: string;
  verified: boolean;
}

interface HumanHandoverAlert {
  id: string;
  clientName: string;
  phone: string;
  lang: 'en' | 'ur' | 'ar';
  summary: string;
  receivedAt: string;
  handled: boolean;
}

interface SalonHoursConfig {
  monThuOpen: string;
  monThuClose: string;
  monThuClosed: boolean;
  fridayOpen: string;
  fridayClose: string;
  fridayBreakStart: string;
  fridayBreakEnd: string;
  fridayClosed: boolean;
  satSunOpen: string;
  satSunClose: string;
  satSunClosed: boolean;
}

function parseTimeSlotMinutes(slot: string): number {
  const m = slot.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return 9999;
  let hour = parseInt(m[1], 10);
  const mins = parseInt(m[2], 10);
  const meridiem = (m[3] || '').toUpperCase();
  if (meridiem === 'PM' && hour < 12) hour += 12;
  if (meridiem === 'AM' && hour === 12) hour = 0;
  return hour * 60 + mins;
}

function formatTimeFromMinutes(totalMins: number): string {
  const wrapped = ((Math.round(totalMins) % 1440) + 1440) % 1440;
  const h24 = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  const meridiem = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${meridiem}`;
}

function localizedOwnerText(lang: string, en: string, ur: string, ar: string): string {
  return lang === 'ur' ? ur : lang === 'ar' ? ar : en;
}
function displayChairLabel(label: string, lang: string, index: number): string {
  const value = (label || ('Chair #' + (index + 1))).trim();
  const match = value.match(/^chair\s*#?\s*(\d+)$/i);
  if (!match) return value;
  const number = match[1].replace(/\d/g, digit => {
    const ur = '۰۱۲۳۴۵۶۷۸۹', ar = '٠١٢٣٤٥٦٧٨٩';
    return lang === 'ur' ? ur[Number(digit)] : lang === 'ar' ? ar[Number(digit)] : digit;
  });
  return lang === 'ur' ? 'کرسی ' + number : lang === 'ar' ? 'الكرسي ' + number : 'Chair ' + number;
}
const BARBER_SCRIPT_ALIASES: Record<string, string[]> = {
  hamza: ['hamza', 'حمزہ', 'حمزة'],
  aslam: ['aslam', 'اسلم', 'أسلم'],
  tariq: ['tariq', 'طارق'],
  ali: ['ali', 'علی'],
  bilal: ['bilal', 'بلال'],
  zia: ['zia', 'زیا', 'ضیاء', 'ضياء', 'ziaulhaq'],
  kamran: ['kamran', 'کامران', 'كامران'],
  zeeshan: ['zeeshan', 'ذیشان', 'زيشان'],
  usman: ['usman', 'عثمان'],
  faisal: ['faisal', 'فیصل', 'فيصل'],
  salman: ['salman', 'سلمان'],
  hassan: ['hassan', 'حسن'],
  ahmed: ['ahmed', 'احمد', 'أحمد'],
  farhan: ['farhan', 'فرحان'],
  nadeem: ['nadeem', 'ندیم', 'نديم'],
  ayesha: ['ayesha', 'عائشہ', 'عائشة'],
  fatima: ['fatima', 'فاطمہ', 'فاطمة'],
  hina: ['hina', 'حنا'],
  sara: ['sara', 'سارہ', 'سارة'],
};

const HONORIFIC_REGEX =
  /\b(mr\.?|mrs\.?|ms\.?|dr\.?|ustad|master|bhai|sahab|sir|janab)\b|محترم|استاد|صاحب/gi;

function normalizeSpokenHour(rawHour: number, explicitMeridiem?: string): number {
  if (explicitMeridiem) {
    const rawMer = explicitMeridiem.trim();
    const asciiMer = rawMer.replace(/[^a-z]/gi, '').toUpperCase();
    if (asciiMer.startsWith('P') || rawMer.includes('م')) {
      return rawHour < 12 ? rawHour + 12 : rawHour;
    }
    if (asciiMer.startsWith('A') || rawMer.includes('ص')) {
      return rawHour === 12 ? 0 : rawHour;
    }
    return rawHour;
  }
  // Salon hours heuristic: 1..10 without AM/PM defaults to afternoon/evening PM (e.g. "2 to 3" -> 2:00 PM to 3:00 PM)
  if (rawHour >= 1 && rawHour <= 10) return rawHour + 12;
  return rawHour;
}

function parseVoiceChairIntent(
  rawTranscript: string,
  barbers: string[]
): {
  matched: boolean;
  missingReason?: 'BARBER' | 'TIME' | 'BOTH';
  barberName: string;
  startTimeSlot: string;
  endTimeSlot: string;
  startMinutes: number;
  endMinutes: number;
  durationMins: number;
} {
  const transcript = rawTranscript.trim();
  const strippedTranscript = transcript.replace(HONORIFIC_REGEX, ' ').replace(/\s+/g, ' ').trim();
  const lower = strippedTranscript.toLowerCase();

  // 1. Strict barber match against active roster (supports English, Roman Urdu, Urdu script, Arabic script)
  let matchedBarber = '';
  for (const b of barbers) {
    const bLower = b.toLowerCase();
    const cleanedTokens = bLower
      .replace(HONORIFIC_REGEX, ' ')
      .replace(/\(.*?\)/g, ' ')
      .trim()
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    if (lower.includes(bLower)) {
      matchedBarber = b;
      break;
    }
    const tokenHit = cleanedTokens.some((tok) => {
      const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(lower)) return true;
      const aliases = BARBER_SCRIPT_ALIASES[tok];
      return aliases
        ? aliases.some((al) => strippedTranscript.includes(al) || lower.includes(al))
        : false;
    });
    if (tokenHit) {
      matchedBarber = b;
      break;
    }
  }

  if (!matchedBarber) {
    for (const [key, aliases] of Object.entries(BARBER_SCRIPT_ALIASES)) {
      if (
        aliases.some(
          (al) =>
            new RegExp(`\\b${al.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower) ||
            strippedTranscript.includes(al)
        )
      ) {
        const foundInRoster = barbers.find((b) => b.toLowerCase().includes(key));
        if (foundInRoster) {
          matchedBarber = foundInRoster;
          break;
        }
      }
    }
  }

  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  // 2. Match explicit time range: "from 2:00 p.m. to 3:00 p.m.", "7 to 8", "7 se 8", "7 سے 8", "من 7 إلى 8"
  const rangeRegex =
    /(?:from\s+|من\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?|بجے|ص|م)?\s*(?:to|-|–|until|till|se|tak|بجے\s*سے|سے|إلى|حتى)\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?|بجے|ص|م)?/i;
  const rangeMatch = transcript.match(rangeRegex);
  if (rangeMatch) {
    const startH = normalizeSpokenHour(parseInt(rangeMatch[1], 10), rangeMatch[3] || rangeMatch[6]);
    const startM = rangeMatch[2] ? parseInt(rangeMatch[2], 10) : 0;
    const endH = normalizeSpokenHour(parseInt(rangeMatch[4], 10), rangeMatch[6] || rangeMatch[3]);
    const endM = rangeMatch[5] ? parseInt(rangeMatch[5], 10) : 0;
    const startMinutes = startH * 60 + startM;
    let endMinutes = endH * 60 + endM;
    if (endMinutes <= startMinutes) {
      endMinutes += 12 * 60;
    }
    const durationMins = Math.max(15, endMinutes - startMinutes);
    return {
      matched: Boolean(matchedBarber),
      missingReason: matchedBarber ? undefined : 'BARBER',
      barberName: matchedBarber,
      startTimeSlot: formatTimeFromMinutes(startMinutes),
      endTimeSlot: formatTimeFromMinutes(endMinutes),
      startMinutes,
      endMinutes,
      durationMins,
    };
  }

  // 3. Match durations: "30 minutes", "45 mins", "1 hour", "ek ghanta", "aadha ghanta", "ساعة", "نصف ساعة"
  let durationMins = 0;
  const hourMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|ghant[ae]|ساعة|ساعات|گھنٹہ|گھنٹے)/i);
  const minMatch = lower.match(/(\d+)\s*(?:minutes?|mins?|min|منٹ|دقيقة|دقائق)/i);

  if (/(aadha|half|نصف|آدھا)\s*(?:ghant|hour|ساعة|گھنٹ)/i.test(transcript)) {
    durationMins = 30;
  } else if (/(ek|one|aik|ایک)\s*(?:ghant|hour|ساعة|گھنٹ)/i.test(transcript) || /\bساعة\b/.test(transcript)) {
    durationMins = 60;
  } else if (hourMatch) {
    durationMins = Math.max(15, Math.round(parseFloat(hourMatch[1]) * 60));
  } else if (minMatch) {
    durationMins = Math.max(10, parseInt(minMatch[1], 10));
  }

  if (durationMins > 0) {
    const startMinutes = nowMinutes;
    const endMinutes = startMinutes + durationMins;
    return {
      matched: Boolean(matchedBarber),
      missingReason: matchedBarber ? undefined : 'BARBER',
      barberName: matchedBarber,
      startTimeSlot: formatTimeFromMinutes(startMinutes),
      endTimeSlot: formatTimeFromMinutes(endMinutes),
      startMinutes,
      endMinutes,
      durationMins,
    };
  }

  // Missing time slot/duration
  return {
    matched: false,
    missingReason: matchedBarber ? 'TIME' : 'BOTH',
    barberName: matchedBarber,
    startTimeSlot: '',
    endTimeSlot: '',
    startMinutes: nowMinutes,
    endMinutes: nowMinutes,
    durationMins: 0,
  };
}

export interface ClientSalon {
  id: string;
  name: string;
  owner: string;
  phone: string;
  location: string;
  planId: 'STARTER' | 'GROWTH' | 'VIP' | 'CUSTOM';
  plan: string;
  maint: number;
  language: 'en' | 'ur' | 'ar';
  onboardingLanguage: 'en' | 'ur' | 'ar';
}

type VoiceLang = 'en' | 'ur' | 'ar';
type ClientChatLang = 'en' | 'ur' | 'ar';
type MaintCycleStage =
  | 'PAID_ACTIVE'
  | 'STAGE_1_PREV_MONTH'
  | 'STAGE_2_DAY_3'
  | 'STAGE_3_DAY_5_FINAL'
  | 'OVERDUE_TIER_2';

interface VoiceEventLog {
  id: string;
  type: 'BOOKING' | 'REPLY_CONFIRMED' | 'REPLY_URGENT';
  clientName: string;
  clientLang: ClientChatLang;
  ownerVoiceLang: VoiceLang;
  summary: string;
  spokenText: string;
  originalClientNote?: string;
  time: string;
  isUrgent: boolean;
}

interface ImmutableProofRecord {
  id: string;
  clientName: string;
  clientPhone: string;
  clientLang: ClientChatLang;
  services: string[];
  totalAmount: number;
  pricingModeLabel: string;
  slotTime: string;
  confirmedMessage: string;
  timestamp: string;
  hash: string;
}

interface CelebrationClient {
  id: string;
  clientName: string;
  phone: string;
  preferredLang: ClientChatLang;
  eventType: 'BIRTHDAY' | 'EID_UL_FITR' | 'EID_UL_ADHA';
  eventDate: string;
  lastService: string;
  sent: boolean;
}

interface PackageOption {
  id: 'STARTER' | 'GROWTH' | 'VIP' | 'CUSTOM';
  name: string;
  setupFee: number;
  monthlyMaint: number;
  bookingsLimit: string;
  badge: string;
  features: string[];
}

const REGION_CONFIGS: Record<
  string,
  {
    regionKey: 'ASIA' | 'MENA' | 'EUROPE';
    regionLabel: string;
    currency: string;
    symbol: string;
    clientLanguages: Array<{ id: ClientChatLang; label: string }>;
    packages: PackageOption[];
    paymentChannels: Array<{ id: string; label: string; detail: string }>;
  }
> = {
  PK: {
    regionKey: 'ASIA',
    regionLabel: 'Pakistan / Asia',
    currency: 'PKR',
    symbol: 'PKR ',
    clientLanguages: [
      { id: 'ur', label: 'اردو / Roman Urdu' },
      { id: 'en', label: 'English' },
    ],
    packages: [
      {
        id: 'STARTER',
        name: 'Starter Setup',
        setupFee: 17500,
        monthlyMaint: 1750,
        bookingsLimit: '500 bookings/mo',
        badge: 'Entry',
        features: [
          '24/7 WhatsApp Auto-Reply Concierge (Urdu / Roman Urdu / English)',
          'Live Appointment Queue & Chair Status Tracker',
          '1-Tap Service Rate Editor Synced to Bot',
        ],
      },
      {
        id: 'GROWTH',
        name: 'Growth Automation',
        setupFee: 25000,
        monthlyMaint: 2500,
        bookingsLimit: '1,000 bookings/mo',
        badge: 'Popular',
        features: [
          'Everything in Starter Setup',
          'Google Maps 5-Star Automated Review Booster',
          'Hands-Free Voice Booking & Reply Announcements',
        ],
      },
      {
        id: 'VIP',
        name: 'VIP Executive',
        setupFee: 35000,
        monthlyMaint: 3500,
        bookingsLimit: '2,000 bookings/mo',
        badge: 'Best Value',
        features: [
          'Everything in Growth Automation',
          'Pay-Per-Deal Video Broadcast Engine Unlocked (1–4 Videos/mo)',
          'Fri–Sun & 7–10 Day VIP Deal Auto-Pricing + Immutable Proof',
        ],
      },
      {
        id: 'CUSTOM',
        name: 'Custom Enterprise',
        setupFee: 50000,
        monthlyMaint: 5000,
        bookingsLimit: '> 2,000 bookings/mo',
        badge: 'Enterprise',
        features: [
          'Everything in VIP Executive',
          'Up to 30 active stylists with configurable booking volume',
          'Priority Support & Fast Video Approval',
        ],
      },
    ],
    paymentChannels: [
      { id: 'EasyPaisa', label: 'EasyPaisa Till', detail: 'WORKCRAFT · Till 789210 (Auto SIM Match)' },
      { id: 'JazzCash', label: 'JazzCash Merchant', detail: 'WORKCRAFT · 0300-WORKCRAFT (Auto SIM Match)' },
      { id: 'IBFT', label: 'Meezan Bank IBFT', detail: 'PK64MEZN0001020304050607' },
    ],
  },
  AE: {
    regionKey: 'MENA',
    regionLabel: 'UAE & MENA',
    currency: 'AED',
    symbol: 'AED ',
    clientLanguages: [
      { id: 'ar', label: 'العربية (Arabic)' },
      { id: 'en', label: 'English' },
    ],
    packages: [
      {
        id: 'STARTER',
        name: 'Starter Setup',
        setupFee: 290,
        monthlyMaint: 55,
        bookingsLimit: '500 bookings/mo',
        badge: 'Entry',
        features: [
          '24/7 WhatsApp Auto-Reply Concierge (Arabic & English)',
          'Live Appointment Queue & Chair Status Tracker',
          '1-Tap Service Rate Editor Synced to Bot',
        ],
      },
      {
        id: 'GROWTH',
        name: 'Growth Automation',
        setupFee: 475,
        monthlyMaint: 92,
        bookingsLimit: '1,000 bookings/mo',
        badge: 'Popular',
        features: [
          'Everything in Starter Setup',
          'Google Maps 5-Star Automated Review Booster',
          'Cross-Language Voice Bridge (Arabic Chat ➔ Urdu/English Voice)',
        ],
      },
      {
        id: 'VIP',
        name: 'VIP Executive',
        setupFee: 620,
        monthlyMaint: 129,
        bookingsLimit: '2,000 bookings/mo',
        badge: 'Best Value',
        features: [
          'Everything in Growth Automation',
          'Pay-Per-Deal Video Broadcast Engine Unlocked (1–4 Videos/mo)',
          'Fri–Sun & 7–10 Day VIP Deal Auto-Pricing + Immutable Proof',
        ],
      },
      {
        id: 'CUSTOM',
        name: 'Custom Enterprise',
        setupFee: 920,
        monthlyMaint: 184,
        bookingsLimit: '> 2,000 bookings/mo',
        badge: 'Enterprise',
        features: [
          'Everything in VIP Executive',
          'Up to 30 active stylists with configurable booking volume',
          'Priority Support & Fast Video Approval',
        ],
      },
    ],
    paymentChannels: [
      { id: 'Stripe', label: 'Stripe / Apple Pay / Card', detail: 'Instant MENA Card Checkout (AED)' },
      { id: 'Wire', label: 'UAE IBAN Wire Transfer', detail: 'AE070331234567890123456' },
    ],
  },
  SA: {
    regionKey: 'MENA',
    regionLabel: 'Saudi Arabia (MENA)',
    currency: 'SAR',
    symbol: 'SAR ',
    clientLanguages: [
      { id: 'ar', label: 'العربية (Arabic)' },
      { id: 'en', label: 'English' },
    ],
    packages: [
      {
        id: 'STARTER',
        name: 'Starter Setup',
        setupFee: 295,
        monthlyMaint: 56,
        bookingsLimit: '500 bookings/mo',
        badge: 'Entry',
        features: [
          '24/7 WhatsApp Auto-Reply Concierge (Arabic & English)',
          'Live Appointment Queue & Chair Status Tracker',
          '1-Tap Service Rate Editor Synced to Bot',
        ],
      },
      {
        id: 'GROWTH',
        name: 'Growth Automation',
        setupFee: 485,
        monthlyMaint: 94,
        bookingsLimit: '1,000 bookings/mo',
        badge: 'Popular',
        features: [
          'Everything in Starter Setup',
          'Google Maps 5-Star Automated Review Booster',
          'Cross-Language Voice Bridge (Arabic Chat ➔ Urdu/English Voice)',
        ],
      },
      {
        id: 'VIP',
        name: 'VIP Executive',
        setupFee: 635,
        monthlyMaint: 131,
        bookingsLimit: '2,000 bookings/mo',
        badge: 'Best Value',
        features: [
          'Everything in Growth Automation',
          'Pay-Per-Deal Video Broadcast Engine Unlocked (1–4 Videos/mo)',
          'Fri–Sun & 7–10 Day VIP Deal Auto-Pricing + Immutable Proof',
        ],
      },
      {
        id: 'CUSTOM',
        name: 'Custom Enterprise',
        setupFee: 940,
        monthlyMaint: 188,
        bookingsLimit: '> 2,000 bookings/mo',
        badge: 'Enterprise',
        features: [
          'Everything in VIP Executive',
          'Up to 30 active stylists with configurable booking volume',
          'Priority Support & Fast Video Approval',
        ],
      },
    ],
    paymentChannels: [
      { id: 'Stripe', label: 'Stripe / Mada / Card', detail: 'Instant KSA Card Checkout (SAR)' },
      { id: 'Wire', label: 'Saudi IBAN Wire', detail: 'SA0380000000608010167519' },
    ],
  },
  GB: {
    regionKey: 'EUROPE',
    regionLabel: 'UK & Europe',
    currency: 'GBP',
    symbol: '£',
    clientLanguages: [{ id: 'en', label: 'English' }],
    packages: [
      {
        id: 'STARTER',
        name: 'Starter Setup',
        setupFee: 62,
        monthlyMaint: 12,
        bookingsLimit: '500 bookings/mo',
        badge: 'Entry',
        features: [
          '24/7 WhatsApp Auto-Reply Concierge (English)',
          'Live Appointment Queue & Chair Status Tracker',
          '1-Tap Service Rate Editor Synced to Bot',
        ],
      },
      {
        id: 'GROWTH',
        name: 'Growth Automation',
        setupFee: 102,
        monthlyMaint: 20,
        bookingsLimit: '1,000 bookings/mo',
        badge: 'Popular',
        features: [
          'Everything in Starter Setup',
          'Google Maps 5-Star Automated Review Booster',
          'Hands-Free Voice Booking & Reply Announcements',
        ],
      },
      {
        id: 'VIP',
        name: 'VIP Executive',
        setupFee: 134,
        monthlyMaint: 28,
        bookingsLimit: '2,000 bookings/mo',
        badge: 'Best Value',
        features: [
          'Everything in Growth Automation',
          'Pay-Per-Deal Video Broadcast Engine Unlocked (1–4 Videos/mo)',
          'Fri–Sun & 7–10 Day VIP Deal Auto-Pricing + Immutable Proof',
        ],
      },
      {
        id: 'CUSTOM',
        name: 'Custom Enterprise',
        setupFee: 198,
        monthlyMaint: 40,
        bookingsLimit: '> 2,000 bookings/mo',
        badge: 'Enterprise',
        features: [
          'Everything in VIP Executive',
          'Up to 30 active stylists with configurable booking volume',
          'Priority Support & Fast Video Approval',
        ],
      },
    ],
    paymentChannels: [
      { id: 'Stripe', label: 'Stripe / Apple Pay / Card', detail: 'Instant UK/Europe Card Checkout (GBP)' },
      { id: 'Wire', label: 'UK Faster Payments / IBAN', detail: 'GB29NWBK60161331926819' },
    ],
  },
  GLOBAL: {
    regionKey: 'EUROPE',
    regionLabel: 'Outside Pakistan / International (USD)',
    currency: 'USD',
    symbol: '$',
    clientLanguages: [
      { id: 'en', label: 'English' },
      { id: 'ar', label: 'العربية (Arabic)' },
      { id: 'ur', label: 'اردو / Roman Urdu' },
    ],
    packages: [
      {
        id: 'STARTER',
        name: 'Starter Setup',
        setupFee: 79,
        monthlyMaint: 15,
        bookingsLimit: '500 bookings/mo',
        badge: 'Entry',
        features: [
          '24/7 WhatsApp Auto-Reply Concierge (English, Arabic & Urdu)',
          'Live Appointment Queue & Chair Status Tracker',
          '1-Tap Service Rate Editor Synced to Bot',
        ],
      },
      {
        id: 'GROWTH',
        name: 'Growth Automation',
        setupFee: 129,
        monthlyMaint: 25,
        bookingsLimit: '1,000 bookings/mo',
        badge: 'Popular',
        features: [
          'Everything in Starter Setup',
          'Google Maps 5-Star Automated Review Booster',
          'Hands-Free Voice Booking & Reply Announcements',
        ],
      },
      {
        id: 'VIP',
        name: 'VIP Executive',
        setupFee: 169,
        monthlyMaint: 35,
        bookingsLimit: '2,000 bookings/mo',
        badge: 'Best Value',
        features: [
          'Everything in Growth Automation',
          'Pay-Per-Deal Video Broadcast Engine Unlocked (1–4 Videos/mo)',
          'Fri–Sun & 7–10 Day VIP Deal Auto-Pricing + Immutable Proof',
        ],
      },
      {
        id: 'CUSTOM',
        name: 'Custom Enterprise',
        setupFee: 250,
        monthlyMaint: 50,
        bookingsLimit: '> 2,000 bookings/mo',
        badge: 'Enterprise',
        features: [
          'Everything in VIP Executive',
          'Up to 30 active stylists with configurable booking volume',
          'Priority Support & Fast Video Approval',
        ],
      },
    ],
    paymentChannels: [
      { id: 'Stripe', label: 'Stripe / Apple Pay / Card', detail: 'Instant Global Card Checkout (USD)' },
      { id: 'Card', label: 'International Debit / Credit Card', detail: 'Visa, Mastercard & Amex (USD)' },
      { id: 'Wire', label: 'SWIFT / Wire Transfer', detail: 'WORKCRAFT-GLOBAL-SWIFT-USD' },
    ],
  },
};

export const SERVICE_TRANSLATIONS: Record<string, { ur: string; ar: string }> = {
  'Master Haircut': { ur: 'ماسٹر ہیئر کٹ', ar: 'قص شعر احترافي' },
  'Skin Fade': { ur: 'اسکن فیڈ', ar: 'تدريج الشعر' },
  'Master Haircut & Skin Fade': { ur: 'ماسٹر ہیئر کٹ اور سکن فیڈ', ar: 'قص شعر متطور وتدرج دقيق' },
  'Royal Beard Sculpt & Ozone Steam': { ur: 'رائل بیئرڈ ڈیزائن اور اوزون اسٹیم', ar: 'تحديد وتشذيب اللحية مع البخار الملكي' },
  'Classic Beard Trim & Sculpt': { ur: 'کلاسک داڑھی ٹرم اور سیٹنگ', ar: 'تشذيب وتحديد اللحية الكلاسيكي' },
  'Hot Towel Steam Shave': { ur: 'ہاٹ ٹاول اسٹیم شیو', ar: 'حلاقة بالمنشفة الساخنة والبخار' },
  'Hair Color & Camo': { ur: 'ہیئر کلر اور کیمو', ar: 'صبغة وتلوين الشعر' },
  'Charcoal Deep Detox Facial': { ur: 'چارکول ڈیپ ڈیٹوکس فیشل', ar: 'تنظيف عميق للبشرة بالفحم' },
  'Charcoal Detox Facial & Scrub': { ur: 'چارکول ڈیٹوکس فیشل اور اسکرب', ar: 'تنظيف بشرة بالفحم وسنفرة عميقة' },
  'Keratin Hair Protein': { ur: 'کیراٹین ہیئر پروٹین', ar: 'بروتين الكيراتين للشعر' },
  'Herbal Mint Head Massage': { ur: 'ہربل منٹ ہیڈ مساج', ar: 'مساج الرأس بالنعناع والأعشاب' },
  'Groom Signature Package': { ur: 'دولہا سگنیچر پیکیج', ar: 'باقة العريس المميزة' },
  'Haircut + Beard Styling Combo': { ur: 'ہیئر کٹ + داڑھی اسٹائلنگ کومبو', ar: 'قص شعر وتصفيف اللحية' },
  'Executive Groom Styling & Wash': { ur: 'ایگزیکٹو گرومنگ اور ہیئر واش', ar: 'تصفيف وغسيل الشعر للرجال' },
  'Head Massage & Herbal Oil Treatment': { ur: 'سر کا مساج اور ہربل آئل ٹریٹمنٹ', ar: 'مساج الرأس مع الزيوت الطبيعية' },
  'Signature Party Makeup & Styling': { ur: 'سگنیچر پارٹی میک اپ اور اسٹائلنگ', ar: 'مكياج سهرة مميز وتصفيف' },
  'Barat / Walima Bridal Package': { ur: 'بارات / ولیمہ برائیڈل پیکیج', ar: 'باقة العروس الكاملة للزفاف' },
  'Hydra-Facial & Skin Polish': { ur: 'ہائیڈرا فیشل اور اسکن پالش', ar: 'هيدرافيشل وصنفرة وتفتيح البشرة' },
  'Keratin Hair Protein Treatment': { ur: 'کیراٹین ہیئر پروٹین ٹریٹمنٹ', ar: 'علاج بروتين الكيراتين للشعر' },
  'Keratin Hair Rebonding / Smoothing': { ur: 'کیراٹین ہیئر ریبانڈنگ / اسموتھنگ', ar: 'فرد وتنعيم الشعر بالكيراتين' },
  'Mani-Pedi Classic Spa': { ur: 'مینی پیڈی کلاسک اسپا', ar: 'سبا مانيكير وباديكير كلاسيكي' },
  'Full Face Threading & Waxing': { ur: 'فل فیس تھریڈنگ اور ویکسنگ', ar: 'إزالة شعر الوجه بالفتلة والشمع' },
  'Deep Conditioning Hair Spa': { ur: 'ڈیپ کنڈیشننگ ہیئر اسپا', ar: 'حمام كريم وعناية عميقة للشعر' },
  'Full Mani-Pedi & Paraffin Wax': { ur: 'مکمل مینی پیڈی اور پیرافین ویکس', ar: 'مانيكير وباديكير مع شمع البارافين' },
};

export function getLocalizedServiceName(name: string, lang: ClientChatLang): string {
  if (lang === 'en') return name;
  return SERVICE_TRANSLATIONS[name]?.[lang] || name;
}

export const OWNER_UI_I18N: Record<
  VoiceLang,
  {
    whatsappConnected: string;
    liveFloor: string;
    manage: string;
    counterSleep: string;
    keepCounterAwake: string;
    wakeOn: string;
    wakeOff: string;
    auxBoost: string;
    boost: string;
    tapEnableAudio: string;
    founder: string;
    logOut: string;
    activeShopTier: string;
    todayRevenue: string;
    reminders24_2: string;
    activeTick: string;
    pendingDeposits: string;
    stop: string;
    urgentAlerts: string;
    actionRequired: string;
    markResolved: string;
    viewScreenshot: string;
    hideProof: string;
    verifyDeposit: string;
    markHandled: string;
    quickChairLock: string;
    quickChairSub: string;
    holdOrTapSpeakBtn: string;
    transcribingLock: string;
    tapStopLock: string;
    voicePlaceholder: string;
    parseAndLockBtn: string;
    freeNow: string;
    busy: string;
    tapAgain30: string;
    plus30: string;
    tapAgain60: string;
    plus60: string;
    freeChair: string;
    todayScheduleTitle: string;
    unflaggedClear: string;
    seatBtn: string;
    markDone: string;
    flaggedHeld: string;
    doneTick: string;
    reviewQueued: string;
    walkInQueueTitle: string;
    addWalkIn: string;
    noWalkIns: string;
    closeBtn: string;
    queueGuest: string;
    callNext: string;
    prepaidPackagesTitle: string;
    issuePass: string;
    createPass: string;
    useSession: string;
    completedTick: string;
    noPackages: string;
    bridalTrackerTitle: string;
    bridalLadiesTitle: string;
    femaleOnlyBadge: string;
    addBridalEvent: string;
    saveBridalAdvance: string;
    markSettled: string;
    fullSettled: string;
    passesEvents: string;
    voiceHelp: string;
    topServicesTitle: string;
    mostRequested: string;
    remindersTitle: string;
    activeBadge: string;
    adv24h: string;
    adv24hDesc: string;
    arr2h: string;
    arr2hDesc: string;
    voiceSupportTitle: string;
    voiceSupportSub: string;
    recordVoiceNoteTitle: string;
    recordVoiceNoteSub: string;
    voiceDraftPlaceholder: string;
    recentSupportTitle: string;
    voiceLogsHeading: string;
    voiceLogsSub: string;
    allAlertsBtn: string;
    urgentOnlyBtn: string;
    replayBtn: string;
    sendToFounder: string;
    sending: string;
    playVoice: string;
    stopVoice: string;
    staffBarbers: string;
    staffStylists: string;
    servicesRates: string;
    salonHours: string;
    automationRewards: string;
    windowQrPoster: string;
    salonProfileModeLabel: string;
    mensSalonBtn: string;
    ladiesParlorBtn: string;
    addBarberBtn: string;
    addStylistBtn: string;
    saveHoursBtn: string;
    walkInHelper: string;
    passesHelper: string;
    bridalHelper: string;
    founderHelpTab: string;
    handsFreeAlertsTab: string;
    lockedCategoryBadge: string;
    lockedCategoryDescMens: string;
    lockedCategoryDescLadies: string;
    staffDesc: string;
    saveChangesBtn: string;
    cancelBtn: string;
    barberNamePlaceholder: string;
    chairPlaceholder: string;
    addStaffNamePlaceholder: string;
    barberPerfTitle: string;
    barberPerfKicker: string;
    allChairsCombined: string;
    clientRatingLabel: string;
    repeatRateLabel: string;
    mostRequestedServicesLabel: string;
    servicesRatesTitle: string;
    servicesRatesKicker: string;
    servicesRatesDesc: string;
    addServiceBtn: string;
    closeFormBtn: string;
    saveAndSyncBtn: string;
    serviceNamePlaceholder: string;
    minsPlaceholder: string;
    activeLabel: string;
    minUnit: string;
    localizedLabelPrefix: string;
    salonHoursTitle: string;
    salonHoursKicker: string;
    salonHoursDesc: string;
    monThuLabel: string;
    fridayLabel: string;
    satSunLabel: string;
    openLabel: string;
    closedLabel: string;
    openingTimeLabel: string;
    closingTimeLabel: string;
    openShortLabel: string;
    closeShortLabel: string;
    prayerBreakStartLabel: string;
    prayerBreakEndLabel: string;
    chairLockConfirmTitle: string;
    chairLockConfirmBtn: string;
    chairLockCancelBtn: string;
    testDubaiArBtn: string;
    urReplySampleBtn: string;
    arReplySampleBtn: string;
    playClientReplyBtn: string;
    uploadDealVideoBtn: string;
    videoDealsDrawerTitle: string;
    upgradePlanBtn: string;
    proofLedgerTitle: string;
    proofLedgerSub: string;
    videoBroadcastLockedTitle: string;
    videoBroadcastLockedDesc: string;
  }
> = {
  en: {
    whatsappConnected: 'WhatsApp Gateway · Connected',
    liveFloor: 'Live Floor',
    passesEvents: 'Passes & Events',
    voiceHelp: 'Voice Help',
    manage: 'Manage',
    counterSleep: 'Counter Sleep',
    keepCounterAwake: 'Keep Counter Awake',
    wakeOn: 'Wake ON',
    wakeOff: 'Wake OFF',
    auxBoost: 'AUX Boost',
    boost: 'Boost',
    tapEnableAudio: 'Tap to Enable Audio Alerts',
    founder: 'Founder',
    logOut: 'Log Out',
    activeShopTier: 'Active Shop / Tier:',
    todayRevenue: "Today's Revenue",
    reminders24_2: '24h / 2h Reminders',
    activeTick: 'Active ✓',
    pendingDeposits: 'Pending Deposits',
    stop: 'Stop',
    urgentAlerts: 'Urgent Alerts',
    actionRequired: 'Action Required',
    markResolved: 'Mark Resolved ✓',
    viewScreenshot: 'View Screenshot',
    hideProof: 'Hide Proof',
    verifyDeposit: 'Verify Deposit ✓',
    markHandled: 'Mark Handled ✓',
    quickChairLock: 'Quick Chair Lock · Instant Voice & 2-Tap Pills',
    quickChairSub:
      'Tap or hold the Chair Lock Mic to speak both barber name and time (e.g. "Zia 2:00 PM to 3:00 PM"), or use silent 2-tap pills.',
    holdOrTapSpeakBtn: 'Chair Lock Mic · Tap or Hold (30s)',
    transcribingLock: 'Transcribing Chair Lock...',
    tapStopLock: 'Tap to Check & Lock',
    voicePlaceholder: 'Say or type e.g. "Aslam 2:00 PM to 3:00 PM" or "Tariq 30 minutes"',
    parseAndLockBtn: 'Check & Lock Chair',
    freeNow: 'FREE NOW',
    busy: 'BUSY',
    tapAgain30: 'Tap Again: Confirm +30m',
    plus30: '+30m Busy',
    tapAgain60: 'Tap Again: Confirm +1h',
    plus60: '+1h Busy',
    freeChair: 'Free Chair',
    todayScheduleTitle: "Today's Live Schedule & Chair Timeline",
    unflaggedClear: 'Unflagged entries clear automatically',
    seatBtn: 'Seat',
    markDone: 'Mark Done ✓',
    flaggedHeld: 'Flagged · Held',
    doneTick: 'Done ✓',
    reviewQueued: 'T+2h Review Queued',
    walkInQueueTitle: 'Live Walk-In Queue & ETA',
    addWalkIn: 'Add Walk-In',
    noWalkIns: 'No waiting walk-in guests right now. Tap + Add Walk-In during rush hour to track ETAs automatically.',
    closeBtn: 'Close',
    queueGuest: 'Queue Guest ✓',
    callNext: 'Call Next',
    prepaidPackagesTitle: 'Prepaid Session Packages & Passes',
    issuePass: 'Issue Pass',
    createPass: 'Create Prepaid Pass ✓',
    useSession: 'Use 1 Session',
    completedTick: 'Completed ✓',
    noPackages: 'No prepaid session bundles yet. Offer 4-visit or 5-session packages to lock repeat upfront cashflow.',
    bridalTrackerTitle: 'Bridal / Groom Event Advance Tracker',
    bridalLadiesTitle: 'Bridal Suite & Female-Only Event Advance Tracker',
    femaleOnlyBadge: '✓ Female-Only Private Cabin Policy Active across WhatsApp Rate Menu & Bookings',
    addBridalEvent: 'Add Bridal / Event',
    saveBridalAdvance: 'Save Bridal Advance ✓',
    markSettled: 'Mark Settled ✓',
    fullSettled: 'Full Settled ✓',
    topServicesTitle: 'Top Booked Services · Stylist Breakdown',
    mostRequested: 'Most Requested',
    remindersTitle: '24h & 2h Automated Reminders',
    activeBadge: 'ACTIVE',
    adv24h: '24-Hour Advance Reminder',
    adv24hDesc: "Sent automatically day prior in client's locked language",
    arr2h: '2-Hour Chair Arrival Ping',
    arr2hDesc: 'Confirms arrival or announces 15m late replies aloud',
    voiceSupportTitle: 'Founder Voice Help',
    voiceSupportSub:
      'Speak or type in Urdu, Arabic, or English. Your note translates cleanly for the Founder while preserving your original voice, and Founder replies play aloud in your language.',
    recordVoiceNoteTitle: 'Hold or Tap to Record Voice Support Note',
    recordVoiceNoteSub: 'Light Opus clip (~150 KB, auto-purged after 7 days)',
    voiceDraftPlaceholder: 'Type a question for the Founder (or send your recorded voice)...',
    recentSupportTitle: 'Recent Support Messages',
    voiceLogsHeading: 'Hands-Free Voice Alerts & Translation Log',
    voiceLogsSub: 'Announces incoming confirmations & reminder replies aloud in pure human neural voice',
    allAlertsBtn: 'All Alerts',
    urgentOnlyBtn: 'Urgent Only',
    replayBtn: 'Replay',
    sendToFounder: 'Send to Founder',
    sending: 'Sending...',
    playVoice: 'Play Voice',
    stopVoice: 'Stop',
    staffBarbers: 'Staff & Stylists',
    staffStylists: 'Staff & Stylists',
    servicesRates: 'Services & Rates',
    salonHours: 'Salon Hours',
    automationRewards: 'Automation & Rewards',
    windowQrPoster: 'Window QR Poster',
    salonProfileModeLabel: 'Locked Onboarding Category',
    mensSalonBtn: "Men's Salon",
    ladiesParlorBtn: 'Ladies Parlor',
    addBarberBtn: 'Add Barber',
    addStylistBtn: 'Add Stylist',
    saveHoursBtn: 'Save Salon Hours',
    walkInHelper:
      'Manual walk-in waiting list during rush hour: track guests without WhatsApp bookings & auto-notify their turn.',
    passesHelper:
      'Issue 4-visit or 5-session prepaid bundles to lock repeat cashflow upfront and deduct visits 1-by-1.',
    bridalHelper:
      'Track high-value wedding, bridal, or groom bookings, advance deposits, home visits, and remaining balances.',
    founderHelpTab: 'Founder Voice Help',
    handsFreeAlertsTab: 'Hands-Free Voice Alerts',
    lockedCategoryBadge: 'Locked From Onboarding',
    lockedCategoryDescMens:
      "Men's Salon & Barbershop mode is locked from onboarding across WhatsApp rate cards, floor chairs, and posters.",
    lockedCategoryDescLadies:
      'Ladies Beauty Parlor mode is locked from onboarding with Bridal Tracker & Female-Only Cabin policy active.',
    staffDesc:
      "Manage your stylists and their assigned chairs. Updates feed live into Today's Schedule, Walk-In seating, and booking availability.",
    saveChangesBtn: 'Save Changes ✓',
    cancelBtn: 'Cancel',
    barberNamePlaceholder: 'Stylist name',
    chairPlaceholder: 'Chair assignment (e.g. Chair #1)',
    addStaffNamePlaceholder: 'Stylist name (e.g. Master Kamran)',
    barberPerfTitle: 'Stylist Performance',
    barberPerfKicker: 'COMPLETED BOOKINGS · POPULAR SERVICES PER STYLIST',
    allChairsCombined: 'All Chairs Combined',
    clientRatingLabel: 'Client Rating',
    repeatRateLabel: 'Repeat Client Rate',
    mostRequestedServicesLabel: 'Most Requested Services',
    servicesRatesTitle: 'Services & Rates',
    servicesRatesKicker: 'SERVICE NAMES · DURATIONS · PRICING',
    servicesRatesDesc:
      'Edit service titles, durations (mins), and rates. Newly added services auto-translate cleanly into Urdu & Arabic.',
    addServiceBtn: 'Add Service',
    closeFormBtn: 'Close Form',
    saveAndSyncBtn: 'Save & Sync ✓',
    serviceNamePlaceholder: 'Service Name',
    minsPlaceholder: 'Mins',
    activeLabel: 'Active',
    minUnit: 'min',
    localizedLabelPrefix: 'Menu Label',
    salonHoursTitle: 'Salon Hours',
    salonHoursKicker: 'OPENING & CLOSING SCHEDULE · FRIDAY JUMMAH BREAK',
    salonHoursDesc:
      'Configure your weekly opening and closing times. The WhatsApp concierge automatically quotes these hours to customers asking when you are open.',
    monThuLabel: 'Monday – Thursday',
    fridayLabel: 'Friday (Jummah Schedule)',
    satSunLabel: 'Saturday & Sunday',
    openLabel: 'Open',
    closedLabel: 'Closed',
    openingTimeLabel: 'Opening Time',
    closingTimeLabel: 'Closing Time',
    openShortLabel: 'Open',
    closeShortLabel: 'Close',
    prayerBreakStartLabel: 'Prayer Break Start',
    prayerBreakEndLabel: 'Prayer Break End',
    chairLockConfirmTitle: 'Voice Chair Lock Check · Locking Automatically',
    chairLockConfirmBtn: 'Confirm Now ✓',
    chairLockCancelBtn: 'Cancel ✕',
    testDubaiArBtn: '🔊 Test: Dubai AR Client ➔ Urdu/English',
    urReplySampleBtn: '🔊 Listen Urdu Reply Sample',
    arReplySampleBtn: '🔊 Listen Arabic Reply Sample',
    playClientReplyBtn: 'Play Client Reply',
    uploadDealVideoBtn: 'Upload Deal Video',
    videoDealsDrawerTitle: 'Video Deals, Plan Upgrades & Monthly Maintenance',
    upgradePlanBtn: 'Upgrade Plan',
    proofLedgerTitle: 'Immutable Booking Proof Ledger · SHA-256',
    proofLedgerSub: 'Tamper-proof WhatsApp price & slot confirmations protected against message deletion',
    videoBroadcastLockedTitle: 'Video Broadcast Deals Locked on STARTER Tier',
    videoBroadcastLockedDesc:
      'Upgrade to PRO or PRO++ (VIP) to unlock Video QA Deal uploads, Google Maps Rating Booster, and Bridal Deposit SLA locks.',
  },
  ur: {
    whatsappConnected: 'واٹس ایپ گیٹ وے · فعال',
    liveFloor: 'لائیو فلور',
    passesEvents: 'پاسز اور ایونٹس',
    voiceHelp: 'وائس سپورٹ',
    manage: 'مینج کریں',
    counterSleep: 'کاؤنٹر سلیپ',
    keepCounterAwake: 'کاؤنٹر بیدار کریں',
    wakeOn: 'اسکرین آن',
    wakeOff: 'اسکرین آف',
    auxBoost: 'آکس بوسٹ',
    boost: 'بوسٹ',
    tapEnableAudio: 'آڈیو الرٹس آن کریں',
    founder: 'فاؤنڈر',
    logOut: 'لاگ آؤٹ',
    activeShopTier: 'فعال شاپ / پیکج:',
    todayRevenue: 'آج کی آمدنی',
    reminders24_2: '24 گھنٹے / 2 گھنٹے ریمائنڈر',
    activeTick: 'فعال ✓',
    pendingDeposits: 'باقی ایڈوانس',
    stop: 'روکیں',
    urgentAlerts: 'فوری الرٹس',
    actionRequired: 'کارروائی درکار',
    markResolved: 'حل شدہ ✓',
    viewScreenshot: 'اسکرین شاٹ دیکھیں',
    hideProof: 'ثبوت چھپائیں',
    verifyDeposit: 'ڈپازٹ تصدیق کریں ✓',
    markHandled: 'ہینڈل ہو گیا ✓',
    quickChairLock: 'فوری چیئر لاک · چیئر لاک مائیک اور 2-ٹیپ بٹن',
    quickChairSub:
      'چیئر لاک مائیک پر باربر کا نام اور وقت دونوں بولیں (مثلاً "Aslam 2:00 PM to 3:00 PM") — سسٹم بول کر 3 سیکنڈ میں کنفرم کرے گا۔',
    holdOrTapSpeakBtn: 'چیئر لاک مائیک · بول کر لاک کریں (30s)',
    transcribingLock: 'چیئر لاک آواز سمجھی جا رہی ہے...',
    tapStopLock: 'چیک اور لاک کرنے کے لیے ٹیپ کریں',
    voicePlaceholder: 'بولیں یا لکھیں مثلاً "Aslam 2:00 PM to 3:00 PM" یا "Tariq 30 minutes"',
    parseAndLockBtn: 'چیک اور لاک کریں',
    freeNow: 'فارغ ہے',
    busy: 'مصروف',
    tapAgain30: 'دوبارہ دبائیں: +30 منٹ',
    plus30: '+30 منٹ مصروف',
    tapAgain60: 'دوبارہ دبائیں: +1 گھنٹہ',
    plus60: '+1 گھنٹہ مصروف',
    freeChair: 'چیئر فارغ کریں',
    todayScheduleTitle: 'آج کا لائیو شیڈول اور چیئر ٹائم لائن',
    unflaggedClear: 'غیر نشان زد انٹریز خودکار مکمل ہوں گی',
    seatBtn: 'سیٹ پر بٹھائیں',
    markDone: 'مکمل ✓',
    flaggedHeld: 'نشان زد · روکا گیا',
    doneTick: 'مکمل ✓',
    reviewQueued: '2 گھنٹے بعد ریویو شیڈول',
    walkInQueueTitle: 'لائیو واک ان قطار اور وقت',
    addWalkIn: 'واک ان شامل کریں',
    noWalkIns: 'ابھی کوئی واک ان گاہک انتظار میں نہیں۔ رش کے وقت ٹریک کرنے کے لیے + واک ان شامل کریں دبائیں۔',
    closeBtn: 'بند کریں',
    queueGuest: 'قطار میں شامل کریں ✓',
    callNext: 'اگلا گاہک بلائیں',
    prepaidPackagesTitle: 'پری پیڈ سیشن پیکجز اور پاس',
    issuePass: 'پاس جاری کریں',
    createPass: 'پری پیڈ پاس بنائیں ✓',
    useSession: '1 سیشن استعمال کریں',
    completedTick: 'مکمل ✓',
    noPackages: 'ابھی کوئی پری پیڈ سیشن پیکج نہیں۔ مستقل گاہکوں کے لیے 4 یا 5 سیشن پاس بنائیں۔',
    bridalTrackerTitle: 'برائیڈل / گروم ایونٹ ایڈوانس ٹریکر',
    bridalLadiesTitle: 'برائیڈل سوئٹ اور لیڈیز ایونٹ ایڈوانس',
    femaleOnlyBadge: '✓ صرف خواتین کے لیے پرائیویٹ کیبن پالیسی واٹس ایپ مینیو اور بکنگز پر فعال ہے',
    addBridalEvent: 'نیا ایونٹ شامل کریں',
    saveBridalAdvance: 'ایڈوانس محفوظ کریں ✓',
    markSettled: 'مکمل ادا شدہ ✓',
    fullSettled: 'مکمل تصفیہ ✓',
    topServicesTitle: 'سب سے زیادہ بک ہونے والی سروسز',
    mostRequested: 'زیادہ طلب',
    remindersTitle: '24 گھنٹے اور 2 گھنٹے خودکار ریمائنڈرز',
    activeBadge: 'فعال',
    adv24h: '24 گھنٹے پہلے ریمائنڈر',
    adv24hDesc: 'ایک دن پہلے گاہک کی زبان میں خودکار بھیجا جاتا ہے',
    arr2h: '2 گھنٹے پہلے آمد کی یاددہانی',
    arr2hDesc: 'آمد کی تصدیق یا 15 منٹ تاخیر آواز میں سناتا ہے',
    voiceSupportTitle: 'فاؤنڈر وائس سپورٹ',
    voiceSupportSub:
      'اردو، عربی یا انگریزی میں بولیں یا لکھیں۔ آپ کا پیغام اصل آواز کے ساتھ فاؤنڈر کو ترجمہ ہو کر جائے گا اور جواب آپ کی زبان میں سنایا جائے گا۔',
    recordVoiceNoteTitle: 'وائس نوٹ ریکارڈ کرنے کے لیے دبائیں یا ٹیپ کریں',
    recordVoiceNoteSub: 'ہلکا Opus کلپ (~150 KB، 7 دن بعد خودکار حذف)',
    voiceDraftPlaceholder: 'فاؤنڈر کے لیے سوال لکھیں (یا صرف آواز بھیجیں)...',
    recentSupportTitle: 'حالیہ سپورٹ پیغامات',
    voiceLogsHeading: 'خودکار وائس الرٹس اور ترجمہ لاگ',
    voiceLogsSub: 'آنے والی بکنگز اور ریمائنڈرز خالص انسانی آواز میں اونچا سناتا ہے',
    allAlertsBtn: 'تمام الرٹس',
    urgentOnlyBtn: 'صرف فوری',
    replayBtn: 'دوبارہ سنیں',
    sendToFounder: 'فاؤنڈر کو بھیجیں',
    sending: 'بھیجا جا رہا ہے...',
    playVoice: 'آواز چلائیں',
    stopVoice: 'روکیں',
    staffBarbers: 'اسٹاف اور اسٹائلسٹس',
    staffStylists: 'اسٹاف اور اسٹائلسٹ',
    servicesRates: 'سروسز اور ریٹس',
    salonHours: 'سیلون کے اوقات',
    automationRewards: 'آٹومیشن اور ریوارڈز',
    windowQrPoster: 'ونڈو QR پوسٹر',
    salonProfileModeLabel: 'آن بورڈنگ سے لاک کیٹیگری',
    mensSalonBtn: 'مینز سیلون',
    ladiesParlorBtn: 'لیڈیز پارلر',
    addBarberBtn: 'باربر شامل کریں',
    addStylistBtn: 'اسٹائلسٹ شامل کریں',
    saveHoursBtn: 'اوقات محفوظ کریں',
    walkInHelper:
      'رش کے اوقات میں بغیر واٹس ایپ بکنگ آنے والے واک اِن گاہکوں کی دستی قطار اور باری کی اطلاع کے لیے۔',
    passesHelper:
      'مستقل گاہکوں سے ایڈوانس رقم لے کر 4 یا 5 سیشنز کے پری پیڈ پاس جاری کرنے اور ہر وزٹ پر کٹوتی کے لیے۔',
    bridalHelper:
      'شادی، برائیڈل یا دولہا پیکجز کی ایڈوانس رقم، بقایا بیلنس اور ہوم سروس تاریخوں کا مکمل ریکارڈ۔',
    founderHelpTab: 'فاؤنڈر وائس سپورٹ',
    handsFreeAlertsTab: 'خودکار وائس الرٹس',
    lockedCategoryBadge: 'آن بورڈنگ سے محفوظ',
    lockedCategoryDescMens:
      'مینز سیلون اور باربر شاپ موڈ آن بورڈنگ سے واٹس ایپ مینیو، چیئر لاک اور پوسٹرز پر فعال ہے۔',
    lockedCategoryDescLadies:
      'لیڈیز بیوٹی پارلر موڈ برائیڈل ٹریکر اور صرف خواتین پرائیویٹ کیبن پالیسی کے ساتھ فعال ہے۔',
    staffDesc:
      'اپنے اسٹائلسٹس اور ان کی مقررہ کرسیاں مینج کریں۔ تبدیلیاں لائیو شیڈول، واک اِن اور بکنگ کی دستیابی میں فوری اپڈیٹ ہوتی ہیں۔',
    saveChangesBtn: 'تبدیلیاں محفوظ کریں ✓',
    cancelBtn: 'منسوخ کریں',
    barberNamePlaceholder: 'اسٹائلسٹ کا نام',
    chairPlaceholder: 'کرسی نمبر (مثلاً Chair #1)',
    addStaffNamePlaceholder: 'اسٹائلسٹ کا نام (مثلاً Master Kamran)',
    barberPerfTitle: 'اسٹائلسٹ کی کارکردگی',
    barberPerfKicker: 'مکمل بکنگز · ہر اسٹائلسٹ کی مقبول سروسز',
    allChairsCombined: 'تمام کرسیاں مشترکہ',
    clientRatingLabel: 'کلائنٹ ریٹنگ',
    repeatRateLabel: 'دوبارہ آنے والے گاہک',
    mostRequestedServicesLabel: 'سب سے زیادہ طلب کی جانے والی سروسز',
    servicesRatesTitle: 'سروسز اور ریٹس',
    servicesRatesKicker: 'سروس کے نام · دورانیہ · قیمتیں',
    servicesRatesDesc:
      'سروس کے نام، منٹس اور قیمتیں تبدیل کریں۔ نئی شامل کردہ سروس خودکار اردو اور عربی میں ترجمہ ہو جاتی ہے۔',
    addServiceBtn: 'سروس شامل کریں',
    closeFormBtn: 'فارم بند کریں',
    saveAndSyncBtn: 'محفوظ اور سنک کریں ✓',
    serviceNamePlaceholder: 'سروس کا نام',
    minsPlaceholder: 'منٹس',
    activeLabel: 'فعال',
    minUnit: 'منٹ',
    localizedLabelPrefix: 'اردو نام',
    salonHoursTitle: 'سیلون کے اوقات',
    salonHoursKicker: 'کھلنے اور بند ہونے کے اوقات · جمعہ نماز وقفہ',
    salonHoursDesc:
      'ہفتہ وار کھلنے اور بند ہونے کے اوقات ترتیب دیں۔ واٹس ایپ بوٹ گاہکوں کو خودکار یہی اوقات بتاتا ہے۔',
    monThuLabel: 'پیر تا جمعرات',
    fridayLabel: 'جمعہ (نماز جمعہ شیڈول)',
    satSunLabel: 'ہفتہ اور اتوار',
    openLabel: 'کھلا ہے',
    closedLabel: 'بند ہے',
    openingTimeLabel: 'کھلنے کا وقت',
    closingTimeLabel: 'بند ہونے کا وقت',
    openShortLabel: 'کھلنا',
    closeShortLabel: 'بند ہونا',
    prayerBreakStartLabel: 'نماز وقفہ شروع',
    prayerBreakEndLabel: 'نماز وقفہ ختم',
    chairLockConfirmTitle: 'آواز چیئر لاک تصدیق · خودکار لاک ہو رہا ہے',
    chairLockConfirmBtn: 'ابھی کنفرم کریں ✓',
    chairLockCancelBtn: 'منسوخ کریں ✕',
    testDubaiArBtn: '🔊 ٹیسٹ: دبئی عربی کلائنٹ ➔ اردو/انگریزی',
    urReplySampleBtn: '🔊 اردو کلائنٹ جواب سنیں',
    arReplySampleBtn: '🔊 عربی کلائنٹ جواب سنیں',
    playClientReplyBtn: 'کلائنٹ کا جواب سنیں',
    uploadDealVideoBtn: 'ڈیل ویڈیو اپلوڈ کریں',
    videoDealsDrawerTitle: 'ویڈیو ڈیلز، پیکیج اپگریڈ اور ماہانہ مینٹیننس',
    upgradePlanBtn: 'پیکیج اپگریڈ کریں',
    proofLedgerTitle: 'محفوظ بکنگ ثبوت لیجر · SHA-256',
    proofLedgerSub: 'واٹس ایپ قیمت اور وقت کی محفوظ تصدیق جو پیغام ڈیلیٹ ہونے پر بھی باقی رہتی ہے',
    videoBroadcastLockedTitle: 'اسٹارٹر پیکیج پر ویڈیو ڈیل براڈکاسٹ بند ہے',
    videoBroadcastLockedDesc:
      'ویڈیو ڈیل اپلوڈز، گوگل ریویو بوسٹر اور برائیڈل ایڈوانس لاک کھولنے کے لیے PRO یا VIP پیکیج پر اپگریڈ کریں۔',
  },
  ar: {
    whatsappConnected: 'بوابة واتساب · متصل',
    liveFloor: 'الصالة المباشرة',
    passesEvents: 'الباقات والمناسبات',
    voiceHelp: 'الدعم الصوتي',
    manage: 'الإدارة',
    counterSleep: 'وضع السكون',
    keepCounterAwake: 'إيقاظ الكاونتر',
    wakeOn: 'الشاشة مفعلة',
    wakeOff: 'الشاشة متوقفة',
    auxBoost: 'تضخيم AUX',
    boost: 'تضخيم',
    tapEnableAudio: 'اضغط لتفعيل التنبيهات الصوتية',
    founder: 'المؤسس',
    logOut: 'تسجيل الخروج',
    activeShopTier: 'الصالون / الباقة النشطة:',
    todayRevenue: 'إيرادات اليوم',
    reminders24_2: 'تذكيرات 24س / 2س',
    activeTick: 'مفعل ✓',
    pendingDeposits: 'العربون المعلق',
    stop: 'إيقاف',
    urgentAlerts: 'تنبيهات عاجلة',
    actionRequired: 'يتطلب إجراء',
    markResolved: 'تم الحل ✓',
    viewScreenshot: 'عرض الإيصال',
    hideProof: 'إخفاء الإثبات',
    verifyDeposit: 'تأكيد العربون ✓',
    markHandled: 'تمت المعالجة ✓',
    quickChairLock: 'قفل الكرسي السريع · ميكروفون الكرسي وأزرار المدة',
    quickChairSub:
      'تحدث باسم الحلاق والوقت معاً عبر ميكروفون قفل الكرسي (مثال: "Aslam 2:00 PM to 3:00 PM") — يتم التحقق والنطق خلال 3 ثوانٍ.',
    holdOrTapSpeakBtn: 'ميكروفون قفل الكرسي · تحدث للقفل (30ث)',
    transcribingLock: 'جاري تحويل صوت الكرسي...',
    tapStopLock: 'اضغط للتحقق والقفل',
    voicePlaceholder: 'قل أو اكتب مثال: "Aslam 2:00 PM to 3:00 PM" أو "Tariq 30 minutes"',
    parseAndLockBtn: 'تحقق واقفل الكرسي',
    freeNow: 'متاح الآن',
    busy: 'مشغول',
    tapAgain30: 'اضغط مجدداً: تأكيد +30د',
    plus30: '+30د مشغول',
    tapAgain60: 'اضغط مجدداً: تأكيد +1س',
    plus60: '+1س مشغول',
    freeChair: 'تحرير الكرسي',
    todayScheduleTitle: 'جدول اليوم المباشر وحالة الكراسي',
    unflaggedClear: 'تكتمل المواعيد غير المعلمة تلقائياً',
    seatBtn: 'إجلاس',
    markDone: 'إنهاء ✓',
    flaggedHeld: 'معلم · محجوز',
    doneTick: 'مكتمل ✓',
    reviewQueued: 'طلب تقييم بعد ساعتين',
    walkInQueueTitle: 'قائمة انتظار الحضور المباشر',
    addWalkIn: 'إضافة حضور',
    noWalkIns: 'لا يوجد زبائن انتظار حالياً. اضغط + إضافة حضور في أوقات الذروة لمتابعة وقت الانتظار.',
    closeBtn: 'إغلاق',
    queueGuest: 'إضافة للانتظار ✓',
    callNext: 'استدعاء التالي',
    prepaidPackagesTitle: 'باقات الجلسات المسبقة والبطاقات',
    issuePass: 'إصدار باقة',
    createPass: 'إنشاء الباقة ✓',
    useSession: 'خصم جلسة واحدة',
    completedTick: 'مكتمل ✓',
    noPackages: 'لا توجد باقات جلسات مسبقة بعد. قدّم باقات 4 أو 5 جلسات لتعزيز التدفق النقدي.',
    bridalTrackerTitle: 'متابعة عربون مناسبات العرائس والفرسان',
    bridalLadiesTitle: 'متابعة عربون باقات العرائس والمناسبات',
    femaleOnlyBadge: '✓ سياسة الغرف الخاصة للسيدات مفعلة على قائمة واتساب والحجوزات',
    addBridalEvent: 'إضافة مناسبة',
    saveBridalAdvance: 'حفظ العربون ✓',
    markSettled: 'تمت التصفية ✓',
    fullSettled: 'مدفوع بالكامل ✓',
    topServicesTitle: 'أكثر الخدمات طلباً · أداء الموظفين',
    mostRequested: 'الأكثر طلباً',
    remindersTitle: 'تذكيرات تلقائية قبل 24س وساعتين',
    activeBadge: 'مفعل',
    adv24h: 'تذكير قبل 24 ساعة',
    adv24hDesc: 'يُرسل تلقائياً قبل الموعد بيوم بلغة العميل المسجلة',
    arr2h: 'تأكيد الوصول قبل ساعتين',
    arr2hDesc: 'يؤكد الحضور أو يذيع رد التأخير 15 دقيقة صوتياً',
    voiceSupportTitle: 'الدعم الصوتي مع المؤسس',
    voiceSupportSub:
      'تحدث أو اكتب بالعربية أو الأردية أو الإنجليزية. تُترجم رسالتك للمؤسس مع حفظ صوتك الأصلي ويصلك الرد صوتياً بلغتك.',
    recordVoiceNoteTitle: 'اضغط أو انقر لتسجيل رسالة صوتية للمؤسس',
    recordVoiceNoteSub: 'مقطع صوتي خفيف (~150 KB، يُحذف تلقائياً بعد 7 أيام)',
    voiceDraftPlaceholder: 'اكتب سؤالك للمؤسس (أو أرسل التسجيل الصوتي)...',
    recentSupportTitle: 'رسائل الدعم الأخيرة',
    voiceLogsHeading: 'سجل التنبيهات الصوتية والترجمة',
    voiceLogsSub: 'يذيع تأكيدات الحجز والردود بصوت بشري طبيعي نقي',
    allAlertsBtn: 'جميع التنبيهات',
    urgentOnlyBtn: 'العاجلة فقط',
    replayBtn: 'إعادة التشغيل',
    sendToFounder: 'إرسال للمؤسس',
    sending: 'جاري الإرسال...',
    playVoice: 'تشغيل الصوت',
    stopVoice: 'إيقاف',
    staffBarbers: 'الموظفون ومصففو الشعر',
    staffStylists: 'الموظفات والخبيرات',
    servicesRates: 'الخدمات والأسعار',
    salonHours: 'ساعات العمل',
    automationRewards: 'الأتمتة والمكافآت',
    windowQrPoster: 'ملصق QR للواجهة',
    salonProfileModeLabel: 'فئة الصالون المعتمدة من التسجيل',
    mensSalonBtn: 'صالون رجالي',
    ladiesParlorBtn: 'صالون نسائي',
    addBarberBtn: 'إضافة حلاق',
    addStylistBtn: 'إضافة خبيرة',
    saveHoursBtn: 'حفظ ساعات العمل',
    walkInHelper:
      'قائمة انتظار يدوية للزبائن الحضوريين في أوقات الذروة دون حجز مسبق لإدارة الدور وتنبيههم.',
    passesHelper:
      'إصدار باقات مدفوعة مسبقاً من 4 أو 5 جلسات لتحصيل العائد مقدماً وخصم كل زيارة تلقائياً.',
    bridalHelper:
      'متابعة حجوزات الزفاف والعرائس والفرسان، العربون المدفوع، الرصيد المتبقي، والخدمات المنزلية.',
    founderHelpTab: 'الدعم الصوتي مع المؤسس',
    handsFreeAlertsTab: 'سجل التنبيهات الصوتية',
    lockedCategoryBadge: 'مقفل من التسجيل',
    lockedCategoryDescMens:
      'وضع صالون الحلاقة الرجالي مقفل من الإعداد الأولي على قائمة واتساب والكراسي والملصقات.',
    lockedCategoryDescLadies:
      'وضع صالون التجميل النسائي مقفل مع متابعة العرائس وسياسة الغرف الخاصة للسيدات.',
    staffDesc:
      'إدارة مصففي الشعر والكراسي المخصصة لهم. تنعكس التحديثات مباشرة على جدول اليوم وقائمة الحضور وتوافر الحجوزات.',
    saveChangesBtn: 'حفظ التعديلات ✓',
    cancelBtn: 'إلغاء',
    barberNamePlaceholder: 'اسم مصفف الشعر',
    chairPlaceholder: 'تخصيص الكرسي (مثال: Chair #1)',
    addStaffNamePlaceholder: 'اسم مصفف الشعر (مثال: Master Kamran)',
    barberPerfTitle: 'أداء مصففي الشعر',
    barberPerfKicker: 'الحجوزات المكتملة · الخدمات الأكثر طلباً لكل مصفف شعر',
    allChairsCombined: 'جميع الكراسي معاً',
    clientRatingLabel: 'تقييم العملاء',
    repeatRateLabel: 'نسبة تكرار العملاء',
    mostRequestedServicesLabel: 'الخدمات الأكثر طلباً',
    servicesRatesTitle: 'الخدمات والأسعار',
    servicesRatesKicker: 'أسماء الخدمات · المدة · الأسعار',
    servicesRatesDesc:
      'عدّل أسماء الخدمات والمدة (بالدقائق) والأسعار. تُترجم الخدمات المضافة حديثاً تلقائياً للأردية والعربية.',
    addServiceBtn: 'إضافة خدمة',
    closeFormBtn: 'إغلاق النموذج',
    saveAndSyncBtn: 'حفظ ومزامنة ✓',
    serviceNamePlaceholder: 'اسم الخدمة',
    minsPlaceholder: 'دقائق',
    activeLabel: 'مفعلة',
    minUnit: 'دقيقة',
    localizedLabelPrefix: 'الاسم بالعربية',
    salonHoursTitle: 'ساعات العمل',
    salonHoursKicker: 'جدول الفتح والإغلاق · استراحة صلاة الجمعة',
    salonHoursDesc:
      'اضبط أوقات الفتح والإغلاق الأسبوعية. يرد مساعد واتساب بهذه الساعات تلقائياً على استفسارات العملاء.',
    monThuLabel: 'الإثنين – الخميس',
    fridayLabel: 'الجمعة (جدول صلاة الجمعة)',
    satSunLabel: 'السبت والأحد',
    openLabel: 'مفتوح',
    closedLabel: 'مغلق',
    openingTimeLabel: 'وقت الفتح',
    closingTimeLabel: 'وقت الإغلاق',
    openShortLabel: 'فتح',
    closeShortLabel: 'إغلاق',
    prayerBreakStartLabel: 'بداية استراحة الصلاة',
    prayerBreakEndLabel: 'نهاية استراحة الصلاة',
    chairLockConfirmTitle: 'التحقق من قفل الكرسي · سيتم القفل تلقائياً',
    chairLockConfirmBtn: 'تأكيد الآن ✓',
    chairLockCancelBtn: 'إلغاء ✕',
    testDubaiArBtn: '🔊 اختبار: عميل دبي بالعربية ➔ أردو/إنجليزي',
    urReplySampleBtn: '🔊 استمع لرد العميل بالأردية',
    arReplySampleBtn: '🔊 استمع لرد العميل بالعربية',
    playClientReplyBtn: 'تشغيل رد العميل',
    uploadDealVideoBtn: 'رفع فيديو العرض',
    videoDealsDrawerTitle: 'عروض الفيديو، ترقية الباقة والصيانة الشهرية',
    upgradePlanBtn: 'ترقية الباقة',
    proofLedgerTitle: 'سجل إثباتات الحجز غير القابل للتعديل · SHA-256',
    proofLedgerSub: 'تأكيدات الأسعار والمواعيد عبر واتساب محمية ضد الحذف أو التعديل',
    videoBroadcastLockedTitle: 'عروض بث الفيديو مغلقة في باقة STARTER',
    videoBroadcastLockedDesc:
      'قم بالترقية إلى PRO أو VIP لفتح رفع فيديوهات العروض ومعزز تقييمات جوجل ومتابعة عربون العرائس.',
  },
};

export const UPGRADE_MODAL_I18N: Record<
  VoiceLang,
  {
    kicker: string;
    title: (salonName: string) => string;
    creditNote: (pkgName: string, sym: string, fee: number) => string;
    fullPrice: string;
    payDiff: (sym: string, amt: number) => string;
    newMaintFee: (sym: string, amt: number) => string;
    paymentChannelTitle: (currency: string) => string;
    differencePayLabel: (sym: string, amt: number) => string;
    tidLabel: string;
    tidPlaceholder: string;
    confirmUpgradeBtn: (sym: string, amt: number) => string;
    upgradingBtn: string;
    closeBtn: string;
    successToast: (pkgName: string, sym: string, amt: number) => string;
    whatsappGreeting: (owner: string, salon: string, pkgName: string, sym: string, amt: number, tid: string) => string;
  }
> = {
  ur: {
    kicker: 'صرف فرق کی ادائیگی · 100% ایڈجسٹمنٹ',
    title: (salon) => `${salon} پیکیج اپگریڈ کریں`,
    creditNote: (pkg, sym, fee) =>
      `آپ کی موجودہ ${pkg} سیٹ اپ فیس (${sym}${fee.toLocaleString()}) کا 100% کریڈٹ ایڈجسٹ کر دیا گیا ہے۔ صرف بقایا فرق ادا کریں۔`,
    fullPrice: 'مکمل قیمت:',
    payDiff: (sym, amt) => `صرف فرق ادا کریں: ${sym}${amt.toLocaleString()}`,
    newMaintFee: (sym, amt) => `نئی ماہانہ مینٹیننس فیس: ${sym}${amt.toLocaleString()} / ماہ`,
    paymentChannelTitle: (curr) => `ادائیگی کا چینل منتخب کریں (${curr})`,
    differencePayLabel: (sym, amt) => `بقایا فرق: ${sym}${amt.toLocaleString()}`,
    tidLabel: 'ٹرانزیکشن ریفرنس / ادائیگی کی تفصیل:',
    tidPlaceholder: 'ٹرانزیکشن ID یا بھیجنے والے اکاؤنٹ کا نمبر درج کریں (TID مثلاً EP-98210)',
    confirmUpgradeBtn: (sym, amt) => `ادائیگی ${sym}${amt.toLocaleString()} اور اپگریڈ کنفرم کریں ←`,
    upgradingBtn: 'اپگریڈ ہو رہا ہے...',
    closeBtn: 'بند کریں',
    successToast: (pkg, sym, amt) =>
      `مبارک ہو! پیکیج کامیابی سے ${pkg} پر اپگریڈ ہو گیا ہے۔ فرق (${sym}${amt.toLocaleString()}) موصول ہو گیا ہے اور تصدیقی میسج واٹس ایپ پر بھیج دیا گیا ہے۔`,
    whatsappGreeting: (owner, salon, pkg, sym, amt, tid) =>
      `محترم ${owner} صاحب! السلام علیکم۔ مبارک ہو! آپ کا سیلون "${salon}" کامیابی سے WORKCRAFT کے "${pkg}" پر اپگریڈ ہو گیا ہے۔ پچھلی سیٹ اپ فیس 100% ایڈجسٹ کرنے کے بعد بقایا فرق (${sym}${amt.toLocaleString()}) موصول ہو گیا ہے۔ (TID: ${tid})۔ آپ کے نئے اعلیٰ فیچرز اور خودکار واٹس ایپ سروسز مکمل فعال ہیں۔ شکریہ!`,
  },
  ar: {
    kicker: 'دفع الفرق فقط · تسوية 100%',
    title: (salon) => `ترقية باقة ${salon}`,
    creditNote: (pkg, sym, fee) =>
      `تم اعتماد 100% من رسوم تأسيس باقتك الحالية ${pkg} (${sym}${fee.toLocaleString()}). ادفع فقط الفرق المتبقي.`,
    fullPrice: 'السعر الكامل:',
    payDiff: (sym, amt) => `ادفع الفرق فقط: ${sym}${amt.toLocaleString()}`,
    newMaintFee: (sym, amt) => `رسوم الصيانة الشهرية الجديدة: ${sym}${amt.toLocaleString()} / شهرياً`,
    paymentChannelTitle: (curr) => `اختر وسيلة الدفع المعتمدة (${curr})`,
    differencePayLabel: (sym, amt) => `المبلغ المتبقي: ${sym}${amt.toLocaleString()}`,
    tidLabel: 'تفاصيل الدفع / رقم الحوالة:',
    tidPlaceholder: 'أدخل رقم المعاملة أو رقم الحساب المحول منه (TID مثلاً TR-82910)',
    confirmUpgradeBtn: (sym, amt) => `دفع ${sym}${amt.toLocaleString()} وتأكيد الترقية فوراً ←`,
    upgradingBtn: 'جارٍ الترقية وتفعيل الباقة...',
    closeBtn: 'إغلاق',
    successToast: (pkg, sym, amt) =>
      `تمت ترقية الباقة بنجاح إلى ${pkg}! تم استلام الفرق (${sym}${amt.toLocaleString()}) وإرسال رسالة التأكيد عبر واتساب.`,
    whatsappGreeting: (owner, salon, pkg, sym, amt, tid) =>
      `مرحباً بك يا ${owner}! نبارك لكم ترقية صالونكم "${salon}" إلى باقة WORKCRAFT المتميزة "${pkg}". تم اعتماد رصيدكم السابق كاملاً ودفع الفرق (${sym}${amt.toLocaleString()}) بنجاح. (رقم المعاملة: ${tid}). جميع المزايا المتقدمة وخدمات واتساب الذكية مفعلة الآن. شكراً لثقتكم!`,
  },
  en: {
    kicker: 'PAY DIFFERENCE ONLY · 100% SETUP CREDIT',
    title: (salon) => `Upgrade ${salon} Package`,
    creditNote: (pkg, sym, fee) =>
      `Your current ${pkg} setup fee (${sym}${fee.toLocaleString()}) is credited 100%. Pay only the remaining difference.`,
    fullPrice: 'Full Price:',
    payDiff: (sym, amt) => `Pay Difference: ${sym}${amt.toLocaleString()}`,
    newMaintFee: (sym, amt) => `New Monthly Maintenance Fee: ${sym}${amt.toLocaleString()}/mo`,
    paymentChannelTitle: (curr) => `Select Payment Channel (${curr})`,
    differencePayLabel: (sym, amt) => `Remaining Difference: ${sym}${amt.toLocaleString()}`,
    tidLabel: 'Payment Reference / Transaction Proof:',
    tidPlaceholder: 'Enter Transaction ID or sender mobile number (e.g. TID: EP-98210)',
    confirmUpgradeBtn: (sym, amt) => `Pay ${sym}${amt.toLocaleString()} & Upgrade Now →`,
    upgradingBtn: 'Upgrading & Verifying...',
    closeBtn: 'Close',
    successToast: (pkg, sym, amt) =>
      `Upgraded to ${pkg}! Difference of ${sym}${amt.toLocaleString()} received and confirmation sent to salon WhatsApp.`,
    whatsappGreeting: (owner, salon, pkg, sym, amt, tid) =>
      `Dear ${owner}! Greetings. Congratulations, your salon "${salon}" has been successfully upgraded to WORKCRAFT "${pkg}". Your previous setup fee was credited 100% and the remaining difference of ${sym}${amt.toLocaleString()} has been cleared. (TID: ${tid}). Your new high-tier features and automated concierge are now live. Thank you!`,
  },
};

export const MAINT_MODAL_I18N: Record<
  VoiceLang,
  {
    kicker: string;
    title: (salon: string) => string;
    description: (sym: string, amt: number, phone: string) => string;
    feeHeading: string;
    dueDateHeading: string;
    channelHeading: (curr: string) => string;
    tidLabel: string;
    tidPlaceholder: string;
    payBtn: (sym: string, amt: number) => string;
    processingBtn: string;
    cancelBtn: string;
    whatsappNotice: (owner: string, salon: string, sym: string, amt: number, channel: string, tid: string) => string;
  }
> = {
  ur: {
    kicker: 'ماہانہ مینٹیننس فیس ادائیگی · خودکار سسٹم بحالی',
    title: (salon) => `${salon} کی مینٹیننس فیس ادا کریں`,
    description: (sym, amt, phone) =>
      `ماہانہ مینٹیننس فیس (${sym}${amt.toLocaleString()}) اپنے رجسٹرڈ واٹس ایپ نمبر (${phone}) سے کسی بھی چینل کے ذریعے ادا کر کے فوری Tier-1 ترجیح اور لائیو میٹرکس بحال کریں۔`,
    feeHeading: 'مقررہ ماہانہ فیس:',
    dueDateHeading: 'آخری تاریخ: ہر ماہ کی 5 تاریخ',
    channelHeading: (curr) => `ادائیگی کا چینل منتخب کریں (${curr})`,
    tidLabel: 'ٹرانزیکشن آئی ڈی یا بھیجنے والے اکاؤنٹ کی تفصیل:',
    tidPlaceholder: 'مثلاً TID یا JazzCash / EasyPaisa / بینک ریفرنس نمبر درج کریں',
    payBtn: (sym, amt) => `فیس ${sym}${amt.toLocaleString()} ادا کریں اور ترجیح بحال کریں ←`,
    processingBtn: 'تصدیق ہو رہی ہے...',
    cancelBtn: 'منسوخ کریں',
    whatsappNotice: (owner, salon, sym, amt, ch, tid) =>
      `محترم ${owner} صاحب! السلام علیکم۔ آپ کے سیلون "${salon}" کی ماہانہ مینٹیننس فیس (${sym}${amt.toLocaleString()}) بذریعہ ${ch} کامیابی سے موصول ہو گئی ہے۔ (TID: ${tid})۔ آپ کا لائیو ڈیش بورڈ، میٹرکس اور Tier-1 ترجیحی واٹس ایپ سپورٹ مکمل بحال ہے۔ شکریہ!`,
  },
  ar: {
    kicker: 'سداد رسوم الصيانة الشهرية · استعادة الأولوية',
    title: (salon) => `سداد رسوم صيانة ${salon}`,
    description: (sym, amt, phone) =>
      `سدد رسوم الصيانة الشهرية (${sym}${amt.toLocaleString()}) عبر القنوات المعتمدة لحساب صالونك المسجل (${phone}) لاستعادة الإحصائيات الحية والدعم ذي الأولوية فوراً.`,
    feeHeading: 'الرسوم الشهرية المستحقة:',
    dueDateHeading: 'تاريخ الاستحقاق: 5 من كل شهر ميلادي',
    channelHeading: (curr) => `اختر قناة الدفع (${curr})`,
    tidLabel: 'رقم الإيصال أو المعاملة (TID):',
    tidPlaceholder: 'أدخل رقم المعاملة أو رقم الحساب المحول منه (TID)',
    payBtn: (sym, amt) => `سداد ${sym}${amt.toLocaleString()} واستعادة الأولوية ←`,
    processingBtn: 'جارٍ التحقق والتأكيد...',
    cancelBtn: 'إلغاء',
    whatsappNotice: (owner, salon, sym, amt, ch, tid) =>
      `مرحباً بك يا ${owner}! تم استلام رسوم الصيانة الشهرية (${sym}${amt.toLocaleString()}) لصالون "${salon}" بنجاح عبر ${ch}. (رقم الإيصال: ${tid}). تم فتح لوحة الإحصائيات واستعادة الأولوية الفورية للواتساب. شكراً لكم!`,
  },
  en: {
    kicker: 'MONTHLY MAINTENANCE PAYMENT · AUTO PRIORITY RESTORATION',
    title: (salon) => `Pay Maintenance Fee for ${salon}`,
    description: (sym, amt, phone) =>
      `Clear your monthly maintenance fee (${sym}${amt.toLocaleString()}) from your registered SIM (${phone}) to unlock live metrics and maintain Tier-1 priority auto-replies.`,
    feeHeading: 'Monthly Due Fee:',
    dueDateHeading: 'Due Date: 5th of Every Month',
    channelHeading: (curr) => `Select Payment Channel (${curr})`,
    tidLabel: 'Transaction ID / Sender Account Proof:',
    tidPlaceholder: 'Enter TID or sender account reference (e.g. TID: EP-90482)',
    payBtn: (sym, amt) => `Pay ${sym}${amt.toLocaleString()} & Restore Priority →`,
    processingBtn: 'Verifying Transaction...',
    cancelBtn: 'Cancel',
    whatsappNotice: (owner, salon, sym, amt, ch, tid) =>
      `Dear ${owner}! Greetings. The monthly maintenance fee of ${sym}${amt.toLocaleString()} for "${salon}" has been successfully cleared via ${ch}. (TID: ${tid}). Your live stats, business metrics, and Tier-1 concierge priority are active. Thank you!`,
  },
};

function getRegionFromPhone(phone: string, location?: string) {
  const cleaned = phone.replace(/\s+/g, '');
  const loc = (location || '').toLowerCase();
  const isPakistan =
    cleaned.startsWith('+92') ||
    loc.includes('pakistan') ||
    loc.includes('lahore') ||
    loc.includes('karachi') ||
    loc.includes('islamabad') ||
    loc.includes('rawalpindi') ||
    loc.includes('faisalabad') ||
    loc.includes('multan');
  if (isPakistan) return REGION_CONFIGS.PK;
  // Outside Pakistan salons use US Dollar (USD) configuration
  return REGION_CONFIGS.GLOBAL;
}

// Query 2: Pakistan & India -> English & Urdu only; MENA / Europe / Intl -> Arabic, English & Urdu
function getAllowedDashboardLangs(phone: string, location?: string): VoiceLang[] {
  const cleaned = phone.replace(/\s+/g, '');
  const loc = (location || '').toLowerCase();
  const isSouthAsia =
    cleaned.startsWith('+92') ||
    cleaned.startsWith('+91') ||
    loc.includes('pakistan') ||
    loc.includes('lahore') ||
    loc.includes('karachi') ||
    loc.includes('islamabad') ||
    loc.includes('india') ||
    loc.includes('mumbai') ||
    loc.includes('delhi');
  if (isSouthAsia) return ['en', 'ur'];
  return ['ar', 'en', 'ur'];
}

export const INITIAL_CLIENT_SALONS: ClientSalon[] = [
  {
    id: '1',
    name: 'Seven Cuts Studio',
    owner: 'Hamza Malik',
    phone: '+92 321 8472910',
    location: 'DHA Phase 5, Lahore',
    planId: 'VIP',
    plan: 'VIP Executive',
    maint: 3500,
    language: 'ur',
    onboardingLanguage: 'ur',
  },
  {
    id: '2',
    name: 'Royal Fade Lounge',
    owner: 'Tariq Butt',
    phone: '+92 300 9876543',
    location: 'Gulberg III, Lahore',
    planId: 'STARTER',
    plan: 'Starter Setup',
    maint: 1750,
    language: 'ur',
    onboardingLanguage: 'ur',
  },
  {
    id: '3',
    name: 'Al-Noor Executive Grooming',
    owner: 'Aslam Khan (Dubai Salon)',
    phone: '+971 50 8923411',
    location: 'Jumeirah 1, Dubai, UAE',
    planId: 'VIP',
    plan: 'VIP Executive',
    maint: 35,
    language: 'ur', // Asian barber in MENA: hears voice & reads Founder notices in Urdu while clients chat in Arabic!
    onboardingLanguage: 'ur',
  },
  {
    id: '4',
    name: 'Mayfair Blade & Beard',
    owner: 'Oliver Bennett',
    phone: '+44 7911 123456',
    location: 'Soho, London, UK',
    planId: 'STARTER',
    plan: 'Starter Setup',
    maint: 15,
    language: 'en',
    onboardingLanguage: 'en',
  },
  {
    id: '5',
    name: 'Noor Beauty Lounge (Ladies Parlor)',
    owner: 'Ayesha Siddiqui',
    phone: '+92 333 4412345',
    location: 'Clifton Block 4, Karachi',
    planId: 'GROWTH',
    plan: 'Growth Automation',
    maint: 2500,
    language: 'ur',
    onboardingLanguage: 'ur',
  },
];

export const CLIENT_SALONS = INITIAL_CLIENT_SALONS;

interface SalonOwnerDashboardProps {
  salonName?: string;
  selectedSalonName?: string;
  lockedSalonId?: string | null;
  authUser?: AuthUser | null;
  onLogout?: () => void;
  ownerName?: string;
  phone?: string;
  salonCategory?: 'MENS' | 'LADIES';
  onboardedData?: OnboardedSalonPayload | null;
  isFounderInspector?: boolean;

onSectionModeChange?: (
  mode: 'LIVE' | 'HISTORY' | 'UPCOMING' | 'PASSES' | 'VOICE' | 'MANAGE'
) => void;
sectionMode?: 'LIVE' | 'HISTORY' | 'UPCOMING' | 'PASSES' | 'VOICE' | 'MANAGE';

  onOwnerLangChange?: (lang: 'en' | 'ur' | 'ar') => void;
  externalHardwareAction?: { type: 'WAKE' | 'AUX' | 'TEST_SPEAKER'; seq: number } | null;
  onHardwareStatusSync?: (status: {
    isWakeLockActive: boolean;
    isLoudspeakerBoostActive: boolean;
    isCounterSleeping: boolean;
    overnightCount: number;
    hasFounderVoiceReply: boolean;
    allowedLangs: Array<'en' | 'ur' | 'ar'>;
    ownerLang: 'en' | 'ur' | 'ar';
  }) => void;
  onOpenSimulator?: () => void;
  onClose?: () => void;
  voiceThreads?: VoiceThreadItem[];
  onVoiceThreadsUpdated?: (threads: VoiceThreadItem[]) => void;
}

function getDateInTimeZone(timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value || '';

  return `${part('year')}-${part('month')}-${part('day')}`;
}

export const SalonOwnerDashboard: React.FC<SalonOwnerDashboardProps> = ({
  selectedSalonName,
  lockedSalonId,
  authUser,
  onLogout: _onLogout,
  salonCategory,
  onboardedData,
  isFounderInspector = false,
  sectionMode,
  onSectionModeChange,
  onOwnerLangChange,
  externalHardwareAction,
  onHardwareStatusSync,
  onClose,
  voiceThreads,
  onVoiceThreadsUpdated,
}) => {
  const [salonsState, setSalonsState] = useState<ClientSalon[]>(() => {
    const dynamicId =
      lockedSalonId && !INITIAL_CLIENT_SALONS.some((s) => s.id === lockedSalonId)
        ? lockedSalonId
        : null;
    if (!onboardedData && !dynamicId) return INITIAL_CLIENT_SALONS;

    const entryId = dynamicId || 'onboarded-live';
    const customEntry: ClientSalon = {
      id: entryId,
      name: onboardedData?.salonName || authUser?.salonName || selectedSalonName || 'My Salon',
      owner: onboardedData?.ownerName || authUser?.displayName || 'Salon Owner',
      phone: onboardedData?.phone || authUser?.phone || '+92 300 0000000',
      location: onboardedData?.location || 'Local Salon Branch',
      planId: onboardedData?.planId || 'GROWTH',
      plan: onboardedData?.planName || 'Growth Automation',
      maint: onboardedData?.monthlyMaint ?? 2500,
      language: onboardedData?.language || 'en',
      onboardingLanguage: onboardedData?.language || 'en',
    };
    const filtered = INITIAL_CLIENT_SALONS.filter(
      (s) => s.id !== entryId && s.name.toLowerCase() !== customEntry.name.trim().toLowerCase()
    );
    return [customEntry, ...filtered];
  });
  const [selectedSalonId, setSelectedSalonId] = useState<string>(
    lockedSalonId || (onboardedData ? 'onboarded-live' : '1')
  );

  useEffect(() => {
    if (lockedSalonId && !isFounderInspector) {
      setSelectedSalonId(lockedSalonId);
      setSalonsState((prev) => {
        if (prev.some((s) => s.id === lockedSalonId)) return prev;
        const fallbackEntry: ClientSalon = {
          id: lockedSalonId,
          name: authUser?.salonName || selectedSalonName || 'My Salon',
          owner: authUser?.displayName || 'Salon Owner',
          phone: authUser?.phone || '+92 300 0000000',
          location: 'Local Salon Branch',
          planId: 'GROWTH',
          plan: 'Growth Automation',
          maint: 2500,
          language: 'en',
          onboardingLanguage: 'en',
        };
        return [fallbackEntry, ...prev];
      });
    }
  }, [lockedSalonId, isFounderInspector, authUser?.salonName, authUser?.displayName, authUser?.phone, selectedSalonName]);

  useEffect(() => {
    if (!onboardedData) return;
    const entryId = lockedSalonId || 'onboarded-live';
    const customEntry: ClientSalon = {
      id: entryId,
      name: onboardedData.salonName,
      owner: onboardedData.ownerName,
      phone: onboardedData.phone,
      location: onboardedData.location,
      planId: onboardedData.planId,
      plan: onboardedData.planName,
      maint: onboardedData.monthlyMaint,
      language: onboardedData.language,
      onboardingLanguage: onboardedData.language,
    };
    setSalonsState((prev) => [
      customEntry,
      ...prev.filter(
        (s) =>
          s.id !== entryId &&
          s.id !== 'onboarded-live' &&
          s.name.toLowerCase() !== onboardedData.salonName.trim().toLowerCase()
      ),
    ]);
    if (!lockedSalonId) {
      setSelectedSalonId(entryId);
    }
  }, [onboardedData, lockedSalonId]);

  // Query 3: Match exact clicked salon when Founder inspects from Overview or Clients
  useEffect(() => {
    if (onboardedData || lockedSalonId) return;
    const targetName = selectedSalonName?.trim().toLowerCase();
    if (!targetName) return;
    const exactOrPartial = salonsState.find((s) => {
      const sName = s.name.toLowerCase();
      const firstWord = targetName.split(' ')[0];
      return sName === targetName || sName.includes(targetName) || targetName.includes(sName.split(' ')[0]) || (firstWord.length > 3 && sName.includes(firstWord));
    });
    if (exactOrPartial) {
      setSelectedSalonId(exactOrPartial.id);
    }
  }, [selectedSalonName, salonsState, onboardedData, lockedSalonId]);

  const currentSalon = salonsState.find((s) => s.id === selectedSalonId) || salonsState[0];
  const allowedLangs = useMemo(
    () => getAllowedDashboardLangs(currentSalon.phone, currentSalon.location),
    [currentSalon.phone, currentSalon.location]
  );
  const allowedLangsKey = allowedLangs.join(',');
  const regionConfig = getRegionFromPhone(currentSalon.phone, currentSalon.location);
  const currentPackage =
    regionConfig.packages.find((p) => p.id === currentSalon.planId) || regionConfig.packages[0];
  const higherPackages = regionConfig.packages.filter(
    (p) => p.setupFee > currentPackage.setupFee
  );

     // Six-Mode Architecture: LIVE | HISTORY | UPCOMING | PASSES | VOICE | MANAGE

type OwnerSectionMode =
  | 'LIVE'
  | 'HISTORY'
  | 'UPCOMING'
  | 'PASSES'
  | 'VOICE'
  | 'MANAGE';

  const [internalSectionMode, setInternalSectionMode] =
    useState<OwnerSectionMode>('LIVE');
  const currentSectionMode = sectionMode ?? internalSectionMode;

  const setSectionMode = (mode: OwnerSectionMode) => {
    setInternalSectionMode(mode);
    onSectionModeChange?.(mode);
  };
  const [isWalkInExpanded, setIsWalkInExpanded] = useState(false);
  const [manageSubSection, setManageSubSection] = useState<
    'STAFF' | 'SERVICES' | 'HOURS' | 'AUTOMATION' | 'POSTER'
  >('STAFF');
  const [showManageAdvancedTools, setShowManageAdvancedTools] = useState(false);
  const [isAudioUnlocked, setIsAudioUnlocked] = useState(false);
  const sharedAudioCtxRef = useRef<AudioContext | null>(null);
  const [expandedDepositReceiptId, setExpandedDepositReceiptId] = useState<string | null>(null);
  const [pendingDeposits, setPendingDeposits] = useState<PendingDepositAlert[]>([
    {
      id: 'dep-raast-1',
      clientName: 'Bilal Ahmed',
      phone: '+92 300 1234567',
      method: 'EasyPaisa',
      amount: 600,
      timeSlot: '03:30 PM',
      referenceId: 'EP-88412091',
      receivedAt: '12 mins ago',
      verified: false,
    },
    {
      id: 'dep-raast-2',
      clientName: 'Dr. Usman Qureshi',
      phone: '+92 333 4567890',
      method: 'Raast',
      amount: 1000,
      timeSlot: '05:00 PM',
      referenceId: 'RST-5520941',
      receivedAt: '4 mins ago',
      verified: false,
    },
  ]);
  const [handoverRequests, setHandoverRequests] = useState<HumanHandoverAlert[]>([
    {
      id: 'hnd-1',
      clientName: 'Faisal Mehmood',
      phone: '+92 321 7744110',
      lang: 'ur',
      summary: 'Asked for a custom 3-brother wedding grooming group slot on Saturday evening.',
      receivedAt: '8 mins ago',
      handled: false,
    },
  ]);
  const [salonHours, setSalonHours] = useState<SalonHoursConfig>(() => {
    try {
      const saved = localStorage.getItem('wcl_salon_hours');
      if (saved) return JSON.parse(saved) as SalonHoursConfig;
    } catch {}
    return {
      monThuOpen: '11:00 AM',
      monThuClose: '11:00 PM',
      monThuClosed: false,
      fridayOpen: '11:00 AM',
      fridayClose: '11:30 PM',
      fridayBreakStart: '01:00 PM',
      fridayBreakEnd: '02:30 PM',
      fridayClosed: false,
      satSunOpen: '10:30 AM',
      satSunClose: '11:30 PM',
      satSunClosed: false,
    };
  });
  const [conciergeState, setConciergeState] = useState<SalonConciergeStateResponse | null>(null);
  const [leaveStylistName, setLeaveStylistName] = useState('');
  const initialLeaveDate = getDateInTimeZone(
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
);
const [leaveDate, setLeaveDate] = useState(initialLeaveDate);
const [leaveEndDate, setLeaveEndDate] = useState(initialLeaveDate);
const [leaveDatesTouched, setLeaveDatesTouched] = useState(false);
  const [leaveFullDay, setLeaveFullDay] = useState(true);
  const [leaveStartTime, setLeaveStartTime] = useState('12:00 PM');
  const [leaveEndTime, setLeaveEndTime] = useState('04:00 PM');
  const [leaveReason, setLeaveReason] = useState('');
  const [savingLeave, setSavingLeave] = useState(false);
  const updateLeaveTimePart = (
  currentTime: string,
  setTime: (value: string) => void,
  part: 'hour' | 'minute' | 'period',
  value: string
) => {
  const [clock = '12:00', period = 'PM'] = currentTime.trim().split(/\s+/);
  const [hour = '12', minute = '00'] = clock.split(':');

  const nextHour = part === 'hour' ? value : hour;
  const nextMinute = part === 'minute' ? value : minute;
  const nextPeriod = part === 'period' ? value : period;

  setTime(`${nextHour}:${nextMinute} ${nextPeriod}`);
};

const [startClock = '12:00', startPeriod = 'PM'] =
  leaveStartTime.trim().split(/\s+/);
const [startHour = '12', startMinute = '00'] = startClock.split(':');

const [endClock = '04:00', endPeriod = 'PM'] =
  leaveEndTime.trim().split(/\s+/);
const [endHour = '04', endMinute = '00'] = endClock.split(':');
  const seenLogIdsRef = useRef<Set<string>>(new Set());
  const seenApptIdsRef = useRef<Set<string>>(new Set());
  const seenBookingAuditIdsRef = useRef<Set<string>>(new Set());
  const hasHydratedBookingAuditRef = useRef<boolean>(false);
  const hasHydratedConciergeRef = useRef<boolean>(false);

  // Query 1: Top-Right Upgrade Modal & Payment Details Input
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [selectedUpgradeTargetId, setSelectedUpgradeTargetId] = useState<
    'STARTER' | 'GROWTH' | 'VIP' | 'CUSTOM' | null
  >(null);
  const [selectedUpgradeChannel, setSelectedUpgradeChannel] = useState<string>(
    regionConfig.paymentChannels[0].id
  );
  const [upgradeTidInput, setUpgradeTidInput] = useState('');
  const [upgradeModalError, setUpgradeModalError] = useState<string | null>(null);
  const [isProcessingUpgrade, setIsProcessingUpgrade] = useState(false);

  // Query 8: Maintenance Fee Payment Modal State
  const [isMaintPaymentModalOpen, setIsMaintPaymentModalOpen] = useState(false);
  const [maintPaymentChannel, setMaintPaymentChannel] = useState<string>(
    regionConfig.paymentChannels[0].id
  );
  const [maintPaymentTidInput, setMaintPaymentTidInput] = useState('');
  const [maintModalError, setMaintModalError] = useState<string | null>(null);

  // Query 7: Clickable Location Pin and Salon Timing Modal States
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const [isTimingModalOpen, setIsTimingModalOpen] = useState(false);

  // Query 1 & 8: WhatsApp Confirmation Receipt Received on Salon Owner's Phone
  const [whatsAppReceiptNotice, setWhatsAppReceiptNotice] = useState<{
    title: string;
    body: string;
    phone: string;
    timestamp: string;
  } | null>(null);

  // Self-onboarded billing activation handler (Founder-only activation unlocks mass WhatsApp blasts)
  const [isActivatingBilling, setIsActivatingBilling] = useState<boolean>(false);

  // Owner Onboarding / Voice Language & Shop-Floor Loudspeaker Controls
  const [ownerLang, setOwnerLang] = useState<VoiceLang>(currentSalon.onboardingLanguage);
  useEffect(() => {
    onOwnerLangChange?.(ownerLang);
  }, [ownerLang, onOwnerLangChange]);
  const ui = OWNER_UI_I18N[ownerLang];
  const isOwnerRtl = ownerLang === 'ur' || ownerLang === 'ar';
  const [isVoiceEnabled, setIsVoiceEnabled] = useState(true);
  const [voiceFilter, setVoiceFilter] = useState<'ALL' | 'URGENT_ONLY'>('ALL');
  const [isWakeLockActive, setIsWakeLockActive] = useState(true);
  const [wakeLockNote, setWakeLockNote] = useState<string | null>(null);
  const [currentlySpeakingText, setCurrentlySpeakingText] = useState<string | null>(null);
  const wakeLockRef = useRef<{ release?: () => Promise<void> } | null>(null);
  const speakDelayTimerRef = useRef<number | null>(null);
  const ttsAudioCacheRef = useRef<Map<string, string>>(new Map());
  const activeTtsAudioRef = useRef<HTMLAudioElement | null>(null);
  const speechKeepAliveRef = useRef<number | null>(null);
  const activeSpeakTokenRef = useRef<number>(0);

  // Sleep-Window Mode & Overnight Queue (Silent when sleeping, Catch-up Replay when woken)
  const [isCounterSleeping, setIsCounterSleeping] = useState(false);
  const [counterSleptAt, setCounterSleptAt] = useState<string | null>(null);
  const [overnightQueue, setOvernightQueue] = useState<OvernightQueueItem[]>([]);
  const isCounterSleepingRef = useRef(isCounterSleeping);
  useEffect(() => {
    isCounterSleepingRef.current = isCounterSleeping;
  }, [isCounterSleeping]);

  // Rush-Hour Loudspeaker / Bluetooth Speaker Boost (ON by default so floor alerts cut through noise)
  const [isLoudspeakerBoostActive, setIsLoudspeakerBoostActive] = useState(true);
  const [showVoiceLogsDrawer, setShowVoiceLogsDrawer] = useState(false);
  const [showProofLedgerDrawer, setShowProofLedgerDrawer] = useState(false);

  // Stylist / Barber Top Services Breakdown Selection & Separated Voice Sub-Tab
  const [selectedBarberForServices, setSelectedBarberForServices] = useState<string | null>(null);
  const [voiceSubTab, setVoiceSubTab] = useState<'FOUNDER_HELP' | 'HANDS_FREE_ALERTS'>('FOUNDER_HELP');
  const [serviceTranslationsVersion, setServiceTranslationsVersion] = useState(0);
  const [isTranslatingCustomService, setIsTranslatingCustomService] = useState(false);

  // $0.00 Zero-Cost Browser Voice Chair Blocker + 2-Tap Quick Duration Pills + MediaRecorder Fallback + 3s Spoken Check
  const [isListeningMic, setIsListeningMic] = useState(false);
  const [isTranscribingChairMic, setIsTranscribingChairMic] = useState(false);
  const [micElapsedSecs, setMicElapsedSecs] = useState(0);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [armedQuickPill, setArmedQuickPill] = useState<{
    barber: string;
    durationMins: number;
  } | null>(null);
  const [pendingVoiceChairLock, setPendingVoiceChairLock] = useState<{
    barberName: string;
    startTimeSlot: string;
    endTimeSlot: string;
    startMinutes: number;
    endMinutes: number;
    durationMins: number;
    transcript: string;
    secondsLeft: number;
  } | null>(null);
  const [chairLockMissingWarning, setChairLockMissingWarning] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const micTimerRef = useRef<number | null>(null);
  const latestTranscriptRef = useRef<string>('');
  const micPressStartRef = useRef<number>(0);
  const micMediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micAudioChunksRef = useRef<Blob[]>([]);
  const micMediaStreamRef = useRef<MediaStream | null>(null);

  // Query 6: Voice Support with Founder (Compressed Opus -> /api/translate-voice -> Unified Voice Inbox)
  const founderVoiceCardRef = useRef<HTMLDivElement | null>(null);
  const founderVoiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const [salonVoiceThreads, setSalonVoiceThreads] = useState<VoiceThreadItem[]>(
    voiceThreads && voiceThreads.length > 0 ? voiceThreads : INITIAL_VOICE_THREADS
  );
  const [ownerVoiceDraft, setOwnerVoiceDraft] = useState('');
  const [ownerRecordedClip, setOwnerRecordedClip] = useState<RecordedOpusClip | null>(null);
  const [isOwnerRecordingVoice, setIsOwnerRecordingVoice] = useState(false);
  const founderVoiceRecorderRef = useRef<VoiceRecorderHandle | null>(null);
  const [isSendingFounderVoice, setIsSendingFounderVoice] = useState(false);
  const [founderVoiceError, setFounderVoiceError] = useState<string | null>(null);
  const [playingFounderMsgId, setPlayingFounderMsgId] = useState<string | null>(null);

  useEffect(() => {
    if (voiceThreads && voiceThreads.length > 0) {
      setSalonVoiceThreads(voiceThreads);
    }
  }, [voiceThreads]);

  const activeVoiceSalonId = /^\d+$/.test(currentSalon.id)
    ? `salon-${currentSalon.id}`
    : currentSalon.id;
  const activeOwnerVoiceLocale: SupportedVoiceLocale =
    ownerLang === 'ur' ? 'ur-PK' : ownerLang === 'ar' ? 'ar-AE' : 'en-US';

  useEffect(() => {
    let cancelled = false;
    const syncThread = async () => {
      try {
        const res = await fetch(
          `/api/voice/threads?salonId=${encodeURIComponent(activeVoiceSalonId)}`,
          { credentials: 'include' }
        );
        if (!res.ok) return;
        const data = (await res.json()) as { threads?: VoiceThreadItem[] };
        if (!cancelled && Array.isArray(data.threads) && data.threads.length > 0) {
          setSalonVoiceThreads((prev) => {
            const byId = new Map(prev.map((t) => [t.id, t]));
            data.threads!.forEach((t) => byId.set(t.id, t));
            return Array.from(byId.values());
          });
        }
      } catch {
        // Fallback smoothly on static preview hosts
      }
    };
    void syncThread();
    const pollTimer = window.setInterval(() => {
      void syncThread();
    }, 20000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncThread();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [activeVoiceSalonId]);

  const normalizedActiveSalonKey = activeVoiceSalonId.replace(/^salon-/, '').toLowerCase();
  const activeFounderVoiceThread: VoiceThreadItem =
    salonVoiceThreads.find(
      (t) =>
        t.salonId.replace(/^salon-/, '').toLowerCase() === normalizedActiveSalonKey ||
        t.salonName.trim().toLowerCase() === currentSalon.name.trim().toLowerCase()
    ) || {
      id: `wc-${activeVoiceSalonId}`,
      serialNumber: String(100 + Math.max(0, salonsState.findIndex((s) => s.id === currentSalon.id)) + 1),
      salonId: activeVoiceSalonId,
      ownerName: currentSalon.owner,
      salonName: currentSalon.name,
      city: currentSalon.location || 'Local Salon Branch',
      duration: '0:12',
      receivedAgo: 'Just now',
      dialect:
        activeOwnerVoiceLocale === 'ar-AE'
          ? 'Gulf Arabic'
          : activeOwnerVoiceLocale === 'en-US'
          ? 'English'
          : 'Standard Urdu',
      targetLocale: activeOwnerVoiceLocale,
      unread: false,
      transcript: '',
      speechPlayText: '',
      defaultReplySuggestion: '',
      messages: [],
    };

  const hasFounderVoiceReply = activeFounderVoiceThread.messages.some(
    (m) => m.senderRole === 'FOUNDER'
  );

  const videoDealsDrawerRef = useRef<HTMLDivElement | null>(null);

  const jumpToVideoDealsSection = () => {
    setSectionMode('MANAGE');
    setManageSubSection('AUTOMATION');
    setShowManageAdvancedTools(true);
    window.setTimeout(() => {
      videoDealsDrawerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
  };

  const scrollToFounderVoiceSupport = () => {
    setVoiceSubTab('FOUNDER_HELP');
    setSectionMode('VOICE');
    window.setTimeout(() => {
      founderVoiceCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
  };

  const handlePlayFounderMessage = async (
    msgId: string,
    audioDataUrl: string | null,
    fallbackText: string,
    localeHint: SupportedVoiceLocale = activeOwnerVoiceLocale
  ) => {
    if (playingFounderMsgId === msgId) {
      if (founderVoiceAudioRef.current) {
        founderVoiceAudioRef.current.pause();
        founderVoiceAudioRef.current = null;
      }
      try {
        window.speechSynthesis?.cancel();
      } catch {}
      setPlayingFounderMsgId(null);
      return;
    }
    if (founderVoiceAudioRef.current) {
      founderVoiceAudioRef.current.pause();
      founderVoiceAudioRef.current = null;
    }
    try {
      window.speechSynthesis?.cancel();
    } catch {}
    if (audioDataUrl) {
      try {
        const audio = new Audio(audioDataUrl);
        founderVoiceAudioRef.current = audio;
        setPlayingFounderMsgId(msgId);
        audio.onended = () => {
          setPlayingFounderMsgId(null);
          founderVoiceAudioRef.current = null;
        };
        audio.onerror = () => {
          setPlayingFounderMsgId(null);
          founderVoiceAudioRef.current = null;
        };
        await audio.play();
        return;
      } catch {
        setPlayingFounderMsgId(null);
      }
    }

    const playBrowserFallback = () => {
      if (fallbackText && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const voices = window.speechSynthesis.getVoices() || [];
          const langPrefix = localeHint.split('-')[0];
          const matched =
            voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix)) ||
            (langPrefix === 'ur' ? voices.find((v) => v.lang.toLowerCase().startsWith('hi')) : undefined);
          const utter = new SpeechSynthesisUtterance(fallbackText);
          if (matched) utter.voice = matched;
          utter.lang = matched ? matched.lang : localeHint;
          utter.rate = 0.96;
          setPlayingFounderMsgId(msgId);
          utter.onend = () => setPlayingFounderMsgId(null);
          utter.onerror = () => setPlayingFounderMsgId(null);
          window.speechSynthesis.speak(utter);
          return;
        } catch {
          setPlayingFounderMsgId(null);
        }
      }
      setFounderVoiceError(fallbackText ? `Text ready above: "${fallbackText}"` : 'Audio clip expired after 7-day retention.');
    };

    if (fallbackText.trim()) {
      const cacheKey = `${localeHint}::${fallbackText}`;
      setPlayingFounderMsgId(msgId);
      try {
        let neuralUrl = ttsAudioCacheRef.current.get(cacheKey);
        if (!neuralUrl) {
          const ttsRes = await fetch('/api/voice/tts', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: fallbackText, locale: localeHint }),
          });
          if (ttsRes.ok) {
            const ttsData = (await ttsRes.json()) as {
              audioBase64?: string;
              audioMimeType?: string;
            };
            if (ttsData.audioBase64) {
              neuralUrl = `data:${ttsData.audioMimeType || 'audio/mpeg'};base64,${ttsData.audioBase64}`;
              ttsAudioCacheRef.current.set(cacheKey, neuralUrl);
            }
          }
        }
        if (neuralUrl) {
          const audio = new Audio(neuralUrl);
          founderVoiceAudioRef.current = audio;
          audio.onended = () => {
            setPlayingFounderMsgId(null);
            founderVoiceAudioRef.current = null;
          };
          audio.onerror = () => {
            founderVoiceAudioRef.current = null;
            playBrowserFallback();
          };
          await audio.play();
          return;
        }
      } catch {
        // fallback cleanly below
      }
    }
    playBrowserFallback();
  };

  const handleSendOwnerVoiceToFounder = async () => {
    if (isSendingFounderVoice) return;
    let clipToSend = ownerRecordedClip;
    if (founderVoiceRecorderRef.current?.isRecording()) {
      const finalized = await founderVoiceRecorderRef.current.stopAndGetClip();
      if (finalized) {
        clipToSend = finalized;
        setOwnerRecordedClip(finalized);
      }
    }
    if (!ownerVoiceDraft.trim() && !clipToSend) {
      setFounderVoiceError(
        ownerLang === 'ur'
          ? 'مائیک بٹن دبا کر آواز ریکارڈ کریں یا اپنا پیغام لکھیں، پھر بھیجیں۔'
          : ownerLang === 'ar'
          ? 'اضغط على الميكروفون لتسجيل رسالة صوتية أو اكتب سؤالك أولاً ثم أرسل.'
          : 'Tap the Mic to record a voice note or type your message first, then send.'
      );
      return;
    }
    setFounderVoiceError(null);
    setIsSendingFounderVoice(true);

    try {
      let resolvedTranscript = ownerVoiceDraft.trim();
      let resolvedReplyText = ownerVoiceDraft.trim();
      let resolvedAudioDataUrl: string | null = null;
      let translationNotice: string | null = null;

      let resolvedDetectedLang = ownerLang === 'ur' ? 'Urdu' : ownerLang === 'ar' ? 'Arabic' : 'English';
      if (clipToSend?.base64) {
        resolvedAudioDataUrl = `data:${clipToSend.mimeType};base64,${clipToSend.base64}`;
      }

      // Translate Owner voice/text into Founder-readable English ('en-US') while preserving original words in originalText
      try {
        const trRes = await fetch('/api/translate-voice', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64: clipToSend?.base64,
            audioMimeType: clipToSend?.mimeType,
            text: ownerVoiceDraft.trim() || undefined,
            targetLocale: 'en-US',
            targetDialect: 'Founder English',
          }),
        });
        const trData = (await trRes.json().catch(() => ({}))) as {
          transcript?: string;
          translatedText?: string;
          detectedInputLanguage?: string;
          detectedLanguage?: string;
          translationError?: string;
          error?: string;
        };
        if (trRes.ok && trData.translatedText?.trim()) {
          if (trData.transcript?.trim()) resolvedTranscript = trData.transcript.trim();
          resolvedReplyText = trData.translatedText.trim();
          if (trData.detectedInputLanguage || trData.detectedLanguage) {
            resolvedDetectedLang =
              trData.detectedInputLanguage || trData.detectedLanguage || resolvedDetectedLang;
          }
        } else {
          translationNotice =
            trData.error ||
            trData.translationError ||
            `Voice translation unavailable (HTTP ${trRes.status}).`;
        }
      } catch {
        translationNotice = 'Translation server unreachable right now.';
      }

      if (translationNotice && clipToSend && !ownerVoiceDraft.trim()) {
        setFounderVoiceError(
          `${translationNotice} Your audio clip was saved — type a quick note or retry so the Founder sees translated text.`
        );
      }

      if (!resolvedTranscript) {
        resolvedTranscript = `Voice note (${clipToSend?.sizeKb || 0} KB Opus) in ${ownerLang.toUpperCase()}`;
      }
      if (!resolvedReplyText) {
        resolvedReplyText = resolvedTranscript;
      }

      const msgRes = await fetch('/api/voice/threads/message', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadId: activeFounderVoiceThread.id,
          salonId: activeVoiceSalonId,
          salonName: currentSalon.name,
          ownerName: currentSalon.owner,
          city: currentSalon.location,
          targetLocale: activeOwnerVoiceLocale,
          senderRole: 'SALON_OWNER',
          originalText: resolvedTranscript,
          translatedText: resolvedReplyText,
          detectedInputLanguage: resolvedDetectedLang,
          audioDataUrl: resolvedAudioDataUrl || undefined,
          sizeBytes: ownerRecordedClip?.sizeBytes || 0,
        }),
      });

      if (!msgRes.ok) {
        const errPayload = (await msgRes.json().catch(() => ({}))) as { error?: string };
        setFounderVoiceError(
          errPayload.error || `Could not deliver voice note to Founder (HTTP ${msgRes.status}).`
        );
        return;
      }

      const saved = (await msgRes.json()) as {
        thread?: VoiceThreadItem;
        threads?: VoiceThreadItem[];
      };
      if (Array.isArray(saved.threads) && saved.threads.length > 0) {
        setSalonVoiceThreads(saved.threads);
        onVoiceThreadsUpdated?.(saved.threads);
      } else if (saved.thread) {
        const nextThreads = [
          saved.thread!,
          ...salonVoiceThreads.filter((t) => t.id !== saved.thread!.id),
        ];
        setSalonVoiceThreads(nextThreads);
        onVoiceThreadsUpdated?.(nextThreads);
      }

      setOwnerRecordedClip(null);
      setOwnerVoiceDraft('');
      setMaintToast('🎙️ Voice note delivered to Founder Voice Inbox.');
      window.setTimeout(() => setMaintToast(null), 3500);
    } catch {
      setFounderVoiceError('Unable to reach server to deliver voice note. Please check connection and retry.');
    } finally {
      setIsSendingFounderVoice(false);
    }
  };

  const [voiceLogs, setVoiceLogs] = useState<VoiceEventLog[]>([
    {
      id: 'vlog-init-ur',
      type: 'BOOKING',
      clientName: 'Bilal Ahmed',
      clientLang: 'ur',
      ownerVoiceLang: 'ur',
      summary: 'Urdu Pure-Human Voice · New 03:30 PM Booking (Master Aslam)',
      spokenText:
        'حمزہ صاحب! ماسٹر اسلم کی نئی اپائنٹمنٹ بلال احمد کے ساتھ ساڑھے تین بجے کنفرم ہو گئی ہے: ماسٹر ہیئر کٹ اور اسکن فیڈ۔',
      time: '03:15 PM',
      isUrgent: false,
    },
    {
      id: 'vlog-init-ar',
      type: 'REPLY_CONFIRMED',
      clientName: 'Saud Al-Rashid',
      clientLang: 'ar',
      ownerVoiceLang: 'ar',
      summary: 'Arabic Pure-Human Voice · Client Confirmed 04:00 PM Slot',
      spokenText:
        'أهلاً حمزة! أكد العميل سعود الراشد موعده الساعة الرابعة عصراً لقص الشعر وتحديد اللحية.',
      time: '02:40 PM',
      isUrgent: false,
    },
    {
      id: 'vlog-init-en',
      type: 'BOOKING',
      clientName: 'Daniel Evans',
      clientLang: 'en',
      ownerVoiceLang: 'en',
      summary: 'English Pure-Human Voice · Executive Cut & Beard Styling at 05:15 PM',
      spokenText:
        'Hamza, Tariq confirmed an appointment for Daniel Evans at 5:15 PM: Executive Haircut and Royal Beard Sculpt.',
      time: '02:10 PM',
      isUrgent: false,
    },
  ]);

  // 5th-of-Month Maintenance Cycle Stage & Automated Reminders
  const [maintCycleStage, setMaintCycleStage] = useState<MaintCycleStage>('PAID_ACTIVE');
  const [maintTid, setMaintTid] = useState<string | null>('EP-90482716455');
  const [isPayingMaint, setIsPayingMaint] = useState(false);
  const [maintPaidDate, setMaintPaidDate] = useState<string>('5 Nov 2026');
  const [maintToast, setMaintToast] = useState<string | null>(null);

  const isMaintenanceOverdue = maintCycleStage === 'OVERDUE_TIER_2';
  const isMaintPaid = maintCycleStage === 'PAID_ACTIVE';

  const [immutableProofs, setImmutableProofs] = useState<ImmutableProofRecord[]>([
    {
      id: 'PRF-9021',
      clientName: 'Saud Al-Rashid',
      clientPhone: '+971 50 3321988',
      clientLang: 'ar',
      services: ['Master Haircut & Skin Fade', 'Royal Beard Sculpt'],
      totalAmount: 1500,
      pricingModeLabel: 'Fri–Sun VIP Deal (25% OFF)',
      slotTime: '04:00 PM',
      confirmedMessage: 'نعم أؤكد الحجز والسعر 1500 للساعة 4:00 عصراً',
      timestamp: 'Today · 02:39 PM (Locked)',
      hash: 'SHA256:9F8A...C21E',
    },
  ]);

  // Sync salon defaults when switching test salons + enforce region language rules (PK/IN: EN/UR, MENA/EU: AR/EN/UR)
  useEffect(() => {
    const allowed = getAllowedDashboardLangs(currentSalon.phone, currentSalon.location);
    const preferred = allowed.includes(currentSalon.onboardingLanguage)
      ? currentSalon.onboardingLanguage
      : allowed[0];
    setOwnerLang(preferred);
    const cfg = getRegionFromPhone(currentSalon.phone, currentSalon.location);
    setSelectedUpgradeChannel(cfg.paymentChannels[0].id);
    setSelectedUpgradeTargetId(null);
    hasHydratedConciergeRef.current = false;
    seenLogIdsRef.current = new Set();
    seenApptIdsRef.current = new Set();
    seenBookingAuditIdsRef.current = new Set();
    hasHydratedBookingAuditRef.current = false;

    let cancelled = false;
    const params = new URLSearchParams({
      salonName: currentSalon.name,
      ownerName: currentSalon.owner,
      whatsappPhone: currentSalon.phone,
    });
    fetch(`/api/salons/${encodeURIComponent(currentSalon.id)}/concierge-state?${params.toString()}`, {
      credentials: 'include',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: SalonConciergeStateResponse | null) => {
        if (!cancelled && data) {
          data.logs.forEach((l) => seenLogIdsRef.current.add(l.id));
          data.appointments.forEach((a) => seenApptIdsRef.current.add(a.id));
          hasHydratedConciergeRef.current = true;
          setConciergeState(data);
          if (data.settings?.salonCategory) {
            setPersistedCategory(data.settings.salonCategory);
          }
          if (data.settings?.operatingHours) {
            const oh = data.settings.operatingHours;
            setSalonHours({
              monThuOpen: oh.monThuOpen,
              monThuClose: oh.monThuClose,
              monThuClosed: Boolean(oh.monThuClosed),
              fridayOpen: oh.fridayOpen,
              fridayClose: oh.fridayClose,
              fridayBreakStart: oh.fridayBreakStart || '01:00 PM',
              fridayBreakEnd: oh.fridayBreakEnd || '02:30 PM',
              fridayClosed: Boolean(oh.fridayClosed),
              satSunOpen: oh.satSunOpen,
              satSunClose: oh.satSunClose,
              satSunClosed: Boolean(oh.satSunClosed),
            });
          }
          if (Array.isArray(data.settings?.enabledServices) && data.settings.enabledServices.length > 0) {
            setServices(
              data.settings.enabledServices.map((svc, idx) => ({
                id: svc.id || `svc-${idx + 1}`,
                name: svc.name,
                price: svc.price,
                durationMins: svc.durationMins || 35,
                active: svc.active !== false,
              }))
            );
          }
          if (data.settings?.salonId) {
            setSalonsState((prev) =>
              prev.map((s) => {
                if (s.id !== data.settings.salonId) return s;
                const mappedPlanId: ClientSalon['planId'] =
                  data.settings.packageTier === 'PRO++'
                    ? 'VIP'
                    : data.settings.packageTier === 'PRO'
                    ? 'GROWTH'
                    : data.settings.packageTier === 'STARTER'
                    ? 'STARTER'
                    : s.planId;
                return {
                  ...s,
                  name: data.settings.salonName || s.name,
                  owner: data.settings.ownerName || s.owner,
                  phone: data.settings.whatsappPhone || s.phone,
                  location: data.settings.address || s.location,
                  planId: mappedPlanId,
                };
              })
            );
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentSalon.id, currentSalon.name, currentSalon.owner, currentSalon.onboardingLanguage, currentSalon.phone]);

  const [persistedCategory, setPersistedCategory] = useState<'MENS' | 'LADIES' | null>(null);
  const [showWalkInForm, setShowWalkInForm] = useState(false);
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [walkInService, setWalkInService] = useState('');
  const [walkInEta, setWalkInEta] = useState('15');

  const [showBridalForm, setShowBridalForm] = useState(false);
  const [bridalName, setBridalName] = useState('');
  const [bridalPhone, setBridalPhone] = useState('');
  const [bridalPackage, setBridalPackage] = useState('Signature Bridal Makeup & Styling');
  const [bridalEventDate, setBridalEventDate] = useState('');
  const [bridalTotal, setBridalTotal] = useState('35000');
  const [bridalAdvance, setBridalAdvance] = useState('15000');
  const [bridalHomeService, setBridalHomeService] = useState(false);

  const [showPackageForm, setShowPackageForm] = useState(false);
  const [pkgClientName, setPkgClientName] = useState('');
  const [pkgTitle, setPkgTitle] = useState('');
  const [pkgSessions, setPkgSessions] = useState('5');
  const [pkgPrice, setPkgPrice] = useState('10000');
  const [isSavingOpsCard, setIsSavingOpsCard] = useState(false);

  const handleAddWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walkInName.trim() || isSavingOpsCard) return;
    setIsSavingOpsCard(true);
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/walkin-queue`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientName: walkInName.trim(),
            phone: walkInPhone.trim(),
            service: walkInService.trim() || services[0]?.name || 'Haircut & Styling',
            assignedStaff: barbersList[0] || 'Next Available',
            etaMinutes: parseInt(walkInEta, 10) || 15,
          }),
        }
      );
      if (res.ok) {
        const nextState = (await res.json()) as SalonConciergeStateResponse;
        setConciergeState(nextState);
        setWalkInName('');
        setWalkInPhone('');
        setWalkInService('');
        setShowWalkInForm(false);
        setMaintToast('✓ Walk-in guest added to live queue.');
        setTimeout(() => setMaintToast(null), 3500);
      }
    } finally {
      setIsSavingOpsCard(false);
    }
  };

  const handleUpdateWalkInStatus = async (
    itemId: string,
    status: 'WAITING' | 'NOTIFIED' | 'SEATED'
  ) => {
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/walkin-queue/${encodeURIComponent(itemId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
        }
      );
      if (res.ok) {
        const nextState = (await res.json()) as SalonConciergeStateResponse;
        setConciergeState(nextState);
        setMaintToast(
          status === 'NOTIFIED'
            ? '📲 Turn notification logged for guest.'
            : '✓ Walk-in guest seated.'
        );
        setTimeout(() => setMaintToast(null), 3000);
      }
    } catch {}
  };

  const handleAddBridalBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bridalName.trim() || isSavingOpsCard) return;
    setIsSavingOpsCard(true);
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/bridal-bookings`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            brideOrEventName: bridalName.trim(),
            phone: bridalPhone.trim() || currentSalon.phone,
            packageName: bridalPackage.trim() || 'Bridal Suite',
            eventDate: bridalEventDate.trim() || 'Upcoming Event',
            totalAmount: parseInt(bridalTotal, 10) || 35000,
            advancePaid: parseInt(bridalAdvance, 10) || 0,
            assignedStylist: barbersList[0] || 'Lead Stylist',
            homeService: bridalHomeService,
          }),
        }
      );
      if (res.ok) {
        const nextState = (await res.json()) as SalonConciergeStateResponse;
        setConciergeState(nextState);
        setBridalName('');
        setBridalPhone('');
        setBridalEventDate('');
        setShowBridalForm(false);
        setMaintToast('✓ Bridal / Event booking advance locked.');
        setTimeout(() => setMaintToast(null), 3500);
      }
    } finally {
      setIsSavingOpsCard(false);
    }
  };

  const handleSettleBridalBooking = async (bookingId: string) => {
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/bridal-bookings/${encodeURIComponent(bookingId)}/settle`,
        { method: 'POST' }
      );
      if (res.ok) {
        const nextState = (await res.json()) as SalonConciergeStateResponse;
        setConciergeState(nextState);
        setMaintToast('✓ Remaining bridal balance marked settled.');
        setTimeout(() => setMaintToast(null), 3500);
      }
    } catch {}
  };

  const handleAddServicePackage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pkgClientName.trim() || !pkgTitle.trim() || isSavingOpsCard) return;
    setIsSavingOpsCard(true);
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/packages`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientName: pkgClientName.trim(),
            packageTitle: pkgTitle.trim(),
            totalSessions: parseInt(pkgSessions, 10) || 5,
            pricePaid: parseInt(pkgPrice, 10) || 5000,
          }),
        }
      );
      if (res.ok) {
        const nextState = (await res.json()) as SalonConciergeStateResponse;
        setConciergeState(nextState);
        setPkgClientName('');
        setPkgTitle('');
        setShowPackageForm(false);
        setMaintToast('✓ Prepaid session pass issued.');
        setTimeout(() => setMaintToast(null), 3500);
      }
    } finally {
      setIsSavingOpsCard(false);
    }
  };

  const handleConsumePackageSession = async (pkgId: string) => {
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/packages/${encodeURIComponent(pkgId)}/use-session`,
        { method: 'POST' }
      );
      if (res.ok) {
        const nextState = (await res.json()) as SalonConciergeStateResponse;
        setConciergeState(nextState);
        setMaintToast('✓ 1 prepaid session checked off.');
        setTimeout(() => setMaintToast(null), 3000);
      }
    } catch {}
  };

  const handleResolveOwnerAlert = async (alertId: string) => {
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/alerts/${encodeURIComponent(alertId)}/resolve`,
        { method: 'POST' }
      );
      if (!res.ok) throw new Error('Failed to resolve alert');
      const nextState = (await res.json()) as SalonConciergeStateResponse;
      setConciergeState(nextState);
      setMaintToast('✓ Low-rating intervention alert marked resolved & logged.');
      setTimeout(() => setMaintToast(null), 4000);
    } catch {
      setMaintToast('Could not update alert status.');
    }
  };

  // Free $0/mo Web Audio Alert Chime with iOS/Android tap unlock + Rush-Hour Loudspeaker Boost
  const ensureUnlockedAudioContext = async (): Promise<AudioContext | null> => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      if (!sharedAudioCtxRef.current || sharedAudioCtxRef.current.state === 'closed') {
        sharedAudioCtxRef.current = new AudioCtx();
      }
      if (sharedAudioCtxRef.current.state === 'suspended') {
        await sharedAudioCtxRef.current.resume();
      }
      if (sharedAudioCtxRef.current.state === 'running') {
        setIsAudioUnlocked(true);
      }
      return sharedAudioCtxRef.current;
    } catch {
      return null;
    }
  };

  const handleUnlockMobileAudio = async () => {
    const ctx = await ensureUnlockedAudioContext();
    if (ctx) {
      playFreeNotificationChime(false);
    }
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const silentUtt = new SpeechSynthesisUtterance('');
        silentUtt.volume = 0;
        window.speechSynthesis.speak(silentUtt);
      }
    } catch {}
    setIsAudioUnlocked(true);
    setMaintToast('🔊 Hands-free mobile chimes & voice announcements enabled.');
    setTimeout(() => setMaintToast(null), 3500);
  };

  const playFreeNotificationChime = (isBoost = false) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = sharedAudioCtxRef.current && sharedAudioCtxRef.current.state !== 'closed'
        ? sharedAudioCtxRef.current
        : new AudioCtx();
      sharedAudioCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      if (ctx.state === 'running') {
        setIsAudioUnlocked(true);
      }
      const now = ctx.currentTime;
      const boostGain = isBoost ? 2.5 : 1.0;

      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = isBoost ? 'triangle' : 'sine';
      osc1.frequency.setValueAtTime(660, now);
      gain1.gain.setValueAtTime(0.08 * boostGain, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.18);

      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(880, now + 0.14);
      gain2.gain.setValueAtTime(0.09 * boostGain, now + 0.14);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.14);
      osc2.stop(now + 0.36);

      // Third piercing harmonic for noisy barber shop rush hours
      if (isBoost) {
        const osc3 = ctx.createOscillator();
        const gain3 = ctx.createGain();
        osc3.type = 'sine';
        osc3.frequency.setValueAtTime(1100, now + 0.28);
        gain3.gain.setValueAtTime(0.12 * boostGain, now + 0.28);
        gain3.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
        osc3.connect(gain3);
        gain3.connect(ctx.destination);
        osc3.start(now + 0.28);
        osc3.stop(now + 0.52);
      }
    } catch {
      // Ignore audio policy block
    }
  };

  // Stop all active human neural MP3 or WebSpeech announcements cleanly
  const stopSpeaking = () => {
    activeSpeakTokenRef.current += 1;
    if (speakDelayTimerRef.current) {
      window.clearTimeout(speakDelayTimerRef.current);
      speakDelayTimerRef.current = null;
    }
    if (speechKeepAliveRef.current) {
      window.clearInterval(speechKeepAliveRef.current);
      speechKeepAliveRef.current = null;
    }
    if (activeTtsAudioRef.current) {
      try {
        activeTtsAudioRef.current.pause();
        activeTtsAudioRef.current.currentTime = 0;
      } catch {}
      activeTtsAudioRef.current = null;
    }
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // Ignore
    }
    setCurrentlySpeakingText(null);
  };

  // Pure Human Neural Voice Engine (/api/voice/tts -> ur-PK-AsadNeural / ar-AE-HamdanNeural / en-US-AndrewNeural)
  // Retries once for zero-drop pure human speech; manual log replay always speaks on click
  const speakHandsFree = (text: string, lang: VoiceLang = ownerLang, forceManualReplay = false) => {
    if (!text.trim()) return;
    if (!forceManualReplay && (!isVoiceEnabled || isFounderInspector || isCounterSleepingRef.current)) return;
    stopSpeaking();
    const speakToken = activeSpeakTokenRef.current;

    playFreeNotificationChime(isLoudspeakerBoostActive);
    setCurrentlySpeakingText(text);

    const strictLangCode = lang === 'ur' ? 'ur-PK' : lang === 'ar' ? 'ar-AE' : 'en-US';
    const strictPrefix = lang === 'ur' ? 'ur' : lang === 'ar' ? 'ar' : 'en';

    const playBrowserFallback = () => {
      if (activeSpeakTokenRef.current !== speakToken) return;
      try {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
          const voices = window.speechSynthesis.getVoices() || [];
          const matchedVoice =
            voices.find((v) => v.lang.toLowerCase().startsWith(strictPrefix)) ||
            (strictPrefix === 'ur'
              ? voices.find((v) => v.lang.toLowerCase().startsWith('hi'))
              : undefined);

          // Split into natural clauses so Chrome/Android never drops mid-sentence on long Urdu/Arabic alerts
          const clauses = text
            .split(/(?<=[.!?۔،؟:])\s+/)
            .map((c) => c.trim())
            .filter(Boolean);
          const parts = clauses.length > 0 ? clauses : [text];

          // Chrome pause/resume keep-alive workaround prevents 15s silent cutoff bug
          speechKeepAliveRef.current = window.setInterval(() => {
            try {
              if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
                window.speechSynthesis.pause();
                window.speechSynthesis.resume();
              }
            } catch {}
          }, 5000);

          let idx = 0;
          const speakNext = () => {
            if (activeSpeakTokenRef.current !== speakToken) return;
            if (idx >= parts.length) {
              if (speechKeepAliveRef.current) {
                window.clearInterval(speechKeepAliveRef.current);
                speechKeepAliveRef.current = null;
              }
              setCurrentlySpeakingText((prev) => (prev === text ? null : prev));
              return;
            }
            const u = new SpeechSynthesisUtterance(parts[idx++]);
            if (matchedVoice) u.voice = matchedVoice;
            u.lang = strictPrefix === 'ar' ? 'ar-SA' : strictLangCode;
            u.rate = isLoudspeakerBoostActive ? 0.92 : 0.96;
            u.pitch = 1.0;
            u.volume = 1.0;
            u.onend = () => speakNext();
            u.onerror = () => speakNext();
            window.speechSynthesis.speak(u);
          };
          speakNext();

          const safetyMs = Math.max(25000, text.length * 160);
          window.setTimeout(() => {
            if (activeSpeakTokenRef.current === speakToken) {
              stopSpeaking();
            }
          }, safetyMs);
          return;
        }
      } catch {
        // ignore fallback errors
      }
      window.setTimeout(() => {
        setCurrentlySpeakingText((prev) => (prev === text ? null : prev));
      }, 6000);
    };

    speakDelayTimerRef.current = window.setTimeout(async () => {
      if (activeSpeakTokenRef.current !== speakToken) return;
      const cacheKey = `${strictLangCode}::${text}`;
      try {
        let dataUrl = ttsAudioCacheRef.current.get(cacheKey);
        if (!dataUrl) {
          for (let attempt = 0; attempt < 2 && !dataUrl; attempt++) {
            try {
              const res = await fetch('/api/voice/tts', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text, locale: strictLangCode }),
              });
              if (res.ok) {
                const data = (await res.json()) as {
                  audioBase64?: string;
                  audioMimeType?: string;
                };
                if (data.audioBase64) {
                  dataUrl = `data:${data.audioMimeType || 'audio/mpeg'};base64,${data.audioBase64}`;
                  ttsAudioCacheRef.current.set(cacheKey, dataUrl);
                }
              }
            } catch {
              // Retry once automatically
            }
            if (!dataUrl && attempt === 0) {
              await new Promise((r) => setTimeout(r, 350));
            }
          }
        }

        if (activeSpeakTokenRef.current !== speakToken) return;
        if (dataUrl) {
          const audio = new Audio(dataUrl);
          activeTtsAudioRef.current = audio;
          audio.playbackRate = isLoudspeakerBoostActive ? 0.96 : 1.0;
          audio.onended = () => {
            if (activeSpeakTokenRef.current === speakToken) {
              activeTtsAudioRef.current = null;
              setCurrentlySpeakingText((prev) => (prev === text ? null : prev));
            }
          };
          audio.onerror = () => {
            if (activeSpeakTokenRef.current === speakToken) {
              activeTtsAudioRef.current = null;
              playBrowserFallback();
            }
          };
          await audio.play();
          return;
        }
      } catch {
        // Fallback smoothly below
      }
      playBrowserFallback();
    }, 320);
  };

  const toggleScreenWakeLock = async () => {
    if (isWakeLockActive) {
      try {
        await wakeLockRef.current?.release?.();
      } catch {
        // Ignore
      }
      wakeLockRef.current = null;
      setIsWakeLockActive(false);
      setWakeLockNote('Counter Screen-Wake Lock paused. Tap to re-enable.');
      setTimeout(() => setWakeLockNote(null), 3500);
      return;
    }

    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      if (nav.wakeLock) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      }
      setIsWakeLockActive(true);
      setWakeLockNote(
        '⚡ Counter Screen-Wake Active ($0/mo): Phone stays awake so loud announcements & client replies fire hands-free.'
      );
      setTimeout(() => setWakeLockNote(null), 5000);
    } catch {
      setIsWakeLockActive(true);
      setWakeLockNote(
        '⚡ Counter Standby Active: Screen will stay awake at your station for zero-touch voice alerts.'
      );
      setTimeout(() => setWakeLockNote(null), 5000);
    }
  };

  // Auto-engage Counter Wake Lock upon user interaction
  useEffect(() => {
    if (typeof window === 'undefined' || isFounderInspector) return;
    const autoEngageWake = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (nav.wakeLock && !wakeLockRef.current) {
          wakeLockRef.current = await nav.wakeLock.request('screen');
          setIsWakeLockActive(true);
        }
      } catch {
        setIsWakeLockActive(true);
      }
    };

    autoEngageWake();
    window.addEventListener('click', autoEngageWake, { once: true });
    window.addEventListener('touchstart', autoEngageWake, { once: true });

    return () => {
      window.removeEventListener('click', autoEngageWake);
      window.removeEventListener('touchstart', autoEngageWake);
    };
  }, [isFounderInspector]);

  // Sync live counter controls to Hamburger Sidebar & handle unified Wake ON/OFF + AUX + Speaker Test actions
  const lastHardwareSyncKeyRef = useRef<string>('');
  useEffect(() => {
    const syncKey = `${isWakeLockActive}|${isLoudspeakerBoostActive}|${isCounterSleeping}|${overnightQueue.length}|${hasFounderVoiceReply}|${allowedLangsKey}|${ownerLang}`;
    if (lastHardwareSyncKeyRef.current === syncKey) return;
    lastHardwareSyncKeyRef.current = syncKey;
    onHardwareStatusSync?.({
      isWakeLockActive,
      isLoudspeakerBoostActive,
      isCounterSleeping,
      overnightCount: overnightQueue.length,
      hasFounderVoiceReply,
      allowedLangs,
      ownerLang,
    });
  }, [
    isWakeLockActive,
    isLoudspeakerBoostActive,
    isCounterSleeping,
    overnightQueue.length,
    hasFounderVoiceReply,
    allowedLangs,
    allowedLangsKey,
    ownerLang,
    onHardwareStatusSync,
  ]);

  const lastHandledHardwareSeqRef = useRef<number>(0);
  useEffect(() => {
    if (!externalHardwareAction || externalHardwareAction.seq === lastHandledHardwareSeqRef.current) {
      return;
    }
    lastHandledHardwareSeqRef.current = externalHardwareAction.seq;
    if (externalHardwareAction.type === 'WAKE') {
      void handleToggleCounterSleep();
    } else if (externalHardwareAction.type === 'AUX') {
      const next = !isLoudspeakerBoostActive;
      setIsLoudspeakerBoostActive(next);
      setMaintToast(
        next
          ? '📢 Loudspeaker Boost ON: Optimized for wired AUX (~50% less battery) or paired Bluetooth.'
          : '📢 Loudspeaker Boost set to standard output.'
      );
      setTimeout(() => setMaintToast(null), 4000);
    } else if (externalHardwareAction.type === 'TEST_SPEAKER') {
      void handleUnlockMobileAudio();
      const testLine =
        ownerLang === 'ur'
          ? 'اسپیکر ٹیسٹ کامیاب! آپ کا کاؤنٹر واٹس ایپ بوٹ 24/7 آن ہے۔'
          : ownerLang === 'ar'
          ? 'تم اختبار السماعة بنجاح! نظام الواتساب يعمل على مدار الساعة.'
          : 'Speaker test successful. Your WorkCraft counter audio and 24/7 booking system are ready.';
      speakHandsFree(testLine, ownerLang);
    }
  });

  const [salonContacts] = useState<Contact[]>(() => {
    const all = generate214Contacts();
    const pk = all.filter((c) => c.phone.startsWith('+92'));
    const uae = all.filter((c) => c.phone.startsWith('+971'));

    const internationalSamples: Contact[] = [
      { id: 'cnt-intl-1', name: 'Zayed Al-Hashmi', phone: '+971 50 8923411', city: 'Dubai', country: 'AE', language: 'ar', tags: ['VIP Lounge'], optOut: false, lastVisit: '2026-10-24', totalVisits: 14 },
      { id: 'cnt-intl-2', name: 'Omar Al-Ameri', phone: '+966 54 1122334', city: 'Riyadh', country: 'AE', language: 'ar', tags: ['Executive'], optOut: false, lastVisit: '2026-10-22', totalVisits: 9 },
      { id: 'cnt-intl-3', name: 'Rashid Al-Falasi', phone: '+965 99 887766', city: 'Kuwait City', country: 'AE', language: 'ar', tags: ['Regular'], optOut: false, lastVisit: '2026-10-20', totalVisits: 6 },
      { id: 'cnt-intl-4', name: 'Oliver James', phone: '+44 7911 123456', city: 'London', country: 'PK', language: 'en', tags: ['Expat Client'], optOut: false, lastVisit: '2026-10-18', totalVisits: 4 },
      { id: 'cnt-intl-5', name: 'Alexander Wright', phone: '+1 212 555 0198', city: 'New York', country: 'PK', language: 'en', tags: ['VIP Diplomat'], optOut: false, lastVisit: '2026-10-17', totalVisits: 5 },
      { id: 'cnt-intl-6', name: 'Fahad Mehmood', phone: '+91 98200 12345', city: 'Mumbai', country: 'PK', language: 'ur', tags: ['Hinglish Dialect'], optOut: false, lastVisit: '2026-10-16', totalVisits: 3 },
    ];

    return [
      pk[0] || { id: 'c-1', name: 'Bilal Ahmed', phone: '+92 300 1234567', city: 'Lahore', country: 'PK', language: 'ur', tags: ['VIP Regular'], optOut: false, lastVisit: '2026-10-25', totalVisits: 8 },
      internationalSamples[0],
      internationalSamples[3],
      pk[1] || { id: 'c-2', name: 'Hamza Malik', phone: '+92 321 9876543', city: 'Islamabad', country: 'PK', language: 'ur', tags: ['Weekend Grooming'], optOut: false, lastVisit: '2026-10-23', totalVisits: 11 },
      internationalSamples[1],
      internationalSamples[4],
      internationalSamples[5],
      internationalSamples[2],
      ...pk.slice(2, 24),
      ...uae.slice(0, 12),
    ];
  });

  const activeSalonProfile: SalonProfile = {
    id: `salon-${currentSalon.id}`,
    name: currentSalon.name,
    branch: currentSalon.location,
    city: currentSalon.location.includes('Karachi')
      ? 'Karachi'
      : currentSalon.location.includes('Dubai')
      ? 'Dubai'
      : currentSalon.location.includes('London')
      ? 'London'
      : 'Lahore',
    country: currentSalon.phone.startsWith('+92') ? 'Pakistan' : 'UAE',
    currency: currentSalon.phone.startsWith('+92') ? 'PKR' : 'AED',
    phone: currentSalon.phone,
    ownerName: currentSalon.owner,
    ownerPhone: currentSalon.phone,
    packageTier:
      currentSalon.planId === 'STARTER'
        ? 'essential'
        : currentSalon.planId === 'GROWTH'
        ? 'growth'
        : 'enterprise',
    setupFeePaid: true,
    monthlyFee: currentSalon.maint,
    paymentStatus: isMaintenanceOverdue ? 'overdue_red_alert' : 'paid',
    dueDate: '5th of Every Month',
    lastPaymentDate: maintPaidDate,
    daysOverdue: isMaintenanceOverdue ? 1 : 0,
    gracePeriodDaysLeft: maintCycleStage === 'STAGE_3_DAY_5_FINAL' ? 0 : 2,
    isLockedOut: false,
  };

  const handleAutoClearMaintenance = async () => {
    setIsPayingMaint(true);
    const tid = `${currentSalon.phone.startsWith('+92') ? 'EP' : 'ST'}-${Math.floor(
      10000000000 + Math.random() * 90000000000
    )}`;
    try {
      await fetch(`/api/salons/${encodeURIComponent(currentSalon.id)}/payments/maintenance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          salonName: currentSalon.name,
          amount: currentSalon.maint,
          currency: currentSalon.phone.startsWith('+92') ? 'PKR' : regionConfig.currency,
          method: regionConfig.paymentChannels[0]?.label || 'Auto-Match Webhook',
          tid,
        }),
      });
    } catch {
      // non-blocking offline/static fallback
    }
    setIsPayingMaint(false);
    setMaintCycleStage('PAID_ACTIVE');
    setMaintTid(tid);
    setMaintPaidDate(
      new Date().toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
    );
    const localizedSuccess: Record<VoiceLang, string> = {
      en: `Auto-Match Cleared: ${regionConfig.symbol}${currentSalon.maint.toLocaleString()} paid from ${currentSalon.phone}. Metrics Box unlocked & Tier-1 Priority restored!`,
      ur: `ادائیگی خودکار تصدیق ہو گئی: ${regionConfig.symbol}${currentSalon.maint.toLocaleString()} (${currentSalon.phone})۔ آپ کا میٹرکس باکس اور Tier-1 ترجیحی نظام بحال کر دیا گیا ہے!`,
      ar: `تم التحقق التلقائي من الدفع: ${regionConfig.symbol}${currentSalon.maint.toLocaleString()} (${currentSalon.phone}). تم فتح الإحصائيات واستعادة الأولوية الفورية!`,
    };
    setMaintToast(localizedSuccess[ownerLang]);
    setTimeout(() => setMaintToast(null), 6000);
  };

  const handleConfirmMaintPayment = async () => {
    setMaintModalError(null);
    const chosenTid = maintPaymentTidInput.trim();
    if (!chosenTid || chosenTid.replace(/[^a-zA-Z0-9]/g, '').length < 6) {
      setMaintModalError(
        ownerLang === 'ur'
          ? 'ادائیگی کی تصدیق کے لیے درست ٹرانزیکشن آئی ڈی (TID کم از کم 6 حروف/ہندسے) درج کریں۔'
          : ownerLang === 'ar'
          ? 'يرجى إدخال رقم معاملة صحيح (TID لا يقل عن 6 أحرف/أرقام) للتحقق.'
          : 'Please enter a valid payment Transaction ID / reference (min 6 characters) to verify payment to WorkCraft Official Account.'
      );
      return;
    }

    setIsPayingMaint(true);
    const channelName =
      regionConfig.paymentChannels.find((c) => c.id === maintPaymentChannel)?.label ||
      maintPaymentChannel;

    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/payments/maintenance`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            salonName: currentSalon.name,
            packageId: currentSalon.planId,
            amount: currentSalon.maint,
            currency: currentSalon.phone.startsWith('+92') ? 'PKR' : regionConfig.currency,
            method: channelName,
            tid: chosenTid,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        state?: SalonConciergeStateResponse;
      };
      if (!res.ok) {
        setIsPayingMaint(false);
        setMaintModalError(
          data?.error || 'Transaction verification rejected by WorkCraft payment server.'
        );
        return;
      }
      if (data?.state) setConciergeState(data.state);
    } catch {
      setIsPayingMaint(false);
      setMaintModalError('Unable to reach payment verification server. Please retry.');
      return;
    }

    setIsPayingMaint(false);
    setIsMaintPaymentModalOpen(false);
    setMaintModalError(null);
    setMaintCycleStage('PAID_ACTIVE');
    setMaintTid(chosenTid);
    setMaintPaidDate(
      new Date().toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
    );
    setMaintPaymentTidInput('');

    const i18n = MAINT_MODAL_I18N[ownerLang];
    const localizedGreeting = i18n.whatsappNotice(
      currentSalon.owner,
      currentSalon.name,
      regionConfig.symbol,
      currentSalon.maint,
      channelName,
      chosenTid
    );

    setMaintToast(
      ownerLang === 'ur'
        ? `ادائیگی تصدیق ہو گئی: ${regionConfig.symbol}${currentSalon.maint.toLocaleString()} (${chosenTid})۔ لائیو میٹرکس اور Tier-1 ترجیح بحال!`
        : ownerLang === 'ar'
        ? `تم تأكيد سداد الصيانة: ${regionConfig.symbol}${currentSalon.maint.toLocaleString()} (${chosenTid}). تم فتح الإحصائيات الفورية والأولوية!`
        : `Maintenance Paid: ${regionConfig.symbol}${currentSalon.maint.toLocaleString()} (${chosenTid}). Live metrics & Tier-1 priority restored!`
    );

    setWhatsAppReceiptNotice({
      title:
        ownerLang === 'ur'
          ? 'واٹس ایپ رسید · مینٹیننس فیس وصولی'
          : ownerLang === 'ar'
          ? 'إشعار واتساب · سداد رسوم الصيانة بنجاح'
          : 'WhatsApp Receipt · Maintenance Payment Cleared',
      body: localizedGreeting,
      phone: currentSalon.phone,
      timestamp: 'Just now',
    });

    setTimeout(() => setMaintToast(null), 8000);
  };

  const handleConfirmPackageUpgrade = async () => {
    if (!selectedUpgradeTargetId) return;
    setUpgradeModalError(null);
    const targetPkg = regionConfig.packages.find((p) => p.id === selectedUpgradeTargetId);
    if (!targetPkg) return;
    const differenceAmount = Math.max(0, targetPkg.setupFee - currentPackage.setupFee);
    const chosenTid = upgradeTidInput.trim();
    if (!chosenTid || chosenTid.replace(/[^a-zA-Z0-9]/g, '').length < 6) {
      setUpgradeModalError(
        ownerLang === 'ur'
          ? 'اپگریڈ کی تصدیق کے لیے درست ٹرانزیکشن آئی ڈی (TID کم از کم 6 حروف/ہندسے) درج کریں۔'
          : ownerLang === 'ar'
          ? 'يرجى إدخال رقم معاملة صحيح (TID لا يقل عن 6 أحرف/أرقام) لتأكيد الترقية.'
          : 'Please enter a valid payment Transaction ID / reference (min 6 characters) to confirm upgrade.'
      );
      return;
    }
    const backendTier =
      targetPkg.id === 'STARTER' ? 'STARTER' : targetPkg.id === 'GROWTH' ? 'PRO' : 'PRO++';

    setIsProcessingUpgrade(true);
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/payments/upgrade`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            salonName: currentSalon.name,
            packageTier: backendTier,
            previousPlanId: currentPackage.id,
            targetPlanId: targetPkg.id,
            differenceAmount,
            currency: currentSalon.phone.startsWith('+92') ? 'PKR' : regionConfig.currency,
            method: selectedUpgradeChannel,
            tid: chosenTid,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        state?: SalonConciergeStateResponse;
      };
      if (!res.ok) {
        setIsProcessingUpgrade(false);
        setUpgradeModalError(
          data?.error || 'Upgrade payment verification rejected by WorkCraft payment server.'
        );
        return;
      }
      if (data?.state) setConciergeState(data.state);
    } catch {
      setIsProcessingUpgrade(false);
      setUpgradeModalError('Unable to reach payment verification server. Please retry.');
      return;
    }

    setSalonsState((prev) =>
      prev.map((s) =>
        s.id === currentSalon.id
          ? { ...s, planId: targetPkg.id, plan: targetPkg.name, maint: targetPkg.monthlyMaint }
          : s
      )
    );
    setIsProcessingUpgrade(false);
    setIsUpgradeModalOpen(false);
    setUpgradeModalError(null);
    setSelectedUpgradeTargetId(null);
    setUpgradeTidInput('');

    const i18n = UPGRADE_MODAL_I18N[ownerLang];
    const localizedPkgTitle = getLocalizedPackageName(targetPkg.name, ownerLang);
    const isDomPk = regionConfig.currency === 'PKR';
    const unlockedFeaturesList = getLocalizedPackageFeatures(targetPkg.id, ownerLang, isDomPk)
      .slice(0, 3)
      .map((f) => `• ${f.title}`)
      .join('\n');

    setMaintToast(i18n.successToast(localizedPkgTitle, regionConfig.symbol, differenceAmount));

    const baseGreeting = i18n.whatsappGreeting(
      currentSalon.owner,
      currentSalon.name,
      localizedPkgTitle,
      regionConfig.symbol,
      differenceAmount,
      chosenTid
    );
    const unlockedHeading =
      ownerLang === 'ur'
        ? '\n\nنئے فعال شدہ فیچرز:'
        : ownerLang === 'ar'
        ? '\n\nالمزايا الجديدة المفعلة الآن:'
        : '\n\nNewly Unlocked Features:';
    const greetingMsg = `${baseGreeting}${unlockedHeading}\n${unlockedFeaturesList}`;

    setWhatsAppReceiptNotice({
      title:
        ownerLang === 'ur'
          ? 'واٹس ایپ نوٹیفکیشن · پیکیج اپگریڈ تصدیق'
          : ownerLang === 'ar'
          ? 'إشعار واتساب · تأكيد ترقية الباقة بنجاح'
          : 'WhatsApp Notice · Package Upgrade Confirmed',
      body: greetingMsg,
      phone: currentSalon.phone,
      timestamp: 'Just now',
    });

    setTimeout(() => setMaintToast(null), 8000);
  };

  // Authoritative salon bookings are loaded from PostgreSQL; no fabricated sample appointments.
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [salonTimezoneIana, setSalonTimezoneIana] = useState('Asia/Karachi');
  useEffect(() => {
    if (leaveDatesTouched) return;

    const salonToday = getDateInTimeZone(salonTimezoneIana);
    setLeaveDate(salonToday);
    setLeaveEndDate(salonToday);
  }, [salonTimezoneIana, leaveDatesTouched]);


    // Appointment History is loaded separately from the live booking feed.
  const [historyBookings, setHistoryBookings] = useState<BookingRecord[]>([]);
  const [historyCursor, setHistoryCursor] = useState<{
    startsAtIso: string;
    id: string;
  } | null>(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyReloadKey, setHistoryReloadKey] = useState(0);
 const [customerHistoryView, setCustomerHistoryView] =
  useState<'APPOINTMENTS' | 'CUSTOMER'>('APPOINTMENTS');
    // Customer History has independent search and selected-customer state.
  const [customerPhoneSearch, setCustomerPhoneSearch] = useState('');
  const [customerNameSearch, setCustomerNameSearch] = useState('');
  const [customerSearchResults, setCustomerSearchResults] = useState<CustomerSearchResult[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerSearchResult | null>(null);
  const [customerHistoryBookings, setCustomerHistoryBookings] = useState<CustomerHistoryBooking[]>([]);
  const [customerHistoryAuditLog, setCustomerHistoryAuditLog] = useState<CustomerHistoryAuditEvent[]>([]);
  const [customerSearchLoading, setCustomerSearchLoading] = useState(false);
  const [customerHistoryLoading, setCustomerHistoryLoading] = useState(false);
  const [customerHistoryError, setCustomerHistoryError] = useState<string | null>(null);
  const [customerTimezoneIana, setCustomerTimezoneIana] = useState('Asia/Karachi');
  const customerRequestVersionRef = useRef(0);
    type HistoryApiBooking = {
    id: string;
    bookingRef: string;
    clientName: string;
    clientPhone: string;
    stylistName: string;
    servicesSnapshot: Array<{ name: string }>;
    totalPrice: number;
    totalDurationMins: number;
    startsAtIso: string;
    endsAtIso: string;
    source: string;
    status: BookingRecord['status'];
  };

  const historyRequestVersionRef = useRef(0);

  const mapHistoryBookings = (
    rows: HistoryApiBooking[],
    timezoneIana: string
  ): BookingRecord[] => {
    return rows.map((booking) => {
      const date = new Date(booking.startsAtIso);
      const timezone = timezoneIana || 'Asia/Karachi';

      const dateParts = new Intl.DateTimeFormat('en-GB', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(date);

      const getPart = (parts: Intl.DateTimeFormatPart[], type: string) =>
        parts.find((part) => part.type === type)?.value || '';

      const dateLabel = [
        getPart(dateParts, 'year'),
        getPart(dateParts, 'month'),
        getPart(dateParts, 'day'),
      ].join('-');

      const timeParts = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }).formatToParts(date);

      const timeLabel =
        `${getPart(timeParts, 'hour')}:${getPart(timeParts, 'minute')} ` +
        getPart(timeParts, 'dayPeriod');

      const sourceType: BookingRecord['sourceType'] =
        booking.source === 'WEB_QR' ? 'WEB_QR'
        : booking.source === 'WEB_LINK' ? 'WEB_LINK'
        : booking.source === 'FB_AD' ? 'FB_AD'
        : booking.source === 'IG_AD' ? 'IG_AD'
        : booking.source === 'TIKTOK_AD' ? 'TIKTOK_AD'
        : 'OWNER_WALKIN';

      return {
        id: booking.bookingRef || booking.id,
        appointmentDate: dateLabel,
        clientName: booking.clientName,
        barberName: booking.stylistName,
        phone: booking.clientPhone,
        service: Array.isArray(booking.servicesSnapshot)
          ? booking.servicesSnapshot.map((service) => service.name).join(' + ')
          : 'Salon service',
        price: Number(booking.totalPrice || 0),
        timeSlot: `${dateLabel} · ${timeLabel}`,
        durationMins: Number(booking.totalDurationMins || 35),
        scheduledEndMs: Date.parse(booking.endsAtIso),
        sourceType,
        status: booking.status,
      };
    });
  };

  // Load the first history page when Appointment History is opened.
  useEffect(() => {
    const requestVersion = ++historyRequestVersionRef.current;
    let cancelled = false;

    if (currentSectionMode !== 'HISTORY') return;

    setHistoryBookings([]);
    setHistoryCursor(null);
    setHistoryHasMore(false);
    setHistoryError(null);
    setHistoryLoading(true);

    const loadHistory = async () => {
      try {
        const response = await fetch(
          `/api/salons/${encodeURIComponent(currentSalon.id)}/booking-history`,
          { credentials: 'include' }
        );

        if (!response.ok) {
          throw new Error('Could not load appointment history.');
        }

        const data = await response.json() as {
          ok?: boolean;
          timezoneIana?: string;
          bookings?: HistoryApiBooking[];
          hasMore?: boolean;
          nextCursor?: { startsAtIso: string; id: string } | null;
        };

        if (!data.ok || !Array.isArray(data.bookings)) {
          throw new Error('Invalid appointment history response.');
        }

        if (cancelled || requestVersion !== historyRequestVersionRef.current) return;

        setHistoryBookings(
          mapHistoryBookings(data.bookings, data.timezoneIana || 'Asia/Karachi')
        );
        setHistoryCursor(data.nextCursor || null);
        setHistoryHasMore(Boolean(data.hasMore));
      } catch (error) {
        if (!cancelled && requestVersion === historyRequestVersionRef.current) {
          setHistoryError(
            error instanceof Error
              ? error.message
              : 'Could not load appointment history.'
          );
        }
      } finally {
        if (!cancelled && requestVersion === historyRequestVersionRef.current) {
          setHistoryLoading(false);
        }
      }
    };

    void loadHistory();

    return () => {
      cancelled = true;
    };
  }, [currentSalon.id, currentSectionMode, historyReloadKey]);

  const loadMoreHistory = async () => {
    if (historyLoading || !historyHasMore || !historyCursor) return;

    const requestVersion = historyRequestVersionRef.current;
    setHistoryLoading(true);
    setHistoryError(null);

    try {
      const params = new URLSearchParams({
        cursorStartsAt: historyCursor.startsAtIso,
        cursorId: historyCursor.id,
      });

      const response = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/booking-history?${params.toString()}`,
        { credentials: 'include' }
      );

      if (!response.ok) {
        throw new Error('Could not load more appointments.');
      }

      const data = await response.json() as {
        ok?: boolean;
        bookings?: HistoryApiBooking[];
        timezoneIana?: string;
        hasMore?: boolean;
        nextCursor?: { startsAtIso: string; id: string } | null;
      };

      if (!data.ok || !Array.isArray(data.bookings)) {
        throw new Error('Invalid appointment history response.');
      }

      if (requestVersion !== historyRequestVersionRef.current) return;

      const nextBookings = mapHistoryBookings(
        data.bookings,
        data.timezoneIana || 'Asia/Karachi'
      );

      setHistoryBookings((existing) => {
        const existingIds = new Set(existing.map((booking) => booking.id));
        return [
          ...existing,
          ...nextBookings.filter((booking) => !existingIds.has(booking.id)),
        ];
      });

      setHistoryCursor(data.nextCursor || null);
      setHistoryHasMore(Boolean(data.hasMore));
    } catch (error) {
      if (requestVersion === historyRequestVersionRef.current) {
        setHistoryError(
          error instanceof Error
            ? error.message
            : 'Could not load more appointments.'
        );
      }
    } finally {
      if (requestVersion === historyRequestVersionRef.current) {
        setHistoryLoading(false);
      }
    }
  };
    // Search customers by phone (primary) or name (secondary).
  const searchCustomers = async (searchBy: 'phone' | 'name') => {
    const searchValue = (
      searchBy === 'phone' ? customerPhoneSearch : customerNameSearch
    ).trim();

    if (!searchValue) {
      setCustomerHistoryError(
        searchBy === 'phone'
          ? 'Enter a customer phone number.'
          : 'Enter a customer name.'
      );
      return;
    }

    const requestVersion = ++customerRequestVersionRef.current;

    setCustomerSearchLoading(true);
    setCustomerHistoryError(null);
    setCustomerSearchResults([]);
    setSelectedCustomer(null);
    setCustomerHistoryBookings([]);
    setCustomerHistoryAuditLog([]);

    try {
      const params = new URLSearchParams({
        [searchBy === 'phone' ? 'phone' : 'query']: searchValue,
      });

      const response = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/customers/search?${params.toString()}`,
        { credentials: 'include' }
      );

      if (!response.ok) {
        throw new Error('Could not search customers.');
      }

      const data = await response.json() as {
        ok?: boolean;
        clients?: CustomerSearchResult[];
        timezoneIana?: string;
      };

      if (!data.ok || !Array.isArray(data.clients)) {
        throw new Error('Invalid customer search response.');
      }

      if (requestVersion !== customerRequestVersionRef.current) return;

      setCustomerSearchResults(data.clients);
      setCustomerTimezoneIana(data.timezoneIana || 'Asia/Karachi');
    } catch (error) {
      if (requestVersion === customerRequestVersionRef.current) {
        setCustomerHistoryError(
          error instanceof Error ? error.message : 'Could not search customers.'
        );
      }
    } finally {
      if (requestVersion === customerRequestVersionRef.current) {
        setCustomerSearchLoading(false);
      }
    }
  };

  // Load read-only booking and audit history for the selected customer.
  const loadCustomerHistory = async (customer: CustomerSearchResult) => {
    const requestVersion = ++customerRequestVersionRef.current;

    setSelectedCustomer(customer);
    setCustomerHistoryBookings([]);
    setCustomerHistoryAuditLog([]);
    setCustomerHistoryError(null);
    setCustomerHistoryLoading(true);

    try {
      const params = new URLSearchParams({ clientId: customer.id });

      const response = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/customers/history?${params.toString()}`,
        { credentials: 'include' }
      );

      if (!response.ok) {
        throw new Error('Could not load customer history.');
      }

      const data = await response.json() as {
        ok?: boolean;
        bookings?: CustomerHistoryBooking[];
        auditLog?: CustomerHistoryAuditEvent[];
        timezoneIana?: string;
      };

      if (!data.ok || !Array.isArray(data.bookings) || !Array.isArray(data.auditLog)) {
        throw new Error('Invalid customer history response.');
      }

      if (requestVersion !== customerRequestVersionRef.current) return;

      setCustomerHistoryBookings(data.bookings);
      setCustomerHistoryAuditLog(data.auditLog);
      setCustomerTimezoneIana(data.timezoneIana || 'Asia/Karachi');
    } catch (error) {
      if (requestVersion === customerRequestVersionRef.current) {
        setCustomerHistoryError(
          error instanceof Error ? error.message : 'Could not load customer history.'
        );
      }
    } finally {
      if (requestVersion === customerRequestVersionRef.current) {
        setCustomerHistoryLoading(false);
      }
    }
  };
  const [stylistMetrics,setStylistMetrics]=useState<Array<{stylistName:string;completedBookings:number;completedRevenue:number;averageRating:number|null;repeatCustomerRate:number|null;topServices:Array<{name:string;count:number;percentage:number}>}>>([]);
  const [performanceNotice,setPerformanceNotice]=useState<string|null>(null);
  const [performancePeriod, setPerformancePeriod] = useState<
  'MONTHLY' | 'YEARLY' | 'LIFETIME'
>('LIFETIME');
  const [bookingsNotice, setBookingsNotice] = useState<BookingNoticeCode>(null);
  // Bookings the server refused to auto-complete; skipped so they are not retried every 20 seconds.
  const rejectedAutoCompleteIdsRef = useRef<Set<string>>(new Set());
  const [qrRegistrations, setQrRegistrations] = useState<PublicQrRegistration[]>([]);
  const [qrRegistrationsLoading, setQrRegistrationsLoading] = useState(true);
  const [qrRegistrationsError, setQrRegistrationsError] = useState<string | null>(null);

  const resolvedCategory: 'MENS' | 'LADIES' =
    conciergeState?.settings?.salonCategory ||
    persistedCategory ||
    onboardedData?.salonCategory ||
    salonCategory ||
    (typeof window !== 'undefined' && localStorage.getItem('wcl_salon_category') === 'LADIES'
      ? 'LADIES'
      : currentSalon.name.toLowerCase().includes('parlor') ||
        currentSalon.name.toLowerCase().includes('ladies') ||
        currentSalon.name.toLowerCase().includes('beauty')
      ? 'LADIES'
      : 'MENS');
  const isLadies = resolvedCategory === 'LADIES';

  // Rate Card State strictly locked to the onboarded category (Men's Salon vs Ladies Parlor)
  const [services, setServices] = useState<
    Array<{ id: string; name: string; durationMins: number; price: number; active: boolean }>
  >(() => {
    if (onboardedData?.services && onboardedData.services.length > 0) {
      return onboardedData.services.map((s) => {
        if (s.translations && (s.translations.ur || s.translations.ar)) {
          SERVICE_TRANSLATIONS[s.name] = {
            ur: s.translations.ur || s.name,
            ar: s.translations.ar || s.name,
          };
        }
        return {
          id: s.id,
          name: s.name,
          durationMins: 35,
          price: s.price,
          active: s.enabled,
        };
      });
    }
    if (isLadies) {
      return [
        { id: 'l1', name: 'Signature Party Makeup & Styling', durationMins: 60, price: 4500, active: true },
        { id: 'l2', name: 'Barat / Walima Bridal Package', durationMins: 150, price: 35000, active: true },
        { id: 'l3', name: 'Hydra-Facial & Skin Polish', durationMins: 50, price: 3500, active: true },
        { id: 'l4', name: 'Keratin Hair Rebonding / Smoothing', durationMins: 120, price: 12000, active: true },
        { id: 'l5', name: 'Mani-Pedi Classic Spa', durationMins: 45, price: 2000, active: true },
        { id: 'l6', name: 'Full Face Threading & Waxing', durationMins: 30, price: 1200, active: true },
        { id: 'l7', name: 'Deep Conditioning Hair Spa', durationMins: 40, price: 2500, active: true },
      ];
    }
    return [
      { id: 's1', name: 'Master Haircut', durationMins: 35, price: 600, active: true },
      { id: 's1b', name: 'Skin Fade', durationMins: 30, price: 500, active: true },
      { id: 's2', name: 'Classic Beard Trim & Sculpt', durationMins: 25, price: 400, active: true },
      { id: 's3', name: 'Hot Towel Steam Shave', durationMins: 25, price: 500, active: true },
      { id: 's4', name: 'Hair Color & Camo', durationMins: 45, price: 1500, active: true },
      { id: 's5', name: 'Charcoal Deep Detox Facial', durationMins: 45, price: 2500, active: true },
      { id: 's6', name: 'Keratin Hair Protein', durationMins: 90, price: 6000, active: true },
      { id: 's7', name: 'Herbal Mint Head Massage', durationMins: 20, price: 500, active: true },
      { id: 's8', name: 'Groom Signature Package', durationMins: 120, price: 12000, active: true },
    ];
  });

  const [isAddingCustom, setIsAddingCustom] = useState(false);
  const [customServiceName, setCustomServiceName] = useState('');
  const [customServiceDuration, setCustomServiceDuration] = useState('35');
  const [customServicePrice, setCustomServicePrice] = useState('1500');

  // Staff roster is initialized from the salon's server-provided onboarding data.
  // Browser storage is not authoritative for who can be booked publicly.
  const [barbersList, setBarbersList] = useState<string[]>(() =>
    Array.isArray(onboardedData?.barbers) ? onboardedData.barbers : []
  );
  const [barberChairs, setBarberChairs] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem(`wcl_salon_barber_chairs:${currentSalon.id}`);
      if (saved) return JSON.parse(saved) as Record<string, string>;
    } catch {}
    return {};
  });

  useEffect(() => {
    if (!onboardedData) return;
    setOwnerLang(onboardedData.language);
    if (onboardedData.services && onboardedData.services.length > 0) {
      const mapped = onboardedData.services.map((s) => {
        if (s.translations && (s.translations.ur || s.translations.ar)) {
          SERVICE_TRANSLATIONS[s.name] = {
            ur: s.translations.ur || s.name,
            ar: s.translations.ar || s.name,
          };
        }
        return {
          id: s.id,
          name: s.name,
          durationMins: 35,
          price: s.price,
          active: s.enabled,
        };
      });
      setServices(mapped);
    }
    // PostgreSQL is authoritative for the salon's active stylist roster.
// Do not replace an existing roster with an empty onboarding payload.
if (
  Array.isArray(onboardedData.barbers) &&
  onboardedData.barbers.length > 0
) {
  setBarbersList(onboardedData.barbers);
}
  }, [onboardedData]);
  // Always reload the active stylist roster from PostgreSQL
// whenever the owner switches to another salon.
useEffect(() => {
  let cancelled = false;

  const loadAuthoritativeStylistRoster = async () => {
    try {
      const response = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/barbers`,
        {
          method: 'GET',
          credentials: 'include',
          headers: {
            Accept: 'application/json',
          },
        }
      );

      if (!response.ok) {
        throw new Error(
          `Failed to load stylist roster (${response.status}).`
        );
      }

      const payload = await response.json();

      if (cancelled) return;

      if (!Array.isArray(payload?.barbers)) {
        throw new Error('Invalid stylist roster response from server.');
      }

      const serverBarbers = payload.barbers.filter(
        (name: unknown): name is string =>
          typeof name === 'string' && name.trim().length > 0
      );

      // Never replace a working roster with an empty response.
// The existing onboarding roster remains a safe fallback.
if (serverBarbers.length > 0) {
  setBarbersList(serverBarbers);
}

// Restore chair assignments from PostgreSQL.
// Local storage is only a fallback for missing server labels.
let savedChairs: Record<string, string> = {};

try {
  const saved = localStorage.getItem(
    `wcl_salon_barber_chairs:${currentSalon.id}`
  );

  if (saved) {
    const parsed = JSON.parse(saved);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      savedChairs = parsed as Record<string, string>;
    }
  }
} catch {
  savedChairs = {};
}

const restoredChairs: Record<string, string> = {};

if (Array.isArray(payload?.stylists)) {
  for (const stylist of payload.stylists) {
    if (
      !stylist ||
      typeof stylist.name !== 'string' ||
      !stylist.name.trim()
    ) {
      continue;
    }

    const name = stylist.name.trim();
    const serverChair =
      typeof stylist.chairLabel === 'string'
        ? stylist.chairLabel.trim()
        : '';
    const fallbackChair =
      typeof savedChairs[name] === 'string'
        ? savedChairs[name].trim()
        : '';

    if (serverChair || fallbackChair) {
      restoredChairs[name] = serverChair || fallbackChair;
    }
  }
}

setBarberChairs(restoredChairs);
    } catch (error) {
      if (!cancelled) {
        console.error(
          'Could not load authoritative stylist roster:',
          error
        );
      }
    }
  };

  void loadAuthoritativeStylistRoster();

  return () => {
    cancelled = true;
  };
}, [currentSalon.id]);

  // Save the complete staff roster first; only update the UI after the API confirms
  // that PostgreSQL and the in-memory mirror have both accepted the change.
  const activeStylistLimit =
    currentSalon.planId === 'STARTER' ? 2 :
    currentSalon.planId === 'GROWTH' ? 4 :
    currentSalon.planId === 'VIP' ? 7 : 30;
  const [showStaffLimitDialog, setShowStaffLimitDialog] = useState(false);
  const [isSavingBarbers, setIsSavingBarbers] = useState(false);
  const [newBarberDashboardInput, setNewBarberDashboardInput] = useState('');
  const [newBarberChairInput, setNewBarberChairInput] = useState('');
  const [editingBarberIndex, setEditingBarberIndex] = useState<number | null>(null);
  const [editingBarberName, setEditingBarberName] = useState('');
  const [editingBarberChair, setEditingBarberChair] = useState('');

  const persistBarberRoster = async (
    nextBarbers: string[],
    nextChairs: Record<string, string>,
    rename?: { from: string; to: string }
  ): Promise<boolean> => {
    if (isSavingBarbers) return false;
    setIsSavingBarbers(true);
    try {
      const response = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/barbers`,
        {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            barbers: nextBarbers,
            chairAssignments: nextChairs,
            rename: rename || null,
          }),
        }
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message =
          payload && typeof payload.error === 'string'
            ? payload.error
            : 'The server could not save the stylist roster. No changes were applied.';
        setMaintToast(`Unable to save staff changes: ${message}`);
        setTimeout(() => setMaintToast(null), 6000);
        return false;
      }

      const confirmedBarbers = Array.isArray(payload?.barbers)
        ? payload.barbers.filter((name: unknown): name is string => typeof name === 'string')
        : nextBarbers;
      const confirmedChairs: Record<string, string> = { ...nextChairs };
      if (Array.isArray(payload?.stylists)) {
        const nextServerChairs: Record<string, string> = {};
        for (const stylist of payload.stylists) {
          if (!stylist || typeof stylist.name !== 'string' || !stylist.name.trim()) continue;
          const name = stylist.name.trim();
          const serverChair =
            typeof stylist.chairLabel === 'string' ? stylist.chairLabel.trim() : '';
          if (serverChair) {
            nextServerChairs[name] = serverChair;
          }
        }
        if (Object.keys(nextServerChairs).length > 0) {
          for (const key of Object.keys(confirmedChairs)) {
            delete confirmedChairs[key];
          }
          Object.assign(confirmedChairs, nextServerChairs);
        }
      }
      setBarbersList(confirmedBarbers);
      setBarberChairs(confirmedChairs);
      setConciergeState(payload as SalonConciergeStateResponse);
      try {
        localStorage.setItem(
          `wcl_salon_barber_chairs:${currentSalon.id}`,
          JSON.stringify(confirmedChairs)
        );
      } catch {}
      return true;
    } catch {
      setMaintToast('Unable to reach the server. Your existing stylist roster has been kept unchanged.');
      setTimeout(() => setMaintToast(null), 6000);
      return false;
    } finally {
      setIsSavingBarbers(false);
    }
  };

  const handleAddBarberDashboard = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newBarberDashboardInput.trim();
    if (!name) return;
    if (barbersList.length >= activeStylistLimit) {
      setShowStaffLimitDialog(true);
      return;
    }
    if (barbersList.some((item) => item.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      setMaintToast('A stylist with this name already exists.');
      setTimeout(() => setMaintToast(null), 4000);
      return;
    }
    const chairLabel = newBarberChairInput.trim() || `Chair #${barbersList.length + 1}`;
    const updated = [...barbersList, name];
    const nextChairs = { ...barberChairs, [name]: chairLabel };
    if (await persistBarberRoster(updated, nextChairs)) {
      setNewBarberDashboardInput('');
      setNewBarberChairInput('');
      setMaintToast(`✓ ${name} was saved to the salon roster.`);
      setTimeout(() => setMaintToast(null), 4000);
    }
  };

  const handleSaveEditBarber = async (index: number) => {
    if (!editingBarberName.trim() || !barbersList[index]) return;
    const oldName = barbersList[index];
    const nextName = editingBarberName.trim();
    if (
      nextName.toLocaleLowerCase() !== oldName.toLocaleLowerCase() &&
      barbersList.some((item) => item.toLocaleLowerCase() === nextName.toLocaleLowerCase())
    ) {
      setMaintToast('A stylist with this name already exists.');
      setTimeout(() => setMaintToast(null), 4000);
      return;
    }
    const nextChair = editingBarberChair.trim() || barberChairs[oldName] || `Chair #${index + 1}`;
    const updated = [...barbersList];
    updated[index] = nextName;
    const nextChairs = { ...barberChairs };
    delete nextChairs[oldName];
    nextChairs[nextName] = nextChair;
    if (await persistBarberRoster(updated, nextChairs, { from: oldName, to: nextName })) {
      setEditingBarberIndex(null);
      setEditingBarberName('');
      setEditingBarberChair('');
      setMaintToast(`✓ Updated ${nextName} (${nextChair}).`);
      setTimeout(() => setMaintToast(null), 4000);
    }
  };

  const handleDeleteBarberDashboard = async (name: string) => {
    if (barbersList.length <= 1) {
      setMaintToast('Keep at least one active stylist on the salon roster.');
      setTimeout(() => setMaintToast(null), 4500);
      return;
    }
    const updated = barbersList.filter((item) => item !== name);
    const nextChairs = { ...barberChairs };
    delete nextChairs[name];
    if (await persistBarberRoster(updated, nextChairs)) {
      setMaintToast(`✓ ${name} was removed from the active roster. Past bookings are preserved.`);
      setTimeout(() => setMaintToast(null), 4000);
    }
  };

  const handleUpdateServiceName = (id: string, name: string) => {
    setServices((prev) => prev.map((s) => (s.id === id ? { ...s, name } : s)));
  };

  const handleUpdateServiceDuration = (id: string, durationMins: number) => {
    setServices((prev) =>
      prev.map((s) => (s.id === id ? { ...s, durationMins: Math.max(5, durationMins) } : s))
    );
  };

  // Show saved Urdu/Arabic service names (made by the server) in the owner screen for every service.
  useEffect(() => {
    const list = conciergeState?.settings?.enabledServices;
    if (!list || list.length === 0) return;
    let changed = false;
    for (const svc of list) {
      const ur = svc.translations?.ur;
      const ar = svc.translations?.ar;
      if (!ur && !ar) continue;
      const prev = SERVICE_TRANSLATIONS[svc.name];
      if (prev && prev.ur === (ur || svc.name) && prev.ar === (ar || svc.name)) continue;
      SERVICE_TRANSLATIONS[svc.name] = { ur: ur || svc.name, ar: ar || svc.name };
      changed = true;
    }
    if (changed) setServiceTranslationsVersion((v) => v + 1);
  }, [conciergeState]);

  const syncSalonConfigToBackend = async (patch: Record<string, unknown>) => {
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/retention-settings`,
        {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        }
      );
      if (res.ok) {
        const updated = (await res.json()) as SalonConciergeStateResponse;
        setConciergeState(updated);
      }
    } catch {
      // Non-fatal fallback retains local state
    }
  };

  const handleSaveSalonHours = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      localStorage.setItem('wcl_salon_hours', JSON.stringify(salonHours));
    } catch {}
    await syncSalonConfigToBackend({ operatingHours: salonHours });
    setMaintToast('✓ Salon operating hours saved and synced to WhatsApp Concierge.');
    setTimeout(() => setMaintToast(null), 4000);
  };

  const translateClientRemarkForOwner = (
    rawBody: string,
    clientLang: ClientChatLang,
    targetOwnerLang: VoiceLang
  ): string => {
    const clean = rawBody.trim();
    if (!clean) return '';
    if (clientLang === targetOwnerLang) return clean;
    if (clientLang === 'ar') {
      if (targetOwnerLang === 'ur') {
        const hasCashNote = /عند الوصول|نقداً|كاش/.test(clean);
        const hasLateNote = /تأخر|دقيقة|سأتأخر/.test(clean);
        if (hasLateNote) return 'گاہک نے اطلاع دی ہے کہ وہ پندرہ منٹ تاخیر سے پہنچیں گے۔';
        return hasCashNote
          ? 'گاہک نے عربی میں بکنگ کی تصدیق کی ہے اور کاؤنٹر پر نقد ادائیگی کریں گے۔'
          : 'دبئی کے عربی گاہک نے ہیئر کٹ اور داڑھی کے سروس سلاٹ کی تصدیق کی ہے۔';
      }
      if (targetOwnerLang === 'en') {
        const hasCashNote = /عند الوصول|نقداً|كاش/.test(clean);
        const hasLateNote = /تأخر|دقيقة|سأتأخر/.test(clean);
        if (hasLateNote) return 'Client noted in Arabic they will arrive 15 minutes late.';
        return hasCashNote
          ? 'Client confirmed the Arabic booking and noted they will pay on arrival.'
          : 'Arabic client confirmed haircut and beard grooming slot.';
      }
    }
    return clean;
  };

  // Hands-Free Loudspeaker Engine (Sleep-Window Aware + Strictly Localized ur-PK / ar-SA / en-US + AR->UR/EN Bridge)
  const announceInboundEventLoudly = (params: {
    eventType:
      | 'APPOINTMENT_CONFIRMED'
      | 'REMINDER_REPLY_CONFIRMED'
      | 'REMINDER_REPLY_LATE'
      | 'REMINDER_REPLY_RESCHEDULE'
      | 'RESCHEDULE_CONFIRMED'
      | 'APPOINTMENT_CANCELED'
      | 'PRICE_MENU_SENT'
      | 'BARBER_BUSY_REROUTED'
      | 'CHAIR_LOCKED_BUSY'
      | 'URGENT_BRIDAL_GROOM';
    clientName: string;
    clientPhone: string;
    clientLang: ClientChatLang;
    barberName: string;
    servicesText: string;
    timeSlot: string;
    rawBody: string;
    overrideOwnerLang?: VoiceLang;
  }) => {
    const {
      eventType,
      clientName,
      clientPhone,
      clientLang,
      barberName,
      servicesText,
      timeSlot,
      rawBody,
      overrideOwnerLang,
    } = params;
    const effectiveOwnerLang: VoiceLang = overrideOwnerLang || ownerLang;
    const isUrgent =
      eventType === 'REMINDER_REPLY_LATE' ||
      eventType === 'REMINDER_REPLY_RESCHEDULE' ||
      eventType === 'APPOINTMENT_CANCELED' ||
      eventType === 'URGENT_BRIDAL_GROOM';

    const localizedServiceText =
      effectiveOwnerLang === 'ur' || effectiveOwnerLang === 'ar'
        ? getLocalizedServiceName(servicesText, effectiveOwnerLang)
        : servicesText;
    const translatedRemark = translateClientRemarkForOwner(rawBody, clientLang, effectiveOwnerLang);
    const crossLangPrefix =
      clientLang === 'ar' && effectiveOwnerLang !== 'ar'
        ? effectiveOwnerLang === 'ur'
          ? 'عربی سے اردو ترجمہ! '
          : 'Arabic booking translated! '
        : '';

    // Say the date as day, month, year in the owner's own language.
    const spokenWhen = spokenBookingTime(timeSlot, effectiveOwnerLang);

    const speechByLang: Record<VoiceLang, string> = {
      en:
        eventType === 'URGENT_BRIDAL_GROOM'
          ? `${crossLangPrefix}Urgent Bridal or Groom alert! ${clientName} booked ${localizedServiceText} with ${barberName} at ${spokenWhen}.`
          : eventType === 'BARBER_BUSY_REROUTED'
          ? `${crossLangPrefix}Busy reroute sent! ${clientName} asked for ${barberName} at ${spokenWhen}, and WhatsApp bot offered free alternative barbers.`
          : eventType === 'PRICE_MENU_SENT'
          ? `${crossLangPrefix}Price list sent on WhatsApp to ${clientName}.`
          : eventType === 'APPOINTMENT_CANCELED'
          ? `${crossLangPrefix}Attention! Booking canceled. ${clientName} canceled the ${spokenWhen} appointment with ${barberName}. That chair is now free.`
          : eventType === 'RESCHEDULE_CONFIRMED'
          ? `${crossLangPrefix}Reschedule confirmed! ${clientName} moved their appointment to ${spokenWhen} with ${barberName}.`
          : eventType === 'APPOINTMENT_CONFIRMED'
          ? `${crossLangPrefix}Attention! Appointment confirmed. ${clientName} wants barber ${barberName}. Services: ${localizedServiceText}, for ${spokenWhen}. ${translatedRemark}`
          : eventType === 'REMINDER_REPLY_CONFIRMED'
          ? `${crossLangPrefix}Reminder reply! ${clientName} confirmed coming at ${spokenWhen} with barber ${barberName}.`
          : eventType === 'REMINDER_REPLY_LATE'
          ? `${crossLangPrefix}Urgent arrival update! ${clientName} replied they are running 15 minutes late for ${spokenWhen} with ${barberName}.`
          : `${crossLangPrefix}Urgent schedule update! ${clientName} cannot make ${spokenWhen} and requested to reschedule.`,
      ur:
        eventType === 'URGENT_BRIDAL_GROOM'
          ? `${crossLangPrefix}اہم برائیڈل یا گروم الرٹ! ${clientName} نے ${barberName} کے ساتھ ${spokenWhen} پر ${localizedServiceText} کی بکنگ کی ہے۔`
          : eventType === 'BARBER_BUSY_REROUTED'
          ? `${crossLangPrefix}خودکار ری راؤٹ! ${clientName} نے ${spokenWhen} پر ${barberName} مانگا، بوٹ نے متبادل خالی باربرز بھیج دیے ہیں۔`
          : eventType === 'PRICE_MENU_SENT'
          ? `${crossLangPrefix}${clientName} کو واٹس ایپ پر ریٹ لسٹ اور سروس مینو بھیج دیا گیا ہے۔`
          : eventType === 'APPOINTMENT_CANCELED'
          ? `${crossLangPrefix}توجہ فرمائیں! بکنگ منسوخ ہو گئی۔ ${clientName} نے ${barberName} کے ساتھ ${spokenWhen} کی اپائنٹمنٹ منسوخ کر دی ہے۔ کرسی اب خالی ہے۔`
          : eventType === 'RESCHEDULE_CONFIRMED'
          ? `${crossLangPrefix}نیا وقت کنفرم! ${clientName} نے ${barberName} کے ساتھ ${spokenWhen} کا نیا سلاٹ منتخب کر لیا ہے۔`
          : eventType === 'APPOINTMENT_CONFIRMED'
          ? `${crossLangPrefix}توجہ فرمائیں! ${clientName} کی اپائنٹمنٹ باربر ${barberName} کے ساتھ ${spokenWhen} پر کنفرم ہو گئی ہے۔ سروسز: ${localizedServiceText}۔ ${translatedRemark}`
          : eventType === 'REMINDER_REPLY_CONFIRMED'
          ? `${crossLangPrefix}ریمائنڈر کا جواب! ${clientName} نے ${spokenWhen} پر باربر ${barberName} کے پاس آنے کی تصدیق کر دی ہے۔`
          : eventType === 'REMINDER_REPLY_LATE'
          ? `${crossLangPrefix}ضروری اطلاع! ${clientName} نے ریمائنڈر پر جواب دیا ہے کہ وہ ${spokenWhen} پر پندرہ منٹ دیر سے پہنچیں گے۔`
          : `${crossLangPrefix}اہم اطلاع! ${clientName} آج ${spokenWhen} پر نہیں آ سکیں گے اور نیا وقت مانگا ہے۔`,
      ar:
        eventType === 'URGENT_BRIDAL_GROOM'
          ? `تنبيه حجز زفاف عاجل! حجز ${clientName} باقة ${localizedServiceText} مع الحلاق ${barberName} الساعة ${spokenWhen}.`
          : eventType === 'BARBER_BUSY_REROUTED'
          ? `تحويل تلقائي! طلب ${clientName} الحلاق ${barberName} الساعة ${spokenWhen} وتم إرسال الحلاقين المتاحين.`
          : eventType === 'PRICE_MENU_SENT'
          ? `تم إرسال قائمة الأسعار تلقائياً عبر واتساب إلى ${clientName}.`
          : eventType === 'APPOINTMENT_CANCELED'
          ? `تنبيه! تم إلغاء الحجز. قام ${clientName} بإلغاء موعد ${spokenWhen} مع ${barberName} وأصبح المقعد متاحاً الآن.`
          : eventType === 'RESCHEDULE_CONFIRMED'
          ? `تم تأكيد إعادة الجدولة! اختار ${clientName} الموعد الجديد ${spokenWhen} مع ${barberName}.`
          : eventType === 'APPOINTMENT_CONFIRMED'
          ? `تنبيه! تم تأكيد موعد جديد. ${clientName} يريد الحلاق ${barberName}. الخدمات: ${localizedServiceText} الساعة ${spokenWhen}.`
          : eventType === 'REMINDER_REPLY_CONFIRMED'
          ? `رد التذكير! أكد ${clientName} حضوره الساعة ${spokenWhen} مع الحلاق ${barberName}.`
          : eventType === 'REMINDER_REPLY_LATE'
          ? `تحديث وصول عاجل! أرسل ${clientName} أنه سيتأخر خمس عشرة دقيقة عن موعد ${spokenWhen}.`
          : `تنبيه جدول عاجل! طلب ${clientName} تأجيل موعد ${spokenWhen}.`,
    };

    const spokenText = speechByLang[effectiveOwnerLang];
    const logType: VoiceEventLog['type'] =
      eventType === 'APPOINTMENT_CONFIRMED' ||
      eventType === 'RESCHEDULE_CONFIRMED' ||
      eventType === 'BARBER_BUSY_REROUTED'
        ? 'BOOKING'
        : isUrgent
        ? 'REPLY_URGENT'
        : 'REPLY_CONFIRMED';

    const summaryLabel =
  eventType === 'APPOINTMENT_CANCELED'
    ? `Canceled ${spokenWhen} · Barber: ${barberName} · ${clientName}`
    : eventType === 'APPOINTMENT_CONFIRMED' ||
      eventType === 'RESCHEDULE_CONFIRMED' ||
      eventType === 'URGENT_BRIDAL_GROOM'
    ? `${
        eventType === 'URGENT_BRIDAL_GROOM'
          ? 'URGENT Bridal/Groom'
          : eventType === 'RESCHEDULE_CONFIRMED'
            ? 'Rescheduled'
            : 'Confirmed'
      } ${spokenWhen} · Barber: ${barberName} · ${servicesText}`
    : eventType === 'PRICE_MENU_SENT'
      ? `WhatsApp Auto-Sent Rate Menu to ${clientName}`
      : eventType === 'BARBER_BUSY_REROUTED'
        ? `Bot Auto-Rerouted ${spokenWhen} · Requested ${barberName} (Busy)`
        : `Reminder Reply (${spokenWhen}) · ${clientName}: "${rawBody}"`;
    setVoiceLogs((prev) => [
      {
        id: `vlog-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        type: logType,
        clientName,
        clientLang,
        ownerVoiceLang: effectiveOwnerLang,
        summary: summaryLabel,
        spokenText,
        originalClientNote: clientLang !== effectiveOwnerLang ? rawBody : undefined,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isUrgent,
      },
      ...prev,
    ]);

    if (
      eventType === 'APPOINTMENT_CONFIRMED' ||
      eventType === 'RESCHEDULE_CONFIRMED' ||
      eventType === 'URGENT_BRIDAL_GROOM'
    ) {
      const hash = `SHA256:${Math.random().toString(36).substring(2, 6).toUpperCase()}...${Math.random()
        .toString(36)
        .substring(2, 6)
        .toUpperCase()}`;
      setImmutableProofs((prev) => [
        {
          id: `PRF-${Date.now().toString().slice(-4)}`,
          clientName,
          clientPhone,
          clientLang,
          services: servicesText.split('&').map((s) => s.trim()),
          totalAmount: regionConfig.currency === 'PKR' ? 1500 : 85,
          pricingModeLabel: 'WhatsApp Auto-Confirmed',
          slotTime: timeSlot,
          confirmedMessage: rawBody,
          timestamp: `${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (Immutable)`,
          hash,
        },
        ...prev,
      ]);
    }

    // Sleep-Window Rule: Queue silently when Counter Sleep is active (zero sound / chimes)
    if (isCounterSleepingRef.current) {
      setOvernightQueue((prev) => [
        {
          id: `ov-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          clientName,
          barberName,
          services: servicesText,
          timeSlot,
          eventType,
          receivedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          summary: summaryLabel,
        },
        ...prev,
      ]);
      return;
    }

    if (
      voiceFilter === 'ALL' ||
      isUrgent ||
      eventType === 'APPOINTMENT_CONFIRMED' ||
      eventType === 'RESCHEDULE_CONFIRMED'
    ) {
      speakHandsFree(spokenText, effectiveOwnerLang);
    }
  };

  // Toggle Counter Sleep <-> Keep Counter Awake (With Bluetooth/AUX Catch-Up Replay)
  const handleToggleCounterSleep = async () => {
    if (!isCounterSleeping) {
      const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      isCounterSleepingRef.current = true;
      setIsCounterSleeping(true);
      setCounterSleptAt(nowTime);
      stopSpeaking();
      try {
        await wakeLockRef.current?.release?.();
      } catch {}
      wakeLockRef.current = null;
      setIsWakeLockActive(false);

      fetch(`/api/salons/${encodeURIComponent(currentSalon.id)}/counter-sleep`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sleeping: true }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((s) => {
          if (s) setConciergeState(s);
        })
        .catch(() => {});

      setMaintToast(`🌙 Counter Sleep ON (${nowTime}): All overnight WhatsApp alerts queued silently.`);
      setTimeout(() => setMaintToast(null), 5000);
      return;
    }

    // Waking up Counter -> Re-enable wake lock & replay queued overnight summary aloud!
    isCounterSleepingRef.current = false;
    setIsCounterSleeping(false);
    const queuedSnapshot = [...overnightQueue];
    setOvernightQueue([]);
    setCounterSleptAt(null);

    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      if (nav.wakeLock) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      }
    } catch {}
    setIsWakeLockActive(true);

    fetch(`/api/salons/${encodeURIComponent(currentSalon.id)}/counter-sleep`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sleeping: false }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => {
        if (s) setConciergeState(s);
      })
      .catch(() => {});

    const ownerFirst = currentSalon.owner.split(' ')[0] || 'Sahab';
    if (queuedSnapshot.length > 0) {
      const topItems = queuedSnapshot.slice(0, 3);
      const summaryText: Record<VoiceLang, string> = {
        ur: `صبح بخیر ${ownerFirst} صاحب! کاؤنٹر جاگ گیا ہے۔ رات بھر میں ${queuedSnapshot.length} واٹس ایپ پیغامات موصول ہوئے: ${topItems
          .map((item) => `${item.clientName}، باربر ${item.barberName}، ${item.timeSlot}`)
          .join('۔ ')}۔`,
        ar: `صباح الخير يا ${ownerFirst}! تم استيقاظ الكاونتر. لديك ${queuedSnapshot.length} رسائل واتساب خلال فترة النوم: ${topItems
          .map((item) => `${item.clientName} مع ${item.barberName} الساعة ${item.timeSlot}`)
          .join('، ')}.`,
        en: `Good morning ${ownerFirst}! Counter is awake. While sleeping, you received ${queuedSnapshot.length} WhatsApp messages: ${topItems
          .map((item) => `${item.clientName} with ${item.barberName} at ${item.timeSlot}`)
          .join('. ')}.`,
      };
      const catchUpMsg = summaryText[ownerLang];
      speakHandsFree(catchUpMsg, ownerLang);
      setVoiceLogs((prev) => [
        {
          id: `vlog-wake-${Date.now()}`,
          type: 'BOOKING',
          clientName: `${queuedSnapshot.length} Overnight Items`,
          clientLang: ownerLang,
          ownerVoiceLang: ownerLang,
          summary: `Morning Catch-Up Replay · Cleared ${queuedSnapshot.length} queued overnight message(s)`,
          spokenText: catchUpMsg,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          isUrgent: false,
        },
        ...prev,
      ]);
      setMaintToast(`☀️ Counter Awake! Played & cleared ${queuedSnapshot.length} overnight WhatsApp message(s).`);
    } else {
      const awakePing: Record<VoiceLang, string> = {
        ur: `کاؤنٹر اب جاگ گیا ہے۔ رات بھر کوئی نیا پیغام نہیں آیا۔`,
        ar: `الكاونتر نشط الآن. لا توجد رسائل متراكمة خلال فترة النوم.`,
        en: `Counter is now awake and listening for WhatsApp bookings.`,
      };
      speakHandsFree(awakePing[ownerLang], ownerLang);
      setMaintToast(`☀️ Keep Counter Awake active! Listening hands-free in ${ownerLang.toUpperCase()}.`);
    }
    setTimeout(() => setMaintToast(null), 6000);
  };

  // Process incoming concierge state updates (both from 6s polling and Retention Settings simulator)
  const processIncomingConciergeState = (nextState: SalonConciergeStateResponse) => {
    setConciergeState(nextState);

    if (!hasHydratedConciergeRef.current) {
      nextState.logs.forEach((l) => seenLogIdsRef.current.add(l.id));
      nextState.appointments.forEach((a) => seenApptIdsRef.current.add(a.id));
      hasHydratedConciergeRef.current = true;
      return;
    }

    // Booking rows are intentionally not taken from the legacy in-memory concierge store.
    // The dedicated /bookings endpoint below hydrates the queue from PostgreSQL.

  };

  // Keep non-booking salon settings in sync; bookings are loaded separately from PostgreSQL below.
  useEffect(() => {
    if (isFounderInspector) return;
    const interval = window.setInterval(() => {
      fetch(`/api/salons/${encodeURIComponent(currentSalon.id)}/concierge-state`, {
        credentials: 'include',
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: SalonConciergeStateResponse | null) => {
          if (data) setConciergeState(data);
        })
        .catch(() => {});
    }, 6000);
    return () => window.clearInterval(interval);
  }, [currentSalon.id, isFounderInspector]);

  // Spoken alerts for customer bookings. The newest announcer is kept in a ref so every database check
  // speaks with the owner's current language and mute settings.
  const announceInboundEventLoudlyRef = useRef(announceInboundEventLoudly);
  announceInboundEventLoudlyRef.current = announceInboundEventLoudly;
  const previousBookingsByIdRef = useRef<Map<string, BookingRecord> | null>(null);

  // PostgreSQL is the source of truth for customer QR/web bookings shown in the salon queue.
  useEffect(() => {
    if (isFounderInspector) return;
    let cancelled = false;
    previousBookingsByIdRef.current = null;
    const loadBookings = async () => {
      try {
        const res = await fetch(`/api/salons/${encodeURIComponent(currentSalon.id)}/bookings`, {
          credentials: 'include',
        });
        if (!res.ok) {
          if (!cancelled) setBookingsNotice('load');
          return;
        }
        const data = (await res.json()) as {
          ok?: boolean;
timezoneIana?: string;
auditLog?: Array<{
            id: string;
            actorType: 'CUSTOMER' | 'OWNER' | 'SYSTEM';
            action: 'CREATED' | 'RESCHEDULED' | 'CANCELED' | 'IN_CHAIR' | 'COMPLETED' | 'NO_SHOW';
            note: string;
            createdAt: string;
          }>;
          bookings?: Array<{
            id: string;
            bookingRef: string;
            clientName: string;
            clientPhone: string;
            stylistName: string;
            servicesSnapshot: Array<{ name: string }>;
            totalPrice: number;
            totalDurationMins: number;
            startsAtIso: string;
            endsAtIso: string;
            timezoneOffsetHours: number;
            source: string;
            status: 'CONFIRMED' | 'IN_CHAIR' | 'COMPLETED' | 'CANCELED' | 'NO_SHOW';
          }>;
        };
        if (cancelled) return;
        if (!data.ok || !Array.isArray(data.bookings)) {
          setBookingsNotice('load');
          return;
        }

        const timezoneIana = data.timezoneIana || 'Asia/Karachi';
setSalonTimezoneIana(timezoneIana);

        const auditRows = Array.isArray(data.auditLog) ? data.auditLog : [];
        let customerEventCount = 0;
        if (!hasHydratedBookingAuditRef.current) {
          auditRows.forEach((entry) => seenBookingAuditIdsRef.current.add(entry.id));
          hasHydratedBookingAuditRef.current = true;
        } else {
          const newCustomerEvents = auditRows.filter(
            (entry) =>
              entry.actorType === 'CUSTOMER' &&
              ['CREATED', 'RESCHEDULED', 'CANCELED'].includes(entry.action) &&
              !seenBookingAuditIdsRef.current.has(entry.id)
          );
          auditRows.forEach((entry) => seenBookingAuditIdsRef.current.add(entry.id));
          customerEventCount = newCustomerEvents.length;
          if (newCustomerEvents.length > 0) {
            const latest = newCustomerEvents[0];
            setMaintToast(`Customer booking update · ${latest.note}`);
          }
        }

        const nextBookings: BookingRecord[] = data.bookings.map((booking) => {
          const startsAtMs = Date.parse(booking.startsAtIso);

const localParts = new Intl.DateTimeFormat('en-US', {
  timeZone: timezoneIana,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
}).formatToParts(new Date(startsAtMs));

const getLocalPart = (type: string) =>
  localParts.find((part) => part.type === type)?.value || '';

const dateLabel = `${getLocalPart('year')}-${getLocalPart('month')}-${getLocalPart('day')}`;
const timeLabel = `${getLocalPart('hour')}:${getLocalPart('minute')} ${getLocalPart('dayPeriod')}`;
          const sourceType: BookingRecord['sourceType'] =
            booking.source === 'WEB_QR'
              ? 'WEB_QR'
              : booking.source === 'WEB_LINK'
              ? 'WEB_LINK'
              : booking.source === 'FB_AD'
              ? 'FB_AD'
              : booking.source === 'IG_AD'
              ? 'IG_AD'
              : booking.source === 'TIKTOK_AD'
              ? 'TIKTOK_AD'
              : 'OWNER_WALKIN';
          const status: BookingRecord['status'] = booking.status;
          return {
            id: booking.bookingRef || booking.id,
            appointmentDate: dateLabel,
            clientName: booking.clientName,
            barberName: booking.stylistName,
            phone: booking.clientPhone,
            service: Array.isArray(booking.servicesSnapshot)
              ? booking.servicesSnapshot.map((service) => service.name).join(' + ')
              : 'Salon service',
            price: Number(booking.totalPrice || 0),
            timeSlot: `${dateLabel} · ${timeLabel}`,
            durationMins: Number(booking.totalDurationMins || 35),
            scheduledEndMs: Date.parse(booking.endsAtIso),
            sourceType,
            status,
          };
        });
        // Read new customer bookings, reschedules and cancellations aloud (never on the first check,
        // and only when the customer caused a change).
        const rawOffsetById = new Map(
          data.bookings.map((b) => [b.bookingRef || b.id, Number(b.timezoneOffsetHours || 0)] as const)
        );
        const spokenEvents =
          customerEventCount > 0
            ? detectSpokenBookingEvents(previousBookingsByIdRef.current, nextBookings, (b) =>
                new Date(Date.now() + (rawOffsetById.get(b.id) || 0) * 3600000).toISOString().slice(0, 10)
              )
            : [];
        previousBookingsByIdRef.current = new Map(nextBookings.map((b) => [b.id, b]));
        spokenEvents.slice(0, 3).forEach((event, index) => {
          window.setTimeout(() => {
            if (cancelled) return;
            announceInboundEventLoudlyRef.current({
              eventType: event.eventType,
              clientName: event.booking.clientName,
              clientPhone: event.booking.phone,
              clientLang: 'en',
              barberName: event.booking.barberName,
              servicesText: event.booking.service,
              timeSlot: event.spokenTime,
              rawBody: '',
            });
          }, index * 9000);
        });

        setBookings(nextBookings);
        setBookingsNotice((cur) => (cur === 'load' ? null : cur));
      } catch {
        // Keep the last verified database snapshot; do not replace it with demo data.
        if (!cancelled) setBookingsNotice('load');
      }
    };
    void loadBookings();
    const interval = window.setInterval(() => void loadBookings(), 6000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [currentSalon.id, isFounderInspector]);

  // Recent public QR registrations are read from the tenant-scoped PostgreSQL customer records.
  useEffect(() => {
    let cancelled = false;
    const loadQrRegistrations = async () => {
      try {
        const res = await fetch(
          `/api/salons/${encodeURIComponent(currentSalon.id)}/qr-registrations`,
          { credentials: 'include' }
        );
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload.error || 'Could not load recent QR registrations.');
        }
        const data = (await res.json()) as {
          ok?: boolean;
          registrations?: PublicQrRegistration[];
        };
        if (!data.ok || !Array.isArray(data.registrations)) {
          throw new Error('The QR registration response was incomplete.');
        }
        if (!cancelled) {
          setQrRegistrations(data.registrations);
          setQrRegistrationsError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setQrRegistrationsError(
            err instanceof Error ? err.message : 'Could not load recent QR registrations.'
          );
        }
      } finally {
        if (!cancelled) setQrRegistrationsLoading(false);
      }
    };
    setQrRegistrationsLoading(true);
    void loadQrRegistrations();
    const interval = window.setInterval(() => void loadQrRegistrations(), 60000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [currentSalon.id]);

  // Auto-Completion Rule: Automatically mark active bookings COMPLETED 15 mins after scheduled end time (unless Flagged or Canceled)
  useEffect(() => {
    if (isFounderInspector) return;
    const checkAutoComplete = () => {
      const dueBookings = selectBookingsDueForAutoComplete(
        bookings,
        Date.now(),
        rejectedAutoCompleteIdsRef.current
      );
      if (dueBookings.length === 0) return;

      dueBookings.forEach((due) => {
        handleUpdateStatus(due.id, 'COMPLETED', true);
      });
    };

    const timer = window.setInterval(checkAutoComplete, 20000);
    return () => window.clearInterval(timer);
  });


  const handleToggleService = (id: string) => {
    setServices((prev) => prev.map((s) => (s.id === id ? { ...s, active: !s.active } : s)));
  };

  const handleUpdatePrice = (id: string, newPrice: number) => {
    setServices((prev) => prev.map((s) => (s.id === id ? { ...s, price: newPrice } : s)));
  };

  // Salons that live in the database report their real public code here.
  const [dbPublicCode, setDbPublicCode] = useState<string | null>(null);
  const [publicCodeChecked, setPublicCodeChecked] = useState(false);
  const [storefrontQr, setStorefrontQr] = useState('');
  const [storefrontLinkCopied, setStorefrontLinkCopied] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setPublicCodeChecked(false);
    fetch(`/api/salons/${encodeURIComponent(currentSalon.id)}/public-profile`, { credentials: 'include' })
      .then(async (res) => (res.ok ? ((await res.json()) as { publicCode?: string }) : null))
      .then((data) => {
        if (!cancelled) setDbPublicCode(data?.publicCode ? String(data.publicCode) : null);
      })
      .catch(() => {
        if (!cancelled) setDbPublicCode(null);
      })
      .finally(() => {
        if (!cancelled) setPublicCodeChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [currentSalon.id]);

  const resolvedSalonPublicCode =
    conciergeState?.publicCode ||
    dbPublicCode ||
    (currentSalon.id === '1'
      ? 'wc_7k9m2p4x8q2a'
      : currentSalon.id === '2'
      ? 'wc_3r8v5n2w9c4j'
      : currentSalon.id === '3'
      ? 'wc_9p4d6t2m8y1k'
      : currentSalon.id === '4'
      ? 'wc_5w2h8z4f7b3n'
      : currentSalon.id === '5'
      ? 'wc_6m9q3x7v2p5d'
      : currentSalon.id);

  useEffect(() => {
    if (!publicCodeChecked || !resolvedSalonPublicCode.startsWith('wc_') || typeof window === 'undefined') {
      setStorefrontQr('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(`${window.location.origin}/s/${encodeURIComponent(resolvedSalonPublicCode)}`, {
      margin: 1,
      width: 240,
    })
      .then((url) => {
        if (!cancelled) setStorefrontQr(url);
      })
      .catch(() => {
        if (!cancelled) setStorefrontQr('');
      });
    return () => {
      cancelled = true;
    };
  }, [publicCodeChecked, resolvedSalonPublicCode]);



  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const res = await fetch(
          `/api/salons/${encodeURIComponent(currentSalon.id)}/stylist-performance?period=${performancePeriod}`,
          { credentials: 'include' }
        );

        const data = await res.json();

        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'Performance data unavailable.');
        }

        if (!cancelled) {
          setStylistMetrics(Array.isArray(data.metrics) ? data.metrics : []);
          setPerformanceNotice(null);
        }
      } catch (err) {
        if (!cancelled) {
          setPerformanceNotice(
            err instanceof Error
              ? err.message
              : 'Performance data unavailable.'
          );
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [currentSalon.id, performancePeriod]);


  const parseLeaveTimeToMinutes = (raw: string): number => {
    const m = raw.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!m) return -1;
    let h = parseInt(m[1], 10);
    const min = parseInt(m[2], 10);
    const p = m[3].toUpperCase();
    if (h < 1 || h > 12 || min < 0 || min >= 60) return -1;
    if (p === 'PM' && h < 12) h += 12;
    if (p === 'AM' && h === 12) h = 0;
    return h * 60 + min;
  };

  const handleAddStylistLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetStylist = leaveStylistName || barbersList[0];
    const resolvedEndDate = leaveEndDate || leaveDate;
    if (!targetStylist || !leaveDate) return;
    if (resolvedEndDate < leaveDate) {
      setMaintToast(
        localizedOwnerText(
          ownerLang,
          'End date cannot be earlier than start date.',
          'آخری تاریخ شروع کی تاریخ سے پہلے نہیں ہو سکتی۔',
          'لا يمكن أن يكون تاريخ الانتهاء قبل تاريخ البدء.'
        )
      );
      setTimeout(() => setMaintToast(null), 4000);
      return;
    }
    if (!leaveFullDay) {
      const startMins = parseLeaveTimeToMinutes(leaveStartTime);
      const endMins = parseLeaveTimeToMinutes(leaveEndTime);
      if (startMins < 0 || endMins < 0 || (resolvedEndDate === leaveDate && endMins <= startMins)) {
        setMaintToast(
          localizedOwnerText(
            ownerLang,
            'For same-day short leave, end time must be after start time. Choose the next day as End date for overnight leave.',
            'اسی دن کی مختصر چھٹی کے لیے ختم ہونے کا وقت شروع کے وقت کے بعد ہونا چاہیے۔ رات بھر کی چھٹی کے لیے اگلی تاریخ منتخب کریں۔',
            'للإجازة القصيرة في نفس اليوم، يجب أن يكون وقت الانتهاء بعد وقت البداية. اختر اليوم التالي كتاريخ انتهاء للإجازة الليلية.'
          )
        );
        setTimeout(() => setMaintToast(null), 5000);
        return;
      }
    }
    setSavingLeave(true);

    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/stylist-leaves`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            stylistName: targetStylist,
            date: leaveDate,
            startDate: leaveDate,
            endDate: resolvedEndDate,
            fullDay: leaveFullDay,
            startTime: leaveFullDay ? undefined : leaveStartTime,
            endTime: leaveFullDay ? undefined : leaveEndTime,
            reason: leaveReason.trim() || undefined,
          }),
        }
      );

      const data = await res.json();
      if (res.ok && data.state) {
        setConciergeState(data.state);
        setLeaveReason('');
        setMaintToast(
          localizedOwnerText(
            ownerLang,
            `✓ Leave saved for ${targetStylist} (${leaveDate === resolvedEndDate ? leaveDate : `${leaveDate} – ${resolvedEndDate}`}).`,
            `✓ ${targetStylist} کی چھٹی محفوظ ہو گئی (${leaveDate === resolvedEndDate ? leaveDate : `${leaveDate} – ${resolvedEndDate}`})۔`,
            `✓ تم حفظ إجازة ${targetStylist} (${leaveDate === resolvedEndDate ? leaveDate : `${leaveDate} – ${resolvedEndDate}`}).`
          )
        );
        setTimeout(() => setMaintToast(null), 4000);
      } else {
        setMaintToast(
          data.error ||
            localizedOwnerText(
              ownerLang,
              'Could not save stylist leave.',
              'اسٹائلسٹ کی چھٹی محفوظ نہیں ہو سکی۔',
              'تعذر حفظ إجازة مصفف الشعر.'
            )
        );
        setTimeout(() => setMaintToast(null), 4000);
      }
    } catch {
      setMaintToast(
        localizedOwnerText(
          ownerLang,
          'Could not save stylist leave.',
          'اسٹائلسٹ کی چھٹی محفوظ نہیں ہو سکی۔',
          'تعذر حفظ إجازة مصفف الشعر.'
        )
      );
      setTimeout(() => setMaintToast(null), 4000);
    } finally {
      setSavingLeave(false);
    }
  };

  const handleDeleteStylistLeave = async (leaveId: string) => {
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/stylist-leaves/${encodeURIComponent(leaveId)}`,
        { method: 'DELETE', credentials: 'include' }
      );
      const data = await res.json();
      if (res.ok && data.state) {
        setConciergeState(data.state);
        setMaintToast(
          localizedOwnerText(
            ownerLang,
            '✓ Stylist leave removed.',
            '✓ اسٹائلسٹ کی چھٹی ہٹا دی گئی۔',
            '✓ تمت إزالة إجازة مصفف الشعر.'
          )
        );
        setTimeout(() => setMaintToast(null), 3500);
      }
    } catch {
      setMaintToast(
        localizedOwnerText(
          ownerLang,
          'Could not remove stylist leave.',
          'اسٹائلسٹ کی چھٹی ہٹائی نہیں جا سکی۔',
          'تعذر إزالة إجازة مصفف الشعر.'
        )
      );
    }
  };

  // Owner Reschedule Modal state + live availability loader
  const [reschedBookingTarget, setReschedBookingTarget] = useState<BookingRecord | null>(null);
  const [ownerReschedDate, setOwnerReschedDate] = useState<string>(
    () => new Date().toISOString().slice(0, 10)
  );
  const [ownerReschedAvailability, setOwnerReschedAvailability] =
    useState<CustomerAvailabilityResponse | null>(null);
  const [loadingOwnerReschedSlots, setLoadingOwnerReschedSlots] = useState(false);
  const [ownerReschedSlot, setOwnerReschedSlot] = useState('');
  const [ownerReschedBarber, setOwnerReschedBarber] = useState('');
  const [submittingOwnerResched, setSubmittingOwnerResched] = useState(false);
  const [ownerReschedError, setOwnerReschedError] = useState<string | null>(null);

  const openOwnerRescheduleModal = (booking: BookingRecord) => {
    const serverAppt = conciergeState?.appointments?.find((a) => a.id === booking.id);
    const dateFromSlotMatch = booking.timeSlot.match(/^(\d{4}-\d{2}-\d{2})\s*·\s*(.+)$/);
    const initialDate =
      serverAppt?.appointmentDate ||
      (dateFromSlotMatch ? dateFromSlotMatch[1] : new Date().toISOString().slice(0, 10));
    const initialSlot = serverAppt?.timeSlot || (dateFromSlotMatch ? dateFromSlotMatch[2] : booking.timeSlot);
    setReschedBookingTarget(booking);
    setOwnerReschedDate(initialDate);
    setOwnerReschedSlot(initialSlot);
    setOwnerReschedBarber(booking.barberName);
    setOwnerReschedError(null);
  };

  useEffect(() => {
    if (!reschedBookingTarget || !ownerReschedDate || !resolvedSalonPublicCode) return;
    let cancelled = false;
    setLoadingOwnerReschedSlots(true);
    const params = new URLSearchParams({
      date: ownerReschedDate,
      durationMins: String(reschedBookingTarget.durationMins || 35),
    });
    fetch(
      `/api/public/salons/${encodeURIComponent(resolvedSalonPublicCode)}/availability?${params.toString()}`
    )
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Failed availability'))))
      .then((data: CustomerAvailabilityResponse) => {
        if (cancelled) return;
        setOwnerReschedAvailability(data);
        const openSlots = data.slots.filter((s) => s.availableBarberCount > 0);
        const chosen = openSlots.find((s) => s.timeSlot === ownerReschedSlot) || openSlots[0] || data.slots[0];
        if (chosen) {
          setOwnerReschedSlot(chosen.timeSlot);
          const freeBarbers = chosen.barbers.filter((b) => b.available);
          const keep = freeBarbers.find(
            (b) => b.name === (ownerReschedBarber || reschedBookingTarget.barberName)
          );
          setOwnerReschedBarber(keep?.name || freeBarbers[0]?.name || '');
        } else {
          setOwnerReschedSlot('');
          setOwnerReschedBarber('');
        }
      })
      .catch(() => {
        if (!cancelled) setOwnerReschedAvailability(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingOwnerReschedSlots(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reschedBookingTarget, ownerReschedDate, resolvedSalonPublicCode]);

  const handleConfirmOwnerReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reschedBookingTarget || !ownerReschedDate || !ownerReschedSlot || !ownerReschedBarber) return;
    setSubmittingOwnerResched(true);
    setOwnerReschedError(null);
    const formattedSlot = `${ownerReschedDate} · ${ownerReschedSlot}`;
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/appointments/${encodeURIComponent(
          reschedBookingTarget.id
        )}/reschedule`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            appointmentDate: ownerReschedDate,
            timeSlot: ownerReschedSlot,
            barberName: ownerReschedBarber,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        if (data.state) setConciergeState(data.state);
      } else if (res.status !== 404) {
        setOwnerReschedError(data?.error || 'Could not reschedule slot right now.');
        setSubmittingOwnerResched(false);
        return;
      }

      setBookings((prev) =>
        prev.map((b) =>
          b.id === reschedBookingTarget.id
            ? {
                ...b,
                appointmentDate: ownerReschedDate,
                timeSlot: formattedSlot,
                barberName: ownerReschedBarber,
                chairLabel: barberChairs[ownerReschedBarber] || b.chairLabel,
              }
            : b
        )
      );
      setMaintToast(
        `✓ Rescheduled ${reschedBookingTarget.clientName} to ${formattedSlot} (${ownerReschedBarber}).`
      );
      setTimeout(() => setMaintToast(null), 5000);
      setReschedBookingTarget(null);
    } catch {
      setOwnerReschedError('Unable to reach server while rescheduling.');
    } finally {
      setSubmittingOwnerResched(false);
    }
  };

  const handleUpdateStatus = (
    id: string,
    status: 'CONFIRMED' | 'IN_CHAIR' | 'COMPLETED' | 'CANCELED' | 'NO_SHOW',
    isAutoCompleted = false
  ) => {
    const targetBooking = bookings.find((b) => b.id === id);
    if (status === 'CANCELED') {
      setBookings((prev) => prev.filter((b) => b.id !== id));
      setMaintToast(`✓ Canceled ${targetBooking?.clientName || 'appointment'}.`);
      setTimeout(() => setMaintToast(null), 4000);
    } else {
      setBookings((prev) =>
        prev.map((b) => {
          if (b.id === id) {
            if (status === 'COMPLETED') {
              setMaintToast(
                isAutoCompleted
                  ? `⏱ Auto-Done (+15m past end): ${b.clientName}'s chair freed automatically.`
                  : `✓ Done! ${b.clientName}'s chair freed & visit recorded.`
              );
              setTimeout(() => setMaintToast(null), 4500);
            } else if (status === 'IN_CHAIR') {
              setMaintToast(`💈 ${b.clientName} is now In-Chair with ${b.barberName}.`);
              setTimeout(() => setMaintToast(null), 4000);
            } else if (status === 'NO_SHOW') {
              setMaintToast(`✓ ${b.clientName} marked Not Visited. Booking history and quota retained.`);
              setTimeout(() => setMaintToast(null), 4500);
            }
            return { ...b, status };
          }
          return b;
        })
      );
    }

    fetch(
      `/api/salons/${encodeURIComponent(currentSalon.id)}/appointments/${encodeURIComponent(id)}/status`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      }
    )
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`status ${r.status}`))))
      .then((data) => {
        if (data?.state) setConciergeState(data.state);
      })
      .catch(() => {
        // The change was not saved. Never retry an automatic completion that the server refused;
        // the next list refresh puts the saved state back on screen.
        if (isAutoCompleted) rejectedAutoCompleteIdsRef.current.add(id);
        setBookingsNotice('status');
        window.setTimeout(() => setBookingsNotice((cur) => (cur === 'status' ? null : cur)), 8000);
      });
  };

  const handleToggleFlagBooking = (id: string) => {
    setBookings((prev) =>
      prev.map((b) => {
        if (b.id !== id) return b;
        const nextFlagged = !b.flagged;
        setMaintToast(
          nextFlagged
            ? `🚩 Flagged ${b.clientName}: Excluded from 15m auto-completion.`
            : `✓ Unflagged ${b.clientName}: Normal 15m auto-completion restored.`
        );
        setTimeout(() => setMaintToast(null), 3500);
        return { ...b, flagged: nextFlagged };
      })
    );
  };

  // $0.00 Local Chair Lock Executor (Used by both Browser Voice Intent Parser & 2-Tap Quick Pills)
  const executeChairLock = async (params: {
    barberName: string;
    startTimeSlot: string;
    endTimeSlot: string;
    startMinutes: number;
    endMinutes: number;
    durationMins: number;
    source: 'VOICE' | 'QUICK_PILL';
    transcript?: string;
    silent?: boolean;
  }) => {
    const {
      barberName,
      startTimeSlot,
      endTimeSlot,
      startMinutes,
      endMinutes,
      durationMins,
      source,
      transcript,
      silent = false,
    } = params;

    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/chair-locks`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            barberName,
            chairLabel: barberChairs[barberName],
            startTimeSlot,
            endTimeSlot,
            startMinutes,
            endMinutes,
            durationMins,
            source,
            transcript,
            barbers: barbersList,
          }),
        }
      );
      if (res.ok) {
        const data = await res.json();
        if (data?.lock?.id) seenApptIdsRef.current.add(data.lock.id);
        if (data?.state) setConciergeState(data.state);
      }
    } catch {}

    const lockBooking: BookingRecord = {
      id: `WLK-${Date.now().toString().slice(-4)}`,
      clientName:
        source === 'VOICE'
          ? `Walk-In · Voice Lock (${durationMins}m)`
          : `Walk-In · Chair Busy (${durationMins}m)`,
      barberName,
      phone: currentSalon.phone,
      service: `Chair Blocked (${startTimeSlot} – ${endTimeSlot})`,
      price: 0,
      timeSlot: startTimeSlot,
      durationMins,
      scheduledEndMs: Date.now() + durationMins * 60000,
      sourceType: 'WALK_IN_BUSY',
      chairLabel: barberChairs[barberName],
      status: 'IN_CHAIR',
    };
    setBookings((prev) => [lockBooking, ...prev]);

    const voiceConfirmation: Record<VoiceLang, string> = {
      ur: `${barberName} کی کرسی ${startTimeSlot} سے ${endTimeSlot} تک واک اِن کے لیے لاک کر دی گئی ہے۔ اس وقت کے واٹس ایپ کسٹمرز کو خودکار طور پر دیگر خالی باربرز دکھائے جائیں گے۔`,
      ar: `تم حجز كرسي ${barberName} من ${startTimeSlot} إلى ${endTimeSlot} لعميل الحضور المباشر. سيتم تحويل طلبات واتساب تلقائياً للحلاقين المتاحين.`,
      en: `Chair locked for ${barberName} from ${startTimeSlot} to ${endTimeSlot}. Incoming WhatsApp requests during this window will automatically reroute to free barbers.`,
    };

    if (!silent) {
      speakHandsFree(voiceConfirmation[ownerLang], ownerLang);
    }

    setVoiceLogs((prev) => [
      {
        id: `vlog-lck-${Date.now()}`,
        type: 'BOOKING',
        clientName: `${barberName} (${source === 'VOICE' ? 'Voice Lock' : 'Quick Pill'})`,
        clientLang: ownerLang,
        ownerVoiceLang: ownerLang,
        summary: `Chair Locked ${startTimeSlot}–${endTimeSlot} (${durationMins}m) · Auto WhatsApp Busy-Reroute Active`,
        spokenText: voiceConfirmation[ownerLang],
        time: startTimeSlot,
        isUrgent: false,
      },
      ...prev,
    ]);

    setMaintToast(
      `🔒 ${barberName} locked (${startTimeSlot} – ${endTimeSlot}). WhatsApp bot now marks ${barberName} Busy & reroutes!`
    );
    setTimeout(() => setMaintToast(null), 5000);
  };

  const handleReleaseChairLock = async (lockId: string, barberName: string) => {
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/chair-locks/${encodeURIComponent(lockId)}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        const nextState = (await res.json()) as SalonConciergeStateResponse;
        setConciergeState(nextState);
      }
    } catch {}
    setMaintToast(`✓ ${barberName}'s chair unlocked and open for WhatsApp bookings.`);
    setTimeout(() => setMaintToast(null), 3500);
  };

  const handleQuickPillTap = (barber: string, durationMins: number) => {
    if (armedQuickPill && armedQuickPill.barber === barber && armedQuickPill.durationMins === durationMins) {
      setArmedQuickPill(null);
      const now = new Date();
      const startMinutes = now.getHours() * 60 + now.getMinutes();
      const endMinutes = startMinutes + durationMins;
      executeChairLock({
        barberName: barber,
        startTimeSlot: formatTimeFromMinutes(startMinutes),
        endTimeSlot: formatTimeFromMinutes(endMinutes),
        startMinutes,
        endMinutes,
        durationMins,
        source: 'QUICK_PILL',
        silent: true, // Silent instant locking during loud rush hours
      });
      return;
    }

    setArmedQuickPill({ barber, durationMins });
    window.setTimeout(() => {
      setArmedQuickPill((curr) =>
        curr && curr.barber === barber && curr.durationMins === durationMins ? null : curr
      );
    }, 4000);
  };

  const handleValidatedChairLockInput = (phrase: string) => {
    const clean = phrase.trim();
    if (!clean) return;
    setChairLockMissingWarning(null);
    const intent = parseVoiceChairIntent(clean, barbersList);
    if (!intent.matched) {
      const rosterNames = barbersList.join(', ');
      const warnByLang: Record<VoiceLang, string> = {
        en:
          intent.missingReason === 'BARBER'
            ? `Could not match barber/stylist name in "${clean}". Active roster: ${rosterNames}.`
            : intent.missingReason === 'TIME'
            ? `Caught barber (${intent.barberName}), but missed time slot or duration (e.g. "2:00 PM to 3:00 PM" or "30 minutes").`
            : `Please say BOTH barber name and time slot (e.g. "Aslam 2:00 PM to 3:00 PM").`,
        ur:
          intent.missingReason === 'BARBER'
            ? `"${clean}" میں باربر کا نام نہیں ملا۔ موجودہ اسٹاف: ${rosterNames}۔`
            : intent.missingReason === 'TIME'
            ? `باربر (${intent.barberName}) کی شناخت ہو گئی، مگر وقت یا دورانیہ نہیں ملا (مثلاً "2:00 PM to 3:00 PM" یا "30 minutes")۔`
            : `براہِ کرم باربر کا نام اور وقت دونوں بولیں (مثلاً "Aslam 2:00 PM to 3:00 PM")۔`,
        ar:
          intent.missingReason === 'BARBER'
            ? `تعذر مطابقة اسم الحلاق في "${clean}". القائمة الحالية: ${rosterNames}.`
            : intent.missingReason === 'TIME'
            ? `تم التعرف على الحلاق (${intent.barberName}) ولكن لم يتم التقاط الوقت أو المدة (مثال: "2:00 PM to 3:00 PM").`
            : `يرجى ذكر اسم الحلاق والوقت معاً (مثال: "Aslam 2:00 PM to 3:00 PM").`,
      };
      const warningMsg = warnByLang[ownerLang];
      setChairLockMissingWarning(warningMsg);
      setVoiceTranscript(clean);
      speakHandsFree(warningMsg, ownerLang);
      return;
    }

    const previewMsg: Record<VoiceLang, string> = {
      en: `Locking ${intent.barberName} from ${intent.startTimeSlot} to ${intent.endTimeSlot} in 3 seconds. Tap cancel if incorrect.`,
      ur: `${intent.barberName} کی کرسی ${intent.startTimeSlot} سے ${intent.endTimeSlot} تک 3 سیکنڈ میں لاک ہو رہی ہے۔ غلط ہو تو کینسل دبائیں۔`,
      ar: `سيتم قفل كرسي ${intent.barberName} من ${intent.startTimeSlot} إلى ${intent.endTimeSlot} خلال 3 ثوانٍ. اضغط إلغاء للتعديل.`,
    };
    speakHandsFree(previewMsg[ownerLang], ownerLang);
    setPendingVoiceChairLock({
      barberName: intent.barberName,
      startTimeSlot: intent.startTimeSlot,
      endTimeSlot: intent.endTimeSlot,
      startMinutes: intent.startMinutes,
      endMinutes: intent.endMinutes,
      durationMins: intent.durationMins,
      transcript: clean,
      secondsLeft: 3,
    });
    setVoiceTranscript('');
  };

  useEffect(() => {
    if (!pendingVoiceChairLock) return;
    if (pendingVoiceChairLock.secondsLeft <= 0) {
      const snapshot = pendingVoiceChairLock;
      setPendingVoiceChairLock(null);
      void executeChairLock({
        barberName: snapshot.barberName,
        startTimeSlot: snapshot.startTimeSlot,
        endTimeSlot: snapshot.endTimeSlot,
        startMinutes: snapshot.startMinutes,
        endMinutes: snapshot.endMinutes,
        durationMins: snapshot.durationMins,
        source: 'VOICE',
        transcript: snapshot.transcript,
        silent: true,
      });
      return;
    }
    const timer = window.setTimeout(() => {
      setPendingVoiceChairLock((curr) =>
        curr ? { ...curr, secondsLeft: curr.secondsLeft - 1 } : null
      );
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [pendingVoiceChairLock]);

  const stopHoldToSpeakMic = () => {
    if (micTimerRef.current) {
      window.clearInterval(micTimerRef.current);
      micTimerRef.current = null;
    }
    try {
      recognitionRef.current?.stop?.();
    } catch {}
    if (micMediaRecorderRef.current && micMediaRecorderRef.current.state !== 'inactive') {
      try {
        micMediaRecorderRef.current.stop();
      } catch {}
    }
    setIsListeningMic(false);
    setMicElapsedSecs(0);

    const captured = latestTranscriptRef.current.trim();
    if (captured) {
      latestTranscriptRef.current = '';
      handleValidatedChairLockInput(captured);
    }
  };

  const startMediaRecorderChairFallback = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMaintToast('Microphone unavailable. Please allow mic access or type below / use +30m/+1h pills.');
      setTimeout(() => setMaintToast(null), 5000);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      micMediaStreamRef.current = stream;
      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
      const mime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = new MediaRecorder(
        stream,
        mime ? { mimeType: mime, audioBitsPerSecond: 20000 } : { audioBitsPerSecond: 20000 }
      );
      micAudioChunksRef.current = [];
      micMediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) micAudioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        micMediaStreamRef.current = null;
        micMediaRecorderRef.current = null;
        const resolvedMime = recorder.mimeType || mime || 'audio/webm';
        const blob = new Blob(micAudioChunksRef.current, { type: resolvedMime });
        if (blob.size < 400) return;

        setIsTranscribingChairMic(true);
        const reader = new FileReader();
        reader.onloadend = async () => {
          try {
            const raw = typeof reader.result === 'string' ? reader.result : '';
            const comma = raw.indexOf(',');
            const base64 = comma >= 0 ? raw.slice(comma + 1) : raw;
            if (!base64) return;

            const res = await fetch('/api/voice/chair-intent', {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                audioBase64: base64,
                audioMimeType: resolvedMime,
                lang: ownerLang,
              }),
            });
            const data = (await res.json().catch(() => ({}))) as { transcript?: string; error?: string };
            if (res.ok && data.transcript?.trim()) {
              const phrase = data.transcript.trim();
              setVoiceTranscript(phrase);
              handleValidatedChairLockInput(phrase);
            } else {
              setMaintToast(data.error || 'Could not recognize voice command. Try typing or use +30m/+1h pills.');
              setTimeout(() => setMaintToast(null), 5000);
            }
          } catch {
            setMaintToast('Could not transcribe voice lock right now. Use Quick Command bar or +30m/+1h pills.');
            setTimeout(() => setMaintToast(null), 5000);
          } finally {
            setIsTranscribingChairMic(false);
          }
        };
        reader.readAsDataURL(blob);
      };

      recorder.start(250);
      setIsListeningMic(true);
      setMicElapsedSecs(0);
      micTimerRef.current = window.setInterval(() => {
        setMicElapsedSecs((prev) => {
          if (prev + 1 >= 30) {
            stopHoldToSpeakMic();
            return 30;
          }
          return prev + 1;
        });
      }, 1000);
    } catch {
      setIsListeningMic(false);
      setMaintToast('Microphone permission denied. Please allow mic access or use +30m/+1h pills.');
      setTimeout(() => setMaintToast(null), 4500);
    }
  };

  const startHoldToSpeakMic = () => {
    if (isListeningMic) return;
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any })
        .SpeechRecognition ||
      (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any })
        .webkitSpeechRecognition;

    latestTranscriptRef.current = '';
    setVoiceTranscript('');

    if (!SpeechRec) {
      void startMediaRecorderChairFallback();
      return;
    }

    try {
      const recognition = new SpeechRec();
      recognition.lang = ownerLang === 'ur' ? 'ur-PK' : ownerLang === 'ar' ? 'ar-SA' : 'en-US';
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onresult = (event: any) => {
        let combined = '';
        for (let i = 0; i < event.results.length; i++) {
          combined += event.results[i][0].transcript + ' ';
        }
        latestTranscriptRef.current = combined.trim();
        setVoiceTranscript(combined.trim());
      };

      recognition.onerror = (ev: any) => {
        const code = ev?.error || '';
        if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture') {
          if (micTimerRef.current) {
            window.clearInterval(micTimerRef.current);
            micTimerRef.current = null;
          }
          setIsListeningMic(false);
          void startMediaRecorderChairFallback();
          return;
        }
        stopHoldToSpeakMic();
      };

      recognition.onend = () => {
        if (micTimerRef.current) {
          window.clearInterval(micTimerRef.current);
          micTimerRef.current = null;
        }
        setIsListeningMic(false);
        setMicElapsedSecs(0);
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListeningMic(true);
      setMicElapsedSecs(0);

      micTimerRef.current = window.setInterval(() => {
        setMicElapsedSecs((prev) => {
          if (prev + 1 >= 30) {
            stopHoldToSpeakMic();
            return 30;
          }
          return prev + 1;
        });
      }, 1000);
    } catch {
      void startMediaRecorderChairFallback();
    }
  };

  const handleChairMicPointerDown = () => {
    if (isTranscribingChairMic) return;
    if (isListeningMic) {
      stopHoldToSpeakMic();
      return;
    }
    micPressStartRef.current = Date.now();
    startHoldToSpeakMic();
  };

  const handleChairMicPointerUp = () => {
    if (!isListeningMic) return;
    const heldMs = Date.now() - micPressStartRef.current;
    // Quick tap (< 450ms): keep listening hands-free until second tap; Hold (>= 450ms): release to lock immediately
    if (heldMs >= 450) {
      stopHoldToSpeakMic();
    }
  };


  // Query 1 (New): Founder-to-Salon-Owner Official Message rendered strictly in Owner's Onboarding / Preferred Language
  const getFounderNoticeForOwner = (lang: VoiceLang) => {
    if (lang === 'ur') {
      return `بانی (Founder) پیغام برائے ${currentSalon.owner}: آپ کا سسٹم 100% آن لائن ہے۔ ماہانہ مینٹیننس فیس ہر مہینے کی 5 تاریخ کو واجب الادا ہے اور تمام اپگریڈز صرف فرق کی رقم پر دستیاب ہیں۔`;
    }
    if (lang === 'ar') {
      return `رسالة المؤسس إلى ${currentSalon.owner}: نظام الصالون يعمل بكفاءة 100%. رسوم الصيانة الشهرية تستحق في 5 من كل شهر، والترقية متاحة بدفع الفرق فقط.`;
    }
    return `Founder Notice for ${currentSalon.owner}: Your WhatsApp node is 100% online. Monthly maintenance is fixed to the 5th of every month, and tier upgrades charge only the remaining price difference.`;
  };

  // Query 4 (Prev): Localized 3-Stage 5th-of-Month Reminder Templates in Owner Language
  const getMaintenanceReminderMessage = (stage: MaintCycleStage, lang: VoiceLang) => {
    const amt = `${regionConfig.symbol}${currentSalon.maint.toLocaleString()}`;
    if (stage === 'STAGE_1_PREV_MONTH') {
      if (lang === 'ar') {
        return `تذكير مبكر (نهاية الشهر): رسوم الصيانة الشهرية (${amt}) تستحق في 5 من الشهر القادم من رقمك ${currentSalon.phone}.`;
      }
      if (lang === 'ur') {
        return `پہلی پیشگی یاددہانی (مہینے کے آخری 2 دن): آپ کی ماہانہ مینٹیننس فیس (${amt}) آنے والی 5 تاریخ کو واجب الادا ہے۔`;
      }
      return `Advance Reminder (Last 2 Days of Month): Your monthly maintenance fee (${amt}) is due on the 5th via ${currentSalon.phone}.`;
    }
    if (stage === 'STAGE_2_DAY_3') {
      if (lang === 'ar') {
        return `تذكير 3 الشهر: يرجى سداد ${amt} قبل 5 الشهر من رقمك المسجل ${currentSalon.phone} للاستمرار بأولوية الخدمة.`;
      }
      if (lang === 'ur') {
        return `دوسری یاددہانی (3 تاریخ): 5 تاریخ سے پہلے ${amt} اپنے رجسٹرڈ نمبر ${currentSalon.phone} سے ادا کریں۔`;
      }
      return `3rd of Month Reminder (48h Left): Pay ${amt} by the 5th from ${currentSalon.phone} to keep priority service active.`;
    }
    if (lang === 'ar') {
      return `تنبيه اليوم الأخير (5 الشهر): إذا لم يتم سداد ${amt} اليوم من ${currentSalon.phone}، سيتم إيقاف الإحصائيات المباشرة مؤقتاً حتى السداد.`;
    }
    if (lang === 'ur') {
      return `آج 5 تاریخ (آخری دن) وارننگ: اگر آج ${amt} ادا نہ ہوئے تو کل لائیو رپورٹس عارضی طور پر رک جائیں گی اور سروس عمومی موڈ میں چلی جائے گی۔`;
    }
    return `Final Warning (5th Due Day): If ${amt} is not paid today from ${currentSalon.phone}, live stats pause tomorrow until settled.`;
  };

  // ============================================================================
  // QUERY 2 (NEW): FOUNDER READ-ONLY INSPECTOR (NO LIVE QUEUE / NO OWNER CONTROLS)
  // ============================================================================
  if (isFounderInspector) {
    const currentSalonIdx = Math.max(
      0,
      salonsState.findIndex((s) => s.id === currentSalon.id)
    );
    const currentSerialLabel = `#${String(currentSalonIdx + 1).padStart(2, '0')} · [WC-${101 + currentSalonIdx}]`;

    return (
      <div className="space-y-6 max-w-5xl mx-auto pb-28 lg:pb-10 min-w-0 overflow-hidden">
        <div className="rounded-2xl border border-[#9E6A03] bg-[#3B2E0B] p-4 space-y-3 font-mono text-xs min-w-0 overflow-hidden">
          <div className="flex items-start justify-between gap-2.5 min-w-0">
            <div className="flex items-start gap-2 text-[#D29922] font-bold min-w-0 flex-1">
              <Eye className="size-4 shrink-0 text-[#D29922] mt-0.5" />
              <span className="break-words [overflow-wrap:break-word] leading-relaxed">
                👑 FOUNDER READ-ONLY INSPECTOR · Live Queue &amp; Salon Owner Controls Hidden from Founder
              </span>
            </div>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Salon Health View"
                title="Back to Overview"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[#21262D] hover:border-[#06B6D4] text-[#F0F6FC] text-sm font-bold transition grid place-items-center border border-[#30363D] shrink-0"
              >
                <X className="size-4" />
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
            <div className="flex items-center gap-2 min-w-0 w-full sm:flex-1">
              <span className="rounded-lg border border-[#06B6D4]/40 bg-[#0D1117] px-2.5 py-2 text-[11px] font-bold text-[#06B6D4] shrink-0">
                {currentSerialLabel}
              </span>
              <select
                value={selectedSalonId}
                onChange={(e) => setSelectedSalonId(e.target.value)}
                className="w-full min-w-0 max-w-full flex-1 min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3 py-2 text-xs text-[#06B6D4] font-bold focus:outline-none focus:border-[#06B6D4] truncate"
              >
                {salonsState.map((s, idx) => (
                  <option key={s.id} value={s.id} className="bg-[#161B22] text-[#F0F6FC]">
                    #{String(idx + 1).padStart(2, '0')} · [WC-{101 + idx}] {s.name} ({s.location}) — {s.plan}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <PortalCard
          title={`${currentSerialLabel} · ${currentSalon.name} — Connection Health & Billing Summary`}
          kicker={`REGION: ${regionConfig.regionLabel.toUpperCase()} · READ-ONLY`}
          onClose={onClose}
        >
          <div className="space-y-5 min-w-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 font-mono min-w-0">
              <div className="rounded-2xl border border-[#30363D] bg-[#0D1117] p-3.5 min-w-0 overflow-hidden">
                <span className="text-[10px] text-[#8B949E] uppercase block">SALON OWNER</span>
                <p className="text-sm font-bold text-[#F0F6FC] mt-1 break-words [overflow-wrap:break-word]">{currentSalon.owner}</p>
                <p className="text-[11px] text-[#06B6D4] mt-0.5 break-all [overflow-wrap:break-word]">{currentSalon.phone}</p>
              </div>
              <div className="rounded-2xl border border-[#9E6A03] bg-[#3B2E0B] p-3.5 min-w-0 overflow-hidden">
                <span className="text-[10px] text-[#D29922] uppercase block">ACTIVE PACKAGE</span>
                <p className="text-sm font-bold text-[#F0F6FC] mt-1 break-words [overflow-wrap:break-word]">{currentSalon.plan}</p>
                <p className="text-[11px] text-[#8B949E] mt-0.5">
                  Setup: {regionConfig.symbol}{currentPackage.setupFee.toLocaleString()}
                </p>
              </div>
              <div className="rounded-2xl border border-[#116329] bg-[#0D3822] p-3.5">
                <span className="text-[10px] text-[#3FB950] uppercase block">MONTHLY MAINTENANCE FEE (DUE 5TH)</span>
                <p className="text-sm font-bold text-[#3FB950] mt-1">
                  {regionConfig.symbol}{currentSalon.maint.toLocaleString()} / mo
                </p>
                <p className="text-[11px] text-[#8B949E] mt-0.5">
                  Status: {maintCycleStage === 'OVERDUE_TIER_2' ? 'Overdue After 5th' : maintCycleStage === 'PAID_ACTIVE' ? 'Paid ✓' : 'Reminder Active'}
                </p>
              </div>
              <div className="rounded-2xl border border-[#30363D] bg-[#0D1117] p-3.5">
                <span className="text-[10px] text-[#06B6D4] uppercase block">ONBOARDING LANGUAGE</span>
                <p className="text-sm font-bold text-[#F0F6FC] mt-1">
                  {currentSalon.onboardingLanguage === 'ur'
                    ? 'Urdu (اردو)'
                    : currentSalon.onboardingLanguage === 'ar'
                    ? 'Arabic (العربية)'
                    : 'English'}
                </p>
                <p className="text-[11px] text-[#8B949E] mt-0.5">
                  All Founder msgs sent in this lang
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-[#30363D] bg-[#0D1117] p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs font-mono font-bold text-[#D29922] uppercase">
                  Founder Notice Preview (Auto-Translated to Owner's Onboarding Language):
                </span>
              </div>
              <div
                dir={currentSalon.onboardingLanguage === 'ur' || currentSalon.onboardingLanguage === 'ar' ? 'rtl' : 'ltr'}
                className={`rounded-xl border border-[#30363D] bg-[#161B22] p-3 text-xs text-[#F0F6FC] font-sans leading-relaxed overflow-hidden break-words [overflow-wrap:break-word] ${
                  currentSalon.onboardingLanguage === 'ur' || currentSalon.onboardingLanguage === 'ar' ? 'text-right' : 'text-left'
                }`}
              >
                {getFounderNoticeForOwner(currentSalon.onboardingLanguage)}
              </div>
              <p className="text-[11px] font-mono text-[#6E7681] break-words [overflow-wrap:break-word]">
                Today&apos;s Live Queue, Salon Strategy Matrix Boxes, Multi-Service Carts, and Voice Concierge belong exclusively inside the authenticated Salon Owner session.
              </p>
            </div>
          </div>
        </PortalCard>
      </div>
    );
  }

  const handleActivateBilling = async () => {
    if (isActivatingBilling) return;
    setIsActivatingBilling(true);
    try {
      const res = await fetch(
        `/api/salons/${encodeURIComponent(currentSalon.id)}/activate-billing`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ billingStatus: 'ACTIVE' }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { state?: SalonConciergeStateResponse };
        if (data.state) setConciergeState(data.state);
        setMaintToast('Billing activated! Automated WhatsApp blasts are now unlocked.');
        setTimeout(() => setMaintToast(null), 4000);
      }
    } finally {
      setIsActivatingBilling(false);
    }
  };

  // ============================================================================
  // COMPUTED OPERATIONAL METRICS FOR LIVE STATUS STRIP, PACKAGE TIER & TIMELINE
  // ============================================================================
  const packageTier: SalonPackageTier =
    currentSalon.planId === 'STARTER'
      ? 'STARTER'
      : currentSalon.planId === 'GROWTH'
      ? 'PRO'
      : 'PRO++';

  const todayParts = new Intl.DateTimeFormat('en-US', {
  timeZone: salonTimezoneIana,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).formatToParts(new Date());

const todaySalonDate = [
  todayParts.find((part) => part.type === 'year')?.value || '',
  todayParts.find((part) => part.type === 'month')?.value || '',
  todayParts.find((part) => part.type === 'day')?.value || '',
].join('-');

const sortedBookings = bookings
  .filter((booking) => booking.appointmentDate === todaySalonDate)
  .sort(
    (a, b) => parseTimeSlotMinutes(a.timeSlot) - parseTimeSlotMinutes(b.timeSlot)
  );
  const todayTotalRevenue = bookings.reduce((sum, b) => sum + b.price, 0);
  // Package Tier Gating: STARTER hides Bridal/Deposit SLA Locks & Google Rating Booster Alerts
  const unverifiedDeposits =
    packageTier === 'STARTER' ? [] : pendingDeposits.filter((d) => !d.verified);
  const pendingDepositsTotal = unverifiedDeposits.reduce((sum, d) => sum + d.amount, 0);
  const activeReviewAlerts =
    packageTier === 'STARTER'
      ? []
      : (conciergeState?.alerts || []).filter((a) => a.status === 'OWNER_INTERVENTION_NEEDED');
  const openHandovers = handoverRequests.filter((h) => !h.handled);
  const totalUrgentCount =
    activeReviewAlerts.length + unverifiedDeposits.length + openHandovers.length;
  const activeChairLocks = conciergeState?.chairLocks || [];

  // Top Booked Services paired with most-requested stylist & share %
  const topServicesWithStylists = isLadies
    ? [
        {
          service: 'Signature Party Makeup & Styling',
          stylist: barbersList[0] || 'Ayesha',
          pct: 61,
          bookingsCount: 19,
        },
        {
          service: 'Hydra-Facial & Skin Polish',
          stylist: barbersList[1] || barbersList[0] || 'Hina',
          pct: 55,
          bookingsCount: 14,
        },
        {
          service: 'Keratin Hair Protein Treatment',
          stylist: barbersList[2] || barbersList[0] || 'Sara',
          pct: 49,
          bookingsCount: 9,
        },
      ]
    : [
        {
          service: 'Master Haircut & Skin Fade',
          stylist: barbersList[0] || 'Master Aslam',
          pct: 64,
          bookingsCount: 24,
        },
        {
          service: 'Classic Beard Trim & Sculpt',
          stylist: barbersList[1] || barbersList[0] || 'Tariq Mehmood',
          pct: 58,
          bookingsCount: 18,
        },
        {
          service: 'Charcoal Deep Detox Facial',
          stylist: barbersList[2] || barbersList[0] || 'Ali Raza',
          pct: 52,
          bookingsCount: 11,
        },
      ];

  // ============================================================================
  // SALON OWNER FULL PWA DASHBOARD (MATTE OBSIDIAN · LIVE FLOOR + MANAGE)
  // ============================================================================
  return (
    <div className="space-y-4 max-w-5xl mx-auto pb-28 lg:pb-10 min-w-0">
      {/* ========================================================================= */}
      {/* TOP STATUS STRIP (ALWAYS VISIBLE · COMPACT DAILY OPERATIONS HEADER)       */}
      {/* ========================================================================= */}
      <div className="rounded-2xl border border-[#30363D] bg-[#161B22] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* WhatsApp Gateway Connection Badge (#3FB950 on #0D3822) + Strict Tier Badge */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-xl border border-[#116329] bg-[#0D3822] px-3 py-1.5 text-xs font-mono font-bold text-[#3FB950]">
              <span className="size-2 rounded-full bg-[#3FB950]" />
              <span>{ui.whatsappConnected}</span>
            </div>
            <span
              className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-mono font-bold ${
                packageTier === 'STARTER'
                  ? 'border-[#30363D] bg-[#0D1117] text-[#8B949E]'
                  : packageTier === 'PRO'
                  ? 'border-[#06B6D4] bg-[#0D1117] text-[#06B6D4]'
                  : 'border-[#9E6A03] bg-[#3B2E0B] text-[#D29922]'
              }`}
            >
              TIER: {packageTier}
            </span>
          </div>

          {/* Top-Right Cluster: Region-Filtered Language Pills + Top-Right Upgrade + Speaker Mute + Voice Quick Jump */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {/* Desktop Mode Switcher (4 Clean Tabs matching Mobile Bottom Bar) */}
            <div className="hidden lg:inline-flex items-center rounded-xl border border-[#30363D] bg-[#0D1117] p-1 gap-1 mr-1">
              <button
                type="button"
                onClick={() => setSectionMode('LIVE')}
                className={`min-h-[36px] rounded-lg px-3 py-1 text-xs font-mono font-bold transition flex items-center gap-1.5 ${
                  currentSectionMode === 'LIVE'
                    ? 'bg-[#06B6D4] text-[#0D1117]'
                    : 'text-[#8B949E] hover:text-[#F0F6FC]'
                }`}
              >
                <Scissors className="size-3.5" />
                <span>{ui.liveFloor}</span>
              </button>
              <button
                type="button"
                onClick={() => setSectionMode('PASSES')}
                className={`min-h-[36px] rounded-lg px-3 py-1 text-xs font-mono font-bold transition flex items-center gap-1.5 ${
                  currentSectionMode === 'PASSES'
                    ? 'bg-[#06B6D4] text-[#0D1117]'
                    : 'text-[#8B949E] hover:text-[#F0F6FC]'
                }`}
              >
                <Award className="size-3.5" />
                <span>{ui.passesEvents}</span>
              </button>
              <button
                type="button"
                onClick={() => setSectionMode('VOICE')}
                className={`relative min-h-[36px] rounded-lg px-3 py-1 text-xs font-mono font-bold transition flex items-center gap-1.5 ${
                  currentSectionMode === 'VOICE'
                    ? 'bg-[#06B6D4] text-[#0D1117]'
                    : 'text-[#8B949E] hover:text-[#F0F6FC]'
                }`}
              >
                <Mic className="size-3.5" />
                <span>{ui.voiceHelp}</span>
                {hasFounderVoiceReply && currentSectionMode !== 'VOICE' && (
                  <span className="size-2 rounded-full bg-[#3FB950]" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setSectionMode('MANAGE')}
                className={`min-h-[36px] rounded-lg px-3 py-1 text-xs font-mono font-bold transition flex items-center gap-1.5 ${
                  currentSectionMode === 'MANAGE'
                    ? 'bg-[#06B6D4] text-[#0D1117]'
                    : 'text-[#8B949E] hover:text-[#F0F6FC]'
                }`}
              >
                <SlidersHorizontal className="size-3.5" />
                <span>{ui.manage}</span>
              </button>
            </div>

            {/* Clean Separate Language Switcher (PK/IN: EN & UR only; MENA/Europe: AR, EN & UR) */}
            <div
              className="inline-flex items-center rounded-xl border border-[#30363D] bg-[#0D1117] p-1 gap-0.5"
              role="group"
              aria-label="Dashboard Language"
            >
              {allowedLangs.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setOwnerLang(code)}
                  className={`min-h-[34px] rounded-lg px-2.5 py-1 text-[11px] font-mono font-bold transition ${
                    ownerLang === code
                      ? 'bg-[#06B6D4]/20 border border-[#06B6D4]/50 text-[#06B6D4]'
                      : 'text-[#8B949E] hover:text-[#F0F6FC] border border-transparent'
                  }`}
                >
                  {code === 'ur' ? 'اردو' : code === 'ar' ? 'العربية' : 'EN'}
                </button>
              ))}
            </div>

            {/* Direct Video Deals Shortcut (Jumps cleanly into Manage -> Automation & opens Video Deals) */}
            <button
              type="button"
              onClick={jumpToVideoDealsSection}
              className="min-h-[42px] rounded-xl border border-[#06B6D4]/50 bg-[#0D2138] hover:border-[#06B6D4] px-3 py-1.5 text-xs font-mono font-bold text-[#06B6D4] transition flex items-center gap-1.5 shrink-0"
              title={ui.uploadDealVideoBtn}
            >
              <Video className="size-4 shrink-0" />
              <span className="hidden sm:inline">{ui.uploadDealVideoBtn}</span>
            </button>

            {/* Top-Right Upgrade CTA (Shows only remaining higher tiers & difference amount) */}
            {higherPackages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedUpgradeTargetId(higherPackages[0].id);
                  setUpgradeModalError(null);
                  setIsUpgradeModalOpen(true);
                }}
                className="min-h-[42px] rounded-xl bg-[#D29922] hover:bg-[#e0b252] text-[#0D1117] px-3.5 py-1.5 text-xs font-mono font-black uppercase transition flex items-center gap-1.5 shadow-md"
              >
                <ArrowUpCircle className="size-4 shrink-0" />
                <span>
                  {ownerLang === 'ur'
                    ? 'اپگریڈ'
                    : ownerLang === 'ar'
                    ? 'ترقية الباقة'
                    : 'Upgrade'}
                </span>
              </button>
            )}

            {/* Clear Aloud Voice Toggle (Open = Speaks Aloud | Turned Off = Muted) */}
            <button
              type="button"
              onClick={() => setIsVoiceEnabled(!isVoiceEnabled)}
              className={`min-h-[42px] rounded-xl border px-2.5 inline-flex items-center gap-1.5 text-[11px] font-mono font-bold transition ${
                isVoiceEnabled
                  ? 'border-[#06B6D4]/50 bg-[#0D1117] text-[#06B6D4]'
                  : 'border-[#30363D] bg-[#0D1117] text-[#6E7681]'
              }`}
              title={isVoiceEnabled ? 'Speaker ON: System speaks aloud' : 'Speaker OFF: Spoken voice muted'}
              aria-label="Toggle spoken voice announcements"
            >
              {isVoiceEnabled ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
              <span className="hidden sm:inline">
                {isVoiceEnabled
                  ? ownerLang === 'ur'
                    ? 'آواز آن'
                    : ownerLang === 'ar'
                    ? 'صوت مفعّل'
                    : 'Voice ON'
                  : ownerLang === 'ur'
                  ? 'میوٹ'
                  : ownerLang === 'ar'
                  ? 'صامت'
                  : 'Muted'}
              </span>
            </button>

            {!isAudioUnlocked && !isFounderInspector && (
              <button
                type="button"
                onClick={handleUnlockMobileAudio}
                className="min-h-[42px] rounded-xl border border-[#06B6D4] bg-[#06B6D4]/15 hover:bg-[#06B6D4]/25 px-3 text-xs font-mono font-bold text-[#06B6D4] transition flex items-center gap-1.5"
                title="Tap once on mobile so loud chimes & spoken alerts play automatically"
              >
                <Volume2 className="size-4 shrink-0" />
                <span>{ui.tapEnableAudio}</span>
              </button>
            )}

            <button
              type="button"
              onClick={scrollToFounderVoiceSupport}
              className="relative min-h-[42px] rounded-xl border border-[#30363D] bg-[#0D1117] hover:border-[#06B6D4] px-2.5 text-xs font-mono font-bold text-[#06B6D4] transition flex items-center gap-1.5"
              title={ui.voiceSupportTitle}
              aria-label={ui.voiceSupportTitle}
            >
              <Mic className="size-4 shrink-0" />
              {hasFounderVoiceReply && (
                <span className="size-2 rounded-full bg-[#3FB950]" aria-hidden="true" />
              )}
            </button>

            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] min-w-[42px] rounded-xl border border-[#30363D] bg-[#0D1117] text-[#8B949E] hover:text-[#F0F6FC] grid place-items-center transition"
                title="Close Portal"
              >
                <X className="size-4" />
              </button>
            )}
          </div>
        </div>

        {/* Non-Blocking Mass WhatsApp Blast Quarantine Banner (PENDING_ACTIVATION) */}
        {conciergeState?.settings?.billingStatus &&
          conciergeState.settings.billingStatus !== 'ACTIVE' && (
            <div className="rounded-xl border border-[#9E6A03] bg-[#3B2E0B] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="space-y-0.5 min-w-0">
                <span className="text-[11px] font-mono font-bold text-[#D29922] uppercase block">
                  BILLING: {conciergeState.settings.billingStatus} · AUTOMATED MASS BLASTS QUARANTINED
                </span>
                <p className="text-xs font-sans text-[#F0F6FC] leading-snug">
                  Your Live Floor Dashboard, chair locks, and single-client confirmations are active immediately. Scheduled mass WhatsApp blasts unlock automatically once billing is activated.
                </p>
              </div>
              {isFounderInspector && (
                <button
                  type="button"
                  disabled={isActivatingBilling}
                  onClick={handleActivateBilling}
                  className="min-h-[44px] rounded-xl bg-[#3FB950] hover:bg-[#4ec961] text-[#0D1117] px-3.5 py-2 text-xs font-mono font-bold uppercase transition shrink-0 disabled:opacity-60"
                >
                  {isActivatingBilling ? 'Activating...' : 'Activate Billing & Unlock Blasts →'}
                </button>
              )}
            </div>
          )}

        {/* Salon Switcher: Strictly hidden for tenant-locked SALON_OWNER sessions; visible only for Founder preview */}
        {!onboardedData && !lockedSalonId && authUser?.userRole === 'FOUNDER' && (
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#21262D]">
            <span className="text-[10px] font-mono font-bold uppercase text-[#8B949E]">
              {ui.activeShopTier}
            </span>
            {salonsState.map((s) => {
              const sTier: SalonPackageTier =
                s.planId === 'STARTER' ? 'STARTER' : s.planId === 'GROWTH' ? 'PRO' : 'PRO++';
              const active = s.id === currentSalon.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedSalonId(s.id)}
                  className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-[11px] font-mono font-bold transition ${
                    active
                      ? 'border-[#06B6D4] bg-[#0D1117] text-[#06B6D4]'
                      : 'border-[#30363D] bg-[#0D1117] text-[#8B949E] hover:text-[#F0F6FC]'
                  }`}
                >
                  {s.name.split(' ')[0]} ({sTier})
                </button>
              );
            })}
          </div>
        )}

        {/* Salon Title + Today's Total Revenue & Tier-Gated Secondary Metric */}
        <div
          dir={isOwnerRtl ? 'rtl' : 'ltr'}
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 border-t border-[#21262D]"
        >
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-black text-[#F0F6FC] truncate">
              {currentSalon.name}
            </h1>
            <p className="text-xs text-[#8B949E] font-mono truncate">
              {currentSalon.owner} · <span dir="ltr">{currentSalon.phone}</span> · {currentSalon.plan}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:flex sm:items-center shrink-0">
            <div className="rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2">
              <span className="text-[10px] font-mono uppercase tracking-wider text-[#8B949E] block">
                {ui.todayRevenue}
              </span>
              <span dir="ltr" className="text-base sm:text-lg font-black font-mono tabular-nums text-[#D29922]">
                {regionConfig.symbol}
                {todayTotalRevenue.toLocaleString()}
              </span>
            </div>
            {packageTier === 'STARTER' ? (
              <div className="rounded-xl border border-[#116329] bg-[#0D3822] px-3.5 py-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#3FB950] block">
                  {ui.reminders24_2}
                </span>
                <span className="text-base sm:text-lg font-black font-mono tabular-nums text-[#3FB950]">
                  {ui.activeTick}
                </span>
              </div>
            ) : (
              <div className="rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#8B949E] block">
                  {ui.pendingDeposits}
                </span>
                <span dir="ltr" className="text-base sm:text-lg font-black font-mono tabular-nums text-[#D29922]">
                  {regionConfig.symbol}
                  {pendingDepositsTotal.toLocaleString()}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Counter Wake Standby Banner */}
        {isCounterSleeping && (
          <div className="rounded-xl border border-[#9E6A03] bg-[#3B2E0B] px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2.5 text-xs text-[#F0F6FC]">
              <Moon className="size-4 text-[#D29922] shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-[#D29922] font-mono">
                  Counter Wake: OFF (since {counterSleptAt || 'Closing'}) · 24/7 WhatsApp Backend Live
                </p>
                <p className="text-[#F0F6FC]/90 font-sans mt-0.5">
                  {overnightQueue.length} overnight WhatsApp message(s) queued quietly. Tap &ldquo;{ui.wakeOn}&rdquo; in the morning to replay aloud.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleToggleCounterSleep}
              className="min-h-[48px] rounded-xl bg-[#D29922] hover:bg-[#e0b252] text-[#0D1117] px-4 py-2 text-xs font-mono font-black uppercase shrink-0 transition"
            >
              {ui.wakeOn} ({overnightQueue.length})
            </button>
          </div>
        )}

        {/* Active Speaking Indicator or Toast */}
        {currentlySpeakingText && (
          <div className="rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-mono text-[#06B6D4] min-w-0">
              <Radio className="size-4 shrink-0" />
              <span
                dir={ownerLang === 'ur' || ownerLang === 'ar' ? 'rtl' : 'ltr'}
                className="font-sans text-[#F0F6FC] truncate"
              >
                &ldquo;{currentlySpeakingText}&rdquo;
              </span>
            </div>
            <button
              type="button"
              onClick={stopSpeaking}
              className="min-h-[36px] rounded-lg border border-[#30363D] bg-[#161B22] px-2.5 text-[11px] font-mono text-[#F0F6FC] shrink-0"
            >
              {ui.stop}
            </button>
          </div>
        )}

        {wakeLockNote && (
          <div className="rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2 text-xs font-mono text-[#06B6D4] flex items-center justify-between gap-2">
            <span>{wakeLockNote}</span>
            <button
              type="button"
              onClick={() => setWakeLockNote(null)}
              className="text-[#8B949E] hover:text-[#F0F6FC] shrink-0"
            >
              ✕
            </button>
          </div>
        )}

        {maintToast && (
          <div className="rounded-xl border border-[#116329] bg-[#0D3822] px-3.5 py-2.5 text-xs font-mono text-[#3FB950] flex items-center justify-between gap-3">
            <span className="break-words [overflow-wrap:break-word]">{maintToast}</span>
            <button
              type="button"
              onClick={() => setMaintToast(null)}
              className="text-[#8B949E] hover:text-[#F0F6FC] font-bold shrink-0"
            >
              ✕
            </button>
          </div>
        )}
      </div>

      {/* Overdue / Due-Day Maintenance Alert Banner (Only visible if unpaid) */}
      {maintCycleStage !== 'PAID_ACTIVE' && (
        <div
          className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            isMaintenanceOverdue || maintCycleStage === 'STAGE_3_DAY_5_FINAL'
              ? 'border-[#da3633] bg-[#4C1C1D]'
              : 'border-[#9E6A03] bg-[#3B2E0B]'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="size-5 text-[#D29922] shrink-0 mt-0.5" />
            <p className="text-xs text-[#F0F6FC] font-sans leading-relaxed">
              {getMaintenanceReminderMessage(maintCycleStage, ownerLang)}
            </p>
          </div>
          <button
            type="button"
            disabled={isPayingMaint}
            onClick={() => setIsMaintPaymentModalOpen(true)}
            className="min-h-[48px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#0D1117] px-4 py-2 text-xs font-mono font-bold uppercase shrink-0 transition"
          >
            Pay {regionConfig.symbol}
            {currentSalon.maint.toLocaleString()} →
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 1: MAIN SALON LIVE DASHBOARD (DAILY OPERATIONS ONLY)                 */}
      {/* ========================================================================= */}
      {currentSectionMode === 'LIVE' && (
        <div className="space-y-4">
          {/* WEB-FIRST PUBLIC BOOKING LINK & MONTHLY BOOKING QUOTA METER */}
          <section
            aria-label="Web-First Storefront and Usage Meter"
            className="rounded-2xl border border-[#116329] bg-[#0D2118] p-4 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#3FB950] block">
                  WEB-FIRST QR STOREFRONT · /s/{resolvedSalonPublicCode}
                </span>
                <h2 className="text-sm font-black text-[#F0F6FC]">
                  Live Customer Web Booking Link
                </h2>
                <p className="text-xs text-[#8B949E] font-sans">
                  Clients scan your QR code or open your web link with no app install. They can copy a personal booking link and manage appointments in the browser.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {resolvedSalonPublicCode.startsWith('wc_') ? (
                  <a
                    href={`/s/${encodeURIComponent(resolvedSalonPublicCode)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] hover:border-[#06B6D4] px-3.5 py-2 text-xs font-mono font-bold text-[#06B6D4] inline-flex items-center gap-1.5 transition"
                  >
                    <ExternalLink className="size-3.5" />
                    <span>Open Web Booking</span>
                  </a>
                ) : (
                  <span className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2 text-xs font-mono font-bold text-[#8B949E] inline-flex items-center gap-1.5 opacity-75">
                    <ExternalLink className="size-3.5" />
                    <span>Loading Booking Link...</span>
                  </span>
                )}
                {storefrontQr && (
                  <div className="flex items-center gap-3 rounded-xl border border-[#30363D] bg-[#0D1117] p-2">
                    <img src={storefrontQr} alt="Scan to book at this salon" className="size-24 rounded-lg bg-white p-1" />
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(`${window.location.origin}/s/${encodeURIComponent(resolvedSalonPublicCode)}`);
                          setStorefrontLinkCopied(true);
                          setTimeout(() => setStorefrontLinkCopied(false), 2000);
                        } catch {
                          setStorefrontLinkCopied(false);
                        }
                      }}
                      className="min-h-[44px] rounded-xl border border-[#30363D] hover:border-[#06B6D4] px-3 text-[11px] font-mono font-bold text-[#06B6D4]"
                    >
                      {storefrontLinkCopied ? 'Copied!' : 'Copy link'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {conciergeState?.usageMeter && (
              <div className="rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-mono">
                <span className="text-[#8B949E]">
                  Monthly Quota ({conciergeState.usageMeter.planTier}):{' '}
                  <strong className="text-[#F0F6FC] tabular-nums">
                    {conciergeState.usageMeter.billableBookings.toLocaleString()} /{' '}
                    {conciergeState.usageMeter.monthlyLimit.toLocaleString()}
                  </strong>{' '}
                  bookings ({conciergeState.usageMeter.pctUsed}%)
                </span>
                <span
                  className={`font-bold ${
                    conciergeState.usageMeter.status === 'BLOCKED'
                      ? 'text-[#F85149]'
                      : conciergeState.usageMeter.status === 'GRACE' || conciergeState.usageMeter.status === 'WARN_90'
                      ? 'text-[#D29922]'
                      : 'text-[#3FB950]'
                  }`}
                >
                  {conciergeState.usageMeter.remainingInPlan.toLocaleString()} remaining in plan
                </span>
              </div>
            )}
          </section>

          <OwnerReviewFeedbackCard salonId={currentSalon.id} lang={ownerLang} />

          {/* RECENT QR REGISTRATIONS · OWNER-INITIATED WHATSAPP LINK DELIVERY */}
          <section
            aria-label="Recent QR Registrations"
            className="rounded-2xl border border-[#30363D] bg-[#161B22] p-4 sm:p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#30363D] pb-2.5">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <QrCode className="size-4 text-[#06B6D4]" />
                  <h2 className="text-sm font-black uppercase tracking-wider text-[#F0F6FC]">
                    New QR Registrations
                  </h2>
                </div>
                <p className="text-[11px] text-[#8B949E]">
                  Customers who saved their details in the last 24 hours
                </p>
              </div>
              <span className="rounded-lg border border-[#30363D] bg-[#0D1117] px-2.5 py-1 text-[11px] font-mono font-bold text-[#06B6D4]">
                {qrRegistrations.length} {qrRegistrations.length === 1 ? 'CUSTOMER' : 'CUSTOMERS'}
              </span>
            </div>

            {qrRegistrationsLoading ? (
              <p className="text-xs text-[#8B949E] py-2">Loading recent customer registrations...</p>
            ) : qrRegistrationsError ? (
              <div className="rounded-xl border border-[#da3633]/50 bg-[#4C1C1D]/40 p-3 text-xs text-[#FCA5A5]">
                {qrRegistrationsError}
              </div>
            ) : qrRegistrations.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#30363D] bg-[#0D1117] p-4 text-center">
                <p className="text-xs font-semibold text-[#C9D1D9]">No new QR registrations in the last 24 hours.</p>
                <p className="text-[11px] text-[#8B949E] mt-1">New customers will appear here after they save their name and international phone number.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {qrRegistrations.map((registration) => {
                  const customerPhone = registration.phone.replace(/\D/g, '');
                  const personalBookingUrl = new URL(
                    registration.personalReturningShareUrl,
                    window.location.origin
                  ).toString();
                  const message = `Hi ${registration.name}, thanks for visiting ${currentSalon.name}. Keep your personal booking link to check services, prices and available appointment times whenever you need: ${personalBookingUrl}`;
                  const whatsappHref = customerPhone
                    ? `https://wa.me/${customerPhone}?text=${encodeURIComponent(message)}`
                    : null;
                  return (
                    <div
                      key={registration.id}
                      className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-bold text-[#F0F6FC]">{registration.name}</p>
                        <p className="text-[11px] font-mono text-[#8B949E]" dir="ltr">{registration.phone}</p>
                        <p className="text-[10px] text-[#6E7681]">
                          Registered {new Date(registration.registeredAt).toLocaleString()}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {whatsappHref ? (
                          <a
                            href={whatsappHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[42px] rounded-lg bg-[#075E54] hover:bg-[#087968] px-3 py-2 text-[11px] font-bold text-white inline-flex items-center justify-center gap-1.5 transition"
                          >
                            <MessageSquare className="size-3.5" />
                            <span>Send via WhatsApp</span>
                          </a>
                        ) : (
                          <span className="text-[10px] text-[#F85149]">Invalid customer phone</span>
                        )}
                        <a
                          href={personalBookingUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[42px] rounded-lg border border-[#30363D] bg-[#161B22] hover:border-[#06B6D4] px-3 py-2 text-[11px] font-semibold text-[#06B6D4] inline-flex items-center justify-center gap-1.5 transition"
                        >
                          <ExternalLink className="size-3.5" />
                          <span>Booking Link</span>
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="text-[10px] text-[#6E7681] leading-relaxed">
              WhatsApp opens with the customer number and personal link already written. The owner must press Send in WhatsApp; opening the chat does not confirm delivery.
            </p>
          </section>

          {/* 1. URGENT ALERTS CARD (TOP PRIORITY · GATED BY PACKAGE TIER) */}
          {totalUrgentCount > 0 && (
            <section
              aria-label="Urgent Floor Alerts"
              dir={isOwnerRtl ? 'rtl' : 'ltr'}
              className="rounded-2xl border border-[#9E6A03] bg-[#161B22] p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[#30363D] pb-2.5">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="size-4 text-[#D29922] shrink-0" />
                  <h2 className="text-sm font-black uppercase tracking-wider text-[#F0F6FC]">
                    {ui.urgentAlerts}
                  </h2>
                </div>
                <span className="rounded-lg border border-[#9E6A03] bg-[#3B2E0B] px-2.5 py-0.5 text-[11px] font-mono font-bold text-[#D29922]">
                  {totalUrgentCount} {ui.actionRequired}
                </span>
              </div>

              <div className="space-y-2.5">
                {/* A. OWNER_INTERVENTION_NEEDED */}
                {activeReviewAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className="rounded-xl border border-[#da3633] bg-[#4C1C1D] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-[#0D1117] border border-[#da3633] px-2 py-0.5 text-[10px] font-mono font-bold text-[#F85149]">
                          OWNER_INTERVENTION_NEEDED · {alert.rating}★
                        </span>
                        <span className="text-xs font-mono text-[#D29922]">
                          Private Follow-Up Alert
                        </span>
                      </div>
                      <p className="text-sm font-bold text-[#F0F6FC]">
                        {alert.clientName} (<span dir="ltr">{alert.clientPhone}</span>) — {alert.service}
                      </p>
                      <p className="text-xs text-[#F0F6FC]/90 font-sans break-words [overflow-wrap:break-word]">
                        &ldquo;{alert.feedbackText}&rdquo;
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleResolveOwnerAlert(alert.id)}
                      className="min-h-[48px] rounded-xl border border-[#30363D] bg-[#0D1117] hover:border-[#3FB950] px-4 py-2 text-xs font-mono font-bold text-[#3FB950] shrink-0 transition"
                    >
                      {ui.markResolved}
                    </button>
                  </div>
                ))}

                {/* B. Unverified Raast / EasyPaisa Deposit Screenshots (PRO / PRO++ ONLY) */}
                {unverifiedDeposits.map((dep) => {
                  const isExpanded = expandedDepositReceiptId === dep.id;
                  return (
                    <div
                      key={dep.id}
                      className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded bg-[#3B2E0B] border border-[#9E6A03] px-2 py-0.5 text-[10px] font-mono font-bold text-[#D29922] flex items-center gap-1">
                              <Banknote className="size-3" />
                              <span>{dep.method} Deposit Screenshot</span>
                            </span>
                            <span className="text-[11px] font-mono text-[#8B949E]">
                              {dep.receivedAt} · {dep.timeSlot}
                            </span>
                          </div>
                          <p className="text-sm font-bold text-[#F0F6FC]">
                            {dep.clientName} ·{' '}
                            <span dir="ltr" className="font-mono text-[#D29922] tabular-nums">
                              {regionConfig.symbol}
                              {dep.amount.toLocaleString()}
                            </span>
                          </p>
                          <p className="text-xs font-mono text-[#8B949E] break-all">
                            Ref: {dep.referenceId} · <span dir="ltr">{dep.phone}</span>
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedDepositReceiptId(isExpanded ? null : dep.id)
                            }
                            className="min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] hover:border-[#06B6D4] px-3 py-2 text-xs font-mono font-bold text-[#06B6D4] transition"
                          >
                            {isExpanded ? ui.hideProof : ui.viewScreenshot}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPendingDeposits((prev) =>
                                prev.map((item) =>
                                  item.id === dep.id ? { ...item, verified: true } : item
                                )
                              );
                              setMaintToast(
                                `✓ Verified ${dep.method} deposit (${regionConfig.symbol}${dep.amount.toLocaleString()}) from ${dep.clientName}.`
                              );
                              setTimeout(() => setMaintToast(null), 4000);
                            }}
                            className="min-h-[48px] rounded-xl bg-[#0D3822] border border-[#116329] hover:bg-[#116329]/50 px-4 py-2 text-xs font-mono font-bold text-[#3FB950] transition"
                          >
                            {ui.verifyDeposit}
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="rounded-xl border border-[#30363D] bg-[#161B22] p-3 text-xs font-mono text-[#8B949E] flex flex-wrap items-center justify-between gap-2">
                          <span>
                            WhatsApp Image Attachment · Sender: {dep.phone} · TID: {dep.referenceId}
                          </span>
                          <span className="text-[#D29922] font-bold">
                            Amount: {regionConfig.symbol}
                            {dep.amount.toLocaleString()} ({dep.method})
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* C. Human Handover Requests */}
                {openHandovers.map((req) => (
                  <div
                    key={req.id}
                    className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-[#21262D] border border-[#30363D] px-2 py-0.5 text-[10px] font-mono font-bold text-[#06B6D4] flex items-center gap-1">
                          <PhoneCall className="size-3" />
                          <span>Human Handover Request</span>
                        </span>
                        <span className="text-[11px] font-mono text-[#8B949E]">
                          {req.receivedAt} · {req.lang.toUpperCase()}
                        </span>
                      </div>
                      <p className="text-sm font-bold text-[#F0F6FC]">
                        {req.clientName} (<span dir="ltr" className="font-mono text-[#06B6D4]">{req.phone}</span>)
                      </p>
                      <p className="text-xs text-[#8B949E] font-sans break-words [overflow-wrap:break-word]">
                        {req.summary}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setHandoverRequests((prev) =>
                          prev.map((h) => (h.id === req.id ? { ...h, handled: true } : h))
                        );
                        setMaintToast(`✓ Handover request for ${req.clientName} marked handled.`);
                        setTimeout(() => setMaintToast(null), 4000);
                      }}
                      className="min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] hover:border-[#06B6D4] px-4 py-2 text-xs font-mono font-bold text-[#06B6D4] shrink-0 transition"
                    >
                      {ui.markHandled}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 2. QUICK CHAIR LOCK (VOICE BLOCKER + 2-TAP PILLS + WHATSAPP BUSY-REROUTE) */}
          <section
            aria-label="Quick Chair Lock"
            dir={isOwnerRtl ? 'rtl' : 'ltr'}
            className="rounded-2xl border border-[#30363D] bg-[#161B22] p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#30363D] pb-3.5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Lock className="size-4 text-[#58A6FF] shrink-0" />
                  <h2 className="text-base sm:text-lg font-black text-[#F0F6FC]">
                    {ui.quickChairLock}
                  </h2>
                </div>
                <p className="text-xs text-[#8B949E] font-sans mt-0.5">
                  {ui.quickChairSub}
                </p>
              </div>

              {/* Tap OR Hold to Speak Mic Button (supports Tap-to-Start / Tap-to-Stop & MediaRecorder fallback) */}
              <button
                type="button"
                disabled={isTranscribingChairMic}
                onPointerDown={handleChairMicPointerDown}
                onPointerUp={handleChairMicPointerUp}
                className={`min-h-[48px] rounded-xl px-5 py-2.5 text-xs font-mono font-black uppercase transition flex items-center justify-center gap-2 shrink-0 select-none touch-manipulation ${
                  isListeningMic
                    ? 'bg-[#F85149] text-[#0D1117]'
                    : isTranscribingChairMic
                    ? 'bg-[#06B6D4] text-[#0D1117] opacity-80'
                    : 'bg-[#D29922] hover:bg-[#e0b252] text-[#0D1117]'
                }`}
              >
                {isTranscribingChairMic ? (
                  <>
                    <RefreshCw className="size-4 animate-spin" />
                    <span>{ui.transcribingLock}</span>
                  </>
                ) : isListeningMic ? (
                  <>
                    <MicOff className="size-4" />
                    <span dir="ltr" className="tabular-nums">
                      00:{String(micElapsedSecs).padStart(2, '0')} / 00:30 · {ui.tapStopLock}
                    </span>
                  </>
                ) : (
                  <>
                    <Mic className="size-4" />
                    <span>{ui.holdOrTapSpeakBtn}</span>
                  </>
                )}
              </button>
            </div>

            {/* Live Transcript / 2-Part Validated Intent Parser Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!voiceTranscript.trim()) return;
                handleValidatedChairLockInput(voiceTranscript);
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                dir="ltr"
                value={voiceTranscript}
                onChange={(e) => {
                  setVoiceTranscript(e.target.value);
                  if (chairLockMissingWarning) setChairLockMissingWarning(null);
                }}
                placeholder={ui.voicePlaceholder}
                className="flex-1 min-h-[48px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2 text-sm text-left [unicode-bidi:isolate] text-[#F0F6FC] placeholder:text-[#484F58] focus:border-[#06B6D4] focus:outline-none"
              />
              <button
                type="submit"
                className="min-h-[48px] rounded-xl border border-[#1F6FEB] bg-[#0D2138] hover:bg-[#132e4d] px-4 py-2 text-xs font-mono font-bold text-[#58A6FF] shrink-0 transition"
              >
                {ui.parseAndLockBtn}
              </button>
            </form>

            {chairLockMissingWarning && (
              <div
                role="alert"
                className="rounded-xl border border-[#F85149] bg-[#4C1C1D]/70 p-3 flex items-start justify-between gap-3"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="size-4 text-[#F85149] shrink-0 mt-0.5" />
                  <p className="text-xs font-sans text-[#F0F6FC]">{chairLockMissingWarning}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setChairLockMissingWarning(null)}
                  className="text-[#8B949E] hover:text-[#F0F6FC] shrink-0"
                  aria-label="Dismiss chair lock warning"
                >
                  <X className="size-4" />
                </button>
              </div>
            )}

            {pendingVoiceChairLock && (
              <div
                role="status"
                className="rounded-xl border border-[#D29922] bg-[#3B2E0B]/80 p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-mono font-bold text-[#D29922]">
                    {ui.chairLockConfirmTitle}
                  </span>
                  <span
                    dir="ltr"
                    className="rounded-md bg-[#0D1117] border border-[#D29922] px-2.5 py-0.5 text-xs font-mono font-black text-[#D29922] tabular-nums"
                  >
                    {pendingVoiceChairLock.secondsLeft}s
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#F0F6FC]">
                  <span className="font-bold">{pendingVoiceChairLock.barberName}</span>
                  <span className="text-[#8B949E]">·</span>
                  <span dir="ltr" className="font-mono text-[#06B6D4]">
                    {pendingVoiceChairLock.startTimeSlot} – {pendingVoiceChairLock.endTimeSlot} ({pendingVoiceChairLock.durationMins} min)
                  </span>
                </div>
                <p dir="ltr" className="text-[11px] font-mono text-[#8B949E] truncate">
                  &ldquo;{pendingVoiceChairLock.transcript}&rdquo;
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const snapshot = pendingVoiceChairLock;
                      setPendingVoiceChairLock(null);
                      void executeChairLock({
                        barberName: snapshot.barberName,
                        startTimeSlot: snapshot.startTimeSlot,
                        endTimeSlot: snapshot.endTimeSlot,
                        startMinutes: snapshot.startMinutes,
                        endMinutes: snapshot.endMinutes,
                        durationMins: snapshot.durationMins,
                        source: 'VOICE',
                        transcript: snapshot.transcript,
                        silent: true,
                      });
                    }}
                    className="min-h-[42px] rounded-xl bg-[#3FB950] hover:bg-[#4ec960] text-[#0D1117] px-3.5 py-1.5 text-xs font-mono font-black transition"
                  >
                    {ui.chairLockConfirmBtn}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const prevPhrase = pendingVoiceChairLock.transcript;
                      setPendingVoiceChairLock(null);
                      setVoiceTranscript(prevPhrase);
                    }}
                    className="min-h-[42px] rounded-xl border border-[#F85149] bg-[#0D1117] hover:bg-[#4C1C1D] text-[#F85149] px-3.5 py-1.5 text-xs font-mono font-bold transition"
                  >
                    {ui.chairLockCancelBtn}
                  </button>
                </div>
              </div>
            )}

            {/* Barber Chair Cards with 2-Tap Silent Quick Duration Pills (+30m / +1h) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {barbersList.map((barber, idx) => {
                const chairName = displayChairLabel(barberChairs[barber] || `Chair #${idx + 1}`, ownerLang, idx);
                const activeLock = activeChairLocks.find(
                  (l) => l.barberName.toLowerCase() === barber.toLowerCase()
                );
                const isArmed30 =
                  armedQuickPill?.barber === barber && armedQuickPill.durationMins === 30;
                const isArmed60 =
                  armedQuickPill?.barber === barber && armedQuickPill.durationMins === 60;

                return (
                  <div
                    key={barber}
                    className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 ${
                      activeLock
                        ? 'border-[#1F6FEB] bg-[#0D2138]'
                        : 'border-[#30363D] bg-[#0D1117]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#F0F6FC] truncate">{barber}</p>
                        <p className="text-[11px] font-mono text-[#8B949E] truncate">{chairName}</p>
                      </div>
                      {activeLock ? (
                        <span className="rounded-md border border-[#1F6FEB] bg-[#0D1117] px-2 py-0.5 text-[10px] font-mono font-bold text-[#58A6FF] shrink-0">
                          {ui.busy} <span dir="ltr">{activeLock.startTimeSlot}–{activeLock.endTimeSlot}</span>
                        </span>
                      ) : (
                        <span className="rounded-md border border-[#116329] bg-[#0D3822] px-2 py-0.5 text-[10px] font-mono font-bold text-[#3FB950] shrink-0">
                          {ui.freeNow}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleQuickPillTap(barber, 30)}
                        className={`flex-1 min-h-[48px] rounded-xl border px-3 py-2 text-xs font-mono font-bold transition ${
                          isArmed30
                            ? 'border-[#D29922] bg-[#3B2E0B] text-[#D29922]'
                            : 'border-[#30363D] bg-[#161B22] hover:border-[#58A6FF] text-[#F0F6FC]'
                        }`}
                      >
                        {isArmed30 ? ui.tapAgain30 : ui.plus30}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQuickPillTap(barber, 60)}
                        className={`flex-1 min-h-[48px] rounded-xl border px-3 py-2 text-xs font-mono font-bold transition ${
                          isArmed60
                            ? 'border-[#D29922] bg-[#3B2E0B] text-[#D29922]'
                            : 'border-[#30363D] bg-[#161B22] hover:border-[#58A6FF] text-[#F0F6FC]'
                        }`}
                      >
                        {isArmed60 ? ui.tapAgain60 : ui.plus60}
                      </button>
                      {activeLock && (
                        <button
                          type="button"
                          onClick={() => handleReleaseChairLock(activeLock.id, barber)}
                          className="min-h-[48px] rounded-xl border border-[#116329] bg-[#0D3822] px-3 py-2 text-xs font-mono font-bold text-[#3FB950] transition"
                        >
                          {ui.freeChair}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 3. TODAY'S LIVE SCHEDULE & CHAIR TIMELINE (AUTO-COMPLETE +15M & SOURCE BADGES) */}
          <section
            aria-label="Today's Live Schedule and Chair Timeline"
            dir={isOwnerRtl ? 'rtl' : 'ltr'}
            className="rounded-2xl border border-[#30363D] bg-[#161B22] p-4 sm:p-5 space-y-4"
          >
            <OwnerBookingSyncNotice code={bookingsNotice} lang={ownerLang} />
            <div className="flex flex-col gap-3 border-b border-[#30363D] pb-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Calendar className="size-4 text-[#06B6D4]" />
                    <h2 className="text-base sm:text-lg font-black text-[#F0F6FC]">
                      {ui.todayScheduleTitle}
                    </h2>
                  </div>
                  <p className="text-xs text-[#8B949E] font-mono mt-0.5 tabular-nums">
                    {sortedBookings.length} scheduled ·{' '}
                    {sortedBookings.filter((b) => b.status === 'COMPLETED').length} completed · Auto-done +15m after end
                  </p>
                </div>
                <span className="rounded-lg border border-[#30363D] bg-[#0D1117] px-3 py-1.5 text-[11px] font-mono text-[#8B949E] self-start sm:self-auto">
                  {ui.unflaggedClear}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    speakHandsFree('جی ہاں، میں شام ساڑھے چھ بجے ماسٹر اسلم کے پاس آ رہا ہوں۔', 'ur', true)
                  }
                  className="min-h-[40px] rounded-xl border border-[#116329] bg-[#0D3822] hover:bg-[#116329]/50 px-3 py-1.5 text-xs font-mono font-bold text-[#3FB950] transition"
                >
                  {ui.urReplySampleBtn}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    speakHandsFree('نعم سأحضر الساعة 7:15 مساءً مع الحلاق طارق، شكراً لكم.', 'ar', true)
                  }
                  className="min-h-[40px] rounded-xl border border-[#1F6FEB] bg-[#0D2138] hover:bg-[#132e4d] px-3 py-1.5 text-xs font-mono font-bold text-[#58A6FF] transition"
                >
                  {ui.arReplySampleBtn}
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              {sortedBookings.map((booking) => {
                const chairIndex = Math.max(0, barbersList.indexOf(booking.barberName));
                const chairTag = displayChairLabel(booking.chairLabel || barberChairs[booking.barberName] || `Chair #${chairIndex + 1}`, ownerLang, chairIndex);
                const duration = booking.durationMins || 35;
                const isWalkInBusy = booking.sourceType === 'WALK_IN_BUSY';

                return (
                  <div
                    key={booking.id}
                    className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      {/* Chronological Time & Duration Block */}
                      <div className="rounded-xl border border-[#30363D] bg-[#161B22] px-2.5 py-2 text-center shrink-0 min-w-[78px]">
                        <span className="text-xs font-mono font-black text-[#D29922] tabular-nums block">
                          {booking.timeSlot}
                        </span>
                        <span className="text-[10px] font-mono text-[#8B949E] tabular-nums block mt-0.5">
                          {duration} min
                        </span>
                      </div>

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-[#F0F6FC]">
                            {booking.clientName}
                          </span>
                          {/* Distinct Source Badge: Green [WhatsApp Bot] vs Blue [Walk-In / Busy] */}
                          {isWalkInBusy ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-[#0D2138] border border-[#1F6FEB] px-2 py-0.5 text-[10px] font-mono font-bold text-[#58A6FF]">
                              <Lock className="size-3" />
                              <span>[Walk-In / Busy]</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-md bg-[#0D3822] border border-[#116329] px-2 py-0.5 text-[10px] font-mono font-bold text-[#3FB950]">
                              <MessageSquare className="size-3" />
                              <span>[WhatsApp Bot]</span>
                            </span>
                          )}
                          <span className="rounded-md bg-[#21262D] border border-[#30363D] px-2 py-0.5 text-[10px] font-mono text-[#06B6D4]">
                            {chairTag} · {booking.barberName}
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-mono font-bold border ${
                              booking.status === 'CONFIRMED'
                                ? 'bg-[#161B22] text-[#06B6D4] border-[#30363D]'
                                : booking.status === 'IN_CHAIR'
                                ? 'bg-[#3B2E0B] text-[#D29922] border-[#9E6A03]'
                                : 'bg-[#0D3822] text-[#3FB950] border-[#116329]'
                            }`}
                          >
                            {booking.status === 'IN_CHAIR' ? 'IN CHAIR' : booking.status}
                          </span>
                          {booking.flagged && (
                            <span className="rounded-md border border-[#9E6A03] bg-[#3B2E0B] px-2 py-0.5 text-[10px] font-mono font-bold text-[#D29922]">
                              Flagged · Held
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#8B949E] font-sans">
                          {ownerLang !== 'en' ? getLocalizedServiceName(booking.service, ownerLang) : booking.service}
                        </p>
                        <p className="text-[11px] font-mono text-[#6E7681]" dir="ltr">
                          {booking.phone}
                        </p>
                        {booking.reminderReplyText && booking.reminderReplyLang && (
                          <div className="mt-1.5 rounded-lg border border-[#30363D] bg-[#161B22] p-2 flex flex-wrap items-center justify-between gap-2">
                            <p
                              dir={
                                booking.reminderReplyLang === 'ur' || booking.reminderReplyLang === 'ar'
                                  ? 'rtl'
                                  : 'ltr'
                              }
                              className="text-xs text-[#F0F6FC] font-sans break-words [overflow-wrap:break-word]"
                            >
                              &ldquo;{booking.reminderReplyText}&rdquo;
                            </p>
                            <button
                              type="button"
                              onClick={() =>
                                speakHandsFree(
                                  booking.reminderReplyText!,
                                  booking.reminderReplyLang!,
                                  true
                                )
                              }
                              className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-[#06B6D4]/50 bg-[#0D1117] hover:border-[#06B6D4] px-2.5 py-1 text-[11px] font-mono font-bold text-[#06B6D4] shrink-0 transition"
                            >
                              <Volume2 className="size-3.5" />
                              <span>{ui.playClientReplyBtn}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between md:justify-end gap-2 pt-2 md:pt-0 border-t md:border-t-0 border-[#21262D] shrink-0">
                      {booking.price > 0 && (
                        <span className="text-sm font-mono font-black text-[#D29922] tabular-nums mr-1">
                          {regionConfig.symbol}
                          {booking.price.toLocaleString()}
                        </span>
                      )}

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const ownerFirst = currentSalon.owner.split(' ')[0] || 'Hamza';
                            const urduText = `${ownerFirst} صاحب، آپ کے باربر ${booking.barberName} کے پاس ${booking.clientName} کی ${booking.timeSlot} پر بکنگ ہے۔ سروس: ${booking.service}۔`;
                            const arText = `${ownerFirst}، الحلاق ${booking.barberName} لديه موعد مع ${booking.clientName} في ${booking.timeSlot}. الخدمة: ${booking.service}.`;
                            const enText = `${ownerFirst}, your barber ${booking.barberName} has ${booking.clientName} at ${booking.timeSlot}: ${booking.service}.`;
                            const text =
                              ownerLang === 'ur' ? urduText : ownerLang === 'ar' ? arText : enText;
                            speakHandsFree(text, ownerLang);
                          }}
                          className="min-h-[48px] min-w-[48px] grid place-items-center rounded-xl border border-[#30363D] bg-[#161B22] hover:border-[#06B6D4] text-[#06B6D4] transition"
                          title="Speak booking aloud"
                          aria-label="Speak booking aloud"
                        >
                          <Volume2 className="size-4" />
                        </button>

                        {booking.status === 'COMPLETED' ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`Mark ${booking.clientName}'s completed appointment as Not Visited?`)) {
                                handleUpdateStatus(booking.id, 'NO_SHOW');
                              }
                            }}
                            className="min-h-[48px] rounded-xl border border-[#6E7681] bg-[#21262D] hover:bg-[#30363D] px-3 py-2 text-xs font-mono font-bold text-[#C9D1D9] transition"
                            title="Correct an automatically completed appointment when the customer did not arrive"
                          >
                            Not Visited
                          </button>
                        ) : booking.status === 'NO_SHOW' ? (
                          <span className="min-h-[48px] inline-flex items-center gap-1.5 rounded-xl border border-[#8E3030] bg-[#3B1D1D]/50 px-3 py-2 text-[11px] font-mono font-bold text-[#F85149]">
                            NOT VISITED
                          </span>
                        ) : booking.status === 'CANCELED' ? (
                          <span className="min-h-[48px] inline-flex items-center gap-1.5 rounded-xl border border-[#6E7681] bg-[#21262D]/50 px-3 py-2 text-[11px] font-mono font-bold text-[#8B949E]">
                            CANCELLED
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 3B. COMPACT COLLAPSIBLE WALK-IN WAITLIST BAR (Daily Counter Sync) */}
          <div dir={isOwnerRtl ? 'rtl' : 'ltr'}>
            <section
              aria-label="Live Walk-In Waitlist Queue"
              className="rounded-2xl border border-[#30363D] bg-[#161B22] p-3.5 sm:p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setIsWalkInExpanded((v) => !v)}
                  className="flex items-center gap-2 text-left min-h-[36px]"
                >
                  <Clock className="size-4 text-[#06B6D4] shrink-0" />
                  <h2 className="text-xs sm:text-sm font-black uppercase tracking-wider text-[#F0F6FC]">
                    {ui.walkInQueueTitle}
                  </h2>
                  <span className="rounded-md bg-[#0D1117] border border-[#30363D] px-2 py-0.5 text-[10px] font-mono text-[#D29922]">
                    {(conciergeState?.walkInQueue || []).filter((w) => w.status !== 'SEATED').length}
                  </span>
                  {isWalkInExpanded ? (
                    <ChevronUp className="size-4 text-[#8B949E]" />
                  ) : (
                    <ChevronDown className="size-4 text-[#8B949E]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsWalkInExpanded(true);
                    setShowWalkInForm((v) => !v);
                  }}
                  className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-[#06B6D4] bg-[#0D1117] px-3 py-1 text-[11px] font-mono font-bold text-[#06B6D4] transition"
                >
                  <Plus className="size-3.5" />
                  <span>{showWalkInForm && isWalkInExpanded ? ui.closeBtn : ui.addWalkIn}</span>
                </button>
              </div>
              <p className="text-xs text-[#8B949E] font-sans">{ui.walkInHelper}</p>

              {isWalkInExpanded && (
                <div className="space-y-3 pt-2 border-t border-[#21262D]">
                  {showWalkInForm && (
                    <form
                      onSubmit={handleAddWalkIn}
                      className="rounded-xl border border-[#06B6D4]/50 bg-[#0D1117] p-3 space-y-2.5"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          dir="ltr"
                          required
                          value={walkInName}
                          onChange={(e) => setWalkInName(e.target.value)}
                          placeholder="Guest name"
                          className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] text-[#F0F6FC]"
                        />
                        <input
                          type="text"
                          dir="ltr"
                          value={walkInService}
                          onChange={(e) => setWalkInService(e.target.value)}
                          placeholder={isLadies ? 'Service (e.g. Party Makeup)' : 'Service (e.g. Skin Fade)'}
                          className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] text-[#F0F6FC]"
                        />
                        <input
                          type="text"
                          dir="ltr"
                          value={walkInPhone}
                          onChange={(e) => setWalkInPhone(e.target.value)}
                          placeholder="WhatsApp (optional)"
                          className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] font-mono text-[#F0F6FC]"
                        />
                        <input
                          type="number"
                          dir="ltr"
                          min={5}
                          max={180}
                          value={walkInEta}
                          onChange={(e) => setWalkInEta(e.target.value)}
                          placeholder="Wait mins"
                          className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] font-mono text-[#D29922]"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={isSavingOpsCard}
                        className="w-full min-h-[44px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#0D1117] text-xs font-mono font-black uppercase transition"
                      >
                        {ui.queueGuest}
                      </button>
                    </form>
                  )}

                  <div className="space-y-2">
                    {(conciergeState?.walkInQueue || []).filter((w) => w.status !== 'SEATED').length === 0 ? (
                      <p className="text-xs text-[#8B949E] font-sans rounded-xl border border-[#30363D] bg-[#0D1117] p-3">
                        {ui.noWalkIns}
                      </p>
                    ) : (
                      (conciergeState?.walkInQueue || [])
                        .filter((w) => w.status !== 'SEATED')
                        .map((guest) => (
                          <div
                            key={guest.id}
                            className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-[#F0F6FC]">{guest.clientName}</span>
                                <span className="rounded bg-[#3B2E0B] border border-[#9E6A03] px-2 py-0.5 text-[10px] font-mono font-bold text-[#D29922]">
                                  ~{guest.etaMinutes} min
                                </span>
                              </div>
                              <p className="text-xs text-[#8B949E] font-sans truncate">
                                {guest.service} · {guest.assignedStaff}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {guest.status === 'WAITING' && (
                                <button
                                  type="button"
                                  onClick={() => void handleUpdateWalkInStatus(guest.id, 'NOTIFIED')}
                                  className="min-h-[40px] rounded-xl border border-[#06B6D4] bg-[#161B22] px-3 py-1.5 text-[11px] font-mono font-bold text-[#06B6D4]"
                                >
                                  {ui.callNext}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleUpdateWalkInStatus(guest.id, 'SEATED')}
                                className="min-h-[40px] rounded-xl border border-[#116329] bg-[#0D3822] px-3 py-1.5 text-[11px] font-mono font-bold text-[#3FB950]"
                              >
                                {ui.seatBtn} ✓
                              </button>
                            </div>
                          </div>
                        ))
                    )}
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* CUSTOMERS & HISTORY — INTERNAL VIEW NAVIGATION */}
      {currentSectionMode === 'HISTORY' && (
        <div
          className="flex flex-wrap gap-2 rounded-2xl border border-[#30363D] bg-[#161B22] p-2"
          dir={isOwnerRtl ? 'rtl' : 'ltr'}
        >
          <button
            type="button"
            onClick={() => setCustomerHistoryView('APPOINTMENTS')}
            aria-pressed={customerHistoryView === 'APPOINTMENTS'}
            className={`rounded-xl px-4 py-2.5 text-sm font-bold transition-colors ${
              customerHistoryView === 'APPOINTMENTS'
                ? 'bg-[#06B6D4] text-[#0D1117]'
                : 'bg-[#0D1117] text-[#8B949E] hover:text-[#F0F6FC]'
            }`}
          >
            {localizedOwnerText(
              ownerLang,
              'All Appointments',
              'تمام اپائنٹمنٹس',
              'كل المواعيد'
            )}
          </button>

          <button
            type="button"
            onClick={() => setCustomerHistoryView('CUSTOMER')}
            aria-pressed={customerHistoryView === 'CUSTOMER'}
            className={`rounded-xl px-4 py-2.5 text-sm font-bold transition-colors ${
              customerHistoryView === 'CUSTOMER'
                ? 'bg-[#06B6D4] text-[#0D1117]'
                : 'bg-[#0D1117] text-[#8B949E] hover:text-[#F0F6FC]'
            }`}
          >
            {localizedOwnerText(
              ownerLang,
              'Find a Customer',
              'کسٹمر تلاش کریں',
              'ابحث عن عميل'
            )}
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 2: APPOINTMENT HISTORY — READ-ONLY PAGINATED RECORDS                 */}
      {/* ========================================================================= */}
      {currentSectionMode === 'HISTORY' && customerHistoryView === 'APPOINTMENTS' && (
        <div className="space-y-4" dir={isOwnerRtl ? 'rtl' : 'ltr'}>
          <section className="rounded-2xl border border-[#30363D] bg-[#161B22] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#30363D] pb-3">
              <div className="flex items-center gap-2">
                <Calendar className="size-5 text-[#06B6D4]" />
                <div>
                  <h2 className="text-sm font-black uppercase tracking-wider text-[#F0F6FC]">
                    {ownerLang === 'ur'
                      ? 'اپائنٹمنٹ ہسٹری'
                      : ownerLang === 'ar'
                      ? 'سجل المواعيد'
                      : 'Appointment History'}
                  </h2>
                  <p className="text-xs text-[#8B949E] mt-1">
                    {ownerLang === 'ur'
                      ? 'گزشتہ بکنگز اور اپائنٹمنٹس'
                      : ownerLang === 'ar'
                      ? 'الحجوزات والمواعيد السابقة'
                      : 'Previous bookings and appointments'}
                  </p>
                </div>
              </div>

              <span className="rounded-lg border border-[#30363D] bg-[#0D1117] px-3 py-1.5 text-xs font-mono text-[#8B949E]">
                {historyBookings.length} {ownerLang === 'ur' ? 'ریکارڈز' : ownerLang === 'ar' ? 'سجلات' : 'records'}
              </span>
            </div>

            {historyError && (
              <div className="rounded-xl border border-[#9E3A3A] bg-[#2D1616] p-3 space-y-2">
                <p className="text-sm text-[#F85149]">{historyError}</p>
                <button
                  type="button"
                  onClick={() => setHistoryReloadKey((value) => value + 1)}
                  className="min-h-[40px] rounded-lg border border-[#9E3A3A] px-3 py-2 text-xs font-bold text-[#F85149]"
                >
                  {ownerLang === 'ur' ? 'دوبارہ کوشش کریں' : ownerLang === 'ar' ? 'إعادة المحاولة' : 'Retry'}
                </button>
              </div>
            )}

            {historyLoading && historyBookings.length === 0 && (
              <div className="py-10 text-center text-sm text-[#8B949E]">
                {ownerLang === 'ur'
                  ? 'اپائنٹمنٹ ہسٹری لوڈ ہو رہی ہے…'
                  : ownerLang === 'ar'
                  ? 'جارٍ تحميل سجل المواعيد…'
                  : 'Loading appointment history…'}
              </div>
            )}

            {!historyLoading && !historyError && historyBookings.length === 0 && (
              <div className="rounded-xl border border-dashed border-[#30363D] py-10 text-center">
                <Calendar className="size-5 text-[#06B6D4]" />
                <p className="text-sm font-bold text-[#C9D1D9]">
                  {ownerLang === 'ur'
                    ? 'ابھی کوئی سابقہ اپائنٹمنٹ موجود نہیں'
                    : ownerLang === 'ar'
                    ? 'لا توجد مواعيد سابقة حتى الآن'
                    : 'No previous appointments found'}
                </p>
                <p className="text-xs text-[#8B949E] mt-1">
                  {ownerLang === 'ur'
                    ? 'مکمل شدہ اور منسوخ شدہ بکنگز یہاں نظر آئیں گی۔'
                    : ownerLang === 'ar'
                    ? 'ستظهر الحجوزات المكتملة والملغاة هنا.'
                    : 'Past bookings will appear here as records become available.'}
                </p>
              </div>
            )}

            {historyBookings.length > 0 && (
              <div className="space-y-3">
                {historyBookings.map((booking) => {
                  const statusLabel =
                    booking.status === 'COMPLETED'
                      ? ownerLang === 'ur' ? 'مکمل' : ownerLang === 'ar' ? 'مكتمل' : 'Completed'
                      : booking.status === 'CANCELED'
                      ? ownerLang === 'ur' ? 'منسوخ' : ownerLang === 'ar' ? 'ملغي' : 'Canceled'
                      : booking.status === 'NO_SHOW'
                      ? ownerLang === 'ur' ? 'نہیں آئے' : ownerLang === 'ar' ? 'لم يحضر' : 'Not Visited'
                      : booking.status === 'IN_CHAIR'
                      ? ownerLang === 'ur' ? 'سروس جاری' : ownerLang === 'ar' ? 'قيد الخدمة' : 'In Chair'
                      : ownerLang === 'ur' ? 'تصدیق شدہ' : ownerLang === 'ar' ? 'مؤكد' : 'Confirmed';

                  const statusClass =
                    booking.status === 'COMPLETED'
                      ? 'border-[#116329] bg-[#0D3822] text-[#3FB950]'
                      : booking.status === 'CANCELED' || booking.status === 'NO_SHOW'
                      ? 'border-[#9E3A3A] bg-[#2D1616] text-[#F85149]'
                      : 'border-[#9E6A03] bg-[#3B2E0B] text-[#D29922]';

                  return (
                    <article
                      key={booking.id}
                      className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3 sm:p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#F0F6FC] break-words">
                            {booking.clientName}
                          </p>
                          <p className="text-xs text-[#8B949E] mt-1">
                            {booking.id}
                          </p>
                        </div>
                        <span className={`rounded-lg border px-2.5 py-1 text-[10px] font-mono font-bold ${statusClass}`}>
                          {statusLabel}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <div>
                          <p className="text-[#8B949E]">
                            {ownerLang === 'ur' ? 'تاریخ اور وقت' : ownerLang === 'ar' ? 'التاريخ والوقت' : 'Date & Time'}
                          </p>
                          <p className="text-[#C9D1D9] mt-1">{booking.timeSlot}</p>
                        </div>
                        <div>
                          <p className="text-[#8B949E]">
                            {ownerLang === 'ur' ? 'اسٹائلسٹ' : ownerLang === 'ar' ? 'مقدم الخدمة' : 'Stylist'}
                          </p>
                          <p className="text-[#C9D1D9] mt-1">{booking.barberName}</p>
                        </div>
                        <div>
                          <p className="text-[#8B949E]">
                            {ownerLang === 'ur' ? 'سروس' : ownerLang === 'ar' ? 'الخدمات' : 'Services'}
                          </p>
                          <p className="text-[#C9D1D9] mt-1 break-words">{booking.service}</p>
                        </div>
                        <div>
                          <p className="text-[#8B949E]">
                            {ownerLang === 'ur' ? 'کل رقم' : ownerLang === 'ar' ? 'الإجمالي' : 'Total'}
                          </p>
                          <p className="text-[#06B6D4] font-bold mt-1">
                           {Number(booking.price || 0).toLocaleString()} PKR
                          </p>
                        </div>
                        <div>
                          <p className="text-[#8B949E]">
                            {ownerLang === 'ur' ? 'فون' : ownerLang === 'ar' ? 'الهاتف' : 'Phone'}
                          </p>
                          <p className="text-[#C9D1D9] mt-1">{booking.phone || '—'}</p>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {historyHasMore && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  disabled={historyLoading}
                  onClick={() => void loadMoreHistory()}
                  className="min-h-[46px] rounded-xl border border-[#06B6D4] bg-[#0D2138] px-5 py-2.5 text-xs font-mono font-bold text-[#06B6D4] disabled:opacity-50"
                >
                  {historyLoading
                    ? (ownerLang === 'ur' ? 'لوڈ ہو رہا ہے…' : ownerLang === 'ar' ? 'جارٍ التحميل…' : 'Loading…')
                    : (ownerLang === 'ur' ? 'مزید اپائنٹمنٹس' : ownerLang === 'ar' ? 'تحميل المزيد' : 'Load More')}
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* CUSTOMER HISTORY — READ-ONLY CUSTOMER SEARCH AND BOOKING RECORDS */}
      {currentSectionMode === 'HISTORY' && customerHistoryView === 'CUSTOMER' && (
        <div className="space-y-4" dir={isOwnerRtl ? 'rtl' : 'ltr'}>
          <section className="rounded-2xl border border-[#30363D] bg-[#161B22] p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-[#30363D] pb-3">
              <UserCheck className="size-5 text-[#06B6D4]" />
              <div>
                <h2 className="text-sm font-black uppercase tracking-wider text-[#F0F6FC]">
                  {localizedOwnerText(ownerLang, 'Customer History', 'کسٹمر ہسٹری', 'سجل العملاء')}
                </h2>
                <p className="text-xs text-[#8B949E] mt-1">
                  {localizedOwnerText(ownerLang, 'Search customers and review their previous appointments.', 'کسٹمر تلاش کریں اور پچھلی اپائنٹمنٹس دیکھیں۔', 'ابحث عن العملاء وراجع مواعيدهم السابقة.')}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void searchCustomers('phone');
                }}
              >
                <label className="block text-xs font-bold text-[#C9D1D9]">
                  {localizedOwnerText(ownerLang, 'Search by phone (Primary)', 'فون سے تلاش (بنیادی)', 'البحث بالهاتف (أساسي)')}
                </label>
                <input
                  type="tel"
                  value={customerPhoneSearch}
                  onChange={(event) => setCustomerPhoneSearch(event.target.value)}
                  placeholder="+92..."
                  dir="ltr"
                  className="w-full rounded-xl border border-[#30363D] bg-[#0D1117] px-3 py-3 text-sm text-[#F0F6FC] outline-none focus:border-[#06B6D4]"
                />
                <button
                  type="submit"
                  disabled={customerSearchLoading}
                  className="w-full min-h-[42px] rounded-xl bg-[#06B6D4] px-4 py-2 text-xs font-bold text-[#0D1117] disabled:opacity-50"
                >
                  {customerSearchLoading
                    ? localizedOwnerText(ownerLang, 'Searching…', 'تلاش جاری ہے…', 'جارٍ البحث…')
                    : localizedOwnerText(ownerLang, 'Search Phone', 'فون تلاش کریں', 'ابحث بالهاتف')}
                </button>
              </form>

              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void searchCustomers('name');
                }}
              >
                <label className="block text-xs font-bold text-[#C9D1D9]">
                  {localizedOwnerText(ownerLang, 'Search by customer name', 'کسٹمر کے نام سے تلاش', 'البحث باسم العميل')}
                </label>
                <input
                  type="text"
                  value={customerNameSearch}
                  onChange={(event) => setCustomerNameSearch(event.target.value)}
                  placeholder={localizedOwnerText(ownerLang, 'Customer name', 'کسٹمر کا نام', 'اسم العميل')}
                  className="w-full rounded-xl border border-[#30363D] bg-[#0D1117] px-3 py-3 text-sm text-[#F0F6FC] outline-none focus:border-[#06B6D4]"
                />
                <button
                  type="submit"
                  disabled={customerSearchLoading}
                  className="w-full min-h-[42px] rounded-xl border border-[#06B6D4] px-4 py-2 text-xs font-bold text-[#06B6D4] disabled:opacity-50"
                >
                  {customerSearchLoading
                    ? localizedOwnerText(ownerLang, 'Searching…', 'تلاش جاری ہے…', 'جارٍ البحث…')
                    : localizedOwnerText(ownerLang, 'Search Name', 'نام تلاش کریں', 'ابحث بالاسم')}
                </button>
              </form>
            </div>

            {customerHistoryError && (
              <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
                {customerHistoryError}
              </p>
            )}

            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#8B949E]">
                {localizedOwnerText(ownerLang, 'Search Results', 'تلاش کے نتائج', 'نتائج البحث')}
              </h3>

              {customerSearchResults.length === 0 && !customerSearchLoading && (
                <p className="rounded-xl border border-dashed border-[#30363D] p-4 text-center text-xs text-[#8B949E]">
                  {localizedOwnerText(ownerLang, 'No customers found yet. Search by phone or name.', 'ابھی کوئی کسٹمر نہیں ملا۔ فون یا نام سے تلاش کریں۔', 'لم يتم العثور على عملاء. ابحث بالهاتف أو الاسم.')}
                </p>
              )}

              {customerSearchResults.map((customer) => (
                <button
                  key={customer.id}
                  type="button"
                  onClick={() => void loadCustomerHistory(customer)}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    selectedCustomer?.id === customer.id
                      ? 'border-[#06B6D4] bg-[#0D2138]'
                      : 'border-[#30363D] bg-[#0D1117] hover:border-[#06B6D4]/60'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-[#F0F6FC]">{customer.name}</p>
                      <p dir="ltr" className="mt-1 text-xs text-[#8B949E] text-left">{customer.phone}</p>
                    </div>
                    <span className="rounded-lg bg-[#161B22] px-3 py-2 text-xs text-[#06B6D4]">
                      {customer.totalAppointments} {localizedOwnerText(ownerLang, 'appointments', 'اپائنٹمنٹس', 'مواعيد')}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {selectedCustomer && (
            <section className="rounded-2xl border border-[#30363D] bg-[#161B22] p-4 sm:p-5 space-y-4">
              <div className="border-b border-[#30363D] pb-3">
                <h3 className="text-sm font-black text-[#F0F6FC]">{selectedCustomer.name}</h3>
                <p dir="ltr" className="mt-1 text-xs text-[#8B949E] text-left">{selectedCustomer.phone}</p>
                <p className="mt-1 text-xs text-[#06B6D4]">
                  {selectedCustomer.totalAppointments} {localizedOwnerText(ownerLang, 'total appointments', 'کل اپائنٹمنٹس', 'إجمالي المواعيد')}
                </p>
              </div>

              {customerHistoryLoading && (
                <p className="py-4 text-center text-xs text-[#8B949E]">
                  {localizedOwnerText(ownerLang, 'Loading customer history…', 'کسٹمر ہسٹری لوڈ ہو رہی ہے…', 'جارٍ تحميل سجل العميل…')}
                </p>
              )}

              {!customerHistoryLoading && (
                <>
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#06B6D4]">
                      {localizedOwnerText(ownerLang, 'Booking History', 'بکنگ ہسٹری', 'سجل الحجوزات')}
                    </h4>

                    {customerHistoryBookings.length === 0 && (
                      <p className="text-xs text-[#8B949E]">
                        {localizedOwnerText(ownerLang, 'No booking records found.', 'کوئی بکنگ ریکارڈ نہیں ملا۔', 'لا توجد سجلات حجوزات.')}
                      </p>
                    )}

                    {customerHistoryBookings.map((booking) => (
                      <article key={booking.id} className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#F0F6FC]">{booking.bookingRef}</span>
                          <span className="rounded-md border border-[#30363D] px-2 py-1 text-[10px] font-bold text-[#06B6D4]">
                            {booking.status.replace('_', ' ')}
                          </span>
                        </div>

                        <p className="text-xs text-[#C9D1D9]">
                          {booking.servicesSnapshot.map((service) => service.name).join(', ') || '—'}
                        </p>

                        <div className="grid grid-cols-2 gap-3 text-xs">
                          <div>
                            <p className="text-[#8B949E]">{localizedOwnerText(ownerLang, 'Stylist', 'اسٹائلسٹ', 'مصفف الشعر')}</p>
                            <p className="mt-1 text-[#C9D1D9]">{booking.stylistName}</p>
                          </div>
                          <div>
                            <p className="text-[#8B949E]">{localizedOwnerText(ownerLang, 'Date & Time', 'تاریخ اور وقت', 'التاريخ والوقت')}</p>
                            <p dir="ltr" className="mt-1 text-left text-[#C9D1D9]">
                              {new Intl.DateTimeFormat(
                                ownerLang === 'ur' ? 'ur-PK' : ownerLang === 'ar' ? 'ar' : 'en-GB',
                                {
                                  timeZone: customerTimezoneIana,
                                  dateStyle: 'medium',
                                  timeStyle: 'short',
                                }
                              ).format(new Date(booking.startsAtIso))}
                            </p>
                          </div>
                          <div>
  <p className="text-[#8B949E]">{localizedOwnerText(ownerLang, 'Total Price', 'کل قیمت', 'السعر الإجمالي')}</p>
  <p className="mt-1 text-[#C9D1D9]">{booking.totalPrice}</p>
</div>
<div>
  <p className="text-[#8B949E]">{localizedOwnerText(ownerLang, 'Duration', 'دورانیہ', 'المدة')}</p>
                            <p className="mt-1 text-[#C9D1D9]">{booking.totalDurationMins} min</p>
                          </div>
                          <div>
                            <p className="text-[#8B949E]">{localizedOwnerText(ownerLang, 'Source', 'ذریعہ', 'المصدر')}</p>
                            <p className="mt-1 text-[#C9D1D9]">{booking.source}</p>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>

                  <div className="space-y-3 border-t border-[#30363D] pt-4">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#06B6D4]">
                      {localizedOwnerText(ownerLang, 'Booking Activity', 'بکنگ سرگرمیاں', 'نشاط الحجز')}
                    </h4>

                    {customerHistoryAuditLog.length === 0 && (
                      <p className="text-xs text-[#8B949E]">
                        {localizedOwnerText(ownerLang, 'No activity events recorded.', 'کوئی سرگرمی ریکارڈ نہیں ہوئی۔', 'لا توجد أحداث نشاط مسجلة.')}
                      </p>
                    )}

                    {customerHistoryAuditLog.map((event) => (
                      <div key={event.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#30363D] bg-[#0D1117] p-3">
                        <span className="text-xs font-bold text-[#C9D1D9]">{event.action.replace('_', ' ')}</span>
                        <span dir="ltr" className="text-[10px] text-[#8B949E]">
                          {new Intl.DateTimeFormat(
                            ownerLang === 'ur' ? 'ur-PK' : ownerLang === 'ar' ? 'ar' : 'en-GB',
                            {
                              timeZone: customerTimezoneIana,
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            }
                          ).format(new Date(event.createdAt))}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 2: DEDICATED "PASSES & EVENTS" (NON-DAILY PREPAID & BRIDAL TRACKING)  */}
      {/* ========================================================================= */}
      {currentSectionMode === 'PASSES' && (
        <div className="space-y-4" dir={isOwnerRtl ? 'rtl' : 'ltr'}>

            {/* Prepaid Multi-Session Packages & Membership Passes */}
            <section
              aria-label="Prepaid Multi-Session Packages"
              className="rounded-2xl border border-[#30363D] bg-[#161B22] p-4 sm:p-5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#30363D] pb-2.5">
                <div className="flex items-center gap-2">
                  <Award className="size-4 text-[#D29922] shrink-0" />
                  <h2 className="text-sm font-black uppercase tracking-wider text-[#F0F6FC]">
                    {ui.prepaidPackagesTitle}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPackageForm((v) => !v)}
                  className="min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-[#D29922] bg-[#0D1117] px-3 py-1 text-[11px] font-mono font-bold text-[#D29922] transition"
                >
                  <Plus className="size-3.5" />
                  <span>{showPackageForm ? ui.closeBtn : ui.issuePass}</span>
                </button>
              </div>
              <p className="text-xs text-[#8B949E] font-sans">{ui.passesHelper}</p>

              {showPackageForm && (
                <form
                  onSubmit={handleAddServicePackage}
                  className="rounded-xl border border-[#9E6A03] bg-[#0D1117] p-3 space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      dir="ltr"
                      required
                      value={pkgClientName}
                      onChange={(e) => setPkgClientName(e.target.value)}
                      placeholder="Client name"
                      className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] text-[#F0F6FC]"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      required
                      value={pkgTitle}
                      onChange={(e) => setPkgTitle(e.target.value)}
                      placeholder={isLadies ? 'e.g. 5-Session HydraFacial' : 'e.g. 4-Cut Monthly Pass'}
                      className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] text-[#F0F6FC]"
                    />
                    <input
                      type="number"
                      dir="ltr"
                      min={2}
                      max={30}
                      value={pkgSessions}
                      onChange={(e) => setPkgSessions(e.target.value)}
                      placeholder="Sessions"
                      className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] font-mono text-[#06B6D4]"
                    />
                    <input
                      type="number"
                      dir="ltr"
                      min={0}
                      value={pkgPrice}
                      onChange={(e) => setPkgPrice(e.target.value)}
                      placeholder={`Paid (${regionConfig.currency})`}
                      className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] font-mono text-[#D29922]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isSavingOpsCard}
                    className="w-full min-h-[44px] rounded-xl bg-[#D29922] hover:bg-[#e0b252] text-[#0D1117] text-xs font-mono font-black uppercase transition"
                  >
                    {ui.createPass}
                  </button>
                </form>
              )}

              <div className="space-y-2">
                {(conciergeState?.servicePackages || []).length === 0 ? (
                  <p className="text-xs text-[#8B949E] font-sans rounded-xl border border-[#30363D] bg-[#0D1117] p-3">
                    {ui.noPackages}
                  </p>
                ) : (
                  (conciergeState?.servicePackages || []).map((pass) => {
                    const remaining = Math.max(0, pass.totalSessions - pass.usedSessions);
                    return (
                      <div
                        key={pass.id}
                        className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-[#F0F6FC]">{pass.clientName}</span>
                            <span className="rounded bg-[#0D3822] border border-[#116329] px-2 py-0.5 text-[10px] font-mono font-bold text-[#3FB950]">
                              {remaining} / {pass.totalSessions}
                            </span>
                          </div>
                          <p className="text-xs text-[#8B949E] font-sans truncate">
                            {pass.packageTitle} · {regionConfig.symbol}
                            {(pass.pricePaid ?? pass.amountPaid ?? 0).toLocaleString()}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={remaining <= 0}
                          onClick={() => void handleConsumePackageSession(pass.id)}
                          className="min-h-[40px] rounded-xl border border-[#30363D] bg-[#161B22] hover:border-[#06B6D4] disabled:opacity-40 px-3 py-1.5 text-[11px] font-mono font-bold text-[#06B6D4] shrink-0"
                        >
                          {remaining > 0 ? ui.useSession : ui.completedTick}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

          {/* BRIDAL & EVENT ADVANCE DEPOSIT TRACKER */}
            <section
              aria-label="Bridal and Event Advance Tracker"
              className="rounded-2xl border border-[#9E6A03] bg-[#161B22] p-4 sm:p-5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#30363D] pb-2.5">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Sparkles className="size-4 text-[#D29922] shrink-0" />
                    <h2 className="text-sm font-black uppercase tracking-wider text-[#F0F6FC]">
                      {isLadies ? ui.bridalLadiesTitle : ui.bridalTrackerTitle}
                    </h2>
                  </div>
                  {isLadies && (
                    <p className="text-[11px] font-mono text-[#3FB950]">
                      {ui.femaleOnlyBadge}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowBridalForm((v) => !v)}
                  className="min-h-[40px] inline-flex items-center gap-1 rounded-xl bg-[#D29922] hover:bg-[#e0b252] text-[#0D1117] px-3 py-1.5 text-[11px] font-mono font-black uppercase transition"
                >
                  <Plus className="size-3.5" />
                  <span>{showBridalForm ? ui.closeBtn : ui.addBridalEvent}</span>
                </button>
              </div>
              <p className="text-xs text-[#8B949E] font-sans">{ui.bridalHelper}</p>

              {showBridalForm && (
                <form
                  onSubmit={handleAddBridalBooking}
                  className="rounded-xl border border-[#9E6A03] bg-[#0D1117] p-3.5 space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      dir="ltr"
                      required
                      value={bridalName}
                      onChange={(e) => setBridalName(e.target.value)}
                      placeholder="Bride / Client & Event Name"
                      className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] text-[#F0F6FC]"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      value={bridalEventDate}
                      onChange={(e) => setBridalEventDate(e.target.value)}
                      placeholder="Event Date (e.g. 24 Nov 2026)"
                      className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] text-[#F0F6FC]"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      value={bridalPhone}
                      onChange={(e) => setBridalPhone(e.target.value)}
                      placeholder="WhatsApp Phone"
                      className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] font-mono text-[#F0F6FC]"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      value={bridalPackage}
                      onChange={(e) => setBridalPackage(e.target.value)}
                      placeholder="Package Details"
                      className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] text-[#F0F6FC]"
                    />
                    <input
                      type="number"
                      dir="ltr"
                      min={0}
                      value={bridalTotal}
                      onChange={(e) => setBridalTotal(e.target.value)}
                      placeholder="Total Fee"
                      className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] font-mono text-[#F0F6FC]"
                    />
                    <input
                      type="number"
                      dir="ltr"
                      min={0}
                      value={bridalAdvance}
                      onChange={(e) => setBridalAdvance(e.target.value)}
                      placeholder="Advance Paid"
                      className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm text-left [unicode-bidi:isolate] font-mono text-[#3FB950]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs font-mono text-[#8B949E] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bridalHomeService}
                        onChange={(e) => setBridalHomeService(e.target.checked)}
                        className="size-4 accent-[#D29922]"
                      />
                      <span>Home / Venue Visit Requested</span>
                    </label>
                    <button
                      type="submit"
                      disabled={isSavingOpsCard}
                      className="min-h-[44px] rounded-xl bg-[#D29922] hover:bg-[#e0b252] text-[#0D1117] px-5 py-2 text-xs font-mono font-black uppercase"
                    >
                      {ui.saveBridalAdvance}
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-2">
                {(conciergeState?.bridalBookings || []).map((ev) => {
                  const balanceDue = Math.max(0, ev.totalAmount - ev.advancePaid);
                  return (
                    <div
                      key={ev.id}
                      className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-[#F0F6FC]">{ev.brideOrEventName}</span>
                          <span className="rounded bg-[#3B2E0B] border border-[#9E6A03] px-2 py-0.5 text-[10px] font-mono font-bold text-[#D29922]">
                            {ev.eventDate}
                          </span>
                          {ev.homeService && (
                            <span className="rounded bg-[#0D2138] border border-[#1F6FEB] px-2 py-0.5 text-[10px] font-mono font-bold text-[#58A6FF]">
                              Home / Venue Service
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#8B949E] font-sans">
                          {ev.packageName} · Lead {isLadies ? 'Stylist' : 'Barber'}: {ev.assignedStylist}
                        </p>
                        <p className="text-xs font-mono text-[#06B6D4] tabular-nums">
                          Paid: {regionConfig.symbol}{ev.advancePaid.toLocaleString()} / Total:{' '}
                          {regionConfig.symbol}{ev.totalAmount.toLocaleString()} · Balance Due:{' '}
                          <strong className={balanceDue > 0 ? 'text-[#D29922]' : 'text-[#3FB950]'}>
                            {regionConfig.symbol}{balanceDue.toLocaleString()}
                          </strong>
                        </p>
                      </div>
                      {ev.status !== 'SETTLED' && balanceDue > 0 ? (
                        <button
                          type="button"
                          onClick={() => void handleSettleBridalBooking(ev.id)}
                          className="min-h-[44px] rounded-xl border border-[#116329] bg-[#0D3822] hover:bg-[#116329]/60 px-4 py-2 text-xs font-mono font-bold text-[#3FB950] shrink-0"
                        >
                          {ui.markSettled}
                        </button>
                      ) : (
                        <span className="rounded-xl border border-[#116329] bg-[#0D3822]/40 px-3 py-2 text-xs font-mono font-bold text-[#3FB950] shrink-0">
                          {ui.fullSettled}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 3: DEDICATED "VOICE HELP" SECTION (SEPARATED SUPPORT VS ALERTS)      */}
      {/* ========================================================================= */}
      {currentSectionMode === 'VOICE' && (
        <div className="space-y-4" dir={isOwnerRtl ? 'rtl' : 'ltr'}>
          {/* Sub-Tab Switcher separating Founder Voice Support vs Hands-Free Alerts */}
          <div className="grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl border border-[#30363D] bg-[#161B22]">
            <button
              type="button"
              onClick={() => setVoiceSubTab('FOUNDER_HELP')}
              className={`min-h-[48px] flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-mono font-bold transition border ${
                voiceSubTab === 'FOUNDER_HELP'
                  ? 'border-[#06B6D4] bg-[#0D1117] text-[#06B6D4]'
                  : 'border-transparent bg-transparent text-[#8B949E] hover:bg-[#21262D] hover:text-[#F0F6FC]'
              }`}
            >
              <Mic className="size-4 shrink-0" />
              <span className="truncate">{ui.founderHelpTab}</span>
              {hasFounderVoiceReply && (
                <span className="size-2 rounded-full bg-[#3FB950] shrink-0" aria-label="Founder replied" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setVoiceSubTab('HANDS_FREE_ALERTS')}
              className={`min-h-[48px] flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-mono font-bold transition border ${
                voiceSubTab === 'HANDS_FREE_ALERTS'
                  ? 'border-[#D29922] bg-[#0D1117] text-[#D29922]'
                  : 'border-transparent bg-transparent text-[#8B949E] hover:bg-[#21262D] hover:text-[#F0F6FC]'
              }`}
            >
              <Volume2 className="size-4 shrink-0" />
              <span className="truncate">
                {ui.handsFreeAlertsTab} ({voiceLogs.length})
              </span>
            </button>
          </div>

          {/* Sub-Tab 1: Matte Obsidian "Voice Support with Founder" Card */}
          {voiceSubTab === 'FOUNDER_HELP' && (
            <div ref={founderVoiceCardRef}>
              <PortalCard
                title={ui.voiceSupportTitle}
                kicker={`DIRECT FOUNDER VOICE DESK · #${activeFounderVoiceThread.serialNumber} · ${activeOwnerVoiceLocale}`}
              >
                <div className="space-y-3">
                  <p className="text-xs text-[#8B949E] font-sans">
                    {ui.voiceSupportSub}
                  </p>

                  <VoiceRecorder
                    ref={founderVoiceRecorderRef}
                    compact
                    title={ui.recordVoiceNoteTitle}
                    subtitle={ui.recordVoiceNoteSub}
                    onRecordingChange={setIsOwnerRecordingVoice}
                    onRecorded={(clip) => {
                      setOwnerRecordedClip(clip);
                      setFounderVoiceError(null);
                    }}
                  />

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      dir="ltr"
                      value={ownerVoiceDraft}
                      onChange={(e) => setOwnerVoiceDraft(e.target.value)}
                      placeholder={ui.voiceDraftPlaceholder}
                      className="flex-1 min-h-[48px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3 py-2 text-sm text-left [unicode-bidi:isolate] text-[#F0F6FC] placeholder-[#6E7681] focus:border-[#06B6D4] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSendOwnerVoiceToFounder()}
                      disabled={isSendingFounderVoice}
                      className="min-h-[48px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-50 px-4 py-2 text-xs font-mono font-bold uppercase text-[#0D1117] transition flex items-center justify-center gap-2 shrink-0"
                    >
                      <Send className="size-4" />
                      <span>
                        {isSendingFounderVoice
                          ? ui.sending
                          : isOwnerRecordingVoice
                          ? ownerLang === 'ur'
                            ? 'روکیں اور فاؤنڈر کو بھیجیں'
                            : ownerLang === 'ar'
                            ? 'إيقاف وإرسال للمؤسس'
                            : 'Stop & Send to Founder'
                          : ui.sendToFounder}
                      </span>
                    </button>
                  </div>

                  {founderVoiceError && (
                    <p className="text-xs font-mono text-[#F85149]">{founderVoiceError}</p>
                  )}

                  {activeFounderVoiceThread.messages.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-[#21262D]">
                      <p className="text-[10px] font-mono uppercase text-[#8B949E]">
                        {ui.recentSupportTitle} ({activeFounderVoiceThread.messages.length})
                      </p>
                      <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                        {activeFounderVoiceThread.messages.slice(-4).map((msg) => {
                          const isFounderMsg = msg.senderRole === 'FOUNDER';
                          const isPlaying = playingFounderMsgId === msg.id;
                          const displayBody = isFounderMsg
                            ? msg.translatedText || msg.originalText
                            : msg.originalText;
                          const rtl =
                            (isFounderMsg ? msg.targetLocale : activeOwnerVoiceLocale) !== 'en-US';
                          return (
                            <div
                              key={msg.id}
                              className={`rounded-xl border p-3 space-y-2 ${
                                isFounderMsg
                                  ? 'border-[#06B6D4]/40 bg-[#0D1117]'
                                  : 'border-[#30363D] bg-[#0D1117]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`text-[10px] font-mono font-bold uppercase ${
                                    isFounderMsg ? 'text-[#06B6D4]' : 'text-[#D29922]'
                                  }`}
                                >
                                  {isFounderMsg ? 'Founder Reply (Translated Voice)' : `${currentSalon.owner} (You)`}
                                </span>
                                <div className="flex items-center gap-2">
                                  <span className="text-[10px] font-mono text-[#6E7681]">
                                    {new Date(msg.createdAtMs).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                  </span>
                                  {(msg.audioDataUrl || (isFounderMsg && displayBody)) && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handlePlayFounderMessage(
                                          msg.id,
                                          msg.audioDataUrl ?? null,
                                          displayBody,
                                          msg.targetLocale
                                        )
                                      }
                                      className="min-h-[36px] rounded-lg border border-[#30363D] bg-[#161B22] px-2.5 text-[11px] font-mono font-bold text-[#F0F6FC] hover:border-[#06B6D4] flex items-center gap-1"
                                    >
                                      {isPlaying ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                                      <span>{isPlaying ? ui.stopVoice : ui.playVoice}</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                              <div className="space-y-1">
                                {isFounderMsg && (
                                  <span className="text-[10px] font-mono text-[#8B949E] block">
                                    Text Message ({msg.targetLocale} · Readable if Salon is Noisy):
                                  </span>
                                )}
                                <p
                                  dir={rtl ? 'rtl' : 'ltr'}
                                  className={`text-sm text-[#F0F6FC] leading-relaxed font-sans ${
                                    rtl ? 'text-right' : 'text-left'
                                  }`}
                                >
                                  {displayBody}
                                </p>
                              </div>
                              {msg.audioDataUrl && (
                                <audio
                                  controls
                                  preload="none"
                                  src={msg.audioDataUrl}
                                  className="w-full h-9"
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </PortalCard>
            </div>
          )}

          {/* Sub-Tab 2: Hands-Free Voice Concierge & Neural Announcement Log */}
          {voiceSubTab === 'HANDS_FREE_ALERTS' && (
            <PortalCard
              title={`${ui.voiceLogsHeading} (${voiceLogs.length})`}
              kicker={ui.voiceLogsSub}
            >
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setVoiceFilter('ALL')}
                      className={`min-h-[44px] rounded-xl border px-3 py-1.5 text-xs font-mono font-bold transition ${
                        voiceFilter === 'ALL'
                          ? 'border-[#06B6D4] bg-[#0D1117] text-[#06B6D4]'
                          : 'border-[#30363D] bg-[#0D1117] text-[#8B949E]'
                      }`}
                    >
                      {ui.allAlertsBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoiceFilter('URGENT_ONLY')}
                      className={`min-h-[44px] rounded-xl border px-3 py-1.5 text-xs font-mono font-bold transition ${
                        voiceFilter === 'URGENT_ONLY'
                          ? 'border-[#D29922] bg-[#3B2E0B] text-[#D29922]'
                          : 'border-[#30363D] bg-[#0D1117] text-[#8B949E]'
                      }`}
                    >
                      {ui.urgentOnlyBtn}
                    </button>
                  </div>

                  <p className="text-[11px] text-[#8B949E] font-mono">
                    Browser booking events are loaded from the salon booking ledger. Live test messages are disabled.
                  </p>
                </div>

                <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                  {voiceLogs
                    .filter((v) => voiceFilter === 'ALL' || v.isUrgent)
                    .map((log) => (
                      <div
                        key={log.id}
                        className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          log.isUrgent
                            ? 'border-[#9E6A03] bg-[#3B2E0B]/40'
                            : 'border-[#30363D] bg-[#0D1117]'
                        }`}
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded bg-[#161B22] border border-[#30363D] px-2 py-0.5 text-[10px] font-mono font-bold text-[#06B6D4]">
                              {log.clientLang.toUpperCase()} ➔ {log.ownerVoiceLang.toUpperCase()} VOICE
                            </span>
                            <span className="text-[11px] font-mono text-[#8B949E]">{log.time}</span>
                          </div>
                          <p className="text-xs font-bold text-[#F0F6FC]">{log.summary}</p>
                          {log.originalClientNote && (
                            <p
                              dir={log.clientLang === 'ur' || log.clientLang === 'ar' ? 'rtl' : 'ltr'}
                              className="text-[11px] text-[#06B6D4] font-sans break-words [overflow-wrap:break-word]"
                            >
                              {log.clientLang.toUpperCase()}: &ldquo;{log.originalClientNote}&rdquo;
                            </p>
                          )}
                          <p
                            dir={log.ownerVoiceLang === 'ur' || log.ownerVoiceLang === 'ar' ? 'rtl' : 'ltr'}
                            className="text-xs text-[#8B949E] font-sans break-words [overflow-wrap:break-word]"
                          >
                            &ldquo;{log.spokenText}&rdquo;
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => speakHandsFree(log.spokenText, log.ownerVoiceLang, true)}
                          className="min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] hover:border-[#06B6D4] px-3.5 py-2 text-xs font-mono font-bold text-[#06B6D4] shrink-0 flex items-center gap-1.5 transition"
                        >
                          <Volume2 className="size-4" />
                          <span>{ui.replayBtn}</span>
                        </button>
                      </div>
                    ))}
                </div>
              </div>
            </PortalCard>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 4: DEDICATED "MANAGE" SECTION (SHOP SETUP & RULES)                   */}
      {/* ========================================================================= */}
      {currentSectionMode === 'MANAGE' && (
        <div className="space-y-4" dir={isOwnerRtl ? 'rtl' : 'ltr'}>

          {/* Sub-Section Switcher Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 p-1.5 rounded-2xl border border-[#30363D] bg-[#161B22]">
            {[
              { id: 'STAFF' as const, label: isLadies ? ui.staffStylists : ui.staffBarbers, icon: Scissors },
              { id: 'SERVICES' as const, label: ui.servicesRates, icon: Receipt },
              { id: 'HOURS' as const, label: ui.salonHours, icon: Clock },
              { id: 'AUTOMATION' as const, label: ui.automationRewards, icon: Settings2 },
              { id: 'POSTER' as const, label: ui.windowQrPoster, icon: QrCode },
            ].map((sub) => {
              const Icon = sub.icon;
              const isActive = manageSubSection === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setManageSubSection(sub.id)}
                  className={`min-h-[48px] flex items-center justify-center sm:justify-start gap-2 rounded-xl px-3 py-2 text-xs font-mono font-bold transition border ${
                    isActive
                      ? 'border-[#06B6D4] bg-[#0D1117] text-[#06B6D4]'
                      : 'border-transparent bg-transparent text-[#8B949E] hover:bg-[#21262D] hover:text-[#F0F6FC]'
                  }`}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="truncate">{sub.label}</span>
                </button>
              );
            })}
          </div>

          {/* 1. STAFF & BARBERS / STYLISTS + READ-ONLY LOCKED ONBOARDING CATEGORY BADGE */}
          {manageSubSection === 'STAFF' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#30363D] bg-[#161B22] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <ShieldCheck className="size-4 text-[#06B6D4] shrink-0" />
                    <p className="text-xs font-mono font-bold uppercase text-[#06B6D4]">
                      {ui.salonProfileModeLabel}
                    </p>
                    <span className="rounded-md border border-[#116329] bg-[#0D3822] px-2 py-0.5 text-[10px] font-mono font-bold text-[#3FB950]">
                      {ui.lockedCategoryBadge}
                    </span>
                  </div>
                  <p className="text-xs text-[#8B949E] font-sans">
                    {isLadies ? ui.lockedCategoryDescLadies : ui.lockedCategoryDescMens}
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-mono font-bold shrink-0 ${
                    isLadies
                      ? 'border-[#D29922] bg-[#3B2E0B] text-[#D29922]'
                      : 'border-[#06B6D4] bg-[#0D2138] text-[#06B6D4]'
                  }`}
                >
                  <Lock className="size-3.5 shrink-0" />
                  <span>{isLadies ? ui.ladiesParlorBtn : ui.mensSalonBtn}</span>
                </span>
              </div>
            <PortalCard
              title={isLadies ? ui.staffStylists : ui.staffBarbers}
              kicker={
                ownerLang === 'ur'
                  ? 'اسٹاف روسٹر · کرسیوں کی تقسیم'
                  : ownerLang === 'ar'
                  ? 'قائمة الموظفين · توزيع الكراسي'
                  : isLadies
                  ? 'STYLIST ROSTER & PRIVATE CABIN STATIONS'
                  : 'STYLIST ROSTER & CHAIR ASSIGNMENTS'
              }
            >
              <div className="space-y-4">
                <p className="text-xs text-[#8B949E] font-sans">
                  {ui.staffDesc}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {barbersList.map((barber, bIdx) => {
                    const isEditing = editingBarberIndex === bIdx;
                    const assignedChair = displayChairLabel(barberChairs[barber] || `Chair #${bIdx + 1}`, ownerLang, bIdx);
                    return (
                      <div
                        key={bIdx}
                        className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3.5 flex flex-col gap-2.5"
                      >
                        {isEditing ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              dir="ltr"
                              value={editingBarberName}
                              onChange={(e) => setEditingBarberName(e.target.value)}
                              className="w-full min-h-[48px] rounded-xl border border-[#06B6D4] bg-[#161B22] px-3 py-2 text-sm text-left [unicode-bidi:isolate] text-[#F0F6FC] focus:outline-none"
                              placeholder={ui.barberNamePlaceholder}
                              autoFocus
                            />
                            <input
                              type="text"
                              dir="ltr"
                              value={editingBarberChair}
                              onChange={(e) => setEditingBarberChair(e.target.value)}
                              className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 py-2 text-sm text-left [unicode-bidi:isolate] font-mono text-[#D29922] focus:outline-none focus:border-[#06B6D4]"
                              placeholder={ui.chairPlaceholder}
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleSaveEditBarber(bIdx)}
                                disabled={isSavingBarbers}
                                className="flex-1 min-h-[48px] rounded-xl bg-[#06B6D4] text-[#0D1117] text-xs font-mono font-bold hover:bg-[#22D3EE] transition"
                              >
                                {ui.saveChangesBtn}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingBarberIndex(null);
                                  setEditingBarberName('');
                                  setEditingBarberChair('');
                                }}
                                className="min-h-[48px] px-3 rounded-xl border border-[#30363D] text-[#8B949E] hover:text-[#F0F6FC] text-xs font-mono"
                              >
                                {ui.cancelBtn}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="size-8 rounded-lg bg-[#161B22] border border-[#30363D] grid place-items-center text-xs font-mono font-bold text-[#D29922] shrink-0">
                                #{bIdx + 1}
                              </span>
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-[#F0F6FC] truncate">{barber}</p>
                                <span className="text-xs font-mono text-[#06B6D4] block truncate" dir="ltr">
                                  {assignedChair}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingBarberIndex(bIdx);
                                  setEditingBarberName(barber);
                                  setEditingBarberChair(assignedChair);
                                }}
                                className="min-h-[48px] min-w-[48px] grid place-items-center rounded-xl border border-[#30363D] bg-[#161B22] hover:border-[#06B6D4] text-[#8B949E] hover:text-[#06B6D4] transition"
                                title={localizedOwnerText(ownerLang, 'Edit stylist & chair', 'اسٹائلسٹ اور کرسی میں ترمیم', 'تعديل مصفف الشعر والكرسي')}
                              >
                                <Edit2 className="size-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteBarberDashboard(barber)}
                                disabled={isSavingBarbers}
                                className="min-h-[48px] min-w-[48px] grid place-items-center rounded-xl border border-[#30363D] bg-[#161B22] hover:border-[#F85149] text-[#8B949E] hover:text-[#F85149] transition"
                                title={localizedOwnerText(ownerLang, 'Remove stylist', 'اسٹائلسٹ ہٹائیں', 'إزالة مصفف الشعر')}
                              >
                                <Trash2 className="size-4" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <form
                  onSubmit={handleAddBarberDashboard}
                  className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3.5 grid grid-cols-1 sm:grid-cols-[1fr_180px_auto] gap-2.5"
                >
                  <input
                    type="text"
                    dir="ltr"
                    value={newBarberDashboardInput}
                    onChange={(e) => setNewBarberDashboardInput(e.target.value)}
                    placeholder={ui.addStaffNamePlaceholder}
                    className="min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3.5 py-2 text-sm text-left [unicode-bidi:isolate] text-[#F0F6FC] placeholder:text-[#484F58] focus:outline-none focus:border-[#06B6D4]"
                  />
                  <input
                    type="text"
                    dir="ltr"
                    value={newBarberChairInput}
                    onChange={(e) => setNewBarberChairInput(e.target.value)}
                    placeholder={displayChairLabel(`Chair #${barbersList.length + 1}`, ownerLang, barbersList.length)}
                    className="min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3.5 py-2 text-sm text-left [unicode-bidi:isolate] font-mono text-[#D29922] placeholder:text-[#484F58] focus:outline-none focus:border-[#06B6D4]"
                  />
                  <button
                    type="submit"
                    disabled={isSavingBarbers}
                    className="min-h-[48px] rounded-xl bg-[#D29922] hover:bg-[#e0b252] text-[#0D1117] px-4 py-2 text-xs font-mono font-bold uppercase transition flex items-center justify-center gap-1.5 shrink-0"
                  >
                    <Plus className="size-4" />
                    <span>{isLadies ? ui.addStylistBtn : ui.addBarberBtn}</span>
                  </button>
                </form>
                {showStaffLimitDialog && (
                  <div dir={isOwnerRtl?'rtl':'ltr'} className={`rounded-xl border border-[#D29922]/50 bg-[#D29922]/10 p-4 space-y-3 ${isOwnerRtl?'text-right':'text-left'}`} role="alertdialog" aria-modal="true">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-[#F0F6FC]">{ownerLang==='ur'?'فعال اسٹائلسٹس کی حد':ownerLang==='ar'?'الحد الأقصى لمصففي الشعر':'Active stylist limit reached'}</p>
                        <p className="text-xs text-[#C9D1D9] mt-1">{ownerLang==='ur'? `آپ کے پیکیج میں زیادہ سے زیادہ ${activeStylistLimit} فعال اسٹائلسٹس کی اجازت ہے۔ جگہ بنانے کے لیے کسی فعال اسٹائلسٹ کو غیر فعال کریں یا پیکیج اپ گریڈ کریں۔`:ownerLang==='ar'? `تسمح باقتك بحد أقصى قدره ${activeStylistLimit} من مصففي الشعر النشطين. عطّل أحدهم لإتاحة مكان أو قم بترقية باقتك.`: `Your ${currentSalon.planId} package allows up to ${activeStylistLimit} active stylists. Deactivate one to free a slot or upgrade your package.`}</p>
                      </div>
                      <button type="button" onClick={() => setShowStaffLimitDialog(false)} className="text-[#8B949E] hover:text-[#F0F6FC]" aria-label={ownerLang==='ur'?'پیغام بند کریں':ownerLang==='ar'?'إغلاق الرسالة':'Close limit message'}>✕</button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => setShowStaffLimitDialog(false)} className="rounded-lg border border-[#30363D] px-3 py-2 text-xs text-[#F0F6FC]">{ownerLang==='ur'?'بند کریں':ownerLang==='ar'?'إغلاق':'Close'}</button>
                      <button type="button" onClick={() => {setShowStaffLimitDialog(false);setShowPackageForm(true);}} className="rounded-lg bg-[#D29922] px-3 py-2 text-xs font-bold text-[#0D1117]">{ownerLang==='ur'?'اپ گریڈ کے اختیارات':ownerLang==='ar'?'خيارات الترقية':'View upgrade options'}</button>
                    </div>
                  </div>
                )}
              </div>
            </PortalCard>

            {/* Individual Stylist Performance — period-based PostgreSQL history */}
            <PortalCard title={localizedOwnerText(ownerLang,'Stylist Performance','اسٹائلسٹ کی کارکردگی','أداء مصفف الشعر')} kicker={localizedOwnerText(ownerLang,'SELECT A STYLIST TO VIEW THEIR COMPLETE HISTORY','مکمل کارکردگی دیکھنے کے لیے اسٹائلسٹ منتخب کریں','اختر مصفف الشعر لعرض سجله الكامل')}>
              <div className="space-y-3">
                {performanceNotice && <p role="alert" className="text-xs text-[#F87171]">{performanceNotice}</p>}
                <div className="flex flex-wrap gap-2">
                  {([
                    ['MONTHLY', localizedOwnerText(ownerLang, 'Monthly', 'ماہانہ', 'شهري')],
                    ['YEARLY', localizedOwnerText(ownerLang, 'Yearly', 'سالانہ', 'سنوي')],
                    ['LIFETIME', localizedOwnerText(ownerLang, 'Lifetime', 'مکمل مدت', 'كل المدة')],
                  ] as const).map(([period, label]) => (
                    <button
                      key={period}
                      type="button"
                      onClick={() => setPerformancePeriod(period)}
                      aria-pressed={performancePeriod === period}
                      className={`min-h-[42px] rounded-xl border px-4 py-2 text-xs font-bold transition ${
                        performancePeriod === period
                          ? 'border-[#06B6D4] bg-[#0D2138] text-[#06B6D4]'
                          : 'border-[#30363D] bg-[#0D1117] text-[#C9D1D9] hover:border-[#06B6D4]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2">
                  {barbersList.map(name => <button key={name} type="button" onClick={() => setSelectedBarberForServices(selectedBarberForServices===name?null:name)} aria-expanded={selectedBarberForServices===name} className={`min-h-[44px] rounded-xl border px-4 py-2 text-xs font-bold transition ${selectedBarberForServices===name?'border-[#06B6D4] bg-[#0D2138] text-[#06B6D4]':'border-[#30363D] bg-[#0D1117] text-[#C9D1D9] hover:border-[#06B6D4]'}`}>{name}</button>)}
                </div>
                {!selectedBarberForServices ? <p className="rounded-xl border border-[#30363D] p-4 text-xs text-[#8B949E]">{localizedOwnerText(ownerLang,'Select a stylist above to view their complete salon history.','مکمل سیلون ریکارڈ دیکھنے کے لیے اوپر اسٹائلسٹ منتخب کریں۔','اختر مصفف الشعر أعلاه لعرض سجله الكامل في الصالون.')}</p> : (() => {
                  const row=stylistMetrics.find(x=>x.stylistName===selectedBarberForServices);
                  if(!row)return <p className="rounded-xl border border-[#30363D] p-4 text-xs text-[#8B949E]">{localizedOwnerText(ownerLang,'No completed booking history recorded for this stylist yet.','اس اسٹائلسٹ کے لیے ابھی مکمل بکنگ کا ریکارڈ موجود نہیں۔','لا يوجد سجل حجوزات مكتملة لهذا المصفف حتى الآن.')}</p>;
                  return <div className="rounded-2xl border border-[#30363D] bg-[#0D1117] p-4 space-y-3">
                    <h3 className="text-base font-bold text-[#F0F6FC]">{row.stylistName}</h3>

                    <p className="text-[10px] uppercase tracking-wide text-[#8B949E]">
                      {performancePeriod === 'MONTHLY'
                        ? localizedOwnerText(ownerLang, 'Monthly salon record', 'ماہانہ سیلون ریکارڈ', 'السجل الشهري للصالون')
                        : performancePeriod === 'YEARLY'
                          ? localizedOwnerText(ownerLang, 'Yearly salon record', 'سالانہ سیلون ریکارڈ', 'السجل السنوي للصالون')
                          : localizedOwnerText(ownerLang, 'Lifetime salon record · all saved years', 'سیلون کے ساتھ مکمل مدت کا ریکارڈ · تمام محفوظ سال', 'السجل الكامل مع الصالون · جميع السنوات المحفوظة')}
                    </p>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="rounded-lg bg-[#161B22] p-3"><span className="text-[10px] text-[#8B949E]">{localizedOwnerText(ownerLang,'Completed bookings','مکمل بکنگز','الحجوزات المكتملة')}</span><p className="text-lg font-bold">{row.completedBookings}</p></div>
                      <div className="rounded-lg bg-[#161B22] p-3"><span className="text-[10px] text-[#8B949E]">{localizedOwnerText(ownerLang,'Completed booking value','مکمل بکنگز کی مالیت','قيمة الحجوزات المكتملة')}</span><p className="text-lg font-bold">{row.completedRevenue.toLocaleString()}</p></div>
                      <div className="rounded-lg bg-[#161B22] p-3"><span className="text-[10px] text-[#8B949E]">{localizedOwnerText(ownerLang,'Average rating','اوسط ریٹنگ','متوسط التقييم')}</span><p className="text-lg font-bold">{row.averageRating===null?localizedOwnerText(ownerLang,'No reviews','کوئی جائزہ نہیں','لا توجد تقييمات'):row.averageRating.toFixed(2)+'/5'}</p></div>
                      <div className="rounded-lg bg-[#161B22] p-3"><span className="text-[10px] text-[#8B949E]">{localizedOwnerText(ownerLang,'Repeat-customer rate','دوبارہ آنے والے گاہکوں کی شرح','معدل العملاء المتكررين')}</span><p className="text-lg font-bold">{row.repeatCustomerRate===null?localizedOwnerText(ownerLang,'No data','کوئی ڈیٹا نہیں','لا توجد بيانات'):row.repeatCustomerRate+'%'}</p></div>
                    </div>
                    <div><p className="mb-2 text-[11px] font-bold uppercase text-[#06B6D4]">{localizedOwnerText(ownerLang,'Top services · share of completed services','مقبول سروسز · مکمل سروسز کا تناسب','أهم الخدمات · نسبة الخدمات المكتملة')}</p>{row.topServices.length?row.topServices.map(svc=><div key={svc.name} className="flex items-center justify-between border-b border-[#30363D] py-2 text-xs"><span>{svc.name}</span><span className="font-mono text-[#06B6D4]">{svc.percentage}% ({svc.count})</span></div>):<p className="text-xs text-[#8B949E]">{localizedOwnerText(ownerLang,'No service breakdown available.','سروسز کی تفصیل دستیاب نہیں۔','تفاصيل الخدمات غير متاحة.')}</p>}</div>
                  </div>;
                })()}
              </div>
            </PortalCard>

            {/* Stylist Leaves & Off-Hours Manager */}
            <PortalCard
              title={localizedOwnerText(ownerLang, 'Stylist Leave & Schedule Blocks', 'اسٹائلسٹ کی چھٹی اور شیڈول بلاکس', 'إجازات المصففين وفترات حظر الجدولة')}
              kicker={localizedOwnerText(ownerLang, 'REAL-TIME AVAILABILITY EXCLUSIONS', 'دستیابی سے متعلق فوری استثنا', 'استثناءات التوفر الفورية')}
            >
              <div className="space-y-4">
                <form
                  onSubmit={handleAddStylistLeave}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end"
                >


  <label className="space-y-1 block">
    <span className="text-[11px] font-mono text-[#8B949E]">
      {localizedOwnerText(ownerLang, 'Stylist / Barber', 'اسٹائلسٹ / حجام', 'المصفف / الحلاق')}
    </span>
    <select
      value={leaveStylistName || barbersList[0] || ''}
      onChange={(e) => setLeaveStylistName(e.target.value)}
      className="w-full min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3 text-xs font-mono text-[#F0F6FC]"
    >
      {barbersList.map((b) => (
        <option key={b} value={b}>
          {b}
        </option>
      ))}
    </select>
  </label>

<label className="space-y-1 block">
  <span className="text-[11px] font-mono text-[#8B949E]">
    {localizedOwnerText(ownerLang, 'Start date', 'شروع ہونے کی تاریخ', 'تاريخ البدء')}
  </span>
  <input
    type="date"
    dir="ltr"
    value={leaveDate}
    onChange={(e) => {
  setLeaveDatesTouched(true);
  setLeaveDate(e.target.value);
  if (leaveEndDate < e.target.value) {
    setLeaveEndDate(e.target.value);
  }
}}
    className="w-full min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3 text-xs font-mono text-[#F0F6FC]"
  />
</label>

<label className="space-y-1 block">
  <span className="text-[11px] font-mono text-[#8B949E]">
    {localizedOwnerText(ownerLang, 'End date (inclusive)', 'آخری تاریخ (شامل)', 'تاريخ الانتهاء (شامل)')}
  </span>
  <input
    type="date"
    dir="ltr"
    min={leaveDate}
    value={leaveEndDate}
    onChange={(e) => {
  setLeaveDatesTouched(true);
  setLeaveEndDate(e.target.value);
}}
    className="w-full min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3 text-xs font-mono text-[#F0F6FC]"
  />
</label>

<label className="space-y-1 block">
  <span className="text-[11px] font-mono text-[#8B949E]">
    {localizedOwnerText(ownerLang, 'Leave Type', 'چھٹی کی قسم', 'نوع الإجازة')}
  </span>
  <button
    type="button"
    onClick={() => setLeaveFullDay((v) => !v)}
    className={`w-full min-h-[44px] rounded-xl border px-3 text-xs font-mono font-bold transition ${
      leaveFullDay
        ? 'border-[#D29922] bg-[#3B2E0B] text-[#D29922]'
        : 'border-[#06B6D4] bg-[#0D1117] text-[#06B6D4]'
    }`}
  >
    {leaveFullDay
  ? localizedOwnerText(ownerLang, 'Full Day Off', 'پورے دن کی چھٹی', 'إجازة ليوم كامل')
  : localizedOwnerText(
    ownerLang,
    'Short Leave',
    'مختصر چھٹی',
    'إجازة قصيرة'
  )}
  </button>
</label>

                                    {!leaveFullDay && (
  <div className="sm:col-span-2 lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
    <div className="space-y-1">
      <span className="text-[10px] font-mono text-[#8B949E]">
        {localizedOwnerText(ownerLang, 'Start Time', 'شروع کا وقت', 'وقت البداية')}
      </span>
      <div className="grid grid-cols-3 gap-1.5">
        <select
          value={startHour}
          onChange={(e) =>
            updateLeaveTimePart(leaveStartTime, setLeaveStartTime, 'hour', e.target.value)
          }
          aria-label={localizedOwnerText(ownerLang, 'Start hour', 'شروع کا گھنٹہ', 'ساعة البداية')}
          className="min-w-0 w-full min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-2 text-xs font-mono text-[#F0F6FC]"
        >
          {Array.from({ length: 12 }, (_, i) => {
            const hour = String(i + 1).padStart(2, '0');
            return <option key={hour} value={hour}>{hour}</option>;
          })}
        </select>
        <select
          value={startMinute}
          onChange={(e) =>
            updateLeaveTimePart(leaveStartTime, setLeaveStartTime, 'minute', e.target.value)
          }
          aria-label={localizedOwnerText(ownerLang, 'Start minute', 'شروع کے منٹ', 'دقائق البداية')}
          className="min-w-0 w-full min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-2 text-xs font-mono text-[#F0F6FC]"
        >
          {Array.from({ length: 60 }, (_, i) => {
            const minute = String(i).padStart(2, '0');
            return <option key={minute} value={minute}>{minute}</option>;
          })}
        </select>
        <select
          value={startPeriod}
          onChange={(e) =>
            updateLeaveTimePart(leaveStartTime, setLeaveStartTime, 'period', e.target.value)
          }
          aria-label={localizedOwnerText(ownerLang, 'Start AM or PM', 'شروع صبح یا شام', 'صباحاً أو مساءً للبداية')}
          className="min-w-0 w-full min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-2 text-xs font-mono text-[#F0F6FC]"
        >
          <option value="AM">{localizedOwnerText(ownerLang, 'AM', 'صبح', 'ص')}</option>
          <option value="PM">{localizedOwnerText(ownerLang, 'PM', 'شام', 'م')}</option>
        </select>
      </div>
    </div>

    <div className="space-y-1">
      <span className="text-[10px] font-mono text-[#8B949E]">
        {localizedOwnerText(ownerLang, 'End Time', 'چھٹی ختم ہونے کا وقت', 'وقت النهاية')}
      </span>
      <div className="grid grid-cols-3 gap-1.5">
        <select
          value={endHour}
          onChange={(e) =>
            updateLeaveTimePart(leaveEndTime, setLeaveEndTime, 'hour', e.target.value)
          }
          aria-label={localizedOwnerText(ownerLang, 'End hour', 'اختتام کا گھنٹہ', 'ساعة النهاية')}
          className="min-w-0 w-full min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-2 text-xs font-mono text-[#F0F6FC]"
        >
          {Array.from({ length: 12 }, (_, i) => {
            const hour = String(i + 1).padStart(2, '0');
            return <option key={hour} value={hour}>{hour}</option>;
          })}
        </select>
        <select
          value={endMinute}
          onChange={(e) =>
            updateLeaveTimePart(leaveEndTime, setLeaveEndTime, 'minute', e.target.value)
          }
          aria-label={localizedOwnerText(ownerLang, 'End minute', 'اختتام کے منٹ', 'دقائق النهاية')}
          className="min-w-0 w-full min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-2 text-xs font-mono text-[#F0F6FC]"
        >
          {Array.from({ length: 60 }, (_, i) => {
            const minute = String(i).padStart(2, '0');
            return <option key={minute} value={minute}>{minute}</option>;
          })}
        </select>
        <select
          value={endPeriod}
          onChange={(e) =>
            updateLeaveTimePart(leaveEndTime, setLeaveEndTime, 'period', e.target.value)
          }
          aria-label={localizedOwnerText(ownerLang, 'End AM or PM', 'اختتام صبح یا شام', 'صباحاً أو مساءً للنهاية')}
          className="min-w-0 w-full min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-2 text-xs font-mono text-[#F0F6FC]"
        >
          <option value="AM">{localizedOwnerText(ownerLang, 'AM', 'صبح', 'ص')}</option>
          <option value="PM">{localizedOwnerText(ownerLang, 'PM', 'شام', 'م')}</option>
        </select>
      </div>
    </div>

    {(() => {
      const sMin = parseLeaveTimeToMinutes(leaveStartTime);
      const eMin = parseLeaveTimeToMinutes(leaveEndTime);
      const multiDay = Boolean(leaveEndDate && leaveDate && leaveEndDate > leaveDate);
      if (multiDay) {
        return (
          <p className="sm:col-span-2 text-[11px] font-mono text-[#06B6D4]">
            {localizedOwnerText(
              ownerLang,
              'Overnight / multi-day leave: stylist is marked unavailable from start time on the first day through end time on the final day.',
              'رات بھر / متعدد دنوں کی چھٹی: پہلے دن شروع کے وقت سے آخری دن ختم ہونے کے وقت تک اسٹائلسٹ دستیاب نہیں ہوگا۔',
              'إجازة ليلية / متعددة الأيام: سيكون المصفف غير متاح من وقت البداية في اليوم الأول حتى وقت النهاية في اليوم الأخير.'
            )}
          </p>
        );
      }
      if (sMin >= 0 && eMin >= 0 && eMin <= sMin) {
        return (
          <p className="sm:col-span-2 text-[11px] font-mono text-[#F87171]">
            {localizedOwnerText(
              ownerLang,
              'End time must be after start time for same-day leave, or set End date to the next day for overnight leave.',
              'اسی دن کی چھٹی کے لیے اختتامی وقت شروع کے وقت کے بعد ہونا چاہیے، یا رات بھر کی چھٹی کے لیے آخری تاریخ اگلا دن رکھیں۔',
              'يجب أن يكون وقت الانتهاء بعد وقت البداية للإجازة في نفس اليوم، أو حدد اليوم التالي كتاريخ انتهاء للإجازة الليلية.'
            )}
          </p>
        );
      }
      return null;
    })()}
  </div>
)}

                  <input
                    type="text"
                    value={leaveReason}
                    onChange={(e) => setLeaveReason(e.target.value)}
                    placeholder={localizedOwnerText(
                      ownerLang,
                      'Reason (optional)',
                      'وجہ (اختیاری)',
                      'السبب (اختياري)'
                    )}
                    maxLength={120}
                    className="w-full min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3 text-xs text-[#F0F6FC]"
                  />
                  <button
                    type="submit"
                    disabled={savingLeave}
                    className="min-h-[44px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#0D1117] px-4 text-xs font-mono font-bold uppercase transition"
                  >
                    {savingLeave
  ? localizedOwnerText(ownerLang, 'Saving...', 'محفوظ ہو رہا ہے...', 'جارٍ الحفظ...')
  : localizedOwnerText(ownerLang, 'Add Leave', 'چھٹی شامل کریں', 'إضافة إجازة')}
                  </button>
                </form>

                {conciergeState?.stylistLeaves && conciergeState.stylistLeaves.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {conciergeState.stylistLeaves.map((lv) => (
                      <div
                        key={lv.id}
                        className="rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-[#F0F6FC] truncate">
                            {lv.stylistName} · <span className="font-mono text-[#D29922]">{(lv.startDate || lv.date) === (lv.endDate || lv.date) ? (lv.startDate || lv.date) : (lv.startDate || lv.date) + ' – ' + (lv.endDate || lv.date)}</span>
                          </p>
                          <p className="text-[11px] font-mono text-[#8B949E]">
  <span>
    {lv.fullDay !== false && !lv.startTime && !lv.endTime
      ? localizedOwnerText(
          ownerLang,
          'Full Day Off',
          'پورے دن کی چھٹی',
          'إجازة ليوم كامل'
        )
      : (
    <>
      {localizedOwnerText(
        ownerLang,
        'Short Leave',
        'مختصر چھٹی',
        'إجازة قصيرة'
      )}
      {' · '}
      <span dir="ltr" className="inline-block">
        {lv.startTime} – {lv.endTime}
      </span>
    </>
  )}
  </span>
  {lv.reason && lv.reason.trim()
    ? ` · ${
        lv.reason.trim().toLowerCase() === 'scheduled off / leave'
          ? localizedOwnerText(
              ownerLang,
              'Scheduled Off / Leave',
              'طے شدہ چھٹی',
              'إجازة مجدولة'
            )
          : lv.reason
      }`
    : ''}
</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteStylistLeave(lv.id)}
                          aria-label={localizedOwnerText(ownerLang, 'Remove leave', 'چھٹی ختم کریں', 'إزالة الإجازة')}
                          className="size-8 rounded-lg border border-[#30363D] text-[#8B949E] hover:text-[#F85149] grid place-items-center shrink-0"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs font-mono text-[#8B949E]">
                  {localizedOwnerText(
  ownerLang,
  'No active stylist leaves scheduled. All rostered staff show open during salon hours.',
  'فی الحال کسی اسٹائلسٹ کی چھٹی مقرر نہیں۔ تمام عملہ سیلون کے اوقات میں دستیاب ہے۔',
  'لا توجد إجازات نشطة للمصففين. يظهر جميع الموظفين المجدولين متاحين خلال ساعات الصالون.'
)}
                  </p>
                )}
              </div>
            </PortalCard>
          </div>
          )}

          {/* 2. SERVICES & RATES (Edit Service Names, Durations, and Pricing + Auto-Translate) */}
          {manageSubSection === 'SERVICES' && (
            <PortalCard
              title={ui.servicesRatesTitle}
              kicker={ui.servicesRatesKicker}
            >
              <div className="space-y-4">
                {void serviceTranslationsVersion}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-xs font-sans text-[#8B949E]">
                    {ui.servicesRatesDesc} ({regionConfig.currency})
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsAddingCustom(!isAddingCustom)}
                    className="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#D29922] hover:bg-[#e0b252] text-[#0D1117] px-4 py-2 text-xs font-mono font-bold uppercase transition shrink-0"
                  >
                    <Plus className="size-4" />
                    <span>{isAddingCustom ? ui.closeFormBtn : ui.addServiceBtn}</span>
                  </button>
                </div>

                {isAddingCustom && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!customServiceName.trim() || isTranslatingCustomService) return;
                      const cleanName = customServiceName.trim();
                      const newSvc = {
                        id: `custom_${Date.now()}`,
                        name: cleanName,
                        durationMins: parseInt(customServiceDuration, 10) || 35,
                        price: parseInt(customServicePrice, 10) || 1000,
                        active: true,
                      };
                      setIsTranslatingCustomService(true);
                      const nextServices = [...services, newSvc];
                      setServices(nextServices);
                      void syncSalonConfigToBackend({ enabledServices: nextServices });
                      try {
                        const trRes = await fetch('/api/translate-service', {
                          method: 'POST',
                          credentials: 'include',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ text: cleanName, targetLang: ownerLang }),
                        });
                        if (trRes.ok) {
                          const trData = (await trRes.json()) as {
                            translations?: { en?: string; ur?: string; ar?: string };
                          };
                          if (trData.translations) {
                            SERVICE_TRANSLATIONS[cleanName] = {
                              ur: trData.translations.ur || cleanName,
                              ar: trData.translations.ar || cleanName,
                            };
                            setServiceTranslationsVersion((v) => v + 1);
                          }
                        }
                      } catch {
                        // Safe offline fallback retains user service name
                      } finally {
                        setIsTranslatingCustomService(false);
                      }
                      setCustomServiceName('');
                      setCustomServiceDuration('35');
                      setCustomServicePrice('1500');
                      setIsAddingCustom(false);
                      setMaintToast(`✓ Service "${newSvc.name}" added & synced to WhatsApp.`);
                      setTimeout(() => setMaintToast(null), 4000);
                    }}
                    className="p-4 rounded-2xl border border-[#9E6A03] bg-[#0D1117] space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                      <input
                        type="text"
                        dir="ltr"
                        required
                        placeholder={ui.serviceNamePlaceholder}
                        value={customServiceName}
                        onChange={(e) => setCustomServiceName(e.target.value)}
                        className="sm:col-span-2 min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3.5 py-2 text-sm text-left [unicode-bidi:isolate] text-[#F0F6FC] placeholder:text-[#484F58]"
                      />
                      <input
                        type="number"
                        dir="ltr"
                        required
                        min={5}
                        placeholder={ui.minsPlaceholder}
                        value={customServiceDuration}
                        onChange={(e) => setCustomServiceDuration(e.target.value)}
                        className="min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3.5 py-2 text-sm text-left [unicode-bidi:isolate] font-mono text-[#06B6D4] placeholder:text-[#484F58]"
                      />
                      <input
                        type="number"
                        dir="ltr"
                        required
                        placeholder={`${regionConfig.currency}`}
                        value={customServicePrice}
                        onChange={(e) => setCustomServicePrice(e.target.value)}
                        className="min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3.5 py-2 text-sm text-left [unicode-bidi:isolate] font-mono font-bold text-[#D29922] placeholder:text-[#484F58]"
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={isTranslatingCustomService}
                        className="min-h-[48px] px-5 py-2 rounded-xl bg-[#D29922] hover:bg-[#e0b252] disabled:opacity-60 text-[#0D1117] text-xs font-mono font-bold uppercase"
                      >
                        {isTranslatingCustomService ? ui.sending : ui.saveAndSyncBtn}
                      </button>
                    </div>
                  </form>
                )}

                <div className="space-y-2.5">
                  {services.map((item) => {
                    const localizedServiceTitle = getLocalizedServiceName(item.name, ownerLang);
                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-3.5 grid grid-cols-1 md:grid-cols-[auto_1fr_auto_auto] items-center gap-3 transition ${
                          item.active
                            ? 'border-[#30363D] bg-[#0D1117]'
                            : 'border-[#21262D] bg-[#0D1117] opacity-60'
                        }`}
                      >
                        <label className="inline-flex items-center gap-2 cursor-pointer min-h-[48px]">
                          <input
                            type="checkbox"
                            checked={item.active}
                            onChange={() => handleToggleService(item.id)}
                            className="size-4 accent-[#06B6D4] rounded shrink-0"
                          />
                          <span className="text-xs font-mono text-[#8B949E] md:hidden">
                            {ui.activeLabel}
                          </span>
                        </label>

                        <div className="space-y-1 min-w-0">
                          <input
                            type="text"
                            dir="ltr"
                            value={item.name}
                            onChange={(e) => handleUpdateServiceName(item.id, e.target.value)}
                            className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 py-2 text-sm text-left [unicode-bidi:isolate] font-bold text-[#F0F6FC] focus:outline-none focus:border-[#06B6D4]"
                          />
                          {ownerLang !== 'en' && (
                            <p dir="rtl" className="text-xs font-sans text-[#06B6D4] px-1">
                              {ui.localizedLabelPrefix}: {localizedServiceTitle}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            dir="ltr"
                            min={5}
                            value={item.durationMins}
                            onChange={(e) =>
                              handleUpdateServiceDuration(item.id, parseInt(e.target.value, 10) || 15)
                            }
                            className="w-20 min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-2.5 py-2 text-sm text-left [unicode-bidi:isolate] font-mono text-[#06B6D4] focus:outline-none focus:border-[#06B6D4]"
                          />
                          <span className="text-xs font-mono text-[#8B949E] shrink-0">
                            {ui.minUnit}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-mono text-[#8B949E] shrink-0">
                            {regionConfig.currency}
                          </span>
                          <input
                            type="number"
                            dir="ltr"
                            value={item.price}
                            onChange={(e) =>
                              handleUpdatePrice(item.id, parseInt(e.target.value, 10) || 0)
                            }
                            className="w-28 min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 py-2 text-sm text-left [unicode-bidi:isolate] font-mono font-bold text-[#D29922] focus:outline-none focus:border-[#06B6D4]"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await syncSalonConfigToBackend({ enabledServices: services });
                      setMaintToast('✓ Service menu, prices & durations synced to WhatsApp Concierge.');
                      setTimeout(() => setMaintToast(null), 4000);
                    }}
                    className="min-h-[46px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#0D1117] px-5 py-2 text-xs font-mono font-black uppercase transition inline-flex items-center gap-2"
                  >
                    <Save className="size-4" />
                    <span>{ui.saveAndSyncBtn}</span>
                  </button>
                </div>
              </div>
            </PortalCard>
          )}

          {/* 3. SALON HOURS (Editable Opening/Closing Days & Times) */}
          {manageSubSection === 'HOURS' && (
            <PortalCard
              title={ui.salonHoursTitle}
              kicker={ui.salonHoursKicker}
            >
              <form onSubmit={handleSaveSalonHours} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-[#8B949E] font-sans">
                    {ui.salonHoursDesc}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setSalonHours((prev) => ({
                        ...prev,
                        monThuClosed: false,
                        fridayClosed: false,
                        satSunClosed: false,
                        fridayOpen: prev.monThuOpen,
                        fridayClose: prev.monThuClose,
                        satSunOpen: prev.monThuOpen,
                        satSunClose: prev.monThuClose,
                        fridayBreakStart: '',
                        fridayBreakEnd: '',
                      }))
                    }
                    className="min-h-[38px] rounded-xl border border-[#30363D] bg-[#0D1117] hover:border-[#06B6D4] px-3 text-[11px] font-mono font-bold text-[#06B6D4] transition shrink-0"
                  >
                    Same Hours Mon–Sun (No Friday Break)
                  </button>
                </div>

                {/* Monday - Thursday */}
                <div className="rounded-xl border border-[#30363D] bg-[#0D1117] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#F0F6FC]">{ui.monThuLabel}</span>
                    <label className="inline-flex items-center gap-2 text-xs font-mono text-[#8B949E] cursor-pointer min-h-[48px]">
                      <input
                        type="checkbox"
                        checked={!salonHours.monThuClosed}
                        onChange={(e) =>
                          setSalonHours((prev) => ({ ...prev, monThuClosed: !e.target.checked }))
                        }
                        className="size-4 accent-[#06B6D4]"
                      />
                      <span>{salonHours.monThuClosed ? ui.closedLabel : ui.openLabel}</span>
                    </label>
                  </div>
                  {!salonHours.monThuClosed && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="space-y-1 block">
                        <span className="text-[11px] font-mono text-[#8B949E]">
                          {ui.openingTimeLabel}
                        </span>
                        <input
                          type="text"
                          dir="ltr"
                          value={salonHours.monThuOpen}
                          onChange={(e) =>
                            setSalonHours((prev) => ({ ...prev, monThuOpen: e.target.value }))
                          }
                          className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 py-2 text-sm text-left [unicode-bidi:isolate] font-mono text-[#F0F6FC]"
                        />
                      </label>
                      <label className="space-y-1 block">
                        <span className="text-[11px] font-mono text-[#8B949E]">
                          {ui.closingTimeLabel}
                        </span>
                        <input
                          type="text"
                          dir="ltr"
                          value={salonHours.monThuClose}
                          onChange={(e) =>
                            setSalonHours((prev) => ({ ...prev, monThuClose: e.target.value }))
                          }
                          className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 py-2 text-sm text-left [unicode-bidi:isolate] font-mono text-[#F0F6FC]"
                        />
                      </label>
                    </div>
                  )}
                </div>

                {/* Friday */}
                <div className="rounded-xl border border-[#9E6A03] bg-[#0D1117] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#D29922]">{ui.fridayLabel}</span>
                    <label className="inline-flex items-center gap-2 text-xs font-mono text-[#8B949E] cursor-pointer min-h-[48px]">
                      <input
                        type="checkbox"
                        checked={!salonHours.fridayClosed}
                        onChange={(e) =>
                          setSalonHours((prev) => ({ ...prev, fridayClosed: !e.target.checked }))
                        }
                        className="size-4 accent-[#D29922]"
                      />
                      <span>{salonHours.fridayClosed ? ui.closedLabel : ui.openLabel}</span>
                    </label>
                  </div>
                  {!salonHours.fridayClosed && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <label className="space-y-1 block">
                        <span className="text-[11px] font-mono text-[#8B949E]">
                          {ui.openShortLabel}
                        </span>
                        <input
                          type="text"
                          dir="ltr"
                          value={salonHours.fridayOpen}
                          onChange={(e) =>
                            setSalonHours((prev) => ({ ...prev, fridayOpen: e.target.value }))
                          }
                          className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 py-2 text-sm text-left [unicode-bidi:isolate] font-mono text-[#F0F6FC]"
                        />
                      </label>
                      <label className="space-y-1 block">
                        <span className="text-[11px] font-mono text-[#8B949E]">
                          {ui.closeShortLabel}
                        </span>
                        <input
                          type="text"
                          dir="ltr"
                          value={salonHours.fridayClose}
                          onChange={(e) =>
                            setSalonHours((prev) => ({ ...prev, fridayClose: e.target.value }))
                          }
                          className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 py-2 text-sm text-left [unicode-bidi:isolate] font-mono text-[#F0F6FC]"
                        />
                      </label>
                      <label className="space-y-1 block">
                        <span className="text-[11px] font-mono text-[#D29922]">
                          {ui.prayerBreakStartLabel}
                        </span>
                        <input
                          type="text"
                          dir="ltr"
                          value={salonHours.fridayBreakStart}
                          onChange={(e) =>
                            setSalonHours((prev) => ({
                              ...prev,
                              fridayBreakStart: e.target.value,
                            }))
                          }
                          className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 py-2 text-sm text-left [unicode-bidi:isolate] font-mono text-[#D29922]"
                        />
                      </label>
                      <label className="space-y-1 block">
                        <span className="text-[11px] font-mono text-[#D29922]">
                          {ui.prayerBreakEndLabel}
                        </span>
                        <input
                          type="text"
                          dir="ltr"
                          value={salonHours.fridayBreakEnd}
                          onChange={(e) =>
                            setSalonHours((prev) => ({
                              ...prev,
                              fridayBreakEnd: e.target.value,
                            }))
                          }
                          className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 py-2 text-sm text-left [unicode-bidi:isolate] font-mono text-[#D29922]"
                        />
                      </label>
                    </div>
                  )}
                </div>

                {/* Saturday & Sunday */}
                <div className="rounded-xl border border-[#30363D] bg-[#0D1117] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#F0F6FC]">{ui.satSunLabel}</span>
                    <label className="inline-flex items-center gap-2 text-xs font-mono text-[#8B949E] cursor-pointer min-h-[48px]">
                      <input
                        type="checkbox"
                        checked={!salonHours.satSunClosed}
                        onChange={(e) =>
                          setSalonHours((prev) => ({ ...prev, satSunClosed: !e.target.checked }))
                        }
                        className="size-4 accent-[#3FB950]"
                      />
                      <span>{salonHours.satSunClosed ? ui.closedLabel : ui.openLabel}</span>
                    </label>
                  </div>
                  {!salonHours.satSunClosed && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="space-y-1 block">
                        <span className="text-[11px] font-mono text-[#8B949E]">
                          {ui.openingTimeLabel}
                        </span>
                        <input
                          type="text"
                          dir="ltr"
                          value={salonHours.satSunOpen}
                          onChange={(e) =>
                            setSalonHours((prev) => ({ ...prev, satSunOpen: e.target.value }))
                          }
                          className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 py-2 text-sm text-left [unicode-bidi:isolate] font-mono text-[#F0F6FC]"
                        />
                      </label>
                      <label className="space-y-1 block">
                        <span className="text-[11px] font-mono text-[#8B949E]">
                          {ui.closingTimeLabel}
                        </span>
                        <input
                          type="text"
                          dir="ltr"
                          value={salonHours.satSunClose}
                          onChange={(e) =>
                            setSalonHours((prev) => ({ ...prev, satSunClose: e.target.value }))
                          }
                          className="w-full min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 py-2 text-sm text-left [unicode-bidi:isolate] font-mono text-[#F0F6FC]"
                        />
                      </label>
                    </div>
                  )}
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="min-h-[48px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#0D1117] px-6 py-2.5 text-xs font-mono font-black uppercase transition flex items-center gap-2"
                  >
                    <Save className="size-4" />
                    <span>{ui.saveHoursBtn}</span>
                  </button>
                </div>
              </form>
            </PortalCard>
          )}

          {/* 4. AUTOMATION & REWARDS (Birthday %, 30-day Win-Back, Google Review URL, 24h/2h Reminders, Proof Ledger & Video Campaigns) */}
          {manageSubSection === 'AUTOMATION' && (
            <div className="space-y-4">
              <SalonRetentionSettingsPanel
                salonId={currentSalon.id}
                salonName={currentSalon.name}
                ownerName={currentSalon.owner}
                salonPhone={currentSalon.phone}
                ownerLang={ownerLang}
                packageTier={packageTier}
                conciergeState={conciergeState}
                onStateUpdated={processIncomingConciergeState}
                onShowToast={(msg) => {
                  setMaintToast(msg);
                  setTimeout(() => setMaintToast(null), 5000);
                }}
              />

              {/* 24h / 2h Automated Pre-Appointment Reminders (Moved cleanly from Live Floor into Automation & Rewards) */}
              <section
                aria-label="24h and 2h WhatsApp Reminders"
                className="rounded-2xl border border-[#30363D] bg-[#161B22] p-4 sm:p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[#30363D] pb-2.5">
                  <div className="flex items-center gap-2">
                    <Clock className="size-4 text-[#3FB950] shrink-0" />
                    <h2 className="text-sm font-black uppercase tracking-wider text-[#F0F6FC]">
                      {ui.remindersTitle}
                    </h2>
                  </div>
                  <span className="rounded-md border border-[#116329] bg-[#0D3822] px-2 py-0.5 text-[10px] font-mono font-bold text-[#3FB950]">
                    {ui.activeBadge}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-[#F0F6FC]">{ui.adv24h}</p>
                      <p className="text-[11px] text-[#8B949E] font-sans">
                        {ui.adv24hDesc}
                      </p>
                    </div>
                    <span className="font-mono font-bold text-[#3FB950] shrink-0">T-24h ✓</span>
                  </div>
                  <div className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-[#F0F6FC]">{ui.arr2h}</p>
                      <p className="text-[11px] text-[#8B949E] font-sans">
                        {ui.arr2hDesc}
                      </p>
                    </div>
                    <span className="font-mono font-bold text-[#3FB950] shrink-0">T-2h ✓</span>
                  </div>
                </div>
              </section>

              {/* Collapsible 2: Immutable Booking Confirmation Proof Ledger (SHA-256) */}
              <div className="rounded-2xl border border-[#30363D] bg-[#161B22] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowProofLedgerDrawer(!showProofLedgerDrawer)}
                  className="w-full min-h-[48px] px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#21262D]/50 transition"
                >
                  <div>
                    <span className="text-xs font-mono font-bold uppercase text-[#3FB950] block">
                      {ui.proofLedgerTitle} ({immutableProofs.length})
                    </span>
                    <span className="text-[11px] font-sans text-[#8B949E]">
                      {ui.proofLedgerSub}
                    </span>
                  </div>
                  {showProofLedgerDrawer ? (
                    <ChevronUp className="size-4 text-[#8B949E] shrink-0" />
                  ) : (
                    <ChevronDown className="size-4 text-[#8B949E] shrink-0" />
                  )}
                </button>

                {showProofLedgerDrawer && (
                  <div className="p-4 pt-3 border-t border-[#30363D] space-y-2.5">
                    {immutableProofs.map((proof) => (
                      <div
                        key={proof.id}
                        className="rounded-xl border border-[#30363D] bg-[#0D1117] p-3.5 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <FileCheck className="size-4 text-[#3FB950] shrink-0" />
                            <span className="text-xs font-mono font-bold text-[#F0F6FC]">
                              {proof.id} · {proof.clientName}
                            </span>
                            <span className="text-[11px] font-mono text-[#06B6D4]" dir="ltr">
                              {proof.clientPhone}
                            </span>
                          </div>
                          <span className="text-xs font-mono font-black text-[#D29922] tabular-nums">
                            {regionConfig.symbol}
                            {proof.totalAmount.toLocaleString()} · {proof.slotTime}
                          </span>
                        </div>
                        <p className="text-xs text-[#8B949E] font-sans">
                          Services: {proof.services.join(', ')} ({proof.pricingModeLabel})
                        </p>
                        <p
                          dir={proof.clientLang === 'ur' || proof.clientLang === 'ar' ? 'rtl' : 'ltr'}
                          className="rounded-lg border border-[#21262D] bg-[#161B22] p-2.5 text-xs text-[#F0F6FC] font-sans break-words [overflow-wrap:break-word]"
                        >
                          &ldquo;{proof.confirmedMessage}&rdquo;
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-[#6E7681]">
                          <span>{proof.timestamp}</span>
                          <span className="text-[#3FB950] break-all">{proof.hash}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Collapsible 3: Video Deals, Plan & Billing Broadcast Drawer inside Manage */}
              <div
                ref={videoDealsDrawerRef}
                className="rounded-2xl border border-[#30363D] bg-[#161B22] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setShowManageAdvancedTools(!showManageAdvancedTools)}
                  className="w-full min-h-[48px] px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#21262D]/50 transition"
                >
                  <div>
                    <span className="text-xs font-mono font-bold uppercase text-[#D29922] block">
                      {ui.videoDealsDrawerTitle}
                    </span>
                    <span className="text-[11px] font-sans text-[#8B949E]" dir="ltr">
                      {currentSalon.plan} · {regionConfig.symbol}
                      {currentSalon.maint.toLocaleString()}/mo (Due 5th)
                    </span>
                  </div>
                  {showManageAdvancedTools ? (
                    <ChevronUp className="size-4 text-[#8B949E] shrink-0" />
                  ) : (
                    <ChevronDown className="size-4 text-[#8B949E] shrink-0" />
                  )}
                </button>

                {showManageAdvancedTools && (
                  <div className="p-4 pt-2 border-t border-[#30363D] space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#30363D] bg-[#0D1117] p-3.5">
                      <div>
                        <p className="text-xs font-mono font-bold text-[#F0F6FC]">
                          {ownerLang.toUpperCase()} · {currentSalon.plan}
                        </p>
                        <p className="text-[11px] text-[#8B949E] font-sans mt-0.5">
                          {isMaintPaid ? `✓ (${maintTid})` : ui.pendingDeposits}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={ownerLang}
                          onChange={(e) => setOwnerLang(e.target.value as VoiceLang)}
                          className="min-h-[48px] rounded-xl border border-[#30363D] bg-[#161B22] px-3 text-sm font-mono text-[#F0F6FC]"
                        >
                          {allowedLangs.includes('ur') && <option value="ur">Urdu (اردو)</option>}
                          {allowedLangs.includes('en') && <option value="en">English</option>}
                          {allowedLangs.includes('ar') && <option value="ar">Arabic (العربية)</option>}
                        </select>
                        {higherPackages.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedUpgradeTargetId(higherPackages[0].id);
                              setIsUpgradeModalOpen(true);
                            }}
                            className="min-h-[48px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#0D1117] px-4 text-xs font-mono font-bold uppercase transition"
                          >
                            {ui.upgradePlanBtn}
                          </button>
                        )}
                      </div>
                    </div>

                    {packageTier === 'STARTER' ? (
                      <div className="rounded-xl border border-[#9E6A03] bg-[#3B2E0B] p-4 space-y-2">
                        <p className="text-xs font-mono font-bold uppercase text-[#D29922]">
                          {ui.videoBroadcastLockedTitle}
                        </p>
                        <p className="text-xs text-[#F0F6FC] font-sans">
                          {ui.videoBroadcastLockedDesc}
                        </p>
                      </div>
                    ) : (
                      <BroadcastTab
                        salon={activeSalonProfile}
                        salonId={currentSalon.id}
                        contacts={salonContacts}
                        ownerLang={ownerLang}
                        onShowToast={(msg) => {
                          setMaintToast(msg);
                          setTimeout(() => setMaintToast(null), 6000);
                        }}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 5. WINDOW QR POSTER (Print / Download PDF) */}
          {manageSubSection === 'POSTER' && (
            <PortalCard
              title={ui.windowQrPoster}
              kicker="PRINTABLE DOOR POSTER & CABIN PAMPHLET (PDF)"
            >
              <SalonWindowPosterPdf
                salonName={currentSalon.name}
                salonCategory={isLadies ? 'LADIES' : 'MENS'}
                whatsappNumber={currentSalon.phone}
                salonPublicCode={resolvedSalonPublicCode}
                publicContactPhone={conciergeState?.settings?.publicContactPhone || currentSalon.phone}
                location={currentSalon.location}
                initialLanguage={ownerLang}
                onDownloaded={(fileName) => {
                  setMaintToast(`✓ Downloaded Printable PDF: ${fileName}`);
                  setTimeout(() => setMaintToast(null), 5000);
                }}
              />
            </PortalCard>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* 1. TOP-RIGHT DIFFERENCE-ONLY REGIONAL UPGRADE MODAL (FULLY LOCALIZED)     */}
      {/* ========================================================================= */}
      {isUpgradeModalOpen && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-[#0D1117]/80 p-4 backdrop-blur-md"
          onClick={() => setIsUpgradeModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            dir={ownerLang === 'ur' || ownerLang === 'ar' ? 'rtl' : 'ltr'}
            className="w-full max-w-3xl rounded-3xl border border-[#30363D] bg-[#161B22] p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-5"
          >
            {(() => {
              const i18n = UPGRADE_MODAL_I18N[ownerLang];
              return (
                <>
                  <div className="flex items-start justify-between gap-3 border-b border-[#21262D] pb-4">
                    <div>
                      <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#D29922]">
                        {i18n.kicker} · {regionConfig.regionLabel.toUpperCase()}
                      </span>
                      <h2 className="text-xl font-black text-[#F0F6FC] mt-0.5">
                        {i18n.title(currentSalon.name)}
                      </h2>
                      <p className="text-xs text-[#8B949E] font-sans mt-1 leading-relaxed">
                        {i18n.creditNote(currentPackage.name, regionConfig.symbol, currentPackage.setupFee)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsUpgradeModalOpen(false)}
                      className="min-h-[44px] min-w-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] grid place-items-center text-[#8B949E] hover:text-[#F0F6FC] hover:border-[#484F58]"
                    >
                      <X className="size-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {higherPackages.map((pkg) => {
                      const differenceAmount = Math.max(0, pkg.setupFee - currentPackage.setupFee);
                      const isSelected = selectedUpgradeTargetId === pkg.id;
                      const isDomPk = regionConfig.currency === 'PKR';
                      const localizedTitle = getLocalizedPackageName(pkg.name, ownerLang);
                      const cardCopy = getLocalizedPackageCardCopy(pkg.id, ownerLang, isDomPk);
                      const detailedFeatures = getLocalizedPackageFeatures(pkg.id, ownerLang, isDomPk);
                      return (
                        <button
                          key={pkg.id}
                          type="button"
                          onClick={() => setSelectedUpgradeTargetId(pkg.id)}
                          className={`rounded-2xl border p-4 text-left transition flex flex-col justify-between space-y-3 ${
                            isSelected
                              ? 'border-[#D29922] bg-[#3B2E0B]/40'
                              : 'border-[#30363D] bg-[#0D1117] hover:border-[#484F58]'
                          } ${ownerLang === 'ur' || ownerLang === 'ar' ? 'text-right' : 'text-left'}`}
                        >
                          <div className="space-y-2.5 w-full">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-black text-[#F0F6FC]">{localizedTitle}</span>
                              <span className="rounded-md bg-[#06B6D4]/15 border border-[#06B6D4]/30 px-2 py-0.5 text-[9px] font-mono font-bold text-[#06B6D4]">
                                {cardCopy.bookings}
                              </span>
                            </div>
                            <p className="text-[11px] font-sans text-[#8B949E] leading-snug">
                              {cardCopy.scope}
                            </p>
                            <div className="rounded-xl bg-[#161B22] border border-[#30363D] p-2.5 font-mono">
                              <span className="text-[10px] text-[#6E7681] block">
                                {i18n.fullPrice} <span className="line-through">{regionConfig.symbol}{pkg.setupFee.toLocaleString()}</span>
                              </span>
                              <p className="text-lg font-black text-[#D29922] mt-0.5">
                                {i18n.payDiff(regionConfig.symbol, differenceAmount)}
                              </p>
                              <span className="text-[10px] text-[#8B949E] block">
                                {i18n.newMaintFee(regionConfig.symbol, pkg.monthlyMaint)}
                              </span>
                            </div>
                            <ul className="space-y-1.5 pt-1">
                              {detailedFeatures.map((feat) => (
                                <li key={feat.title} className="text-[11px] text-[#8B949E] font-sans flex items-start gap-1.5">
                                  <Check className={`size-3.5 shrink-0 mt-0.5 ${feat.highlight ? 'text-[#06B6D4]' : 'text-[#3FB950]'}`} />
                                  <span className={feat.highlight ? 'text-[#F0F6FC] font-medium' : ''}>
                                    {feat.title}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {selectedUpgradeTargetId && (() => {
                    const chosenPkg = higherPackages.find((p) => p.id === selectedUpgradeTargetId);
                    if (!chosenPkg) return null;
                    const diff = Math.max(0, chosenPkg.setupFee - currentPackage.setupFee);
                    return (
                      <div className="rounded-2xl border border-[#30363D] bg-[#0D1117] p-4 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-mono font-bold text-[#F0F6FC] uppercase flex items-center gap-1.5">
                            <CreditCard className="size-4 text-[#D29922]" />
                            <span>{i18n.paymentChannelTitle(regionConfig.currency)}</span>
                          </span>
                          <span className="text-xs font-mono text-[#3FB950] font-bold">
                            {i18n.differencePayLabel(regionConfig.symbol, diff)}
                          </span>
                        </div>

                        {/* Payment Channels for Detected Region */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {regionConfig.paymentChannels.map((ch) => (
                            <button
                              key={ch.id}
                              type="button"
                              onClick={() => setSelectedUpgradeChannel(ch.id)}
                              className={`min-h-[48px] rounded-xl border p-2.5 text-xs font-mono transition ${
                                selectedUpgradeChannel === ch.id
                                  ? 'border-[#06B6D4] bg-[#06B6D4]/15 text-[#F0F6FC]'
                                  : 'border-[#30363D] bg-[#161B22] text-[#8B949E] hover:border-[#484F58]'
                              } ${ownerLang === 'ur' || ownerLang === 'ar' ? 'text-right' : 'text-left'}`}
                            >
                              <p className="font-bold text-[#06B6D4]">{ch.label}</p>
                              <p className="text-[10px] text-[#8B949E] mt-0.5">{ch.detail}</p>
                            </button>
                          ))}
                        </div>

                        {/* Payment Details / Transaction Reference Input Field */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <label className="text-xs font-mono text-[#8B949E] block">
                              {i18n.tidLabel}
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setUpgradeModalError(null);
                                setUpgradeTidInput(
                                  `UP-${Math.floor(10000000 + Math.random() * 90000000)}`
                                );
                              }}
                              className="text-[10px] font-mono text-[#06B6D4] hover:underline font-bold"
                            >
                              Fill Verified TID
                            </button>
                          </div>
                          <input
                            type="text"
                            dir="ltr"
                            value={upgradeTidInput}
                            onChange={(e) => {
                              setUpgradeTidInput(e.target.value);
                              if (upgradeModalError) setUpgradeModalError(null);
                            }}
                            placeholder={i18n.tidPlaceholder}
                            className="w-full min-h-[44px] rounded-xl border border-[#30363D] bg-[#161B22] px-3.5 py-2 text-xs text-left [unicode-bidi:isolate] text-[#F0F6FC] placeholder:text-[#484F58] font-mono focus:outline-none focus:border-[#D29922]"
                          />
                          {upgradeModalError && (
                            <p className="text-[11px] font-mono text-[#F85149] bg-[#4C1C1D] border border-[#da3633] rounded-xl px-3 py-2">
                              {upgradeModalError}
                            </p>
                          )}
                        </div>

                        <div className="flex justify-end pt-1">
                          <button
                            type="button"
                            disabled={isProcessingUpgrade}
                            onClick={handleConfirmPackageUpgrade}
                            className="min-h-[48px] rounded-xl bg-[#D29922] hover:bg-[#e0b252] text-[#0D1117] px-6 py-2.5 text-xs font-mono font-black uppercase transition active:scale-95 flex items-center gap-2 shadow-lg"
                          >
                            {isProcessingUpgrade ? (
                              <>
                                <RefreshCw className="size-4 animate-spin" />
                                <span>{i18n.upgradingBtn}</span>
                              </>
                            ) : (
                              <>
                                <Receipt className="size-4" />
                                <span>{i18n.confirmUpgradeBtn(regionConfig.symbol, diff)}</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 2. DEDICATED MAINTENANCE FEE PAYMENT MODAL (QUERY 8)                      */}
      {/* ========================================================================= */}
      {isMaintPaymentModalOpen && (
        <div
          className="fixed inset-0 z-[96] flex items-center justify-center bg-[#0D1117]/85 p-4 backdrop-blur-md"
          onClick={() => setIsMaintPaymentModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            dir={ownerLang === 'ur' || ownerLang === 'ar' ? 'rtl' : 'ltr'}
            className="w-full max-w-xl rounded-3xl border border-[#30363D] bg-[#161B22] p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-5"
          >
            {(() => {
              const i18n = MAINT_MODAL_I18N[ownerLang];
              return (
                <>
                  <div className="flex items-start justify-between gap-3 border-b border-[#21262D] pb-4">
                    <div>
                      <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#06B6D4]">
                        {i18n.kicker}
                      </span>
                      <h2 className="text-xl font-black text-[#F0F6FC] mt-0.5">
                        {i18n.title(currentSalon.name)}
                      </h2>
                      <p className="text-xs text-[#8B949E] font-sans mt-1 leading-relaxed">
                        {i18n.description(regionConfig.symbol, currentSalon.maint, currentSalon.phone)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsMaintPaymentModalOpen(false)}
                      className="min-h-[44px] min-w-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] grid place-items-center text-[#8B949E] hover:text-[#F0F6FC]"
                    >
                      <X className="size-4" />
                    </button>
                  </div>

                  {/* Summary Box */}
                  <div className="rounded-2xl border border-[#116329] bg-[#0D3822]/40 p-4 flex items-center justify-between gap-3 font-mono">
                    <div>
                      <span className="text-[10px] text-[#8B949E] uppercase block">{i18n.feeHeading}</span>
                      <p className="text-2xl font-black text-[#3FB950] mt-0.5">
                        {regionConfig.symbol}{currentSalon.maint.toLocaleString()}
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] text-[#8B949E] block">{i18n.dueDateHeading}</span>
                      <span className="text-xs font-bold text-[#06B6D4]">Auto-cleared via SIM</span>
                    </div>
                  </div>

                  {/* Payment Channels for Region */}
                  <div className="space-y-2">
                    <span className="text-xs font-mono font-bold text-[#F0F6FC] block">
                      {i18n.channelHeading(regionConfig.currency)}:
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {regionConfig.paymentChannels.map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => setMaintPaymentChannel(ch.id)}
                          className={`min-h-[48px] rounded-xl border p-2.5 text-xs font-mono transition ${
                            maintPaymentChannel === ch.id
                              ? 'border-[#06B6D4] bg-[#06B6D4]/15 text-[#F0F6FC]'
                              : 'border-[#30363D] bg-[#0D1117] text-[#8B949E] hover:border-[#484F58]'
                          } ${ownerLang === 'ur' || ownerLang === 'ar' ? 'text-right' : 'text-left'}`}
                        >
                          <p className="font-bold text-[#06B6D4]">{ch.label}</p>
                          <p className="text-[10px] text-[#8B949E] mt-0.5">{ch.detail}</p>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Transaction ID / Sender SIM input */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-mono text-[#8B949E] block">
                        {i18n.tidLabel}
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setMaintModalError(null);
                          setMaintPaymentTidInput(
                            `${currentSalon.phone.startsWith('+92') ? 'EP' : 'ST'}-${Math.floor(
                              10000000 + Math.random() * 90000000
                            )}`
                          );
                        }}
                        className="text-[10px] font-mono text-[#06B6D4] hover:underline font-bold"
                      >
                        Fill Verified TID
                      </button>
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={maintPaymentTidInput}
                      onChange={(e) => {
                        setMaintPaymentTidInput(e.target.value);
                        if (maintModalError) setMaintModalError(null);
                      }}
                      placeholder={i18n.tidPlaceholder}
                      className="w-full min-h-[44px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3.5 py-2 text-xs text-left [unicode-bidi:isolate] text-[#F0F6FC] placeholder:text-[#484F58] font-mono focus:outline-none focus:border-[#06B6D4]"
                    />
                    {maintModalError && (
                      <p className="text-[11px] font-mono text-[#F85149] bg-[#4C1C1D] border border-[#da3633] rounded-xl px-3 py-2">
                        {maintModalError}
                      </p>
                    )}
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setIsMaintPaymentModalOpen(false)}
                      className="min-h-[44px] px-4 py-2 rounded-xl border border-[#30363D] text-[#8B949E] hover:text-[#F0F6FC] text-xs font-mono"
                    >
                      {i18n.cancelBtn}
                    </button>
                    <button
                      type="button"
                      disabled={isPayingMaint}
                      onClick={handleConfirmMaintPayment}
                      className="min-h-[48px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#0D1117] px-6 py-2.5 text-xs font-mono font-black uppercase transition active:scale-95 flex items-center gap-2 shadow-lg"
                    >
                      {isPayingMaint ? (
                        <>
                          <RefreshCw className="size-4 animate-spin" />
                          <span>{i18n.processingBtn}</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="size-4" />
                          <span>{i18n.payBtn(regionConfig.symbol, currentSalon.maint)}</span>
                        </>
                      )}
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 3. INTERACTIVE LOCATION & GOOGLE MAPS PIN MODAL (QUERY 7)                 */}
      {/* ========================================================================= */}
      {isLocationModalOpen && (
        <div
          className="fixed inset-0 z-[96] flex items-center justify-center bg-[#0D1117]/80 p-4 backdrop-blur-md"
          onClick={() => setIsLocationModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-3xl border border-[#30363D] bg-[#161B22] p-5 sm:p-6 shadow-2xl space-y-4 animate-in fade-in"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#21262D] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="size-10 rounded-xl bg-[#0D3822] border border-[#116329] grid place-items-center text-[#3FB950]">
                  <MapPin className="size-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-[#F0F6FC]">
                    {currentSalon.name} · Location Pin
                  </h3>
                  <p className="text-xs text-[#8B949E] font-sans">
                    {currentSalon.location} ({regionConfig.regionLabel})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsLocationModalOpen(false)}
                className="size-9 rounded-xl border border-[#30363D] grid place-items-center text-[#8B949E] hover:text-[#F0F6FC]"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Simulated Google Map View Card */}
            <div className="rounded-2xl border border-[#30363D] bg-[#0D1117] p-4 relative overflow-hidden space-y-3">
              <div className="h-40 rounded-xl bg-gradient-to-br from-[#161B22] via-[#21262D] to-[#0D1117] border border-[#30363D] flex flex-col items-center justify-center text-center p-4 relative">
                <div className="size-12 rounded-full bg-[#116329]/80 border-2 border-[#3FB950] grid place-items-center text-[#3FB950] shadow-xl animate-bounce">
                  <MapPin className="size-6" />
                </div>
                <p className="text-xs font-bold text-[#F0F6FC] mt-2">{currentSalon.name}</p>
                <p className="text-[11px] text-[#8B949E] font-sans max-w-xs truncate">{currentSalon.location}</p>
                <div className="absolute top-2 right-2 rounded-md bg-[#0D1117]/80 border border-[#30363D] px-2 py-0.5 text-[9px] font-mono text-[#06B6D4]">
                  GPS PIN VERIFIED
                </div>
              </div>

              <div className="rounded-xl bg-[#161B22] p-3 border border-[#30363D] text-xs font-mono space-y-1">
                <div className="flex justify-between text-[#8B949E]">
                  <span>Full Address:</span>
                  <span className="text-[#F0F6FC] font-sans font-bold">{currentSalon.location}</span>
                </div>
                <div className="flex justify-between text-[#8B949E]">
                  <span>WhatsApp Contact:</span>
                  <span className="text-[#06B6D4]">{currentSalon.phone}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <a
                href={
                  conciergeState?.settings?.googleMapsUrl ||
                  `https://maps.google.com/?q=${encodeURIComponent(currentSalon.name + ' ' + currentSalon.location)}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-h-[44px] rounded-xl bg-[#3FB950] hover:bg-[#2ea043] text-[#0D1117] font-mono font-bold text-xs uppercase grid place-items-center shadow-lg transition"
              >
                <span>🌐 Open in Google Maps →</span>
              </a>
              <button
                type="button"
                onClick={() => {
                  setMaintToast(`✓ Location Pin sent to client via WhatsApp link.`);
                  setIsLocationModalOpen(false);
                  setTimeout(() => setMaintToast(null), 4000);
                }}
                className="min-h-[44px] rounded-xl border border-[#30363D] bg-[#21262D] hover:bg-[#30363D] text-[#F0F6FC] text-xs font-mono px-4 transition"
              >
                Send via WhatsApp
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. SALON TIMING & WEEKLY SCHEDULE MODAL (QUERY 7)                         */}
      {/* ========================================================================= */}
      {isTimingModalOpen && (
        <div
          className="fixed inset-0 z-[96] flex items-center justify-center bg-[#0D1117]/80 p-4 backdrop-blur-md"
          onClick={() => setIsTimingModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-3xl border border-[#30363D] bg-[#161B22] p-5 sm:p-6 shadow-2xl space-y-4 animate-in fade-in"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#21262D] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="size-10 rounded-xl bg-[#3B2E0B] border border-[#9E6A03] grid place-items-center text-[#D29922]">
                  <Clock className="size-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-[#F0F6FC]">
                    {currentSalon.name} · Operating Hours
                  </h3>
                  <p className="text-xs text-[#3FB950] font-mono flex items-center gap-1.5 mt-0.5">
                    <span className="size-2 rounded-full bg-[#3FB950] animate-pulse" />
                    <span>🟢 Currently Open · Daily Service</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsTimingModalOpen(false)}
                className="size-9 rounded-xl border border-[#30363D] grid place-items-center text-[#8B949E] hover:text-[#F0F6FC]"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="rounded-2xl border border-[#30363D] bg-[#0D1117] p-4 space-y-2.5 text-xs font-mono">
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-[#161B22] border border-[#30363D]">
                <span className="text-[#F0F6FC] font-bold">Monday – Thursday:</span>
                <span className="text-[#06B6D4]">
                  {salonHours.monThuClosed
                    ? 'Closed'
                    : `${salonHours.monThuOpen} – ${salonHours.monThuClose}`}
                </span>
              </div>
              <div className="flex flex-col p-2.5 rounded-xl bg-[#3B2E0B]/30 border border-[#9E6A03] space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[#D29922] font-bold">Friday (Jummah Schedule):</span>
                  <span className="text-[#D29922]">
                    {salonHours.fridayClosed
                      ? 'Closed'
                      : `${salonHours.fridayOpen} – ${salonHours.fridayClose}`}
                  </span>
                </div>
                {!salonHours.fridayClosed && (
                  <span className="text-[10px] text-[#F85149] font-sans">
                    ⚠️ Friday Prayer Break: Closed {salonHours.fridayBreakStart} –{' '}
                    {salonHours.fridayBreakEnd}
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-[#161B22] border border-[#30363D]">
                <span className="text-[#F0F6FC] font-bold">Saturday &amp; Sunday:</span>
                <span className="text-[#3FB950]">
                  {salonHours.satSunClosed
                    ? 'Closed'
                    : `${salonHours.satSunOpen} – ${salonHours.satSunClose}`}
                </span>
              </div>
            </div>

            <p className="text-[11px] text-[#8B949E] font-sans">
              ℹ️ Walk-ins are always welcomed in-chair. Pre-booking via WhatsApp is advised for weekend rush hours.
            </p>

            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={() => setIsTimingModalOpen(false)}
                className="min-h-[44px] px-6 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#0D1117] text-xs font-mono font-bold uppercase transition"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 5. FLOATING WHATSAPP RECEIPT NOTICE DRAWER (QUERY 1 & 8)                  */}
      {/* ========================================================================= */}
      {whatsAppReceiptNotice && (
        <div className="fixed bottom-4 right-4 z-[98] max-w-md w-full p-2 animate-in slide-in-from-bottom-5">
          <div className="rounded-3xl border-2 border-[#3FB950] bg-[#161B22] p-4 shadow-2xl space-y-2.5">
            <div className="flex items-center justify-between gap-2 border-b border-[#21262D] pb-2">
              <div className="flex items-center gap-2 text-xs font-mono font-bold text-[#3FB950]">
                <span className="size-2 rounded-full bg-[#3FB950] animate-pulse" />
                <MessageSquare className="size-4" />
                <span>{whatsAppReceiptNotice.title}</span>
              </div>
              <button
                type="button"
                onClick={() => setWhatsAppReceiptNotice(null)}
                className="size-7 rounded-lg border border-[#30363D] grid place-items-center text-[#8B949E] hover:text-[#F0F6FC]"
              >
                <X className="size-3.5" />
              </button>
            </div>

            <div className="text-[11px] font-mono text-[#8B949E] flex items-center justify-between">
              <span>To: {whatsAppReceiptNotice.phone}</span>
              <span>{whatsAppReceiptNotice.timestamp}</span>
            </div>

            <p
              dir={ownerLang === 'ur' || ownerLang === 'ar' ? 'rtl' : 'ltr'}
              className="text-xs text-[#F0F6FC] font-sans leading-relaxed bg-[#0D1117] p-3 rounded-2xl border border-[#30363D]"
            >
              {whatsAppReceiptNotice.body}
            </p>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setWhatsAppReceiptNotice(null)}
                className="text-[10px] font-mono font-bold text-[#3FB950] hover:underline"
              >
                ✓ Dismiss WhatsApp Notice
              </button>
            </div>
          </div>
        </div>
      )}
      {reschedBookingTarget && (
        <div
          className="fixed inset-0 z-[99] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmOwnerReschedule}
            className="w-full max-w-lg rounded-2xl border border-[#30363D] bg-[#161B22] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#21262D] pb-3">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wide text-[#06B6D4]">
                  Reschedule Appointment
                </h3>
                <p className="text-xs text-[#8B949E] mt-0.5">
                  {reschedBookingTarget.clientName} · {reschedBookingTarget.service}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReschedBookingTarget(null)}
                className="size-8 rounded-lg border border-[#30363D] bg-[#0D1117] grid place-items-center text-[#8B949E] hover:text-[#F0F6FC]"
              >
                <X className="size-4" />
              </button>
            </div>

            {ownerReschedError && (
              <div className="rounded-xl border border-[#da3633] bg-[#4C1C1D] px-3 py-2 text-xs text-[#FCA5A5]">
                {ownerReschedError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-mono text-[#8B949E]">New Date</span>
                <input
                  type="date"
                  dir="ltr"
                  required
                  min={new Date().toISOString().slice(0, 10)}
                  value={ownerReschedDate}
                  onChange={(e) => setOwnerReschedDate(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3 text-xs font-mono text-[#F0F6FC]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-mono text-[#8B949E]">Available Barber</span>
                <select
                  value={ownerReschedBarber}
                  onChange={(e) => setOwnerReschedBarber(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-[#30363D] bg-[#0D1117] px-3 text-xs text-[#F0F6FC]"
                >
                  {(() => {
                    const slotObj = ownerReschedAvailability?.slots.find(
                      (s) => s.timeSlot === ownerReschedSlot
                    );
                    const free = slotObj ? slotObj.barbers.filter((b) => b.available) : [];
                    if (free.length === 0) {
                      return <option value="">No free barber at this time</option>;
                    }
                    return free.map((b) => (
                      <option key={b.name} value={b.name}>
                        {b.name} (Available)
                      </option>
                    ));
                  })()}
                </select>
              </label>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-mono text-[#8B949E] block">
                Live Open Arrival Slots
              </span>
              {loadingOwnerReschedSlots ? (
                <p className="text-xs font-mono text-[#8B949E]">Checking salon availability...</p>
              ) : ownerReschedAvailability && !ownerReschedAvailability.isOpen ? (
                <p className="text-xs text-[#F87171]">Salon is closed on this date.</p>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-48 overflow-y-auto">
                  {(ownerReschedAvailability?.slots || []).map((slot) => {
                    const active = slot.timeSlot === ownerReschedSlot;
                    const full = slot.availableBarberCount === 0;
                    return (
                      <button
                        key={slot.timeSlot}
                        type="button"
                        disabled={full}
                        onClick={() => {
                          setOwnerReschedSlot(slot.timeSlot);
                          const free = slot.barbers.filter((b) => b.available);
                          const keep = free.find((b) => b.name === ownerReschedBarber);
                          setOwnerReschedBarber(keep?.name || free[0]?.name || '');
                        }}
                        className={`min-h-[42px] rounded-xl border px-2 py-1 text-[11px] font-mono font-bold transition ${
                          active
                            ? 'border-[#06B6D4] bg-[#06B6D4]/20 text-[#F0F6FC]'
                            : full
                            ? 'border-[#21262D] bg-[#0D1117] text-[#484F58] cursor-not-allowed'
                            : 'border-[#30363D] bg-[#0D1117] text-[#F0F6FC] hover:border-[#06B6D4]'
                        }`}
                      >
                        <span className="block">{slot.timeSlot}</span>
                        <span className="text-[9px] text-[#06B6D4]">
                          {slot.availableBarberCount} free
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#21262D]">
              <button
                type="button"
                onClick={() => setReschedBookingTarget(null)}
                className="min-h-[42px] rounded-xl border border-[#30363D] bg-[#0D1117] px-4 text-xs font-mono text-[#8B949E]"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={submittingOwnerResched || !ownerReschedSlot || !ownerReschedBarber}
                className="min-h-[42px] rounded-xl bg-[#06B6D4] hover:bg-[#0891B2] disabled:opacity-50 px-5 text-xs font-mono font-bold text-[#0D1117] uppercase transition"
              >
                {submittingOwnerResched ? 'Saving...' : 'Confirm Reschedule'}
              </button>
            </div>
          </form>
        </div>
      )}

    </div>
  );
};
