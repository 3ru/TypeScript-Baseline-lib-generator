// @ts-check

import { ScriptTarget } from "typescript/ast";
import { createFileSystem } from "typescript/fs";
import { API, flattenDiagnosticMessage, sortAndDeduplicateDiagnostics } from "typescript/sync";
import { compareStringsCaseSensitive } from "./shared.mjs";

/** @param {import("typescript/sync").Program} program */
export function collectCompilerDiagnostics(program) {
    return sortAndDeduplicateDiagnostics([
        ...program.getConfigFileParsingDiagnostics(),
        ...program.getProgramDiagnostics(),
        ...program.getSyntacticDiagnostics(),
        ...program.getGlobalDiagnostics(),
        ...program.getSemanticDiagnostics(),
    ]);
}

/** @param {string} libText */
export function checkStandaloneLib(libText) {
    const libFileName = "/lib.baseline.d.ts";
    const testFileName = "/baseline-support-check.ts";
    const api = new API();

    try {
        const snapshot = api.createSnapshot({
            fileSystem: createFileSystem([[libFileName, libText], [testFileName, ""]]),
            createPrograms: [{
                rootFiles: [libFileName, testFileName],
                compilerOptions: { noLib: true, target: ScriptTarget.ESNext, types: [], strict: true, noEmit: true },
            }],
        });

        /** @type {Set<string>} */
        const missingGlobalTypes = new Set();
        const otherDiagnostics = [];

        for (const diagnostic of collectCompilerDiagnostics(snapshot.operation.createdPrograms[0])) {
            const { code, fileName, startPosition } = diagnostic;
            const message = flattenDiagnosticMessage(diagnostic, "\n");
            const globalTypeName = code === 2318 ? message.match(/Cannot find global type '([^']+)'/)?.[1] : undefined;

            if (globalTypeName) {
                missingGlobalTypes.add(globalTypeName);
                continue;
            }

            const location = fileName && startPosition
                ? ` at ${fileName}:${startPosition.line + 1}:${startPosition.character + 1}`
                : "";
            otherDiagnostics.push(`TS${code}${location}: ${message}`);
        }

        return { missingGlobalTypes: [...missingGlobalTypes].sort(compareStringsCaseSensitive), otherDiagnostics };
    }
    finally {
        api.close();
    }
}
