import test from 'node:test';
import assert from 'node:assert/strict';
import {ageLabel, ageMonths, birthMask, birthToIso, receptionError, roomAgeNote, suggestRoom} from '../shared/kids-reception.ts';
import {kidsOperationCommand} from '../shared/contract/kids.ts';

const day = new Date(2027, 0, 1, 10);
const rooms = [
  {id: 'bebes', capacity: 10, occupied: 0, minMonths: 0, maxMonths: 35},
  {id: 'kids', capacity: 10, occupied: 8, minMonths: 36, maxMonths: 83},
  {id: 'kids2', capacity: 10, occupied: 2, minMonths: 36, maxMonths: 83},
];

test('sala sugerida: idade da criança e mais vagas', () => {
  assert.equal(suggestRoom(rooms, '2022-06-10', day), 'kids2');
  assert.equal(suggestRoom(rooms, '2026-06-10', day), 'bebes');
  assert.equal(suggestRoom(rooms, '2010-06-10', day), '', 'sem turma da idade e com várias salas, a recepção escolhe');
  assert.equal(suggestRoom([rooms[0]], null, day), 'bebes', 'uma sala só: já vem marcada');
  assert.equal(suggestRoom([{...rooms[0], occupied: 10}], null, day), '', 'não sugere sala cheia');
  assert.match(roomAgeNote(rooms[0], '2020-01-01', day), /7 anos/);
  assert.equal(roomAgeNote(rooms[1], '2022-06-10', day), '');
});

test('idade e data de nascimento digitada', () => {
  assert.equal(ageMonths('2026-01-02', day), 11);
  assert.equal(ageMonths('2026-01-01', day), 12);
  assert.equal(ageMonths('2027-02-01', day), null);
  assert.equal(ageLabel(1), '1 mês');
  assert.equal(ageLabel(13), '1 ano');
  assert.equal(birthMask('10062022'), '10/06/2022');
  assert.equal(birthMask('100'), '10/0');
  assert.equal(birthToIso('10/06/2022'), '2022-06-10');
  assert.equal(birthToIso('31/02/2022'), '');
});

test('saída sem comprovante ainda exige adulto e conferência', () => {
  const id = 'f1000000-0000-4000-8000-000000000001',
    base = {requestId: id, action: 'checkout', id, version: 1};
  assert.doesNotThrow(() => kidsOperationCommand({...base, data: {guardianId: id, identityConfirmed: true, withoutReceipt: true}}));
  for (const data of [
    {identityConfirmed: true, withoutReceipt: true},
    {guardianId: id, identityConfirmed: false, withoutReceipt: true},
    {guardianId: id, identityConfirmed: true},
    {guardianId: id, identityConfirmed: true, withoutReceipt: false},
  ])
    assert.throws(() => kidsOperationCommand({...base, data}));
  assert.doesNotThrow(() => kidsOperationCommand({...base, action: 'sessionState', data: {status: 'closed', releasePresent: true}}));
  assert.throws(() => kidsOperationCommand({...base, action: 'sessionState', data: {status: 'closed', releasePresent: 'sim'}}));
});

test('mensagens dizem o que fazer', () => {
  assert.match(receptionError('kids_possible_duplicate'), /Busque pelo nome/);
  assert.match(receptionError('kids_phone_required'), /DDD/);
});
