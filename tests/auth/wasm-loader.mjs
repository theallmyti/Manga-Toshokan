// Lets node load the password library: a .wasm import gives a compiled module, as the Convex bundler does.
import { registerHooks } from 'node:module';

registerHooks({
  /** Turns a .wasm file into a module whose default export is the compiled WebAssembly. */
  load(url, context, nextLoad) {
    if (!url.endsWith('.wasm')) return nextLoad(url, context);
    return { format: 'module', shortCircuit: true, source: `import { readFileSync } from 'node:fs';
export default new WebAssembly.Module(readFileSync(new URL(${JSON.stringify(url)})));` };
  },
});
