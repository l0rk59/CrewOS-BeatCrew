# Pont natif llama.cpp (palier Qwen3.5-4B Q4_K_M GGUF).
# Compilé UNIQUEMENT avec -PbeatcrewNativeLlm=true (voir
# android/app/build.gradle) : le build CI actuel, sans NDK déclaré
# dans unified.yml, reste inchangé. llama.cpp épinglé au tag b12948
# (support Qwen3.5, API llama.h vérifiée à ce tag le 2026-12-17),
# récupéré par FetchContent au build — aucun binaire dans le dépôt.
cmake_minimum_required(VERSION 3.22)
project(beatcrew_llm CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

include(FetchContent)
set(LLAMA_CURL OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(LLAMA_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
FetchContent_Declare(llama_cpp
  GIT_REPOSITORY https://github.com/ggml-org/llama.cpp.git
  GIT_TAG b12948
  GIT_SHALLOW TRUE)
FetchContent_MakeAvailable(llama_cpp)

add_library(beatcrew_llm SHARED beatcrew_llm.cpp)
target_link_libraries(beatcrew_llm PRIVATE llama android log)
