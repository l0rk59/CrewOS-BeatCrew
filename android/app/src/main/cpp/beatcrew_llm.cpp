// JNI llama.cpp — génération bornée Qwen3.5-4B Q4_K_M.
// API vérifiée dans llama.h au tag épinglé b12948 (2026-12-17).
// Un seul modèle/contexte chargé à la fois, appels sérialisés par
// l'executor du plugin Java. Garde-fous : max tokens borné côté
// Java, pénalité de répétition, température bornée, arrêt sur EOG.
#include <jni.h>
#include <android/log.h>

#include <algorithm>
#include <chrono>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include "llama.h"

namespace {
std::mutex g_mutex;
llama_model *g_model = nullptr;
llama_context *g_ctx = nullptr;
std::string g_path;
std::string g_error;
long long g_load_ms = 0;

bool ensure_loaded(const std::string &path) {
  if (g_model && g_ctx && g_path == path) {
    g_load_ms = 0;
    return true;
  }
  if (g_ctx) llama_free(g_ctx);
  if (g_model) llama_model_free(g_model);
  g_ctx = nullptr;
  g_model = nullptr;
  g_path.clear();

  const auto started = std::chrono::steady_clock::now();
  llama_backend_init();
  llama_model_params mparams = llama_model_default_params();
  mparams.n_gpu_layers = 0;  // CPU d'abord : prouvé sur le Xiaomi avant tout offload GPU
  g_model = llama_model_load_from_file(path.c_str(), mparams);
  if (!g_model) {
    g_error = "chargement du GGUF refusé par llama.cpp (fichier ou architecture)";
    return false;
  }
  llama_context_params cparams = llama_context_default_params();
  cparams.n_ctx = 4096;
  cparams.n_batch = 512;
  const unsigned hw = std::thread::hardware_concurrency();
  const int threads = static_cast<int>(std::clamp(hw == 0 ? 4u : hw, 2u, 6u));
  cparams.n_threads = threads;
  cparams.n_threads_batch = threads;
  g_ctx = llama_init_from_model(g_model, cparams);
  if (!g_ctx) {
    g_error = "contexte llama.cpp impossible (mémoire insuffisante ici ?)";
    llama_model_free(g_model);
    g_model = nullptr;
    return false;
  }
  g_path = path;
  g_load_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                  std::chrono::steady_clock::now() - started)
                  .count();
  return true;
}

std::string jstring(JNIEnv *env, jstring value) {
  if (!value) return {};
  const char *chars = env->GetStringUTFChars(value, nullptr);
  std::string out = chars ? chars : "";
  if (chars) env->ReleaseStringUTFChars(value, chars);
  return out;
}
}  // namespace

