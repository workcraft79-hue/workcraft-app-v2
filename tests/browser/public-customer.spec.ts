import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { Pool } from 'pg';

const salonPairs = [
  ['wc_qa_a_20261130', 'wc_qa_b_20261130', 'WORKCRAFT QA Salon A'],
  ['wc_qa_b_20261130', 'wc_qa_a_20261130', 'WORKCRAFT QA Salon B'],
] as const;

type CustomerAvailability = {
  slots: Array<{
    timeSlot: string;
    availableBarberCount: number;
    barbers: Array<{ name: string; available: boolean }>;
  }>;
};

let stagingPool: Pool | undefined;

function getStagingPool(): Pool {
  if (stagingPool) return stagingPool;
  const expectedHost = process.env.EXPECTED_STAGING_DB_HOST;
  const connectionString = process.env.STAGING_DATABASE_URL;
  if (!expectedHost || !connectionString) {
    throw new Error('Public customer browser acceptance requires verified staging PostgreSQL variables.');
  }
  const parsedUrl = new URL(connectionString);
  if (
    parsedUrl.hostname.toLowerCase() !== expectedHost.toLowerCase() ||
    parsedUrl.hostname.toLowerCase() !==
      'ep-red-bonus-be8ncre4-pooler.c-9.us-east-2.aws.neon.tech' ||
    decodeURIComponent(parsedUrl.pathname.slice(1)) !== 'neondb'
  ) {
    throw new Error('Refusing browser acceptance with an unverified PostgreSQL target.');
  }
  stagingPool = new Pool({
    connectionString,
    max: 2,
    connectionTimeoutMillis: 10_000,
    ssl: { rejectUnauthorized: false },
  });
  return stagingPool;
}

test.beforeEach(() => {
  getStagingPool();
});

test.afterAll(async () => {
  await stagingPool?.end();
});

