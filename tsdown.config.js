import { defineConfig } from 'tsdown';

const common = {
  outDir: './dist',
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  dts: false,
  minify: false,
  clean: false,
  fixedExtension: false,
  outExtensions: () => ({ js: '.js' }),
  deps: {
    alwaysBundle: [/.*/],
    onlyBundle: false,
  },
  outputOptions: {
    codeSplitting: false,
  },
};

export default defineConfig([
  { ...common, entry: { index: './src/index.ts' } },
  { ...common, entry: { main: './src/main.ts' } },
  { ...common, entry: { cli: './src/cli.ts' } },
]);
