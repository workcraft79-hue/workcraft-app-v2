/**
 * Staging-Only Dummy Salon Setup Seeder (Idempotent & Production-Blocked)
 *
 * Seeds "Seven Cuts Studio" (id='1', public_code='wc_7k9m2p4x8q2a') with:
 *   - Active billing status & full operating_hours JSONB
 *   - 4 stylists ('Master Aslam', 'Tariq Mehmood', 'Ali Raza', 'Bilal Tariq')
 *   - 6 MENS services with duration_mins, prices, translations & service_stylists links
 *   - 1 active sample deal linked to service UUIDs
 *
 * Required environment variables:
 *   STAGING_DATABASE_URL       PostgreSQL URI for isolated Neon staging branch
 *   EXPECTED_STAGING_DB_HOST   Exact expected PostgreSQL hostname for staging
 *
 * Required CLI flag:
 *   --confirm-staging
 *
 * Security & Safety Guarantees:
 *   - Never falls back to DATABASE_URL or POSTGRES_URL
 *   - Refuses to connect in Vercel/runtime production (VERCEL_ENV === 'production')
 *   - Refuses to connect if --confirm-staging or EXPECTED_STAGING_DB_HOST is missing/mismatched
 *   - Never prints credentials, tokens, or full connection URIs
 */

import { Pool } from 'pg';

const STAGING_SALON = {
  id: '1',
  publicCode: 'wc_7k9m2p4x8q2a',
  salonName: 'Seven Cuts Studio',
  ownerName: 'Tariq Mahmood',
  ownerAuthPhone: '+923001112233',
  publicContactPhone: '+923001112233',
  publicWhatsappPhone: '+923001112233',
  salonCategory: 'MENS',
  timezoneIana: 'Asia/Karachi',
  timezoneOffsetHours: 5,
  currencyCode: 'PKR',
  currencySymbol: 'PKR ',
  defaultLang: 'en',
  enabledLangs: ['en', 'roman_ur', 'ur'],
  packageTier: 'PRO++',
  monthlyLimit: 3000,
  billingStatus: 'ACTIVE',
  address: 'Plot 42-C, Commercial Sector, DHA Phase 5, Lahore',
  googleMapsUrl: 'https://maps.google.com/?q=Seven+Cuts+Studio+DHA+Phase+5+Lahore',
  googleReviewUrl: 'https://g.page/r/seven-cuts-studio/review',
  operatingHours: {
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
  },
};

const STAGING_STYLISTS = [
  { name: 'Master Aslam', chairLabel: 'Chair 1' },
  { name: 'Tariq Mehmood', chairLabel: 'Chair 2' },
  { name: 'Ali Raza', chairLabel: 'Chair 3' },
  { name: 'Bilal Tariq', chairLabel: 'Chair 4' },
];

