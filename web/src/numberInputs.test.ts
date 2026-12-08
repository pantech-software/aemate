import { describe, expect, it } from 'vitest';
import { wheelWouldChangeNumber } from './numberInputs';

describe('scrolling over number fields', () => {
  const numberField = { tagName: 'INPUT', type: 'number' };

  it('stops the wheel changing the focused number field', () => {
    expect(wheelWouldChangeNumber(numberField as any, numberField)).toBe(true);
  });

  it('leaves other fields and other scroll targets alone', () => {
    expect(wheelWouldChangeNumber({} as any, numberField)).toBe(false); // scrolling elsewhere on the page
    expect(wheelWouldChangeNumber(null, { tagName: 'INPUT', type: 'text' })).toBe(false);
    expect(wheelWouldChangeNumber(null, null)).toBe(false);
  });
});
