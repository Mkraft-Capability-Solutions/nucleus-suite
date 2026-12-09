import { describe, expect, it } from 'vitest';
import catalog from '@/config/ui/navigation.catalog.json';
import { BOTTOM_BAR_SLOTS, domainForTab, filterDomains, itemForTab, selectPrimaryDomains, type MobileNavDomain } from './mobile-nav';

const domains = catalog.domains as unknown as MobileNavDomain[];
const ids = domains.map((domain) => domain.id);

describe('selectPrimaryDomains', () => {
  it('puts the role priority first and never includes Home', () => {
    expect(selectPrimaryDomains('FINANCE_MANAGER', ids, true)).toEqual(['payroll_finance', 'analytics_ai']);
    expect(selectPrimaryDomains('EMPLOYEE', ids, true)).not.toContain('dashboard');
  });

  it('uses the assistant slot for a module when there is no assistant', () => {
    expect(selectPrimaryDomains('HR_MANAGER', ids, false)).toEqual(['core_hr', 'talent', 'payroll_finance']);
    expect(selectPrimaryDomains('HR_MANAGER', ids, false).length).toBe(BOTTOM_BAR_SLOTS - 2);
  });

  it('skips domains the person cannot see and fills from catalog order', () => {
    expect(selectPrimaryDomains('FINANCE_MANAGER', ['dashboard', 'core_hr', 'documents'], true)).toEqual(['core_hr', 'documents']);
  });

  it('falls back to catalog order for unknown roles', () => {
    expect(selectPrimaryDomains(undefined, ids, true)).toEqual(ids.filter((id) => id !== 'dashboard').slice(0, 2));
  });
});

describe('domainForTab / itemForTab', () => {
  it('resolves a tab to its owning domain and item', () => {
    expect(domainForTab(domains, 'payroll')?.id).toBe('payroll_finance');
    expect(domainForTab(domains, 'dashboard')?.id).toBe('dashboard');
    expect(domainForTab(domains, 'performance', 'talent_succession')?.id).toBe('talent');
    expect(itemForTab(domains, 'leave_requests')?.id).toBe('leave_requests');
    expect(domainForTab(domains, null)).toBeNull();
  });
});

describe('filterDomains', () => {
  it('keeps a whole domain on a name match and narrows screens otherwise', () => {
    expect(filterDomains(domains, 'talent').some((domain) => domain.id === 'talent')).toBe(true);
    const payslips = filterDomains(domains, 'payslip');
    expect(payslips.map((domain) => domain.id)).toEqual(['payroll_finance']);
    expect(payslips[0].groups.flatMap((group) => group.items).map((item) => item.id)).toEqual(['payslips']);
    expect(filterDomains(domains, '  ').length).toBe(domains.length);
  });
});