async function withFounderRead<T>(fn: (client: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const client = await getStagingPool().connect();
  try {
    await client.query('BEGIN READ ONLY');
    const secretHex = (process.env.PG_ACTOR_CONTEXT_SECRET || '').trim().toLowerCase();
    if (!/^[0-9a-f]{64,}$/.test(secretHex) || secretHex.length % 2 !== 0) {
      throw new Error('Browser acceptance requires the staging PG_ACTOR_CONTEXT_SECRET.');
    }
    const issuedAt = Math.floor(Date.now() / 1000);
    const payload = JSON.stringify({
      v: 1,
      kid: 'v1',
      iat: issuedAt,
      exp: issuedAt + 900,
      nonce: randomBytes(16).toString('hex'),
      role: 'FOUNDER',
      salonId: '',
      agentId: '',
      userId: 'public-customer-browser-acceptance',
      publicCode: '',
      tokenHash: '',
      bookingId: '',
      clientId: '',
      idempotencyKey: '',
      challengeId: '',
    });
    const signature = createHmac('sha256', Buffer.from(secretHex, 'hex'))
      .update(payload, 'utf8')
      .digest('hex');
    await client.query(
      `SELECT
         set_config('app.current_user_role', 'FOUNDER', true),
         set_config('app.current_salon_id', '', true),
         set_config('app.current_agent_id', '', true),
         set_config('app.current_user_id', 'public-customer-browser-acceptance', true),
         set_config('app.actor_context_payload', $1, true),
         set_config('app.actor_context_signature', $2, true)`,
      [payload, signature]
    );
    return await fn(client);
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

for (const [salonCode, otherSalonCode, salonName] of salonPairs) {
  test(`live PostgreSQL customer journey and tenant isolation: ${salonCode}`, async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const customerName = `QA Customer ${salonCode.endsWith('_a_20261130') ? 'A' : 'B'}`;
    const localPhone = `300${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;
    const phoneE164 = `+92${localPhone}`;

    await page.goto(`/s/${salonCode}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(salonName);

    const profileResponsePromise = page.waitForResponse(
      (response) =>
        response.url().includes(`/api/public/salons/${salonCode}/client-profile`) &&
        response.request().method() === 'POST'
    );
    await page.getByPlaceholder('Enter your full name').first().fill(customerName);
    await expect(page.getByLabel('Code', { exact: true }).first().first().first()).toHaveValue('+92');
    await page.getByLabel('Mobile Number').first().fill(localPhone);
    await page.getByRole('button', { name: 'Save My Details' }).click();

    const profileResponse = await profileResponsePromise;
    expect(profileResponse.status()).toBe(201);
    const profile = (await profileResponse.json()) as {
      ok: boolean;
      personalReturningShareUrl?: string;
      returningClient?: { clientId?: string; clientName?: string };
    };
    expect(profile.ok).toBe(true);
    expect(profile.personalReturningShareUrl).toContain('?c=');
    expect(profile.returningClient?.clientName).toBe(customerName);

    const personalUrl = new URL(profile.personalReturningShareUrl!, page.url());
    const customerToken = personalUrl.searchParams.get('c');
    expect(customerToken).toBeTruthy();

    const dbRegistrationCount = await withFounderRead(async (client) => {
      const result = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count
         FROM clients c JOIN salons s ON s.id = c.salon_id
         WHERE s.public_code = $1 AND c.phone_e164 = $2`,
        [salonCode, phoneE164]
      );
      return result.rows[0].count;
    });
    expect(dbRegistrationCount).toBe(1);

    const duplicateResponse = await page.request.post(
      new URL(`/api/public/salons/${salonCode}/client-profile`, page.url()).toString(),
      {
        data: { name: customerName, phone: phoneE164, countryCode: '+92', preferredLanguage: 'en' },
      }
    );
    expect(duplicateResponse.status()).toBe(201);
    const duplicate = (await duplicateResponse.json()) as {
      ok: boolean;
      returningClient?: { clientId?: string; clientName?: string };
    };
    expect(duplicate.ok).toBe(true);
    expect(duplicate.returningClient?.clientName).toBe(customerName);
    const dbDuplicateCount = await withFounderRead(async (client) => {
      const result = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count
         FROM clients c JOIN salons s ON s.id = c.salon_id
         WHERE s.public_code = $1 AND c.phone_e164 = $2`,
        [salonCode, phoneE164]
      );
      return result.rows[0].count;
    });
    expect(dbDuplicateCount).toBe(1);

    const otherSalonResponse = await page.request.get(
      new URL(
        `/api/public/salons/${otherSalonCode}/customer-experience?c=${encodeURIComponent(customerToken!)}`,
        page.url()
      ).toString()
    );
    expect(otherSalonResponse.ok()).toBe(true);
    const otherSalonConfig = (await otherSalonResponse.json()) as {
      returningClient?: unknown | null;
    };
    expect(otherSalonConfig.returningClient ?? null).toBeNull();

    const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
    const returningContext = await browser.newContext({
      extraHTTPHeaders: bypassSecret
        ? { 'x-vercel-protection-bypass': bypassSecret, 'x-vercel-set-bypass-cookie': 'true' }
        : {},
    });
    try {
      const returningPage = await returningContext.newPage();
      await returningPage.goto(personalUrl.toString());
      await expect(returningPage.getByText(customerName, { exact: true }).first()).toBeVisible();

      const experienceResponse = await returningPage.request.get(
        new URL(
          `/api/public/salons/${salonCode}/customer-experience?c=${encodeURIComponent(customerToken!)}`,
          returningPage.url()
        ).toString()
      );
      expect(experienceResponse.ok()).toBe(true);
      const experience = (await experienceResponse.json()) as {
        todayDate: string;
        services: Array<{
          id: string;
          name: string;
          active?: boolean;
          durationMins: number;
          bufferAfterMins?: number;
        }>;
        returningClient?: { clientName?: string } | null;
      };
      expect(experience.returningClient?.clientName).toBe(customerName);
      const services = experience.services.filter((service) => service.active !== false);
      expect(services.length).toBeGreaterThanOrEqual(2);
      const selectedServices = services.slice(0, 2);
      await returningPage.getByRole('button', { name: new RegExp(selectedServices[1].name) }).click();

      let chosenDate = '';
      let chosenAvailability: CustomerAvailability | null = null;
      for (let offset = 1; offset <= 14; offset += 1) {
        const candidateDate = addDays(experience.todayDate, offset);
        const params = new URLSearchParams({
          date: candidateDate,
          serviceIds: selectedServices.map((service) => service.id).join(','),
          durationMins: String(
            selectedServices.reduce(
              (total, service) => total + service.durationMins + (service.bufferAfterMins || 0),
              0
            )
          ),
        });
        const availabilityResponse = await returningPage.request.get(
          new URL(
            `/api/public/salons/${salonCode}/availability?${params.toString()}`,
            returningPage.url()
          ).toString()
        );
        expect(availabilityResponse.ok()).toBe(true);
        const availability = (await availabilityResponse.json()) as CustomerAvailability;
        if (availability?.slots.some((slot) => slot.availableBarberCount > 0)) {
          chosenDate = candidateDate;
          chosenAvailability = availability;
          break;
        }
      }
      expect(chosenAvailability).not.toBeNull();
      await returningPage.locator('input[type="date"]').fill(chosenDate);
      const chosenSlot = chosenAvailability!.slots.find((slot) => slot.availableBarberCount > 0)!;
      await returningPage
        .getByRole('button', { name: new RegExp(chosenSlot.timeSlot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
        .click();
      const stylist = chosenSlot.barbers.find((barber) => barber.available);
      expect(stylist).toBeTruthy();
      await returningPage.getByRole('button', { name: new RegExp(stylist!.name) }).click();

      const bookingResponsePromise = returningPage.waitForResponse(
        (response) =>
          response.url().includes(`/api/public/salons/${salonCode}/flow/book`) &&
          response.request().method() === 'POST'
      );
      await returningPage.getByRole('button', { name: /Confirm (Appointment|Booking)/i }).click();
      const bookingResponse = await bookingResponsePromise;
      expect(bookingResponse.status()).toBe(201);
      const booking = (await bookingResponse.json()) as {
        ok: boolean;
        appointment?: { id: string; bookingRef: string };
        bookingManagementPath?: string;
      };
      expect(booking.ok).toBe(true);
      expect(booking.appointment?.id).toBeTruthy();
      expect(booking.bookingManagementPath).toMatch(/^\/b\//);

      const dbBookingCount = await withFounderRead(async (client) => {
        const result = await client.query<{ count: number }>(
          `SELECT count(*)::int AS count
           FROM bookings b JOIN salons s ON s.id = b.salon_id
           JOIN clients c ON c.id = b.client_id AND c.salon_id = b.salon_id
           WHERE s.public_code = $1 AND c.phone_e164 = $2 AND b.booking_ref = $3`,
          [salonCode, phoneE164, booking.appointment!.id]
        );
        return result.rows[0].count;
      });
      expect(dbBookingCount).toBe(1);

      const managementResponse = await returningPage.request.get(
        new URL(`/api/public/bookings/${booking.bookingManagementPath!.slice(3)}`, page.url()).toString()
      );
      expect(managementResponse.ok()).toBe(true);
      const management = (await managementResponse.json()) as { bookingRef?: string };
      expect(management.bookingRef).toBe(booking.appointment?.id);

      await returningPage.reload();
      await expect(returningPage.getByText(customerName, { exact: true }).first()).toBeVisible();
    } finally {
      await returningContext.close();
    }
  });
}
