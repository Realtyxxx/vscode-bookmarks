import { commands, FileType, l10n, Uri, window, workspace } from "vscode";
import { validateAgentBookmarkSource, SourceFileSnapshot, SourceFileResolver, ValidationFinding, ValidationResult } from "../agentSource";
import { Container } from "../core/container";

interface SourceValidationReport {
    sourceFile: string;
    result: ValidationResult;
}

function countLines(contents: string): number {
    if (contents.length === 0) {
        return 0;
    }
    return contents.split(/\r\n|\r|\n/).length;
}

function pathParts(filePath: string): string[] {
    return filePath.split(/[\\/]/).filter(part => part.length > 0);
}

async function readJson(uri: Uri): Promise<unknown> {
    const bytes = await workspace.fs.readFile(uri);
    return JSON.parse(new TextDecoder("utf-8").decode(bytes));
}

async function getSourceFiles(workspaceFolderUri: Uri): Promise<Uri[]> {
    const sourceDirectory = Uri.joinPath(workspaceFolderUri, ".vscode", "bookmarks.d");
    try {
        const entries = await workspace.fs.readDirectory(sourceDirectory);
        return entries
            .filter(([ name, type ]) => type === FileType.File && name.endsWith(".json"))
            .map(([ name ]) => Uri.joinPath(sourceDirectory, name));
    } catch {
        return [];
    }
}

function collectCandidateFilePaths(source: unknown): string[] {
    if (typeof source !== "object" || source === null || Array.isArray(source)) {
        return [];
    }

    const files = (source as { files?: unknown }).files;
    if (!Array.isArray(files)) {
        return [];
    }

    return files
        .map(file => typeof file === "object" && file !== null && !Array.isArray(file)
            ? (file as { path?: unknown }).path
            : undefined)
        .filter((filePath): filePath is string => typeof filePath === "string");
}

async function createWorkspaceResolver(workspaceFolderUri: Uri, source: unknown): Promise<SourceFileResolver> {
    const snapshots = new Map<string, SourceFileSnapshot>();

    for (const filePath of collectCandidateFilePaths(source)) {
        try {
            const fileUri = Uri.joinPath(workspaceFolderUri, ...pathParts(filePath));
            const stat = await workspace.fs.stat(fileUri);
            if (stat.type !== FileType.File) {
                snapshots.set(filePath, { exists: false });
                continue;
            }
            const bytes = await workspace.fs.readFile(fileUri);
            snapshots.set(filePath, {
                exists: true,
                lineCount: countLines(new TextDecoder("utf-8").decode(bytes))
            });
        } catch {
            snapshots.set(filePath, { exists: false });
        }
    }

    return {
        resolve: (filePath: string) => snapshots.get(filePath) ?? { exists: false }
    };
}

function allFindings(report: SourceValidationReport): ValidationFinding[] {
    return [
        ...report.result.errors,
        ...report.result.warnings,
        ...report.result.info
    ];
}

async function showReport(reports: SourceValidationReport[]): Promise<void> {
    const content = JSON.stringify({
        ok: reports.every(report => report.result.ok),
        sources: reports
    }, null, 2);

    const doc = await workspace.openTextDocument({
        language: "json",
        content
    });
    await window.showTextDocument(doc);
}

async function validateWorkspaceSources(): Promise<void> {
    const workspaceFolders = workspace.workspaceFolders;
    if (!workspaceFolders || workspaceFolders.length === 0) {
        window.showWarningMessage(l10n.t("Open a workspace first to validate bookmark sources."));
        return;
    }

    const reports: SourceValidationReport[] = [];

    for (const workspaceFolder of workspaceFolders) {
        const sourceFiles = await getSourceFiles(workspaceFolder.uri);
        for (const sourceFile of sourceFiles) {
            try {
                const source = await readJson(sourceFile);
                const resolver = await createWorkspaceResolver(workspaceFolder.uri, source);
                reports.push({
                    sourceFile: workspace.asRelativePath(sourceFile, false),
                    result: validateAgentBookmarkSource(source, resolver)
                });
            } catch (error) {
                reports.push({
                    sourceFile: workspace.asRelativePath(sourceFile, false),
                    result: {
                        ok: false,
                        errors: [
                            {
                                severity: "error",
                                code: "SOURCE_READ_ERROR",
                                path: "$",
                                message: error.toString()
                            }
                        ],
                        warnings: [],
                        info: [],
                        summary: {
                            files: 0,
                            bookmarks: 0,
                            tags: []
                        }
                    }
                });
            }
        }
    }

    if (reports.length === 0) {
        window.showInformationMessage(l10n.t("No bookmark source files found in .vscode/bookmarks.d."));
        return;
    }

    await showReport(reports);

    const errorCount = reports.reduce((count, report) => count + report.result.errors.length, 0);
    const warningCount = reports.reduce((count, report) => count + report.result.warnings.length, 0);
    const findingCount = reports.reduce((count, report) => count + allFindings(report).length, 0);

    if (errorCount > 0) {
        window.showErrorMessage(l10n.t(
            "Bookmark source validation failed: {0} errors, {1} warnings, {2} findings.",
            errorCount,
            warningCount,
            findingCount
        ));
        return;
    }

    window.showInformationMessage(l10n.t(
        "Bookmark source validation passed: {0} sources, {1} warnings.",
        reports.length,
        warningCount
    ));
}

export function registerValidateBookmarkSource(): void {
    Container.context.subscriptions.push(commands.registerCommand("bookmarks.validateBookmarkSource", validateWorkspaceSources));
}
