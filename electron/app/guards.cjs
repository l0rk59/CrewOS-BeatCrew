// Garde-fous purs de la coquille Electron (audit S5) : quelles URL la
// fenêtre peut charger, quelles URL peuvent partir vers le navigateur du
// système, quels noms de secret l'IPC accepte. Aucune dépendance à
// Electron : main.cjs les applique, les tests unitaires les vérifient.
const path = require('node:path');
const { fileURLToPath } = require('node:url');

/** Longueurs maximales acceptées : une URL d'app ou un lien n'est jamais plus long. */
const MAX_APP_URL = 4096;
const MAX_HTTPS_URL = 512;
// le signalement d'un texte généré par IA part en mailto avec le texte
// signalé (3000 caractères, encodés) : la borne laisse passer ce cas réel
const MAX_MAILTO_URL = 12000;

/**
 * Vrai si l'URL désigne un fichier de l'app elle-même (dans distDir).
 * La navigation de la fenêtre et l'émetteur de chaque IPC doivent passer
 * ce test : le preload ne doit jamais s'exécuter sur une autre page.
 */
function isAppUrl(url, distDir, platform = process.platform) {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_APP_URL) return false;
  let file;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return false;
    file = path.resolve(fileURLToPath(parsed));
  } catch {
    return false;
  }
  let root = path.resolve(distDir);
  if (platform === 'win32') {
    file = file.toLowerCase();
    root = root.toLowerCase();
  }
  return file === root || file.startsWith(root + path.sep);
}

/** Les seuls hôtes https que l'app ouvre à l'extérieur (Anthropic, Spotify OAuth/lecture). */
const EXTERNAL_HOSTS = new Set(['console.anthropic.com', 'accounts.spotify.com', 'open.spotify.com']);

/**
 * L'URL externe normalisée si elle est autorisée, sinon null. https vers
 * un hôte connu seulement, sans identifiants dans l'URL ; mailto vers une
 * adresse simple, avec subject/body seulement (signalement IA). Tout le
 * reste est refusé : en cas de XSS, ce canal ne doit pas devenir une
 * exfiltration vers un serveur arbitraire.
 */
function allowedExternalUrl(url) {
  if (typeof url !== 'string' || url.length === 0) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol === 'https:') {
    if (url.length > MAX_HTTPS_URL) return null;
    if (!EXTERNAL_HOSTS.has(parsed.hostname)) return null;
    if (parsed.username || parsed.password) return null;
    return parsed.href;
  }
  if (parsed.protocol === 'mailto:') {
    if (url.length > MAX_MAILTO_URL) return null;
    if (!/^[^\s@/?#]+@[^\s@/?#]+\.[^\s@/?#]+$/.test(parsed.pathname)) return null;
    for (const key of parsed.searchParams.keys()) {
      if (key !== 'subject' && key !== 'body') return null;
    }
    return parsed.href;
  }
  return null;
}

/**
 * Les seuls noms de secret que l'IPC accepte : clés Claude, AI Gateway et
 * fournisseurs gratuits branchés (free-provider-<id>, coffre unifié CrewOS
 * + réglages BeatCrew). Aucun nom libre : un XSS ne peut ni lire ni écrire
 * un secret arbitraire.
 */
const SECRET_NAMES = new Set([
  'anthropic-api-key',
  'ai-gateway-api-key',
  'free-provider-groq',
  'free-provider-openrouter-free',
  'free-provider-gemini',
  'free-provider-cloudflare',
  // refresh token Spotify personnel (PKCE, jamais exporté)
  'spotify-refresh-token',
]);

/** Une clé API fait une centaine de caractères ; 1024 laisse de la marge. */
const MAX_SECRET_VALUE = 1024;

function isAllowedSecretName(name) {
  return typeof name === 'string' && SECRET_NAMES.has(name);
}

function isAllowedSecretValue(value) {
  return typeof value === 'string' && value.length <= MAX_SECRET_VALUE;
}

const DEEP_LINK_ACTIONS = new Set(['open-crewos', 'open-project', 'open-studio', 'brief', 'control', 'spotify-callback', 'invite']);

/** Deep link BeatCrew strict : navigation/brief seulement, jamais d'action directe. */
function allowedDeepLink(url) {
  if (typeof url !== 'string' || url.length === 0 || url.length > 2048) return null;
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'beatcrew:' && parsed.protocol !== 'app.beatcrew.studio:') return null;
  if (parsed.username || parsed.password) return null;
  const action = parsed.hostname || parsed.pathname.replace(/^\/+/, '').split('/')[0];
  if (!DEEP_LINK_ACTIONS.has(action)) return null;
  for (const key of parsed.searchParams.keys()) {
    if (!['id', 'label', 'brief', 'code', 'state', 'error'].includes(key)) return null;
  }
  return parsed.href;
}

/**
 * URL de téléchargement de mise à jour (point 8) : https vers les hôtes
 * de release GitHub uniquement, sans identifiants. Le SHA-256 du
 * manifeste est ensuite vérifié dans main.cjs avant tout lancement :
 * même un hôte compromis ne peut pas faire installer un autre binaire.
 */
const UPDATE_HOSTS = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
function allowedUpdateUrl(url) {
  if (typeof url !== 'string' || url.length === 0 || url.length > 2048) return null;
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'https:') return null;
  if (!UPDATE_HOSTS.has(parsed.hostname)) return null;
  if (parsed.username || parsed.password) return null;
  return parsed.href;
}

module.exports = { isAppUrl, allowedExternalUrl, isAllowedSecretName, isAllowedSecretValue, allowedDeepLink, allowedUpdateUrl };
