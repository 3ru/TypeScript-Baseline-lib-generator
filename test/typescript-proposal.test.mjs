// @ts-check

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { generateTypeScriptProposalLib } from "../lib/typescript-proposal.mjs";
import { typescriptLibSourceDirectory } from "../lib/typescript-upstream.mjs";
import { verifyLibSource } from "../lib/toolchain-libs.mjs";
import {
    cleanupTempDirectories,
    createTempDirectory,
    repoGeneratedLibPath,
    repoManifest,
    repoManifestPath,
    repoRoot,
    runTscOnAll,
    writeJsonFile,
    writeTextFile,
} from "./helpers.mjs";

/** @type {string[]} */
const tempDirectories = [];
const pluralRulesSelect = /^([ \t]*select\([^)]*\):\s*)LDMLPluralRule;/mu;

test.afterEach(() => {
    cleanupTempDirectories(tempDirectories);
});

test("proposal generation uses the TypeScript checkout declarations instead of npm's", async () => {
    const tempDirectory = createTempDirectory(tempDirectories);
    const typescriptDir = path.join(tempDirectory, "TypeScript");
    const targetLibDirectory = path.join(typescriptDir, typescriptLibSourceDirectory);
    const proposalRepoRoot = path.join(tempDirectory, "repo");
    const externalDirectory = path.join(tempDirectory, "external");
    const sentinelPath = path.join(externalDirectory, "libs", "sentinel.txt");
    const packageLibSource = await verifyLibSource({ repoRoot, manifest: repoManifest });

    fs.cpSync(packageLibSource.libDirectory, targetLibDirectory, { recursive: true });
    const select = findPluralRulesSelect(targetLibDirectory);
    fs.writeFileSync(path.join(targetLibDirectory, select.fileName), select.source.replace(pluralRulesSelect, '$1"other";'));
    fs.mkdirSync(path.dirname(sentinelPath), { recursive: true });
    fs.writeFileSync(sentinelPath, "keep\n");
    fs.mkdirSync(path.join(proposalRepoRoot, ".tmp"), { recursive: true });
    fs.symlinkSync(externalDirectory, path.join(proposalRepoRoot, ".tmp", "typescript-proposal"));

    const proposals = await Promise.all([
        generateTypeScriptProposalLib({ repoRoot: proposalRepoRoot, manifestPath: repoManifestPath, manifest: repoManifest, typescriptDir }),
        generateTypeScriptProposalLib({ repoRoot: proposalRepoRoot, manifestPath: repoManifestPath, manifest: repoManifest, typescriptDir }),
    ]);

    try {
        const [proposal, concurrentProposal] = proposals;
        assert.notEqual(proposal.outputPath, concurrentProposal.outputPath);
        assert.equal(fs.readFileSync(proposal.outputPath, "utf8"), fs.readFileSync(concurrentProposal.outputPath, "utf8"));
        assert.equal(fs.readFileSync(sentinelPath, "utf8"), "keep\n");

        const assertAbsent = "type Absent<T extends never> = T;";
        const selectRange = "const range: Intl.LDMLPluralRule = new Intl.PluralRules().selectRange(1, 2);";
        const rootConsumer = [
            selectRange,
            assertAbsent,
            'type NoCall = Absent<typeof Intl.PluralRules extends (...args: never[]) => unknown ? "callable" : never>;',
        ];
        checkConsumer(path.join(tempDirectory, "proposal-root"), proposal.outputPath, [
            ...rootConsumer,
            'const checkoutRule: "other" = new Intl.PluralRules().select(1);',
        ]);

        const yearRoot = path.join(path.dirname(proposal.outputPath), "year");
        checkConsumer(path.join(tempDirectory, "year-2022"), path.join(yearRoot, "2022", "index.d.ts"), [
            assertAbsent,
            'type NoSelectRange = Absent<Extract<keyof Intl.PluralRules, "selectRange">>;',
        ]);
        checkConsumer(path.join(tempDirectory, "year-2023"), path.join(yearRoot, "2023", "index.d.ts"), [
            selectRange,
            assertAbsent,
            'type NoRawJSON = Absent<Extract<keyof JSON, "rawJSON" | "isRawJSON">>;',
            "type ReviverWithSource = (key: string, value: unknown, context: { source?: string }) => unknown;",
            "type ParseWithSource = (text: string, reviver: ReviverWithSource) => unknown;",
            'type NoSourceContext = Absent<typeof JSON.parse extends ParseWithSource ? "source" : never>;',
        ]);
        checkConsumer(path.join(tempDirectory, "year-2025"), path.join(yearRoot, "2025", "index.d.ts"), [
            selectRange,
            assertAbsent,
            "const iterator = Iterator.from([1, 2]);",
            "const tag: string = iterator[Symbol.toStringTag];",
            'type Instance = Absent<Extract<keyof typeof iterator, "join" | "includes">>;',
            'type Static = Absent<Extract<keyof typeof Iterator, "concat" | "zip" | "zipKeyed">>;',
            'type Precise = Absent<Extract<keyof Math, "sumPrecise">>;',
            "Atomics.pause();",
            "type PauseParameters = Absent<Exclude<Parameters<typeof Atomics.pause>, []>>;",
            'const raw: RawJSON = JSON.rawJSON("42");',
            "const rawText: string = raw.rawJSON;",
            'type RawJSONRequiresBrand = Absent<{ readonly rawJSON: string } extends RawJSON ? "rawJSON" : never>;',
            "declare const value: unknown;",
            "if (JSON.isRawJSON(value)) { const narrowed: RawJSON = value; }",
            'JSON.parse("42", (_key, _value, context) => {',
            "    const source: string | undefined = context.source;",
            "    const withoutSource: typeof context = {};",
            "    return source;",
            "});",
        ]);
        checkConsumer(path.join(tempDirectory, "npm-root"), repoGeneratedLibPath, [
            ...rootConsumer,
            'const npmRule: ReturnType<Intl.PluralRules["select"]> = "one";',
        ]);
    }
    finally {
        for (const proposal of proposals) {
            proposal.cleanup();
        }
    }
});

