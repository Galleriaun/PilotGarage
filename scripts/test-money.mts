// Node fixture (no test runner in this repo): node --experimental-strip-types scripts/test-money.mts
// parseTLToKurus: Türkçe binlik ayırıcı ("10.000", "10.000,50") kabul edilir;
// eski düz biçimler aynen çalışır; belirsiz biçimler hâlâ reddedilir.
import assert from 'node:assert/strict'
import { parseTLToKurus, kurusToInput } from '../src/lib/money.ts'

const ok: [string, number][] = [
  // eski düz biçimler — davranış değişmemeli
  ['850', 85000],
  ['1250,50', 125050],
  ['1250.50', 125050],
  ['1250,5', 125050],
  ['1.5', 150],
  ['10.00', 1000], // nokta + 2 hane = ondalık (binlik değil)
  ['0,01', 1],
  [' 850 ₺', 85000],
  // yeni: binlik nokta
  ['10.000', 1000000],
  ['10.000,50', 1000050],
  ['10.000,5', 1000050],
  ['1.000', 100000],
  ['1.234.567', 123456700],
  ['1.234.567,89', 123456789],
  ['999.999.999', 99999999900],
  ['10.000 ₺', 1000000],
  ['₺10.000,50', 1000050],
  ['1 000', 100000], // boşluklar eskiden beri silinir
]

const bad = [
  '',
  '10,000', // virgül + 3 hane: İngilizce binlik — belirsiz, reddedilir
  '10.000.50', // iki nokta, son grup 2 hane
  '10.00,50', // binlik grubu 3 hane değil
  '1.2345', // grup 4 hane
  '1000.000', // ilk grup 3 haneden uzun
  '.000',
  '10.',
  '10,',
  '10.000,',
  '10.000,505', // 3 ondalık
  '1.000.000.000.000', // 13 tam hane (> 10)
  '-10',
  'abc',
]

let n = 0
for (const [input, kurus] of ok) {
  assert.equal(parseTLToKurus(input), kurus, `parseTLToKurus(${JSON.stringify(input)})`)
  n++
}
for (const input of bad) {
  assert.equal(parseTLToKurus(input), null, `parseTLToKurus(${JSON.stringify(input)}) null olmalı`)
  n++
}
// gidiş-dönüş: kurusToInput çıktısı yeniden aynı kuruşa parse edilir
for (const k of [0, 1, 85000, 125050, 1000000, 123456789]) {
  assert.equal(parseTLToKurus(kurusToInput(k)), k, `round-trip ${k}`)
  n++
}
console.log(`money: ALL TESTS PASSED (${n})`)
