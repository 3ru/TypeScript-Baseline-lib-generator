// @ts-check

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { baselinePackageName } from "../deploy/package-registry.mjs";
import { resolveInstalledPackageRoot } from "../lib/installed-package.mjs";
import {
    cleanupTempDirectories,
    createBaselinePackageTarball,
    createTempDirectory,
    repoRoot,
    runNpm,
    runTsc,
    runTscExpectFailure,
    runTscStrada,
    runTscStradaExpectFailure,
    writeJsonFile,
    writeTextFile,
} from "./helpers.mjs";

const hosts = [
    {
        name: "browser",
        types: "web",
        alias: "web-consumer-types",
        stockLib: "DOM",
        accepted: ['document.title = ["first", "second"].at(-1) ?? "";'],
        rejected: [{ source: "document.title.substr(1);", code: 2339, symbol: "substr" }],
    },
    {
        name: "worker",
        types: "serviceworker",
        alias: "worker-consumer-types",
        stockLib: "WebWorker",
        accepted: [
            'const suffix = self.location.hostname.split(".").at(-1) ?? "";',
            'addEventListener("fetch", event => event.respondWith(fetch(event.request)));',
        ],
        rejected: [
            { source: "suffix.substr(1);", code: 2339, symbol: "substr" },
            { source: "document.title = suffix;", code: 2584, symbol: "document" },
        ],
    },
];

const compilers = [
    { name: "TS 6", compile: runTscStrada, expectFailure: runTscStradaExpectFailure },
    { name: "TS 7", compile: runTsc, expectFailure: runTscExpectFailure },
];

test("packed Baseline gates keep browser and worker types without stock libraries", async t => {
    /** @type {string[]} */
    const tempDirectories = [];
    t.after(() => cleanupTempDirectories(tempDirectories));
    const consumer = createTempDirectory(tempDirectories);
    const tarball = process.env.BASELINE_PACKAGE_TARBALL
        ? path.resolve(process.env.BASELINE_PACKAGE_TARBALL)
        : (await createBaselinePackageTarball({ tempDirectories })).tarballPath;

    writeJsonFile(path.join(consumer, "package.json"), {
        private: true,
        dependencies: {
            [baselinePackageName]: `file:${tarball}`,
            ...Object.fromEntries(hosts.map(({ types, alias }) => [
                `@types/${types}`, `file:${resolveInstalledPackageRoot(repoRoot, alias)}`,
            ])),
        },
    });
    runNpm([
        "install", "--offline", "--install-links", "--ignore-scripts", "--no-package-lock", "--no-audit", "--no-fund",
    ], { cwd: consumer });

    const modules = path.join(consumer, "node_modules");
    const args = ["-p", "tsconfig.baseline.json", "--pretty", "false"];
    for (const { name, types, stockLib, accepted, rejected } of hosts) {
        const cwd = path.join(consumer, name);
        const source = path.join(cwd, "app.ts");
        writeJsonFile(path.join(cwd, "tsconfig.json"), {
            compilerOptions: { strict: true, noEmit: true, lib: ["ES2023", stockLib], types: [], skipLibCheck: true },
            files: ["app.ts"],
        });
        writeJsonFile(path.join(cwd, "tsconfig.baseline.json"), {
            extends: "./tsconfig.json",
            compilerOptions: { lib: null, noLib: true, skipLibCheck: false, types: [baselinePackageName, types] },
        });

        writeTextFile(source, accepted.join("\n") + "\n");
        for (const compiler of compilers) {
            const label = `${name}, ${compiler.name}`;
            const listed = compiler.compile([...args, "--listFiles"], { cwd });
            const files = listed.trim().split(/\r?\n/u).map(file => path.resolve(cwd, file));
            for (const expected of [
                source,
                path.join(modules, baselinePackageName, "baseline.d.ts"),
                path.join(modules, "@types", types, "index.d.ts"),
            ]) {
                assert.ok(files.includes(expected), `${label} did not load ${expected}\n${listed}`);
            }
            const stockLibs = files.filter(file => /^lib(?:\..+)?\.d\.ts$/u.test(path.basename(file)));
            assert.deepEqual(stockLibs, [], `${label} loaded stock TypeScript libraries`);
        }

        writeTextFile(source, [...accepted, ...rejected.map(example => example.source)].join("\n") + "\n");
        for (const compiler of compilers) {
            const { output } = compiler.expectFailure(args, { cwd });
            const diagnostics = output.trim().split(/\r?\n/u);
            const label = `${name}, ${compiler.name}\n${output}`;
            assert.equal(diagnostics.length, rejected.length, label);
            for (const [index, example] of rejected.entries()) {
                const line = accepted.length + index + 1;
                const column = example.source.indexOf(example.symbol) + 1;
                const prefix = `app.ts(${line},${column}): error TS${example.code}: `;
                assert.ok(diagnostics[index].startsWith(prefix) && diagnostics[index].includes(`'${example.symbol}'`), label);
            }
        }
    }
});