extern "C" {

JNIEXPORT jstring JNICALL
Java_app_beatcrew_studio_NativeLlmPlugin_nativeGenerate(
    JNIEnv *env, jobject /*thiz*/, jstring path, jobjectArray roles,
    jobjectArray contents, jint max_tokens, jfloat temperature) {
  std::lock_guard<std::mutex> lock(g_mutex);
  g_error.clear();
  if (!ensure_loaded(jstring(env, path))) return nullptr;

  const jsize count = roles ? env->GetArrayLength(roles) : 0;
  std::vector<std::string> role_strs;
  std::vector<std::string> content_strs;
  std::vector<llama_chat_message> chat;
  size_t total_chars = 0;
  for (jsize i = 0; i < count; i++) {
    role_strs.push_back(jstring(env, static_cast<jstring>(env->GetObjectArrayElement(roles, i))));
    content_strs.push_back(jstring(env, static_cast<jstring>(env->GetObjectArrayElement(contents, i))));
    total_chars += role_strs.back().size() + content_strs.back().size();
  }
  for (jsize i = 0; i < count; i++) {
    chat.push_back({role_strs[i].c_str(), content_strs[i].c_str()});
  }
  const char *tmpl = llama_model_chat_template(g_model, nullptr);
  std::vector<char> prompt_buf(total_chars * 2 + 1024);
  int32_t prompt_len = llama_chat_apply_template(
      tmpl, chat.data(), chat.size(), true, prompt_buf.data(),
      static_cast<int32_t>(prompt_buf.size()));
  if (prompt_len > static_cast<int32_t>(prompt_buf.size())) {
    prompt_buf.resize(prompt_len + 1);
    prompt_len = llama_chat_apply_template(
        tmpl, chat.data(), chat.size(), true, prompt_buf.data(),
        static_cast<int32_t>(prompt_buf.size()));
  }
  if (prompt_len <= 0) {
    g_error = "template de chat du GGUF illisible par llama_chat_apply_template";
    return nullptr;
  }
  std::string prompt(prompt_buf.data(), prompt_len);
  // Qwen3.5 : thinking actif par défaut dans le template (piste
  // boucle) — bloc think vide forcé, comme enable_thinking=false.
  const std::string think_open = "<think>\n";
  if (prompt.size() >= think_open.size()
      && prompt.compare(prompt.size() - think_open.size(), think_open.size(), think_open) == 0) {
    prompt += "\n</think>\n\n";
  }

  const llama_vocab *vocab = llama_model_get_vocab(g_model);
  std::vector<llama_token> tokens(prompt.size() + 16);
  int32_t n_tokens = llama_tokenize(
      vocab, prompt.c_str(), static_cast<int32_t>(prompt.size()),
      tokens.data(), static_cast<int32_t>(tokens.size()), true, true);
  if (n_tokens < 0) {
    tokens.resize(-n_tokens);
    n_tokens = llama_tokenize(
        vocab, prompt.c_str(), static_cast<int32_t>(prompt.size()),
        tokens.data(), static_cast<int32_t>(tokens.size()), true, true);
  }
  if (n_tokens <= 0 || n_tokens >= 4096 - max_tokens) {
    g_error = "prompt trop long pour le contexte natif borné (4096)";
    return nullptr;
  }
  tokens.resize(n_tokens);

  llama_memory_clear(llama_get_memory(g_ctx), true);
  llama_batch batch = llama_batch_get_one(tokens.data(), n_tokens);
  if (llama_decode(g_ctx, batch) != 0) {
    g_error = "llama_decode a refusé le prompt";
    return nullptr;
  }

  llama_sampler *sampler = llama_sampler_chain_init(llama_sampler_chain_default_params());
  llama_sampler_chain_add(
      sampler, llama_sampler_init_penalties(llama_vocab_n_tokens(vocab), 64, 1.1f, 0.0f, 0.0f));
  if (temperature <= 0.0f) {
    llama_sampler_chain_add(sampler, llama_sampler_init_greedy());
  } else {
    llama_sampler_chain_add(sampler, llama_sampler_init_top_p(0.9f, 1));
    llama_sampler_chain_add(sampler, llama_sampler_init_temp(temperature));
    llama_sampler_chain_add(sampler, llama_sampler_init_dist(LLAMA_DEFAULT_SEED));
  }

  std::string out;
  for (int i = 0; i < max_tokens; i++) {
    const llama_token token = llama_sampler_sample(sampler, g_ctx, -1);
    if (llama_vocab_is_eog(vocab, token)) break;
    char piece[256];
    const int32_t piece_len = llama_token_to_piece(
        vocab, token, piece, sizeof(piece), 0, true);
    if (piece_len > 0) out.append(piece, piece_len);
    llama_sampler_accept(sampler, token);
    llama_batch next = llama_batch_get_one(const_cast<llama_token *>(&token), 1);
    if (llama_decode(g_ctx, next) != 0) {
      g_error = "llama_decode interrompu pendant la génération";
      llama_sampler_free(sampler);
      return nullptr;
    }
  }
  llama_sampler_free(sampler);
  if (out.empty()) {
    g_error = "génération native vide";
    return nullptr;
  }
  return env->NewStringUTF(out.c_str());
}

JNIEXPORT jstring JNICALL
Java_app_beatcrew_studio_NativeLlmPlugin_nativeLastError(JNIEnv *env, jobject /*thiz*/) {
  return env->NewStringUTF(g_error.empty() ? "erreur native inconnue" : g_error.c_str());
}

JNIEXPORT jlong JNICALL
Java_app_beatcrew_studio_NativeLlmPlugin_nativeLastLoadMs(JNIEnv * /*env*/, jobject /*thiz*/) {
  return static_cast<jlong>(g_load_ms);
}

}  // extern "C"
