import { describe, expect, it } from 'vitest';
import { CREWMESH_SERVICE, cloudRouteAllowed, exportQcVerdict, nodeEligibility, pairingStillValid, pickFailoverNode, type ClusterNode } from './perfection';

const node = (p: Partial<ClusterNode>): ClusterNode => ({
  id: 'n1', name: 'Xiaomi', kind: 'android', lastHeartbeatMs: 1000,
  batteryPct: 80, charging: true, thermal: 'cool', ramFreeMb: 4096, paired: true, ...p,
});

describe('perfectionnement avant push', () => {
  it('découverte même réseau par service mDNS et appairage expirant', () => {
    expect(CREWMESH_SERVICE).toBe('_crewmesh._tcp');
    expect(pairingStillValid(0, 299_000)).toBe(true);
    expect(pairingStillValid(0, 301_000)).toBe(false);
  });
  it('exclut batterie faible, thermique chaud, heartbeat expiré et non appairé', () => {
    expect(nodeEligibility(node({ batteryPct: 10, charging: false }), 2000).ok).toBe(false);
    expect(nodeEligibility(node({ thermal: 'hot' }), 2000).reasons).toContain('thermique chaud');
    expect(nodeEligibility(node({}), 99_000).ok).toBe(false);
    expect(nodeEligibility(node({ paired: false }), 2000).ok).toBe(false);
    expect(nodeEligibility(node({}), 2000).ok).toBe(true);
  });
  it('failover choisit un nœud éligible, PC prioritaire', () => {
    const pc = node({ id: 'pc', kind: 'pc', name: 'PC' });
    const phone = node({ id: 'ph', ramFreeMb: 8192 });
    expect(pickFailoverNode([phone, pc], 'ph', 2000)?.id).toBe('pc');
    expect(pickFailoverNode([phone], 'ph', 2000)).toBeNull();
  });
  it('QC export honnête : avertit sans prétendre certifier', () => {
    const bad = exportQcVerdict({ peakDbfs: 0, truePeakDbtpApprox: -0.2, lufsApprox: -6, dcOffset: 0.05, clippedSamples: 3 });
    expect(bad.ok).toBe(false);
    expect(bad.label).toContain('non certifiés');
    expect(exportQcVerdict({ peakDbfs: -1.2, truePeakDbtpApprox: -1.1, lufsApprox: -14, dcOffset: 0, clippedSamples: 0 }).ok).toBe(true);
  });
  it('cloud seulement consenti, non sensible, quota et licence OK', () => {
    const base = { sensitive: false, consented: true, quotaRemaining: 3, commercialRelease: true, licenceAllowsCommercial: true };
    expect(cloudRouteAllowed(base).ok).toBe(true);
    expect(cloudRouteAllowed({ ...base, sensitive: true }).ok).toBe(false);
    expect(cloudRouteAllowed({ ...base, quotaRemaining: 0 }).ok).toBe(false);
    expect(cloudRouteAllowed({ ...base, licenceAllowsCommercial: false }).ok).toBe(false);
  });
});
