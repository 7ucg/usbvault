// Ausführen: node --test src/totp.test.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { b32decode, b32encode, parseOtp, totpCode } from './totp.ts'

const enc = (s: string) => b32encode(new TextEncoder().encode(s))
const S1 = enc('12345678901234567890')
const S256 = enc('12345678901234567890123456789012')
const S512 = enc('1234567890123456789012345678901234567890123456789012345678901234')
const uri = (secret: string, alg: string, digits = 8) => `otpauth://totp/Test:me?secret=${secret}&issuer=Test&algorithm=${alg}&digits=${digits}&period=30`

test('Base32 Rundlauf', () => {
  assert.equal(b32encode(b32decode('JBSWY3DPEHPK3PXP')), 'JBSWY3DPEHPK3PXP')
  assert.equal(new TextDecoder().decode(b32decode(S1)), '12345678901234567890')
})

// Testvektoren aus RFC 6238, Anhang B (8 Stellen)
test('RFC 6238: SHA1, SHA256, SHA512', async () => {
  const cases: [number, string, string, string][] = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
  ]
  for (const [t, a, b, c] of cases) {
    assert.equal((await totpCode(uri(S1, 'SHA1'), t * 1000))!.code, a, `SHA1 t=${t}`)
    assert.equal((await totpCode(uri(S256, 'SHA256'), t * 1000))!.code, b, `SHA256 t=${t}`)
    assert.equal((await totpCode(uri(S512, 'SHA512'), t * 1000))!.code, c, `SHA512 t=${t}`)
  }
})

test('Standard: einfaches Secret = SHA1, 6 Stellen, 30 s', async () => {
  const r = (await totpCode(S1, 59_000))!
  assert.deepEqual(r, { code: '287082', period: 30 })
})

test('Parameter und Label werden gelesen', () => {
  const p = parseOtp('otpauth://totp/Amazon:alice%40bitwarden.com?secret=JBSWY3DPEHPK3PXP&issuer=Amazon&algorithm=SHA256&digits=8&period=60')!
  assert.deepEqual([p.alg, p.digits, p.period, p.issuer, p.account], ['SHA-256', 8, 60, 'Amazon', 'alice@bitwarden.com'])
  assert.equal(parseOtp('otpauth://hotp/X?secret=JBSWY3DPEHPK3PXP&counter=1'), null, 'HOTP wird nicht unterstützt')
  assert.equal(parseOtp('otpauth://totp/X?issuer=Y'), null, 'ohne secret')
  assert.equal(parseOtp('   '), null)
})

test('Steam Guard: 5 Zeichen aus dem Steam-Alphabet', async () => {
  const r = (await totpCode('steam://' + S1, 59_000))!
  assert.match(r.code, /^[2-9BCDFGHJKMNPQRTVWXY]{5}$/)
})
