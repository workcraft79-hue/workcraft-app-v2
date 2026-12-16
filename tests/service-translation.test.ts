import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachServiceTranslations,
  isLatinServiceName,
  isValidServiceTranslation,
  type ServiceNameTranslator,
  type TranslatableService,
} from '../server/serviceTranslation.js';

const GOOD = { ur: 'ونٹر گلو فیشل', ar: 'فيشل الشتاء المتوهج', roman_ur: 'Winter Glow Facial' };
const noDictionary = () => false;

function fakeTranslator(calls: string[][]): ServiceNameTranslator {
  return async (names) => {
    calls.push(names);
    return Object.fromEntries(names.map((n) => [n, GOOD]));
  };
}

test('a new service name is translated into Urdu, Arabic and Roman Urdu on save', async () => {
  const calls: string[][] = [];
  const services: TranslatableService[] = [{ id: 'svc-9', name: 'Winter Glow Facial' }];
  await attachServiceTranslations(services, [], { hasDictionaryTranslation: noDictionary, translate: fakeTranslator(calls) });
  assert.deepEqual(calls, [['Winter Glow Facial']]);
  assert.equal(services[0].translations?.en, 'Winter Glow Facial');
  assert.equal(services[0].translations?.ur, GOOD.ur);
  assert.equal(services[0].translations?.ar, GOOD.ar);
  assert.equal(services[0].translations?.roman_ur, GOOD.roman_ur);
});

test('an unchanged service keeps its earlier translations and is not sent again', async () => {
  const calls: string[][] = [];
  const previous: TranslatableService[] = [
    { id: 'svc-9', name: 'Winter Glow Facial', translations: { en: 'Winter Glow Facial', ...GOOD } },
  ];
  const services: TranslatableService[] = [{ id: 'svc-9', name: 'Winter Glow Facial' }];
  await attachServiceTranslations(services, previous, { hasDictionaryTranslation: noDictionary, translate: fakeTranslator(calls) });
  assert.deepEqual(calls, []);
  assert.equal(services[0].translations?.ur, GOOD.ur);
});

test('a renamed service is translated again instead of reusing the old translation', async () => {
  const calls: string[][] = [];
  const previous: TranslatableService[] = [
    { id: 'svc-9', name: 'Winter Glow Facial', translations: { en: 'Winter Glow Facial', ...GOOD } },
  ];
  const services: TranslatableService[] = [{ id: 'svc-9', name: 'Summer Hair Spa' }];
  await attachServiceTranslations(services, previous, { hasDictionaryTranslation: noDictionary, translate: fakeTranslator(calls) });
  assert.deepEqual(calls, [['Summer Hair Spa']]);
});

test('an old English fallback in the Urdu field counts as untranslated and is fixed', async () => {
  const calls: string[][] = [];
  const previous: TranslatableService[] = [
    { id: 'svc-9', name: 'Winter Glow Facial', translations: { en: 'Winter Glow Facial', ur: 'Winter Glow Facial', ar: 'Winter Glow Facial' } },
  ];
  const services: TranslatableService[] = [{ id: 'svc-9', name: 'Winter Glow Facial' }];
  await attachServiceTranslations(services, previous, { hasDictionaryTranslation: noDictionary, translate: fakeTranslator(calls) });
  assert.deepEqual(calls, [['Winter Glow Facial']]);
  assert.equal(services[0].translations?.ur, GOOD.ur);
});

test('names the built-in list covers and names typed in Urdu script are not sent', async () => {
  const calls: string[][] = [];
  const services: TranslatableService[] = [{ name: 'Haircut' }, { name: 'بال کٹوانا' }];
  await attachServiceTranslations(services, [], {
    hasDictionaryTranslation: (n) => n === 'Haircut',
    translate: fakeTranslator(calls),
  });
  assert.deepEqual(calls, []);
});

test('a failing translator never breaks the save and the service stays untranslated', async () => {
  const services: TranslatableService[] = [{ name: 'Winter Glow Facial' }];
  await attachServiceTranslations(services, [], {
    hasDictionaryTranslation: noDictionary,
    translate: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(services[0].translations?.ur, undefined);
});

test('a translation in the wrong script is rejected', async () => {
  const services: TranslatableService[] = [{ name: 'Winter Glow Facial' }];
  await attachServiceTranslations(services, [], {
    hasDictionaryTranslation: noDictionary,
    translate: async (names) => ({ [names[0]]: { ur: 'Winter Glow', ar: 'Winter Glow', roman_ur: 'Winter Glow' } }),
  });
  assert.equal(services[0].translations?.ur, undefined);
  assert.equal(isValidServiceTranslation(GOOD), true);
  assert.equal(isLatinServiceName('Winter Glow Facial'), true);
  assert.equal(isLatinServiceName('فيشل'), false);
});

test('word-list check treats half-translated names as NOT covered', async () => {
  const { serviceNameFullyInDictionary } = await import('../server/conciergeEngine.js');
  assert.equal(serviceNameFullyInDictionary('Hair Spa'), false);
  assert.equal(serviceNameFullyInDictionary('Deep Conditioning Facial'), false);
  assert.equal(serviceNameFullyInDictionary('Haircut'), true);
});

test('an old half-translated name (QA in English letters) is translated again', async () => {
  const services: any[] = [{ name: 'QA Haircut', translations: { ur: 'QA ہیئر کٹ', ar: 'QA قص الشعر', roman_ur: 'QA Haircut' } }];
  const calls: string[][] = [];
  await attachServiceTranslations(services, [], {
    hasDictionaryTranslation: () => false,
    translate: async (names) => {
      calls.push(names);
      return { 'QA Haircut': { ur: 'کیو اے ہیئر کٹ', ar: 'كيو إيه قص الشعر', roman_ur: 'QA Haircut' } };
    },
  });
  assert.deepEqual(calls, [['QA Haircut']]);
  assert.equal(services[0].translations.ur, 'کیو اے ہیئر کٹ');
});

test('a translation that leaves English letters in Urdu or Arabic is rejected', () => {
  assert.equal(isValidServiceTranslation({ ur: 'QA ہیئر کٹ', ar: 'قص', roman_ur: 'Haircut' }), false);
  assert.equal(isValidServiceTranslation({ ur: 'ہیئر کٹ', ar: 'قص', roman_ur: 'Haircut' }), true);
});
