import * as ort from 'onnxruntime-web';

// Absolute URLs: in the dev server ONNX Runtime resolves a root-relative path against an
// undefined base and throws "Invalid base URL".
ort.env.wasm.wasmPaths = {
  wasm: new URL('/ort/ort-wasm-simd-threaded.wasm', self.location.origin).href,
  mjs: new URL('/ort/ort-wasm-simd-threaded.mjs', self.location.origin).href,
};
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
