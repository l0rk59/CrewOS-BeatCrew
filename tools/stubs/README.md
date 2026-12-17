# Stubs de dépendances (runtime ONNX embarqué)

`@huggingface/transformers` 4.3.2 (épinglé exact) dépend de
`onnxruntime-node` (1.30.0, ~301 Mo de binaires natifs) et de
`sharp` (~28 Mo avec `@img`), inutiles dans le navigateur, la
WebView Android et le renderer Electron : seul `onnxruntime-web`
(WASM local, voir `src/localai/worker.ts`) est embarqué.

Les `overrides` de `package.json` pointent donc ces deux paquets
vers les stubs vides de ce dossier. Le chemin
`file:../../../tools/stubs/...` est relatif au paquet dépendant
(`node_modules/@huggingface/transformers`), comme npm résout les
overrides `file:` transitifs — vérifié : `npm install` réel et
`npm ci --dry-run` verts, liens `node_modules/onnxruntime-node`
et `node_modules/sharp` vers ces stubs. Ne pas « simplifier » en
`file:tools/stubs/...` : npm le résout alors sous le paquet
dépendant et `npm ci` casse (« Missing: sharp@ from lock file »).

Ces stubs ne doivent jamais être importés par le code de l'app :
le build navigateur ne les référence pas (prouvé par le build
Vite et le budget bundle).
