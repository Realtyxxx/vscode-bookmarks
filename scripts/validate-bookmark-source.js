#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

function printUsage() {
    console.error("Usage: node scripts/validate-bookmark-source.js <source.json> [--root <workspace>] [--json]");
}

function parseArgs(argv) {
    const args = {
        sourcePath: undefined,
        root: process.cwd(),
        json: false
    };

    for (let index = 2; index < argv.length; index++) {
        const arg = argv[index];
        if (arg === "--json") {
            args.json = true;
            continue;
        }

        if (arg === "--root") {
            const root = argv[index + 1];
            if (!root) {
                throw new Error("--root requires a value.");
            }
            args.root = root;
            index++;
            continue;
        }

        if (!args.sourcePath) {
            args.sourcePath = arg;
            continue;
        }

        throw new Error(`Unknown argument: ${arg}`);
    }

    if (!args.sourcePath) {
        throw new Error("Missing source file path.");
    }

    return args;
}

function loadValidator() {
    const validatorPath = path.join(__dirname, "..", "out", "src", "agentSource", "validator.js");
    if (!fs.existsSync(validatorPath)) {
        throw new Error("Validator is not compiled. Run `npm run compile` first.");
    }
    return require(validatorPath);
}

function createNodeResolver(workspaceRoot) {
    const root = path.resolve(workspaceRoot);
    return {
        resolve(filePath) {
            const absolutePath = path.resolve(root, filePath);
            if (!absolutePath.startsWith(root + path.sep) && absolutePath !== root) {
                return { exists: false };
            }

            if (!fs.existsSync(absolutePath)) {
                return { exists: false };
            }

            const stat = fs.statSync(absolutePath);
            if (!stat.isFile()) {
                return { exists: false };
            }

            const contents = fs.readFileSync(absolutePath, "utf8");
            const lineCount = contents.length === 0
                ? 0
                : contents.split(/\r\n|\r|\n/).length;
            return { exists: true, lineCount };
        }
    };
}

function printText(result) {
    const status = result.ok ? "ok" : "failed";
    console.log(`Bookmark source validation ${status}.`);

    for (const groupName of ["errors", "warnings", "info"]) {
        for (const finding of result[groupName]) {
            console.log(`[${finding.severity}] ${finding.code} ${finding.path}: ${finding.message}`);
        }
    }
}

function main() {
    try {
        const args = parseArgs(process.argv);
        const sourcePath = path.resolve(args.sourcePath);
        const source = JSON.parse(fs.readFileSync(sourcePath, "utf8"));
        const { validateAgentBookmarkSource } = loadValidator();
        const result = validateAgentBookmarkSource(source, createNodeResolver(args.root));

        if (args.json) {
            console.log(JSON.stringify(result, null, 2));
        } else {
            printText(result);
        }

        process.exit(result.ok ? 0 : 1);
    } catch (error) {
        const result = {
            ok: false,
            errors: [
                {
                    severity: "error",
                    code: "CLI_ERROR",
                    path: "$",
                    message: error.message
                }
            ],
            warnings: [],
            info: [],
            summary: {
                files: 0,
                bookmarks: 0,
                tags: []
            }
        };

        console.error(JSON.stringify(result, null, 2));
        process.exit(1);
    }
}

main();
