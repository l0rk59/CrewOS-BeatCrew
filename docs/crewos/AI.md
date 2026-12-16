# Intelligence — AI Gateway CrewOS

CrewOS peut connecter des **IA gratuites** pour tout ce qui demande de
l'intelligence : agents, tagging, embeddings, transcription, vision.
**Aucune clé codée en dur, aucun appel externe sans ta configuration
explicite.** Sans configuration, les agents répondent avec des règles locales.

## Mode hybride (défaut, décision de Lorenzo)

| Données / tâche | Routage hybride |
|---|---|
| Notes MindCrew privées, idées non publiées, personnel | **Local d'abord** ; cloud seulement avec ton consentement explicite par catégorie |
| Embeddings / recherche sémantique | **Local** (la recherche privée ne sort pas) |
| Audio brut (transcription) | **Local préféré** ; cloud seulement si tu autorises l'envoi audio |
| Brainstorming générique, métadonnées minimisées, résumés non sensibles | Local, **escalade cloud gratuit** si tâche lourde, confiance faible ou local absent |
| Échec d'un maillon | Chaîne **local → cloud gratuit → règles**, sans boucle ni envoi surprise |

Autres modes : **Local uniquement**, **Cloud prioritaire** (le sensible reste
protégé), **Demander avant chaque envoi cloud**. Consentements par catégorie
(sensible / audio) et **budget quotidien d'appels cloud** réglables.
Chaque résultat affiche **fournisseur, modèle, mode (local/cloud/règles),
raison du routage et provenance**. Les réponses sont mises en cache 6 h.

Minimisation : on n'envoie que le contexte textuel nécessaire (métadonnées,
titres, extraits choisis), **jamais les fichiers audio bruts par défaut**.

## Fournisseurs gratuits (préréglages)

| Fournisseur | Type | Notes |
|---|---|---|
| **Ollama** | Local | `http://localhost:11434/v1` — modèles sur ton PC, zéro quota, zéro sortie de données |
| **LM Studio** | Local | `http://localhost:1234/v1` — serveur OpenAI-compatible intégré |
| **Endpoint personnalisé** | Local* | llama.cpp, vLLM, LocalAI… (*vérifie s'il est vraiment local) |
| **Groq** | Cloud, ta clé | Palier gratuit, très rapide ; quotas requêtes/minute et /jour |
| **OpenRouter `:free`** | Cloud, ta clé | Modèles suffixés `:free`, limites de débit ; catalogue changeant |
| **Cloudflare Workers AI** | Cloud, ta clé | Allocation gratuite quotidienne ; remplace `TON_ACCOUNT_ID` dans l'URL |
| **Google Gemini** | Cloud, ta clé, **optionnel** | ⚠ Vie privée/EEA : les conditions du palier gratuit peuvent prévoir l'usage des données pour améliorer les produits Google, disponibilité variable selon les régions dont l'EEE. Non activé par défaut, lis les conditions actuelles. |

⚠ Les quotas et catalogues gratuits **changent souvent** : vérifie les pages
officielles. CrewOS gère les erreurs 401/403 (clé), 429 (quota), timeouts et
réseau, avec repli automatique — jamais de clé dans les messages d'erreur ni
les logs.

Le client est **OpenAI-compatible réel** (`/chat/completions`, `/embeddings`,
test de connexion via `/models`), routé **par capacité** : texte/agents,
embeddings, transcription, tagging, vision — chacune avec un emplacement
local et un emplacement cloud.

## Clés API

- **Bring-your-own-key** : tu crées tes comptes gratuits et colles tes clés
  dans le module Intelligence.
- Stockage web par défaut : **sessionStorage** (effacées à la fermeture de
  l'onglet). Option explicite « mémoriser sur cet appareil » (localStorage)
  avec avertissement.
- Jamais exportées : ni bundle SyncBridge, ni CrewLink, ni dataset. Les
  validateurs d'import rejettent les champs ressemblant à des secrets.
- Cible packaging : stockage sécurisé natif — Electron `safeStorage`
  (DPAPI Windows), Capacitor/Android Keystore. Le point d'intégration unique
  est `src/core/aiStore.tsx` (+ `electron/preload.cjs`).

## Inférence ≠ apprentissage ≠ fine-tuning (honnêteté)

- **Inférence** : connecter Ollama/Groq/etc. = utiliser un modèle déjà
  entraîné. C'est ce que fait l'AI Gateway.
- **Apprentissage local CrewOS** : ce qui s'améliore avec toi, sur ton
  appareil — feedback 👍/👎, corrections de tags/BPM/tonalité, profil de
  goût, historique des décisions agents, erreurs EarLab (quiz adaptatif),
  suggestions étiquetées (confiance + provenance) validées par toi.
- **Fine-tuning** : réentraîner un modèle. On ne fine-tune **pas** les
  modèles cloud gratuits. CrewOS exporte un **dataset JSONL** (sans secrets)
  pour un futur entraînement **local** (ex. LoRA sur un petit modèle via
  Ollama/llama.cpp) quand tu le décideras.

Mémoire/RAG : les structures existent (notes liées, relations, feedback,
goût) ; la recherche sémantique par embeddings locaux est la phase suivante
(embeddings via Ollama `nomic-embed-text`, index local, jamais cloud en
hybride).

## Futur : modèles locaux Android/Windows

- **PC Windows** : Ollama (texte/embeddings), Whisper local
  (faster-whisper) pour la transcription, modèles vision locaux.
- **Android (Xiaomi 15T Pro)** : modèles on-device quantifiés (llama.cpp /
  MLC / Gemini Nano selon disponibilité), Whisper tiny/base local,
  embeddings légers. Le téléphone peut aussi interroger l'Ollama du PC en
  LAN quand la synchro arrivera — le sensible resterait dans ton réseau.
