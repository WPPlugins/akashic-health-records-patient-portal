// wp-scripts' default config, with one addition. @cornerstonejs's Emscripten WASM codec wrappers
// contain a Node branch that reads `fs`/`path`/`url` to load the .wasm from disk. That branch is
// unreachable in a browser — the browser branch fetches the .wasm over HTTP — but webpack 5 dropped
// the automatic Node polyfills webpack 4 provided, so it fails to RESOLVE the import even though it
// can never run. `false` tells webpack to emit an empty module for it, which is the documented remedy.
//
// Do not "fix" this by installing browserify polyfills: that would bundle a shim for code that never
// executes, for no benefit.
// package.json declares "type": "module", so this root-level .js file is loaded as an ES module —
// `require`/`module.exports` throw ReferenceError here. wp-scripts' hasWebpackConfig() check and
// webpack-cli's own config auto-discovery both require the literal filename `webpack.config.js`
// (no `.cjs` alternative is recognised), so the fix is import/export syntax, not a rename. The
// values below (spread defaultConfig, add fs/path/url: false to resolve.fallback) are unchanged
// from the approved fix — only the module syntax differs. ESM import specifiers also require the
// explicit `.js` extension that CJS `require()` can omit.
import { readFileSync } from 'node:fs';
import webpack from 'webpack';
import MiniCSSExtractPlugin from 'mini-css-extract-plugin';
import defaultConfig from '@wordpress/scripts/config/webpack.config.js';

// WHICH STACK THIS BUNDLE TALKS TO.
//
// Set AKASHIC_STACK in .env.local (gitignored) to build against a different one:
//
//     AKASHIC_STACK=sandbox
//
// A real environment variable wins over the file, so CI sets it directly and needs no file at all.
// src/environments/environment.ts THROWS on an absent or unknown value - there is no default to fall
// back to, because a bundle quietly pointed at the wrong stack looks exactly like a working one.
//
// The hosted build (vite.config.ts) does the same. Two bundlers, so two places; there is no third.
try {
    process.loadEnvFile('.env.local');
} catch {
    // No .env.local is ordinary - CI sets the variable itself, and the environment module reports a
    // missing stack far more clearly than a file-not-found would.
}
const stack = process.env.AKASHIC_STACK;
// The client version the API is told on every request (src/config/clientManifest.ts).
const { version: clientVersion, apiContract } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
if (apiContract !== 1) throw new Error('The WordPress build supports application API contract v1.');

export default {
    ...defaultConfig,
    output: {
        ...defaultConfig.output,
        chunkFilename: "[name].[contenthash].js",
    },
    plugins: [
        ...(defaultConfig.plugins ?? []).map((plugin) => plugin instanceof MiniCSSExtractPlugin
            ? new MiniCSSExtractPlugin({ ...plugin.options, chunkFilename: '[id].[contenthash].css' })
            : plugin),
        new webpack.DefinePlugin({
            AKASHIC_STACK: JSON.stringify(stack),
            AKASHIC_CLIENT_VERSION: JSON.stringify(clientVersion),
            AKASHIC_STEDI_MOCK_ENROLLMENT_ENABLED: JSON.stringify(process.env.AKASHIC_STEDI_MOCK_ENROLLMENT_ENABLED === 'true'),
            AKASHIC_STEDI_TEST_FIXTURE: JSON.stringify({
                organizationId: stack === 'staging' ? process.env.AKASHIC_STEDI_TEST_ORGANIZATION_ID : undefined,
                coverageId: stack === 'staging' ? process.env.AKASHIC_STEDI_TEST_COVERAGE_ID : undefined,
                claim: stack === 'staging' ? {
                    invoiceId: process.env.AKASHIC_STEDI_TEST_INVOICE_ID,
                    visitId: process.env.AKASHIC_STEDI_TEST_VISIT_ID,
                    lineIds: process.env.AKASHIC_STEDI_TEST_CLAIM_LINE_IDS,
                    primaryConditionId: process.env.AKASHIC_STEDI_TEST_PRIMARY_CONDITION_ID,
                } : undefined,
            }),
        }),
        // The stack this bundle talks to, for PHP: publishing authority is asked of that stack only.
        {
            apply(compiler) {
                compiler.hooks.thisCompilation.tap('AkashicStack', (compilation) => {
                    compilation.hooks.processAssets.tap(
                        { name: 'AkashicStack', stage: webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
                        () => {
                            compilation.emitAsset('akashic-stack.php', new webpack.sources.RawSource(
                                `<?php return '${/^[a-z]+$/.test(stack ?? '') ? stack : ''}';\n`,
                            ));
                            compilation.emitAsset('akashic-api-contract.php', new webpack.sources.RawSource(
                                `<?php return ${apiContract};\n`,
                            ));
                        },
                    );
                });
            },
        },
    ],
    resolve: {
        ...defaultConfig.resolve,
        fallback: {
            ...defaultConfig.resolve?.fallback,
            fs: false,
            path: false,
            url: false
        }
    }
};
