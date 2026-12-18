// SHA-1 incrémental pur TS (lot inst5) : intégrité des fichiers
// téléchargés depuis GitHub. L'arbre GitHub donne le SHA du blob Git
// de chaque fichier — SHA-1 de « blob <taille>\0 » + contenu.
// crypto.subtle.digest exige le fichier entier en RAM (un FLAC de
// 700 Mio ne doit jamais y passer) ; ce hachage en flux suit les
// chunks du téléchargement, reprise Range comprise (le préfixe déjà
// reçu est relu en flux depuis le .part). Vecteurs RFC 3174 testés.

const W = new Int32Array(80);

export class Sha1 {
  private h0 = 0x67452301;
  private h1 = 0xefcdab89;
  private h2 = 0x98badcfe;
  private h3 = 0x10325476;
  private h4 = 0xc3d2e1f0;
  private buf = new Uint8Array(64);
  private bufLen = 0;
  private total = 0;

  update(data: Uint8Array): void {
    this.total += data.byteLength;
    let at = 0;
    if (this.bufLen) {
      const take = Math.min(64 - this.bufLen, data.byteLength);
      this.buf.set(data.subarray(0, take), this.bufLen);
      this.bufLen += take;
      at = take;
      if (this.bufLen === 64) {
        this.block(this.buf, 0);
        this.bufLen = 0;
      }
    }
    for (; at + 64 <= data.byteLength; at += 64) this.block(data, at);
    if (at < data.byteLength) {
      this.buf.set(data.subarray(at), 0);
      this.bufLen = data.byteLength - at;
    }
  }

  private block(b: Uint8Array, off: number): void {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      W[i] = (b[j] << 24) | (b[j + 1] << 16) | (b[j + 2] << 8) | b[j + 3];
    }
    for (let i = 16; i < 80; i++) {
      const x = W[i - 3] ^ W[i - 8] ^ W[i - 14] ^ W[i - 16];
      W[i] = (x << 1) | (x >>> 31);
    }
    let { h0: a, h1: b1, h2: c, h3: d, h4: e } = this;
    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) { f = (b1 & c) | (~b1 & d); k = 0x5a827999; }
      else if (i < 40) { f = b1 ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (b1 & c) | (b1 & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b1 ^ c ^ d; k = 0xca62c1d6; }
      const tmp = (((a << 5) | (a >>> 27)) + f + e + k + W[i]) | 0;
      e = d; d = c; c = (b1 << 30) | (b1 >>> 2); b1 = a; a = tmp;
    }
    this.h0 = (this.h0 + a) | 0;
    this.h1 = (this.h1 + b1) | 0;
    this.h2 = (this.h2 + c) | 0;
    this.h3 = (this.h3 + d) | 0;
    this.h4 = (this.h4 + e) | 0;
  }

  /** Digest hexadécimal ; l'objet ne doit plus être alimenté ensuite. */
  hex(): string {
    const bitLenHi = Math.floor(this.total / 0x20000000);
    const bitLenLo = (this.total << 3) >>> 0;
    const pad = new Uint8Array(this.bufLen < 56 ? 64 - this.bufLen : 128 - this.bufLen);
    pad[0] = 0x80;
    const view = new DataView(pad.buffer);
    view.setUint32(pad.byteLength - 8, bitLenHi >>> 0);
    view.setUint32(pad.byteLength - 4, bitLenLo);
    // update() compterait le padding dans total : alimenter à la main
    const saved = this.total;
    this.update(pad);
    this.total = saved;
    return [this.h0, this.h1, this.h2, this.h3, this.h4]
      .map((h) => (h >>> 0).toString(16).padStart(8, '0')).join('');
  }
}

/** SHA-1 du blob Git d'un contenu de `size` octets, prêt à alimenter. */
export function gitBlobSha1(size: number): Sha1 {
  const sha = new Sha1();
  sha.update(new TextEncoder().encode(`blob ${size}\0`));
  return sha;
}
