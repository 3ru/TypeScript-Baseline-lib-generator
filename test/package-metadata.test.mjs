// @ts-check

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
    assertTypeScriptPeerRange,
    countIncludedCompatRows,
    incrementPackageVersion,
} from "../deploy/package-lib.mjs";
import { resolveInstalledPackageRoot } from "../lib/installed-package.mjs";
import {
    cleanupTempDirectories,
    readJsonFile,
    repoClassificationPath,
    repoManifest,
    repoRoot,
    stageBaselinePackage,
} from "./helpers.mjs";

/** @type {string[]} */
const tempDirectories = [];

test.afterEach(() => {
    cleanupTempDirectories(tempDirectories);
});

test("package metadata stages deterministically with the TypeScript peer contract and snapshot facts", async () => {
    const firstStage = await stageBaselinePackage({ tempDirectories });
    const secondStage = await stageBaselinePackage({ tempDirectories });

    const packageJson = readJsonFile(path.join(firstStage.stageDirectory, "package.json"));
    assert.deepEqual(packageJson.peerDependencies, {
        typescript: ">=7 <8",
    });
    assert.deepEqual(packageJson.peerDependenciesMeta, {
        typescript: {
            optional: true,
        },
    });
    assert.equal(packageJson.exports, undefined);
    assert.ok(packageJson.files.includes("snapshot.json"));

    /** @type {{ summary: { includedCompatCount: number; }; classifiedCompatRows: Array<{ includeInTarget: boolean; resolutionKind: string; }>; }} */
    const classification = readJsonFile(repoClassificationPath);
    const includedCompatCount = countIncludedCompatRows(classification.classifiedCompatRows);
    assert.ok(includedCompatCount < classification.summary.includedCompatCount);

    const expectedSnapshot = {
        schemaVersion: 1,
        baselineDate: repoManifest.snapshot.baselineDate,
        webFeaturesPackageVersion: repoManifest.snapshot.webFeaturesPackageVersion,
        webFeaturesGitHead: repoManifest.snapshot.webFeaturesGitHead,
        typescriptVersion: repoManifest.snapshot.typescriptVersion,
        includedCompatCount,
        generatorVersion: repoManifest.snapshot.generatorVersion,
    };

    assert.deepEqual(
        readJsonFile(path.join(firstStage.stageDirectory, "snapshot.json")),
        expectedSnapshot,
    );

    const readme = fs.readFileSync(path.join(firstStage.stageDirectory, "README.md"), "utf8");
    assert.match(readme, /Supported TypeScript versions: `>=7 <8`/);
    assert.ok(readme.includes(`Baseline date: \`${expectedSnapshot.baselineDate}\``));
    assert.ok(readme.includes(`Included compat rows: \`${expectedSnapshot.includedCompatCount}\``));
    assert.doesNotMatch(readme, /{{[A-Z_]+}}/);

    assert.deepEqual(
        readPackageContents(firstStage.stageDirectory),
        readPackageContents(secondStage.stageDirectory),
    );
});

test("included compat count accepts only declaration-backed resolution kinds", () => {
    assert.equal(countIncludedCompatRows([
        { includeInTarget: true, resolutionKind: "member" },
        { includeInTarget: true, resolutionKind: "inherited-member" },
        { includeInTarget: true, resolutionKind: "behavioral" },
        { includeInTarget: true, resolutionKind: "not-modeled-upstream" },
        { includeInTarget: false, resolutionKind: "member" },
    ]), 2);
    assert.throws(
        () => countIncludedCompatRows([{ includeInTarget: true, resolutionKind: "future-kind" }]),
        /Unknown compat resolution kind: future-kind/,
    );
    assert.throws(
        () => countIncludedCompatRows([{ includeInTarget: false, resolutionKind: "future-kind" }]),
        /Unknown compat resolution kind: future-kind/,
    );
});

test("the public peer range supports stable TypeScript 7, not older or preview builds", () => {
    assert.doesNotThrow(() => assertTypeScriptPeerRange(">=7 <8", "7.0.2"));
    assert.throws(
        () => assertTypeScriptPeerRange(">=7 <8", "6.0.3"),
        /TypeScript 6\.0\.3 is outside peer range >=7 <8/,
    );
    assert.throws(
        () => assertTypeScriptPeerRange(">=7 <8", "8.0.0"),
        /TypeScript 8\.0\.0 is outside peer range >=7 <8/,
    );
    assert.throws(
        () => assertTypeScriptPeerRange("latest", "7.0.2"),
        /Unsupported TypeScript peer range: latest/,
    );
    assert.throws(
        () => assertTypeScriptPeerRange(">=7 <8", "7.0.0-beta"),
        /Unsupported TypeScript version: 7\.0\.0-beta/,
    );

    for (const range of [">=06 <8", ">=8 <8", undefined]) {
        assert.throws(
            () => assertTypeScriptPeerRange(/** @type {any} */ (range), "7.0.2"),
            /Unsupported TypeScript peer range/,
        );
    }

    assert.throws(
        () => assertTypeScriptPeerRange(">=7 <8", "07.0.2"),
        /Unsupported TypeScript version: 07\.0\.2/,
    );
});

test("package versions follow the explicitly selected release bump", () => {
    assert.equal(incrementPackageVersion("0.1.0", "patch"), "0.1.1");
    assert.equal(incrementPackageVersion("0.1.0", "minor"), "0.2.0");
    assert.equal(incrementPackageVersion("0.1.0", "major"), "1.0.0");
    assert.equal(incrementPackageVersion("1.2.3-rc.1", "patch"), "1.2.3");
    assert.equal(incrementPackageVersion("1.2.3-rc.1", "minor"), "1.3.0");
    assert.equal(incrementPackageVersion("1.2.3-rc.1", "major"), "2.0.0");
    assert.throws(
        () => incrementPackageVersion("1.2.3", /** @type {any} */ ("automatic")),
        /Unsupported release bump: automatic/u,
    );
    assert.throws(
        () => incrementPackageVersion("not-semver", "patch"),
        /Unsupported package version format/u,
    );
});

test("manifest compiler versions match the installed toolchains", () => {
    const installedTypeScript = readJsonFile(path.join(resolveInstalledPackageRoot(repoRoot, "typescript"), "package.json"));
    const installedNext = readJsonFile(path.join(resolveInstalledPackageRoot(repoRoot, "typescript-next"), "package.json"));
    assert.equal(repoManifest.snapshot.typescriptVersion, installedTypeScript.version);
    assert.equal(repoManifest.snapshot.typescriptNextVersion, installedNext.version);
    assert.match(installedNext.version, /^\d+\.\d+\.\d+-dev\./u);
});

/**
 * @param {string} packageDirectory
 */
function readPackageContents(packageDirectory) {
    /** @type {Record<string, Buffer>} */
    const contents = {};

    /**
     * @param {string} currentDirectory
     * @param {string} relativeDirectory
     */
    function visit(currentDirectory, relativeDirectory) {
        const entries = fs.readdirSync(currentDirectory, { withFileTypes: true })
            .sort((left, right) => left.name.localeCompare(right.name));

        for (const entry of entries) {
            const relativePath = relativeDirectory ? path.join(relativeDirectory, entry.name) : entry.name;
            const fullPath = path.join(currentDirectory, entry.name);

            if (entry.isDirectory()) {
                visit(fullPath, relativePath);
            }
            else {
                contents[relativePath.split(path.sep).join(path.posix.sep)] = fs.readFileSync(fullPath);
            }
        }
    }

    visit(packageDirectory, "");

    return contents;
}
