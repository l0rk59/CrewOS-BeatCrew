// Module Hugging Face OPTIONNEL et honnête. HF n'est jamais requis, aucune
// donnée sensible n'y part par défaut, aucun contournement de quotas/ToS.
// Vérifié 2026-12-16 sur docs HF : ZeroGPU compte gratuit = 5 min GPU/jour
// (reset 24 h après premier usage) ; Inference Providers compte gratuit =
// aucun crédit mensuel inclus (achat de crédits ou PRO nécessaire).
export interface HfAsset { id: string; kind: 'model'|'dataset'|'space'; licence?: string; commercialUse?: boolean; sizeBytes?: number; gated?: boolean }
export const HF_QUOTAS = {
  zeroGpuFreeMinutesPerDay: 5, zeroGpuUnauthMinutesPerDay: 2, zeroGpuProMinutesPerDay: 40,
  inferenceProvidersFreeMonthlyCreditsUsd: 0, inferenceProvidersProMonthlyCreditsUsd: 2,
  note: 'Quotas vérifiés le 2026-12-16 sur la documentation Hugging Face ; revérifier avant usage, ils changent.',
} as const;
const PERMISSIVE = ['mit','apache-2.0','bsd-3-clause','bsd-2-clause','cc0-1.0','cc-by-4.0','openrail','creativeml-openrail-m'];
export function hfAssetDecision(a: HfAsset, opts: { monetised: boolean; storageFreeBytes: number; consentDownload: boolean }): { allowed: boolean; reasons: string[]; destination: string } {
  const reasons: string[] = [];
  if (!opts.consentDownload) reasons.push('consentement téléchargement requis');
  if (!a.licence) reasons.push('licence inconnue : vérifier la model/dataset card');
  else if (/nc|noncommercial|research/i.test(a.licence) && opts.monetised) reasons.push(`licence ${a.licence} incompatible release monétisée`);
  else if (!PERMISSIVE.includes(a.licence.toLowerCase()) && opts.monetised && a.commercialUse !== true) reasons.push(`licence ${a.licence} : usage commercial à confirmer`);
  if (a.gated) reasons.push('accès gated : accepter les conditions sur HF avec ton compte');
  if (a.sizeBytes && a.sizeBytes > opts.storageFreeBytes) reasons.push('taille supérieure au stockage libre (garde 1 To respectée)');
  return { allowed: reasons.length === 0, reasons, destination: a.kind === 'space' ? 'import résultat (Space ZeroGPU, quota 5 min/jour gratuit)' : 'stockage 1 To → CrewModel Runtime local/cluster' };
}
export function hfRouteAllowed(o: { sensitive: boolean; consentCloud: boolean; quotaMinutesLeft: number; tokenRef?: string; route: 'zerogpu-space'|'inference-providers'|'hub-download' }): { allowed: boolean; reason: string; fallback: string } {
  const fallback = 'THE Brain local / runtime local-cluster / import manuel';
  if (o.sensitive) return { allowed: false, reason: 'données sensibles : HF interdit par défaut', fallback };
  if (o.route === 'hub-download') return { allowed: true, reason: 'téléchargement Hub sous licence, vers stockage local', fallback };
  if (!o.consentCloud) return { allowed: false, reason: 'consentement cloud requis', fallback };
  if (o.tokenRef && !o.tokenRef.startsWith('keyref://')) return { allowed: false, reason: 'token brut refusé : coffre keyref:// uniquement', fallback };
  if (o.route === 'zerogpu-space' && o.quotaMinutesLeft <= 0) return { allowed: false, reason: 'quota ZeroGPU épuisé (5 min/jour compte gratuit) : attendre reset 24 h, aucun contournement', fallback };
  if (o.route === 'inference-providers') return { allowed: false, reason: 'Inference Providers : compte gratuit sans crédits mensuels inclus ; achat de crédits ou PRO requis (budget 0 € par défaut)', fallback };
  return { allowed: true, reason: 'Space ZeroGPU dans le quota gratuit, provenance/RightsLedger obligatoires', fallback };
}
export const HF_PROVENANCE_FIELDS = ['repoId','revision','licence','quotaUsed','promptInstrumental','hash','date'] as const;