const STAGING_SERVICES = [
  {
    name: 'Master Haircut',
    price: 600,
    durationMins: 35,
    bufferAfterMins: 5,
    translations: {
      en: 'Master Haircut',
      roman_ur: 'Master Haircut',
      ur: 'ماسٹر ہیئر کٹ',
      ar: 'قص شعر احترافي',
      it: 'Taglio Uomo',
      ru: 'Мужская стрижка',
      fr: 'Coupe Maître',
      de: 'Meister-Haarschnitt',
      es: 'Corte Maestro',
    },
  },
  {
    name: 'Skin Fade',
    price: 500,
    durationMins: 30,
    bufferAfterMins: 5,
    translations: {
      en: 'Skin Fade',
      roman_ur: 'Skin Fade',
      ur: 'اسکن فیڈ',
      ar: 'تدريج شعر (Fade)',
      it: 'Sfumatura',
      ru: 'Фейд (Fade)',
      fr: 'Dégradé Américain',
      de: 'Skin Fade',
      es: 'Degradado Fade',
    },
  },
  {
    name: 'Classic Beard Trim',
    price: 400,
    durationMins: 25,
    bufferAfterMins: 5,
    translations: {
      en: 'Classic Beard Trim',
      roman_ur: 'Classic Beard Trim',
      ur: 'کلاسک داڑھی ٹرم',
      ar: 'تهذيب اللحية الكلاسيكي',
      it: 'Rifinitura Barba',
      ru: 'Оформление бороды',
      fr: 'Taille de Barbe Classique',
      de: 'Klassischer Bartschnitt',
      es: 'Arreglo de Barba Clásico',
    },
  },
  {
    name: 'Hot Towel Steam Shave',
    price: 500,
    durationMins: 25,
    bufferAfterMins: 5,
    translations: {
      en: 'Hot Towel Steam Shave',
      roman_ur: 'Hot Towel Steam Shave',
      ur: 'ہاٹ ٹاول بھاپ شیو',
      ar: 'حلاقة بالمنشفة الساخنة',
      it: 'Rasatura con Panno Caldo',
      ru: 'Бритьё горячим полотенцем',
      fr: 'Rasage Serviette Chaude',
      de: 'Heiße Handtuch-Rasur',
      es: 'Afeitado con Toalla Caliente',
    },
  },
  {
    name: 'Charcoal Deep Detox Facial',
    price: 2500,
    durationMins: 45,
    bufferAfterMins: 5,
    translations: {
      en: 'Charcoal Deep Detox Facial',
      roman_ur: 'Charcoal Deep Detox Facial',
      ur: 'چارکول ڈیپ فیشل',
      ar: 'تنظيف عميق للبشرة بالفحم',
      it: 'Pulizia Viso al Carbone',
      ru: 'Угольная чистка лица',
      fr: 'Soin Visage au Charbon',
      de: 'Aktivkohle-Gesichtsbehandlung',
      es: 'Facial Detox con Carbón',
    },
  },
  {
    name: 'Groom Signature Package',
    price: 12000,
    durationMins: 120,
    bufferAfterMins: 10,
    translations: {
      en: 'Groom Signature Package',
      roman_ur: 'Groom Signature Package',
      ur: 'گروم سگنیچر پیکج',
      ar: 'باقة العريس المميزة',
      it: 'Pacchetto Sposo',
      ru: 'Пакет для жениха',
      fr: 'Forfait Marié Signature',
      de: 'Bräutigam-Paket',
      es: 'Paquete Novio Signature',
    },
  },
];

function sanitizeErrorMessage(err) {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown error');
  return raw.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_URI]');
}

function validateStagingEnvironment() {
  if (
    process.env.VERCEL_ENV === 'production' ||
    (process.env.NODE_ENV === 'production' && process.env.WORKCRAFT_STAGING_SEED_ALLOWED !== 'true')
  ) {
    console.error('ABORTED: Staging dummy salon seeder cannot execute in production.');
    process.exit(1);
  }

  const args = process.argv.slice(2);
  if (!args.includes('--confirm-staging')) {
    console.error('ABORTED: Explicit --confirm-staging flag is required. Refusing to connect.');
    process.exit(1);
  }

  const stagingUrl = (process.env.STAGING_DATABASE_URL || '').trim();
  if (!stagingUrl) {
    console.error(
      'ABORTED: STAGING_DATABASE_URL is required (DATABASE_URL / POSTGRES_URL fallbacks are disabled).'
    );
    process.exit(1);
  }

  const expectedHost = (process.env.EXPECTED_STAGING_DB_HOST || '').trim().toLowerCase();
  if (!expectedHost) {
    console.error(
      'ABORTED: EXPECTED_STAGING_DB_HOST is required so staging hostname can be verified before connecting.'
    );
    process.exit(1);
  }

  let parsedHost = '';
  try {
    const parsed = new URL(stagingUrl);
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
      console.error('ABORTED: STAGING_DATABASE_URL must use postgres:// or postgresql:// scheme.');
      process.exit(1);
    }
    parsedHost = (parsed.hostname || '').trim().toLowerCase();
  } catch {
    console.error('ABORTED: STAGING_DATABASE_URL could not be parsed as a valid database URL.');
    process.exit(1);
  }

  if (!parsedHost || parsedHost !== expectedHost) {
    console.error(
      `ABORTED: Staging hostname mismatch (parsed="${parsedHost || 'empty'}", expected="${expectedHost}"). Refusing to connect.`
    );
    process.exit(1);
  }

  return { stagingUrl, parsedHost };
}

