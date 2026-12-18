import test from 'node:test';
import assert from 'node:assert/strict';
import { alternatives, apartmentEntry, checkInHours, deposit, depositLabel, flatName, guestCount, nightCount,
  nights, parseTrip, total, tripQuery } from '../stay.js';

const start = '2026-12-31';
const trip = { start, end: '2027-01-01', adults: 2, children: [0, 7] };

test('Ссылка на квартиру сохраняет даты и гостей без контактных данных', () => {
  const query = tripQuery({ ...trip, name: 'Тест', phone: '12345' });
  assert.deepEqual(parseTrip(query, start), trip);
  assert.deepEqual([...new URLSearchParams(query).keys()], ['begin_date', 'end_date', 'adults', 'children']);
  assert.equal(guestCount(trip), '4 гостя');
});

test('Прошедшие, некорректные и пустые периоды исключаются', () => {
  assert.equal(parseTrip(tripQuery(trip), trip.end), undefined);
  for (const change of [{ end: start }, { end: '2027-02-29' }, { adults: 0 },
    { children: [18] }, { start: '2026-12-34' }, { children: [2, '', 4] }]) {
    assert.equal(parseTrip(tripQuery({ ...trip, ...change }), start), undefined);
  }
});

test('Минимальный срок и соседние даты учитывают смену года и сохраняют гостей', () => {
  const options = alternatives(trip, [{ availability: 'less_than_min_stay', min_stay: 2 }], start);
  assert.deepEqual(options[0], { ...trip, end: '2027-01-02' });
  assert.ok(options.every(option => option.start >= start && guestCount(option) === '4 гостя'));
  assert.equal(nights(options[0]), 2);
  assert.equal(nights(trip), 1);
  assert.deepEqual([1, 2, 11, 21].map(nightCount), ['1 ночь', '2 ночи', '11 ночей', '21 ночь']);
});

test('Для недоступной квартиры цена не показывается, скидка учитывается один раз', () => {
  const flat = { availability: 'available', price: { common: { with_discount: 6200, without_discount: 6800 } } };
  assert.equal(total(flat), 6200);
  assert.equal(total({ ...flat, availability: 'unavailable' }), undefined);
  assert.equal(total({ ...flat, availability: 'less_than_min_stay' }), undefined);
});

test('Сумму залога берём только из условий конкретной квартиры', () => {
  const hold = desc => deposit({ desc })?.replace(/\s/g, ' ');
  assert.equal(hold('<p>Обеспечительного платежа (залога) 2000 руб.</p>'), 'Залог 2 000 ₽ отдельно');
  assert.equal(hold('Залог от 2&nbsp;000 р. возвращается при выезде.'), 'Залог от 2 000 ₽ отдельно');
  assert.equal(hold('Залог 3000 ₽'), 'Залог 3 000 ₽ отдельно');
  assert.equal(hold('Залог в размере 2 000 рублей'), 'Залог 2 000 ₽ отдельно');
  assert.equal(hold('Страховой депозит — 3000 руб.'), 'Залог 3 000 ₽ отдельно');
  assert.equal(depositLabel(undefined), 'Залог уточните у владельца');
  assert.equal(hold('Цена за ночь 3000 руб.'), undefined);
});

test('История получает адрес и обложку только по ID открытой квартиры', () => {
  const photo = 'https://img.realtycalendar.ru/venus.jpg';
  const rows = [
    { id: 293120, address: 'Космонавтов', photos: [{ url: 'https://img.realtycalendar.ru/old.jpg' }] },
    { id: 293139, address: 'Венеры', photos: [{ url: photo }] }
  ];
  const entry = apartmentEntry('293139', 'Старый заголовок', rows);
  assert.equal(entry.address, 'Венеры');
  assert.equal(entry.photo, photo);
  assert.equal(entry.title, 'Две комнаты на Венеры');
  assert.equal(apartmentEntry('293139', '', rows.slice(0, 1)).photo, undefined);
  assert.equal(apartmentEntry('293120', '', rows.reverse()).address, 'Космонавтов');
});

test('При отсутствии данных название берётся из каталога, часы не додумываются', () => {
  assert.equal(flatName('1', 'Новая квартира'), 'Новая квартира');
  assert.equal(flatName('293175'), 'Светлая спальня на Комарова');
  assert.equal(checkInHours(), '');
  assert.equal(checkInHours({ check_in_rules: {
    arrival_time: { from: '13:00', to: '23:30' }, departure_time: { from: 'unlimited', to: '11:00' }
  } }), 'Заезд с 13:00 до 23:30 · Выезд до 11:00');
});
