// Base64 / base64url partagés : une seule implémentation chunkée
// (String.fromCharCode par tranches de 32 Ko, jamais d'étalement d'un
// gros buffer qui déborderait la pile) pour tout l'écosystème —
// CrewLink, synchro, relais, cluster, Spotify PKCE, exports.
// Les validations propres à chaque frontière (quotas, charset,
// messages) restent chez l'appelant, qui délègue la conversion ici.

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(text: string): Uint8Array<ArrayBuffer> {
  return base64ToBytes(text.replace(/-/g, '+').replace(/_/g, '/'));
}