async function run() {
  const { stagingUrl, parsedHost } = validateStagingEnvironment();
  console.log(`Staging target verified host: ${parsedHost}`);

  const pool = new Pool({
    connectionString: stagingUrl,
    max: 2,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    ssl: /localhost|127\.0\.0\.1/i.test(parsedHost) ? undefined : { rejectUnauthorized: false },
  });

  let client;
  let inTransaction = false;

  try {
    client = await pool.connect();
    await client.query('BEGIN');
    inTransaction = true;

    // Set FOUNDER RLS context for transaction-local writes
    await client.query(`SELECT set_config('app.current_user_role', 'FOUNDER', true)`);
    await client.query(`SELECT set_config('app.current_salon_id', $1, true)`, [STAGING_SALON.id]);

    // 1. Upsert Seven Cuts Studio
    await client.query(
      `INSERT INTO salons (
         id, public_code, salon_name, owner_name, whatsapp_phone,
         salon_category, owner_auth_phone, public_contact_phone, public_whatsapp_phone,
         timezone_iana, timezone_offset_hours, currency, currency_code, currency_symbol,
         default_lang, enabled_langs, package_tier, plan_tier, monthly_booking_limit,
         billing_status, whatsapp_addon_enabled, address, google_maps_url, google_review_url,
         operating_hours
       )
       VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8, $9,
         $10, $11, $12, $12, $13,
         $14, $15::text[], $16, $16, $17,
         $18, FALSE, $19, $20, $21,
         $22::jsonb
       )
       ON CONFLICT (id) DO UPDATE SET
         public_code = EXCLUDED.public_code,
         salon_name = EXCLUDED.salon_name,
         owner_name = EXCLUDED.owner_name,
         whatsapp_phone = EXCLUDED.whatsapp_phone,
         salon_category = EXCLUDED.salon_category,
         owner_auth_phone = EXCLUDED.owner_auth_phone,
         public_contact_phone = EXCLUDED.public_contact_phone,
         public_whatsapp_phone = EXCLUDED.public_whatsapp_phone,
         timezone_iana = EXCLUDED.timezone_iana,
         timezone_offset_hours = EXCLUDED.timezone_offset_hours,
         currency = EXCLUDED.currency,
         currency_code = EXCLUDED.currency_code,
         currency_symbol = EXCLUDED.currency_symbol,
         default_lang = EXCLUDED.default_lang,
         enabled_langs = EXCLUDED.enabled_langs,
         package_tier = EXCLUDED.package_tier,
         plan_tier = EXCLUDED.plan_tier,
         monthly_booking_limit = EXCLUDED.monthly_booking_limit,
         billing_status = EXCLUDED.billing_status,
         address = EXCLUDED.address,
         google_maps_url = EXCLUDED.google_maps_url,
         google_review_url = EXCLUDED.google_review_url,
         operating_hours = EXCLUDED.operating_hours,
         updated_at = NOW()`,
      [
        STAGING_SALON.id,
        STAGING_SALON.publicCode,
        STAGING_SALON.salonName,
        STAGING_SALON.ownerName,
        STAGING_SALON.publicContactPhone,
        STAGING_SALON.salonCategory,
        STAGING_SALON.ownerAuthPhone,
        STAGING_SALON.publicContactPhone,
        STAGING_SALON.publicWhatsappPhone,
        STAGING_SALON.timezoneIana,
        STAGING_SALON.timezoneOffsetHours,
        STAGING_SALON.currencyCode,
        STAGING_SALON.currencySymbol,
        STAGING_SALON.defaultLang,
        STAGING_SALON.enabledLangs,
        STAGING_SALON.packageTier,
        STAGING_SALON.monthlyLimit,
        STAGING_SALON.billingStatus,
        STAGING_SALON.address,
        STAGING_SALON.googleMapsUrl,
        STAGING_SALON.googleReviewUrl,
        JSON.stringify(STAGING_SALON.operatingHours),
      ]
    );

    // 2. Upsert 4 stylists idempotently
    const stylistIds = [];
    for (const st of STAGING_STYLISTS) {
      const stRes = await client.query(
        `INSERT INTO stylists (salon_id, name, chair_label, active)
         VALUES ($1, $2, $3, TRUE)
         ON CONFLICT (salon_id, name) DO UPDATE SET
           chair_label = EXCLUDED.chair_label,
           active = TRUE
         RETURNING id`,
        [STAGING_SALON.id, st.name, st.chairLabel]
      );
      if (stRes.rows[0]?.id) {
        stylistIds.push(stRes.rows[0].id);
      }
    }

    // 3. Upsert 6 services idempotently + link to all 4 stylists in service_stylists
    const serviceIdByName = new Map();
    for (const svc of STAGING_SERVICES) {
      const existingSvc = await client.query(
        `SELECT id FROM services
         WHERE salon_id = $1 AND LOWER(BTRIM(name)) = LOWER(BTRIM($2))
         LIMIT 1`,
        [STAGING_SALON.id, svc.name]
      );
      let serviceId = existingSvc.rows[0]?.id || '';
      if (serviceId) {
        await client.query(
          `UPDATE services
           SET price = $2,
               duration_mins = $3,
               buffer_after_mins = $4,
               active = TRUE,
               is_active = TRUE,
               translations = $5::jsonb
           WHERE id = $1 AND salon_id = $6`,
          [
            serviceId,
            svc.price,
            svc.durationMins,
            svc.bufferAfterMins,
            JSON.stringify(svc.translations),
            STAGING_SALON.id,
          ]
        );
      } else {
        const insSvc = await client.query(
          `INSERT INTO services (
             salon_id, name, price, duration_mins, buffer_after_mins, active, is_active, translations
           )
           VALUES ($1, $2, $3, $4, $5, TRUE, TRUE, $6::jsonb)
           RETURNING id`,
          [
            STAGING_SALON.id,
            svc.name,
            svc.price,
            svc.durationMins,
            svc.bufferAfterMins,
            JSON.stringify(svc.translations),
          ]
        );
        serviceId = insSvc.rows[0].id;
      }
      serviceIdByName.set(svc.name, serviceId);

      for (const stylistId of stylistIds) {
        await client.query(
          `INSERT INTO service_stylists (service_id, stylist_id)
           VALUES ($1, $2)
           ON CONFLICT (service_id, stylist_id) DO NOTHING`,
          [serviceId, stylistId]
        );
      }
    }

    // 4. Idempotently upsert 1 sample active deal using real service UUIDs
    const dealServiceIds = [
      serviceIdByName.get('Master Haircut'),
      serviceIdByName.get('Skin Fade'),
      serviceIdByName.get('Charcoal Deep Detox Facial'),
    ].filter(Boolean);

    const dealTitle = 'Executive Haircut & Facial Combo (20% OFF)';
    const dealDescription =
      'Includes Master Haircut + Skin Fade + Charcoal Deep Detox Facial with priority chair access.';

    const existingDeal = await client.query(
      `SELECT id FROM deals WHERE salon_id = $1 AND title = $2 LIMIT 1`,
      [STAGING_SALON.id, dealTitle]
    );
    if (existingDeal.rows[0]?.id) {
      await client.query(
        `UPDATE deals
         SET description = $2,
             discount_type = 'PCT',
             discount_value = 20,
             service_ids = $3::uuid[],
             starts_at = LEAST(starts_at, NOW() - INTERVAL '1 hour'),
             expires_at = GREATEST(expires_at, NOW() + INTERVAL '30 days'),
             active = TRUE
         WHERE id = $1 AND salon_id = $4`,
        [existingDeal.rows[0].id, dealDescription, dealServiceIds, STAGING_SALON.id]
      );
    } else {
      await client.query(
        `INSERT INTO deals (
           salon_id, title, description, ad_channel, discount_type, discount_value,
           service_ids, starts_at, expires_at, active
         )
         VALUES (
           $1, $2, $3, 'DIRECT', 'PCT', 20,
           $4::uuid[], NOW() - INTERVAL '1 hour', NOW() + INTERVAL '30 days', TRUE
         )`,
        [STAGING_SALON.id, dealTitle, dealDescription, dealServiceIds]
      );
    }

    await client.query('COMMIT');
    inTransaction = false;

    console.log(
      `SEEDED STAGING SALON: "${STAGING_SALON.salonName}" (id=${STAGING_SALON.id}, public_code=${STAGING_SALON.publicCode}, stylists=${stylistIds.length}, services=${serviceIdByName.size}, deal=1)`
    );
  } catch (err) {
    if (client && inTransaction) {
      await client.query('ROLLBACK').catch(() => {});
    }
    console.error('Staging salon seed failed:', sanitizeErrorMessage(err));
    process.exitCode = 1;
  } finally {
    if (client) {
      client.release();
    }
    await pool.end().catch(() => {});
  }
}

run();
