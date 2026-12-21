// @ts-check

import { execFileSync } from "node:child_process";
import { compilerPackages, resolveTsc } from "../lib/installed-package.mjs";

for (const name of compilerPackages) {
    const tsc = resolveTsc(process.cwd(), name);
    execFileSync(process.execPath, [tsc, "-p", "tsconfig.typecheck.json", "--pretty", "false"], { stdio: "inherit" });
}
