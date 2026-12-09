import { describe, expect, it } from 'vitest';
import catalog from '@/config/ui/navigation.catalog.json';
import { domainHue } from './nav-layout';

describe('domainHue', () => {
  it('gives every navigation domain a hue within the 8-token palette', () => {
    for (const domain of catalog.domains) {
      const hue = domainHue(domain.id);
      expect(hue).toBeGreaterThanOrEqual(1);
      expect(hue).toBeLessThanOrEqual(8);
    }
  });

  it('gives each top-level domain its own hue', () => {
    const hues = catalog.domains.map((domain) => domainHue(domain.id));
    expect(new Set(hues).size).toBe(hues.length);
  });

  it('falls back to the first hue for unknown or missing ids', () => {
    expect(domainHue('unknown')).toBe(1);
    expect(domainHue(undefined)).toBe(1);
  });
});
