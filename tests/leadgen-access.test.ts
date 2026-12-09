import { describe, expect, it } from 'vitest';
import { canAccess, canWrite } from '@/lib/access';
import { ROLES } from '@/lib/auth';

/**
 * M71-M75 added routes under /api/leadgen. The old-policy fingerprint in
 * tests/access-regression.test.ts deliberately does not include them, so their
 * decisions are pinned here, role by role, where a reader can see them.
 */

const CAMPAIGN_WORK = [
  '/api/leadgen/targets/assign',
  '/api/leadgen/targets/1',
  '/api/leadgen/targets/1/touch',
  '/api/leadgen/targets/1/promote',
  '/api/leadgen/campaigns/1/targets',
  '/api/leadgen/leads/1/qualification',
  '/api/leadgen/leads/1/move-to-board',
  '/api/leadgen/bulk/prospect/status',
  '/api/leadgen/bulk/campaign/status',
];
const DELETE = ['/api/leadgen/bulk/campaign/delete', '/api/leadgen/bulk/prospect/delete', '/api/leadgen/bulk/lead/delete', '/api/leadgen/bulk/target/delete'];

describe('M71-M75 route policy', () => {
  it('Admin may write all of it, including permanent delete', () => {
    for (const p of [...CAMPAIGN_WORK, ...DELETE]) expect(canWrite('admin', p), p).toBe(true);
  });

  it('Leadgen may do the campaign work, but never permanent delete (the head is Leadgen too)', () => {
    for (const p of CAMPAIGN_WORK) expect(canWrite('leadgen', p), p).toBe(true);
    for (const p of DELETE) {
      expect(canAccess('leadgen', p), p).toBe(true); // reachable, refused as a write
      expect(canWrite('leadgen', p), p).toBe(false);
    }
  });

  it('Management reads, and writes nothing', () => {
    for (const p of [...CAMPAIGN_WORK, ...DELETE]) expect(canWrite('management', p), p).toBe(false);
  });

  it('Sales cannot write any of it; the Sales side of a lead is the older assign/edit route only', () => {
    for (const p of [...CAMPAIGN_WORK, ...DELETE]) expect(canWrite('sales', p), p).toBe(false);
    expect(canWrite('sales', '/api/leadgen/leads/1')).toBe(true);
    expect(canWrite('sales', '/api/leadgen/leads/1/assign')).toBe(true);
  });

  it('every other role is shut out of /api/leadgen entirely', () => {
    for (const role of ROLES.filter((r) => !['admin', 'management', 'leadgen', 'sales'].includes(r))) {
      for (const p of [...CAMPAIGN_WORK, ...DELETE]) {
        expect(canAccess(role, p), `${role} ${p}`).toBe(false);
        expect(canWrite(role, p), `${role} ${p}`).toBe(false);
      }
    }
  });
});
