import { describe, expect, it } from 'vitest';
import { sanitizeBase32, validateBase32Secret } from './security';

describe('validateBase32Secret', () => {
  it('accepts a standard TOTP secret', () => {
    const result = validateBase32Secret('JBSWY3DPEHPK3PXP');
    expect(result.valid).toBe(true);
    expect(result.cleanSecret).toBe('JBSWY3DPEHPK3PXP');
    expect(result.charCount).toBe(16);
  });

  it('sanitizes spaces, hyphens, and lowercase', () => {
    expect(sanitizeBase32('jbsw y3dp-ehpk3pxp')).toBe('JBSWY3DPEHPK3PXP');
    expect(validateBase32Secret('jbsw y3dp-ehpk3pxp').valid).toBe(true);
  });

  it('rejects illegal characters', () => {
    const result = validateBase32Secret('JBSW!@#$');
    expect(result.valid).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it('rejects empty input', () => {
    const result = validateBase32Secret('   ');
    expect(result.valid).toBe(false);
  });

  it('warns or rejects on obviously short secrets', () => {
    const result = validateBase32Secret('JBSW');
    expect(result.valid === false || !!result.warning).toBe(true);
  });
});
