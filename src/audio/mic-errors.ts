// Erreurs micro -> messages FR honnêtes et actionnables (pur, testable).
// Le micro réel (Xiaomi/PC) n'est pas validable ici : on prépare tous les
// états d'échec connus de getUserMedia/MediaRecorder pour qu'aucun ne
// ressemble à un silence ou à un succès.

export function micErrorMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Micro refusé : autorise le micro pour l’app dans les réglages Android/Windows (ou du navigateur), puis réessaie. Importer un fichier reste possible.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'Aucun micro détecté sur cet appareil : branche un micro/casque, ou importe un fichier audio.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Micro occupé ou illisible (autre app, appel en cours ?) : ferme l’autre app puis réessaie.';
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return 'Micro incompatible avec les réglages demandés : réessaie, l’app retentera en mode simple.';
    case 'SecurityError':
      return 'Micro bloqué par le contexte (page non sécurisée) : utilise l’app Android/Windows ou une page https.';
    case 'AbortError':
      return 'Ouverture du micro interrompue : réessaie.';
    case 'NotSupportedError':
      return 'Enregistrement micro non supporté ici : importe un fichier audio à la place.';
    default:
      return `Micro indisponible : ${error instanceof Error && error.message ? error.message : 'erreur inconnue'}. Importer un fichier reste possible.`;
  }
}

/** Formats d'enregistrement par ordre de préférence (décodables par l'app). */
export const MIC_MIME_CANDIDATES = [
  'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/wav',
] as const;

export function pickMicMimeType(isSupported: (mime: string) => boolean): string | undefined {
  return MIC_MIME_CANDIDATES.find((mime) => {
    try { return isSupported(mime); } catch { return false; }
  });
}
