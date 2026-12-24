import formatDecimals from '../formatDecimals/formatDecimals'
import { parseUnits } from 'ethers'

import {
  convertTokenPriceToBigInt,
  getSafeAmountFromFieldValue,
  numberToDecimalString,
  truncateFiatAmountDecimals
} from './formatters'

describe('numberToDecimalString', () => {
  it('writes small numbers as decimals that parseUnits accepts', () => {
    const decimalString = numberToDecimalString(5.3e-7)

    expect(decimalString).toBe('0.00000053')
    expect(parseUnits(decimalString, 18)).toBe(530_000_000_000n)
    expect(numberToDecimalString(1e-7)).toBe('0.0000001')
  })

  it('writes large numbers as whole numbers', () => {
    expect(numberToDecimalString(1.5e21)).toBe('1500000000000000000000')
    expect(numberToDecimalString(1.2345e22)).toBe('12345000000000000000000')
  })

  it('keeps the sign of negative numbers', () => {
    expect(numberToDecimalString(-2.5e-7)).toBe('-0.00000025')
    expect(numberToDecimalString(-1e21)).toBe('-1000000000000000000000')
  })

  it('returns numbers without exponent notation and bigints unchanged', () => {
    expect(numberToDecimalString(1.123456)).toBe('1.123456')
    expect(numberToDecimalString(0)).toBe('0')
    expect(numberToDecimalString(10n ** 30n)).toBe(String(10n ** 30n))
  })
})

describe('convertTokenPriceToBigInt', () => {
  it('converts small prices in exponent notation', () => {
    expect(convertTokenPriceToBigInt(5.3e-7)).toEqual({
      tokenPriceBigInt: 53n,
      tokenPriceDecimals: 8
    })
  })

  it('converts large prices in exponent notation without turning them into tiny ones', () => {
    expect(convertTokenPriceToBigInt(1.5e21)).toEqual({
      tokenPriceBigInt: 1_500_000_000_000_000_000_000n,
      tokenPriceDecimals: 0
    })
  })
})

describe('getSafeAmountFromFieldValue', () => {
  it('removes the decimals the token does not support', () => {
    expect(getSafeAmountFromFieldValue('1.123456', 2)).toBe('1.12')
    expect(getSafeAmountFromFieldValue('.5', 2)).toBe('0.5')
  })

  it('BUG: removes all decimals for tokens with 0 decimals', () => {
    expect(parseUnits(getSafeAmountFromFieldValue('1.5', 0), 0)).toBe(1n)
    expect(parseUnits(getSafeAmountFromFieldValue('3.', 0), 0)).toBe(3n)
  })

  it('keeps all decimals when no token is selected', () => {
    expect(getSafeAmountFromFieldValue('1.123456')).toBe('1.123456')
  })
})

describe('truncateFiatAmountDecimals', () => {
  it('keeps two decimals for amounts of a dollar or more', () => {
    // The exact value produced by converting 0.33 WETH at ~$2491 to fiat
    expect(truncateFiatAmountDecimals('822.17306780556431192506')).toBe('822.17')
    expect(truncateFiatAmountDecimals('1000.000000000000000000')).toBe('1000.00')
  })

  it('keeps as many decimals as the same amount is shown with as a label', () => {
    // `formatDecimals` counts the meaningful decimals from the first non-zero
    // one, so an amount whose cents start with a zero keeps a third decimal
    expect(truncateFiatAmountDecimals('822.017306780556431192506')).toBe('822.017')
    expect(formatDecimals(Number('822.017306780556431192506'), 'price')).toBe('$822.017')
    expect(
      formatDecimals(Number(truncateFiatAmountDecimals('1000.000000000000000000')), 'price')
    ).toBe('$1,000.00')
  })

  it('keeps two meaningful decimals for sub-cent amounts', () => {
    expect(truncateFiatAmountDecimals('0.00034567')).toBe('0.00034')
    // Two decimals counted from the first non-zero one, same as `formatDecimals`
    expect(truncateFiatAmountDecimals('0.09999999')).toBe('0.099')
    expect(truncateFiatAmountDecimals('0.0000000000012345678')).toBe('0.0000000000012')
  })

  it('never rounds up, so the result never exceeds the given amount', () => {
    const amounts = ['822.17999999999', '0.00999999', '5.999', '0.0000199999']

    amounts.forEach((amount) => {
      expect(Number(truncateFiatAmountDecimals(amount))).toBeLessThanOrEqual(Number(amount))
    })
  })

  it('returns amounts that are already short enough untouched', () => {
    expect(truncateFiatAmountDecimals('12.34')).toBe('12.34')
    expect(truncateFiatAmountDecimals('12.3')).toBe('12.3')
    expect(truncateFiatAmountDecimals('12')).toBe('12')
    expect(truncateFiatAmountDecimals('0.0001')).toBe('0.0001')
    expect(truncateFiatAmountDecimals('')).toBe('')
    expect(truncateFiatAmountDecimals('0.0000000000000001')).toBe('0.0000000000000001')
  })

  it('normalizes every zero amount to a plain zero', () => {
    expect(truncateFiatAmountDecimals('0.000000000000000000')).toBe('0')
    expect(truncateFiatAmountDecimals('0.0')).toBe('0')
    expect(truncateFiatAmountDecimals('0.00')).toBe('0')
    expect(truncateFiatAmountDecimals('0')).toBe('0')
  })

  it('returns zero for amounts too small to be displayed', () => {
    // `formatDecimals` shows these as `$0.00`, so there are no meaningful
    // decimals left to keep
    expect(truncateFiatAmountDecimals('0.00000000000000000012345')).toBe('0')
    expect(formatDecimals(Number('0.00000000000000000012345'), 'price')).toBe('$0.00')
  })
})
