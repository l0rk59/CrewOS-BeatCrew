/**
 * Garde-fous transverses du perfectionnement avant push.
 * Fonctions pures et testées : cluster même réseau, QC export honnête,
 * routage cloud consenti. Aucune prétention de mesure certifiée.
 */
export interface ClusterNode {
  id: string; name: string; kind: 'pc' | 'android';
  lastHeartbeatMs: number; batteryPct?: number; charging?: boolean;
  thermal: 'cool' | 'warm' | 'hot'; ramFreeMb: number; paired: boolean;
}
export const CREWMESH_SERVICE = '_crewmesh._tcp';
export const PAIRING_TTL_MS = 5 * 60_000;

export function pairingStillValid(issuedAtMs: number, nowMs: number): boolean {
  return nowMs >= issuedAtMs && nowMs - issuedAtMs <= PAIRING_TTL_MS;
}

export function nodeEligibility(node: ClusterNode, nowMs: number): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!node.paired) reasons.push('non appairé');
  if (nowMs - node.lastHeartbeatMs > 30_000) reasons.push('heartbeat expiré');
  if (node.thermal === 'hot') reasons.push('thermique chaud');
  if (node.kind === 'android' && !node.charging && (node.batteryPct ?? 100) < 25) reasons.push('batterie < 25 %');
  if (node.ramFreeMb < 512) reasons.push('RAM libre insuffisante');
  return { ok: reasons.length === 0, reasons };
}

/** Failover : meilleur nœud éligible (PC d'abord, puis RAM libre), hors nœud en panne. */
export function pickFailoverNode(nodes: ClusterNode[], failedId: string, nowMs: number): ClusterNode | null {
  return nodes
    .filter((n) => n.id !== failedId && nodeEligibility(n, nowMs).ok)
    .sort((a, b) => (a.kind === b.kind ? b.ramFreeMb - a.ramFreeMb : a.kind === 'pc' ? -1 : 1))[0] ?? null;
}

export interface ExportQc { peakDbfs: number; truePeakDbtpApprox: number; lufsApprox: number; dcOffset: number; clippedSamples: number }
export function exportQcVerdict(qc: ExportQc): { ok: boolean; warnings: string[]; label: string } {
  const warnings: string[] = [];
  if (qc.truePeakDbtpApprox > -1) warnings.push('True peak approximatif au-dessus de -1 dBTP : baisser le ceiling du limiteur.');
  if (qc.clippedSamples > 0) warnings.push(`${qc.clippedSamples} échantillon(s) écrêté(s).`);
  if (Math.abs(qc.dcOffset) > 0.01) warnings.push('Offset DC notable : appliquer le DC blocker.');
  if (qc.lufsApprox > -8) warnings.push('Très fort (LUFS approximatif) : risque de distorsion après normalisation des plateformes.');
  return {
    ok: warnings.length === 0, warnings,
    label: 'QC indicatif local (LUFS/true-peak approximatifs, non certifiés BS.1770/EBU R128)',
  };
}

export function cloudRouteAllowed(input: {
  sensitive: boolean; consented: boolean; quotaRemaining: number; commercialRelease: boolean; licenceAllowsCommercial: boolean;
}): { ok: boolean; reason: string } {
  if (input.sensitive) return { ok: false, reason: 'Données sensibles : routage local/cluster uniquement.' };
  if (!input.consented) return { ok: false, reason: 'Consentement cloud requis.' };
  if (input.quotaRemaining <= 0) return { ok: false, reason: 'Quota gratuit épuisé : fallback local/cluster.' };
  if (input.commercialRelease && !input.licenceAllowsCommercial) return { ok: false, reason: 'Licence incompatible avec une release monétisée.' };
  return { ok: true, reason: 'Cloud autorisé dans le quota et la licence.' };
}
