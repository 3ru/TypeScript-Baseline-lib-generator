// @ts-check

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { resolveTsc } from "../lib/installed-package.mjs";
import { computeLibDirectoryContentHash, resolvePlatformKey, verifyLibSource } from "../lib/toolchain-libs.mjs";
import {
    cleanupTempDirectories,
    createManifest,
    createTempDirectory,
    repoManifest,
    runGenerate,
    runTscOnAll,
    writeJsonFile,
    writeTextFile,
} from "./helpers.mjs";

/** @type {string[]} */
const tempDirectories = [];

test.afterEach(() => {
    cleanupTempDirectories(tempDirectories);
});

test("a launcher that runs a different compiler cannot pass the version check", () => {
    const root = createTempDirectory(tempDirectories);
    const alias = path.join(root, "node_modules", "typescript-next");
    writeJsonFile(path.join(alias, "package.json"), {
        version: "7.2.0-dev.1",
        bin: { tsc: "./bin/tsc.js" },
    });
    writeTextFile(path.join(alias, "bin", "tsc.js"), 'console.log("Version 7.1.2");');
    assert.throws(() => resolveTsc(root, "typescript-next"), /typescript-next.*7\.2\.0-dev\.1.*7\.1\.2/u);
});

test("declarations follow stable TypeScript even when npm hoists the development build", async () => {
    const repoRoot = createTempDirectory(tempDirectories);
    const stable = path.join(repoRoot, "node_modules", "typescript");
    const platform = `@typescript/typescript-${resolvePlatformKey()}`;
    const nested = path.join(stable, "node_modules", platform);
    const hoisted = path.join(repoRoot, "node_modules", platform);
    writeJsonFile(path.join(stable, "package.json"), { optionalDependencies: { [platform]: "7.0.2" } });
    for (const [root, name] of [[nested, "Stable"], [hoisted, "Next"]]) {
        writeJsonFile(path.join(root, "package.json"), { name: platform });
        writeTextFile(path.join(root, "lib", "lib.es5.d.ts"), `interface ${name} {}`);
    }
    const libDirectory = path.join(nested, "lib");
    const { hash, fileCount } = computeLibDirectoryContentHash(libDirectory);
    const manifest = { libSource: { ...repoManifest.libSource, libContentHash: hash, libFileCount: fileCount } };
    const resolved = await verifyLibSource({ repoRoot, manifest });
    assert.equal(resolved.libDirectory, libDirectory);
});

test("stable and development compilers agree across file orders and checker counts", () => {
    const tempDirectory = createTempDirectory(tempDirectories);
    const fixture = createManifest(tempDirectory);
    runGenerate(fixture.manifestPath);

    const inputPath = path.join(tempDirectory, "consumer.ts");
    writeTextFile(inputPath, [
        "const values = Intl.supportedValuesOf(\"currency\");",
        "values.map(value => value.toUpperCase());",
        "const ids: Promise<number[]> = Array.fromAsync(new Set([1, 2]));",
        "const category: Intl.LDMLPluralRule = new Intl.PluralRules().selectRange(1, 2);",
        "type Absent<T extends never> = T;",
        'type NoSubstr = Absent<Extract<keyof string, "substr">>;',
        "",
    ].join("\n"));

    for (const flags of [[], ["--checkers", "1"]]) {
        const args = ["--noEmit", "--strict", "--noLib", ...flags];
        runTscOnAll([...args, fixture.topLevelOutputPath, inputPath]);
        runTscOnAll([...args, inputPath, fixture.topLevelOutputPath]);
    }
});