test("pinned proposal generation reads commit blobs instead of hidden working-tree changes", async () => {
    const tempDirectory = createTempDirectory(tempDirectories);
    const typescriptDir = path.join(tempDirectory, "TypeScript");
    const targetLibDirectory = path.join(typescriptDir, typescriptLibSourceDirectory);
    const packageLibSource = await verifyLibSource({ repoRoot, manifest: repoManifest });

    fs.cpSync(packageLibSource.libDirectory, targetLibDirectory, { recursive: true });
    const select = findPluralRulesSelect(targetLibDirectory);
    execFileSync("git", ["init", "--quiet", "--initial-branch=main"], { cwd: typescriptDir });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: typescriptDir });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: typescriptDir });
    execFileSync("git", ["add", "."], { cwd: typescriptDir });
    execFileSync("git", ["commit", "--quiet", "-m", "fixture"], { cwd: typescriptDir });

    const expectedCommit = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: typescriptDir,
        encoding: "utf8",
    }).trim();

    const trackedRelativePath = path.join(typescriptLibSourceDirectory, select.fileName);
    const trackedPath = path.join(typescriptDir, trackedRelativePath);
    fs.writeFileSync(trackedPath, select.source.replace(pluralRulesSelect, '$1"REPLACEMENT";'));
    execFileSync("git", ["add", trackedRelativePath], { cwd: typescriptDir });
    execFileSync("git", ["commit", "--quiet", "-m", "replacement"], { cwd: typescriptDir });

    const replacementCommit = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: typescriptDir,
        encoding: "utf8",
    }).trim();

    execFileSync("git", ["switch", "--quiet", "--detach", expectedCommit], { cwd: typescriptDir });
    execFileSync("git", ["replace", expectedCommit, replacementCommit], { cwd: typescriptDir });
    fs.writeFileSync(trackedPath, select.source.replace(pluralRulesSelect, '$1"LOCAL";'));
    execFileSync("git", ["update-index", "--assume-unchanged", trackedRelativePath], { cwd: typescriptDir });
    fs.writeFileSync(
        path.join(typescriptDir, ".git", "info", "exclude"),
        "tsc/internal/bundled/libs/lib.injected.d.ts\n",
    );
    fs.writeFileSync(
        path.join(targetLibDirectory, "lib.injected.d.ts"),
        "interface Array<T> { injected(): void; }\n",
    );

    const proposal = await generateTypeScriptProposalLib({
        repoRoot,
        manifestPath: repoManifestPath,
        manifest: repoManifest,
        typescriptDir,
        expectedCommit,
    });

    try {
        const output = fs.readFileSync(proposal.outputPath, "utf8");
        assert.doesNotMatch(output, /"LOCAL"|"REPLACEMENT"|injected\(\): void/u);
        assert.match(output, pluralRulesSelect);
    }
    finally {
        proposal.cleanup();
    }
});

/**
 * @param {string} directory
 * @param {string} libPath
 * @param {string[]} lines
 */
function checkConsumer(directory, libPath, lines) {
    writeTextFile(path.join(directory, "consumer.ts"), `${lines.join("\n")}\n`);
    writeJsonFile(path.join(directory, "tsconfig.json"), {
        compilerOptions: { noLib: true, strict: true, noEmit: true, types: [] },
        files: [libPath, "consumer.ts"],
    });
    runTscOnAll(["-p", "."], { cwd: directory });
}

/** @param {string} libDirectory */
function findPluralRulesSelect(libDirectory) {
    for (const entry of fs.readdirSync(libDirectory, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith(".d.ts")) {
            const source = fs.readFileSync(path.join(libDirectory, entry.name), "utf8");
            if (pluralRulesSelect.test(source)) {
                return { fileName: entry.name, source };
            }
        }
    }

    assert.fail("Expected an Intl.PluralRules.select declaration in the TypeScript libs");
}
