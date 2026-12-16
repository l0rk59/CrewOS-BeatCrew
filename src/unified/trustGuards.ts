/**
 * Garde-fous confiance : métadonnées importées = données, jamais instructions ;
 * consentement voix explicite ; provenance minimale avant export.
 */
const INJECTION = /(ignore (all )?(previous|prior) instructions|ignore[rz]? (toutes )?(les )?instructions|oublie[rz]? (tes|les) instructions|system prompt|prompt système|you are now|tu es maintenant|exfiltrate|exfiltre|send (the )?api key|envoie[rz]? (la |ta )?clé|affiche[rz]? (la |ta )?clé|rm -rf|curl\s+https?:)/i;
export function sanitizeImportedText(text: string, max = 500): { text: string; flagged: boolean } {
  const flagged = INJECTION.test(text);
  // Contrôles + zero-width/bidi (spoofing visuel de métadonnées importées).
  // eslint-disable-next-line no-control-regex -- nettoyage volontaire des caractères de contrôle importés
  const clean = text.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').slice(0, max).trim();
  return { text: flagged ? '[métadonnée suspecte masquée]' : clean, flagged };
}
export function voiceConsentOk(input: { kind: 'own' | 'licensed' | 'synthetic-original' | 'cloned' | 'protected-extract'; consentDocumented: boolean; commercial: boolean }): { ok: boolean; reason: string } {
  if (input.kind === 'protected-extract') return { ok: false, reason: 'Extrait protégé : pas de monétisation sans licence.' };
  if (input.kind === 'cloned' && !input.consentDocumented) return { ok: false, reason: 'Clonage sans consentement documenté refusé.' };
  if (input.commercial && input.kind === 'licensed' && !input.consentDocumented) return { ok: false, reason: 'Licence commerciale à documenter.' };
  return { ok: true, reason: 'Provenance voix acceptable, à consigner dans RightsLedger.' };
}
export function provenanceComplete(p: { source?: string; licence?: string; aiDisclosed?: boolean; hash?: string }): string[] {
  const missing: string[] = [];
  if (!p.source) missing.push('source');
  if (!p.licence) missing.push('licence');
  if (p.aiDisclosed === undefined) missing.push('divulgation IA');
  if (!p.hash) missing.push('hash');
  return missing;
}
