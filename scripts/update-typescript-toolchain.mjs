// @ts-check

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    refreshManifestSnapshot,
    writeManifest,
} from "../lib/manifest-snapshot.mjs";
import { npmViewField } from "../lib/installed-package.mjs";
import { retrySync } from "../lib/net-retry.mjs";
import { computeLibDirectoryContentHash } from "../lib/toolchain-libs.mjs";
import { applyTypeScriptSourcePin } from "../lib/typescript-source.mjs";
import { assertTypeScriptPeerRange } from "../deploy/package-lib.mjs";
import { baselinePackage } from "../deploy/package-registry.mjs";

const scriptPath = fileURLToPath(import.meta.url);

const scriptDirectory = path.dirname(scriptPath);

const repoRoot = path.resolve(scriptDirectory, "..");

const manifestPath = path.join(repoRoot, "manifests", "baseline-js.json");

const workRoot = path.join(repoRoot, ".tmp", "toolchain-update");

const libSourcePlatformPackagePrefix = "@typescript/typescript-";

const libSourceReferencePlatforms = ["linux-x64", "darwin-arm64", "win32-x64"];

const args = parseArgs(process.argv.slice(2));

await main();

async function main() {
    const tags = npmViewField(repoRoot, "typescript", "dist-tags");
    const typescriptVersion = args.typescriptVersion ?? tags.latest;
    const nextVersion = tags.next;

    assertTypeScriptPeerRange(baselinePackage.typescriptPeerDependencyRange, typescriptVersion);
    const api = npmViewField(repoRoot, `typescript@${typescriptVersion}`, "exports");
    for (const entry of ["./ast", "./fs", "./sync"]) {
        if (!api?.[entry]) {
            throw new Error(`typescript@${typescriptVersion} does not export ${entry}, which the generator requires`);
        }
    }
    if (typeof nextVersion !== "string" || !/^\d+\.\d+\.\d+-dev\.\d+(?:\.\d+)*$/u.test(nextVersion)) {
        throw new Error(`Expected a TypeScript development build for next, got ${nextVersion}`);
    }

    execFileSync("npm", [
        "install",
        "--save-exact",
        `typescript@${typescriptVersion}`,
        `typescript-next@npm:typescript@${nextVersion}`,
    ], {
        cwd: repoRoot,
        stdio: "inherit",
        env: {
            ...process.env,
            npm_config_yes: "true",
        },
    });

    const libSource = computeCrossPlatformLibSourcePin(typescriptVersion);

    const { manifest } = await refreshManifestSnapshot({
        repoRoot,
        manifestPath,
    });

    manifest.libSource = libSource;

    const typescriptSource = applyTypeScriptSourcePin({ manifest });

    await writeManifest({
        manifestPath,
        manifest,
    });

    console.log([
        `Pinned TypeScript toolchain:`,
        `- typescript@${typescriptVersion}`,
        `- typescript-next@npm:typescript@${nextVersion}`,
        `- lib source: ${libSource.libFileCount} files, ${libSource.libContentHash} (verified across ${libSource.referencePlatforms.join(", ")})`,
        `- TypeScript source: ${typescriptSource.ref} (${typescriptSource.commit})`,
    ].join("\n"));
}

/**
 * Compute the content hash of lib/*.d.ts from every reference platform's registry
 * tarball, verify they all match exactly, then return the pin.
 * If even one differs, the output could change depending on where you generate, so
 * fail-closed.
 *
 * @param {string} typescriptVersion
 */
function computeCrossPlatformLibSourcePin(typescriptVersion) {
    fs.rmSync(workRoot, { recursive: true, force: true });
    fs.mkdirSync(workRoot, { recursive: true });

    /** @type {Array<{ platformKey: string; hash: string; fileCount: number; }>} */
    const results = [];

    for (const platformKey of libSourceReferencePlatforms) {
        const packageName = `${libSourcePlatformPackagePrefix}${platformKey}`;
        const extractDirectory = path.join(workRoot, `lib-${platformKey}`);
        fs.mkdirSync(extractDirectory, { recursive: true });

        const tarballName = retrySync(`npm pack ${packageName}@${typescriptVersion}`, () => execFileSync("npm", [
            "pack",
            `${packageName}@${typescriptVersion}`,
            "--pack-destination",
            extractDirectory,
            "--silent",
        ], {
            cwd: repoRoot,
            encoding: "utf8",
            env: {
                ...process.env,
                npm_config_yes: "true",
            },
        })).trim().split(/\r?\n/u).at(-1);

        if (!tarballName) {
            throw new Error(`npm pack did not report a tarball name for ${packageName}@${typescriptVersion}`);
        }

        execFileSync("tar", ["-xzf", path.join(extractDirectory, tarballName), "-C", extractDirectory], {
            stdio: "inherit",
        });

        const computed = computeLibDirectoryContentHash(path.join(extractDirectory, "package", "lib"));
        results.push({
            platformKey,
            hash: computed.hash,
            fileCount: computed.fileCount,
        });
        console.log(`Verified ${packageName}@${typescriptVersion}: ${computed.fileCount} lib files, ${computed.hash}`);
    }

    const [first, ...rest] = results;

    for (const other of rest) {
        if (other.hash !== first.hash || other.fileCount !== first.fileCount) {
            const details = results
                .map(result => `- ${result.platformKey}: ${result.fileCount} files, ${result.hash}`)
                .join("\n");

            throw new Error(
                `Platform lib packages for typescript@${typescriptVersion} are not content-identical:\n${details}`,
            );
        }
    }

    fs.rmSync(workRoot, { recursive: true, force: true });

    return {
        basePackage: "typescript",
        platformPackagePrefix: libSourcePlatformPackagePrefix,
        referencePlatforms: [...libSourceReferencePlatforms],
        libContentHash: first.hash,
        libFileCount: first.fileCount,
    };
}

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
    /** @type {{ typescriptVersion?: string; }} */
    const args = {};

    for (let index = 0; index < argv.length; index++) {
        const current = argv[index];

        switch (current) {
            case "--typescript-version":
                args.typescriptVersion = requireArgValue(argv[++index], current);
                break;
            case "--help":
            case "-h":
                printUsageAndExit();
                break;
            default:
                throw new Error(`Unknown argument: ${current}`);
        }
    }

    return args;
}

/**
 * @param {string | undefined} value
 * @param {string} flagName
 */
function requireArgValue(value, flagName) {
    if (!value) {
        throw new Error(`Missing value for ${flagName}`);
    }

    return value;
}

function printUsageAndExit() {
    console.log(`Usage:
  node scripts/update-typescript-toolchain.mjs [--typescript-version <version>]

Examples:
  node scripts/update-typescript-toolchain.mjs
  node scripts/update-typescript-toolchain.mjs --typescript-version 7.1.2
`);
    process.exit(0);
}
