/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Alessandro Fragnani. All rights reserved.
 *  Licensed under the GPLv3 License. See License.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import {
    workspace,
    window,
    WorkspaceFolder,
    l10n,
    Uri,
    FileType,
    RelativePattern,
} from "vscode";
import { Container } from "../core/container";
import {
    appendPath,
    createDirectoryUri,
    deleteFileUri,
    readFileUri,
    uriExists,
    writeFileUri,
} from "../utils/fs";
import { Controller } from "../core/controller";
import { File } from "../core/file";
import {
    mergeAgentBookmarkSource,
    validateAgentBookmarkSource,
    AgentBookmarkSource,
    SourceFileResolver,
    SourceFileSnapshot,
    ValidationResult,
} from "../agentSource";
import path = require("path");

const projectBookmarksInternalWrites = new Set<string>();
export const bookmarkValidationResults = new Map<string, ValidationResult>();

interface BookmarkFileLike {
    path?: unknown;
    fsPath?: unknown;
}

interface BookmarkJsonLike {
    bookmarks?: unknown;
    files?: unknown;
}

interface AgentBookmarkSourceLike {
    source?: unknown;
    files?: unknown;
}

interface ProjectBookmarkTarget {
    uri: Uri;
    relativePrefix: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeRelativePath(filePath: string): string {
    return filePath.replace(/\\/g, "/");
}

function getSubfolderFromBookmarksUri(uri: Uri): string {
    return path.dirname(path.dirname(uri.fsPath));
}

function getSubfolderFromBookmarkSourceUri(uri: Uri): string {
    return path.dirname(path.dirname(path.dirname(uri.fsPath)));
}

function getProjectBookmarksUriForSubfolder(subfolderPath: string): Uri {
    return Uri.file(path.join(subfolderPath, ".vscode", "bookmarks.json"));
}

function getRelativePrefix(workspaceUri: Uri, subfolderPath: string): string {
    return normalizeRelativePath(path.relative(workspaceUri.fsPath, subfolderPath));
}

function prefixBookmarkFilePaths(file: BookmarkFileLike, prefix: string): void {
    if (typeof file.path === "string") {
        file.path = prefix + file.path.replace(/^\$ROOTPATH\$[\\/]?/, "");
    }
    if (typeof file.fsPath === "string") {
        file.fsPath = prefix + file.fsPath.replace(/^\$ROOTPATH\$[\\/]?/, "");
    }
}

function prefixBookmarkPaths<T>(jsonObject: T, relativeSubfolder: string): T {
    if (!relativeSubfolder) {
        return jsonObject;
    }
    const prefix = relativeSubfolder.replace(/\\/g, "/") + "/";
    if (Array.isArray(jsonObject)) {
        for (const file of jsonObject) {
            if (isRecord(file)) {
                prefixBookmarkFilePaths(file, prefix);
            }
        }
    } else if (isRecord(jsonObject)) {
        const bookmarkJson = jsonObject as BookmarkJsonLike;
        if (Array.isArray(bookmarkJson.bookmarks)) {
            for (const file of bookmarkJson.bookmarks) {
                if (isRecord(file)) {
                    prefixBookmarkFilePaths(file, prefix);
                }
            }
        } else if (Array.isArray(bookmarkJson.files)) {
            for (const file of bookmarkJson.files) {
                if (isRecord(file)) {
                    prefixBookmarkFilePaths(file, prefix);
                }
            }
        }
    }
    return jsonObject;
}

function prefixAgentSourcePaths<T>(source: T, relativeSubfolder: string): T {
    if (!relativeSubfolder || !isRecord(source) || !Array.isArray(source.files)) {
        return source;
    }
    const prefix = relativeSubfolder.replace(/\\/g, "/") + "/";
    for (const file of source.files) {
        if (isRecord(file) && typeof file.path === "string") {
            file.path = prefix + file.path;
        }
    }
    return source;
}

function buildProjectBookmarkTargets(
    workspaceUri: Uri,
    bookmarkFiles: Uri[],
    sourceUris: Uri[],
): ProjectBookmarkTarget[] {
    const targetUris = new Set<string>();
    targetUris.add(Uri.joinPath(workspaceUri, ".vscode", "bookmarks.json").toString());

    for (const uri of bookmarkFiles) {
        targetUris.add(uri.toString());
    }

    for (const uri of sourceUris) {
        targetUris.add(
            getProjectBookmarksUriForSubfolder(
                getSubfolderFromBookmarkSourceUri(uri),
            ).toString(),
        );
    }

    const targets = Array.from(targetUris, (uriStr) => {
        const uri = Uri.parse(uriStr);
        return {
            uri,
            relativePrefix: getRelativePrefix(
                workspaceUri,
                getSubfolderFromBookmarksUri(uri),
            ),
        };
    });

    targets.sort((a, b) => b.relativePrefix.length - a.relativePrefix.length);
    return targets;
}

function getFallbackProjectBookmarkTarget(
    targets: ProjectBookmarkTarget[],
): ProjectBookmarkTarget {
    return (
        targets.find((target) => target.relativePrefix === "") ??
        targets[targets.length - 1]
    );
}

function groupFilesByProjectBookmarkTarget(
    targets: ProjectBookmarkTarget[],
    files: File[],
): Map<string, File[]> {
    const groupedFiles = new Map<string, File[]>();

    for (const target of targets) {
        groupedFiles.set(target.uri.toString(), []);
    }

    const fallbackTarget = getFallbackProjectBookmarkTarget(targets);

    for (const file of files) {
        const matchedTarget =
            targets.find(
                (target) =>
                    target.relativePrefix &&
                    (file.path.startsWith(target.relativePrefix + "/") ||
                        file.path === target.relativePrefix),
            ) ?? fallbackTarget;
        const targetKey = matchedTarget.uri.toString();
        groupedFiles.set(targetKey, [
            ...(groupedFiles.get(targetKey) ?? []),
            file,
        ]);
    }

    return groupedFiles;
}

function cloneFilesForProjectBookmarkTarget(
    files: File[],
    target: ProjectBookmarkTarget,
): File[] {
    return files.map((file) => {
        const cloned = JSON.parse(JSON.stringify(file)) as File;
        if (target.relativePrefix) {
            cloned.path = cloned.path.substring(target.relativePrefix.length + 1);
        }
        return cloned;
    });
}

export const __testables = {
    buildProjectBookmarkTargets,
    cloneFilesForProjectBookmarkTarget,
    groupFilesByProjectBookmarkTarget,
};

function canSaveBookmarksInProject(): boolean {
    let saveBookmarksInProject: boolean = workspace
        .getConfiguration("bookmarks")
        .get("saveBookmarksInProject", false);

    // really use saveBookmarksInProject
    // 0. has at least a folder opened
    // 1. is a valid workspace/folder
    // 2. has only one workspaceFolder
    // let hasBookmarksFile: boolean = false;
    if (saveBookmarksInProject && !workspace.workspaceFolders) {
        saveBookmarksInProject = false;
    }

    return saveBookmarksInProject;
}

export function getProjectBookmarksUri(workspaceFolder: WorkspaceFolder): Uri {
    return appendPath(
        appendPath(workspaceFolder.uri, ".vscode"),
        "bookmarks.json",
    );
}

export function getProjectBookmarkSourcesPattern(): string {
    return ".vscode/bookmarks.d/*.json";
}

export function isProjectBookmarksInternalWrite(uri: Uri): boolean {
    return projectBookmarksInternalWrites.has(uri.toString());
}

function markProjectBookmarksInternalWrite(uri: Uri): void {
    projectBookmarksInternalWrites.add(uri.toString());
}

function unmarkProjectBookmarksInternalWriteSoon(uri: Uri): void {
    setTimeout(() => {
        projectBookmarksInternalWrites.delete(uri.toString());
    }, 500);
}

export async function reloadBookmarks(controller: Controller): Promise<void> {
    if (!controller.workspaceFolder) {
        return;
    }

    bookmarkValidationResults.clear();

    const reloadedController = await loadBookmarks(controller.workspaceFolder);
    controller.files = reloadedController.files;
}

function pathParts(filePath: string): string[] {
    return filePath.split(/[\\/]/).filter((part) => part.length > 0);
}

function countLines(contents: string): number {
    if (contents.length === 0) {
        return 0;
    }
    return contents.split(/\r\n|\r|\n/).length;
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
        .map((file) =>
            typeof file === "object" && file !== null && !Array.isArray(file)
                ? (file as { path?: unknown }).path
                : undefined,
        )
        .filter((filePath): filePath is string => typeof filePath === "string");
}

async function createWorkspaceResolver(
    workspaceFolder: WorkspaceFolder,
    source: unknown,
): Promise<SourceFileResolver> {
    const snapshots = new Map<string, SourceFileSnapshot>();

    for (const filePath of collectCandidateFilePaths(source)) {
        try {
            const fileUri = Uri.joinPath(workspaceFolder.uri, ...pathParts(filePath));
            const stat = await workspace.fs.stat(fileUri);
            if (stat.type !== FileType.File) {
                snapshots.set(filePath, { exists: false });
                continue;
            }
            const bytes = await workspace.fs.readFile(fileUri);
            snapshots.set(filePath, {
                exists: true,
                lineCount: countLines(new TextDecoder("utf-8").decode(bytes)),
            });
        } catch {
            snapshots.set(filePath, { exists: false });
        }
    }

    return {
        resolve: (filePath: string) => snapshots.get(filePath) ?? { exists: false },
    };
}

async function getProjectBookmarkSourceUris(
    workspaceFolder: WorkspaceFolder,
): Promise<{ uri: Uri; relativeSubfolder: string }[]> {
    try {
        const sourceUris = await workspace.findFiles(
            new RelativePattern(workspaceFolder, "**/.vscode/bookmarks.d/*.json"),
            "**/node_modules/**",
        );
        return sourceUris.map((uri) => {
            const subfolderPath = getSubfolderFromBookmarkSourceUri(uri);
            const relativeSubfolder = path.relative(workspaceFolder.uri.fsPath, subfolderPath);
            return {
                uri,
                relativeSubfolder,
            };
        });
    } catch {
        return [];
    }
}

async function loadAgentBookmarkSources(
    controller: Controller,
    workspaceFolder: WorkspaceFolder | undefined,
): Promise<void> {
    if (!workspaceFolder) {
        return;
    }

    const sourceInfos = await getProjectBookmarkSourceUris(workspaceFolder);
    for (const { uri: sourceUri, relativeSubfolder } of sourceInfos) {
        let sourceId: string | undefined;
        try {
            let source = (await readFileUri(sourceUri)) as unknown;
            if (
                isRecord(source) &&
                typeof (source as AgentBookmarkSourceLike).source === "string"
            ) {
                sourceId = (source as AgentBookmarkSourceLike).source as string;
            }

            if (relativeSubfolder && source && typeof source === "object") {
                source = prefixAgentSourcePaths(source, relativeSubfolder);
            }

            const validation = validateAgentBookmarkSource(
                source,
                await createWorkspaceResolver(workspaceFolder, source),
            );

            if (sourceId) {
                bookmarkValidationResults.set(sourceId, validation);
            }

            if (!validation.ok) {
                window.showWarningMessage(
                    l10n.t(
                        "Skipping invalid bookmark source {0}: {1} errors.",
                        workspace.asRelativePath(sourceUri, false),
                        validation.errors.length,
                    ),
                );
                continue;
            }
            mergeAgentBookmarkSource(
                controller,
                source as AgentBookmarkSource,
                workspace.asRelativePath(sourceUri, false),
            );
        } catch (error) {
            const fakeSourceId = sourceId || path.basename(sourceUri.path, ".json");
            const validation: ValidationResult = {
                ok: false,
                errors: [
                    {
                        severity: "error",
                        code: "PARSE_ERROR",
                        path: "",
                        message: error.toString(),
                    },
                ],
                warnings: [],
                info: [],
                summary: { files: 0, bookmarks: 0, tags: [] },
            };
            bookmarkValidationResults.set(fakeSourceId, validation);

            window.showWarningMessage(
                l10n.t(
                    "Skipping bookmark source {0}: {1}",
                    workspace.asRelativePath(sourceUri, false),
                    error.toString(),
                ),
            );
        }
    }
}

export async function loadBookmarks(
    workspaceFolder: WorkspaceFolder,
): Promise<Controller> {
    const saveBookmarksInProject: boolean = canSaveBookmarksInProject();

    const newController = new Controller(workspaceFolder);

    if (saveBookmarksInProject) {
        try {
            const bookmarkFiles = await workspace.findFiles(
                new RelativePattern(workspaceFolder, "**/.vscode/bookmarks.json"),
                "**/node_modules/**",
            );

            for (const uri of bookmarkFiles) {
                try {
                    const contents = await readFileUri(uri);
                    const subfolderPath = getSubfolderFromBookmarksUri(uri);
                    const relativeSubfolder = path.relative(workspaceFolder.uri.fsPath, subfolderPath);

                    let jsonObject = contents;
                    if (relativeSubfolder && jsonObject) {
                        jsonObject = prefixBookmarkPaths(jsonObject, relativeSubfolder);
                    }
                    newController.loadFrom(jsonObject, true);
                } catch (error) {
                    window.showErrorMessage(
                        l10n.t("Error loading Bookmarks from {0}: ", workspace.asRelativePath(uri, false)) + error.toString(),
                    );
                }
            }
            await loadAgentBookmarkSources(newController, workspaceFolder);
            return newController;
        } catch (error) {
            window.showErrorMessage(
                l10n.t("Error loading Bookmarks: ") + error.toString(),
            );
            await loadAgentBookmarkSources(newController, workspaceFolder);
            return newController;
        }
    } else {
        const savedBookmarks = Container.context.workspaceState.get(
            "bookmarks",
            "",
        );
        if (savedBookmarks !== "") {
            newController.loadFrom(JSON.parse(savedBookmarks));
        }
        await loadAgentBookmarkSources(newController, workspaceFolder);
        return newController;
    }
}

export function saveBookmarks(controller: Controller): void {
    const saveBookmarksInProject: boolean = canSaveBookmarksInProject();

    if (saveBookmarksInProject) {
        void (async () => {
            try {
                const savedController = controller.zip();

                // Find all existing subdirectory bookmarks.json files in the workspace
                const bookmarkFiles = await workspace.findFiles(
                    new RelativePattern(controller.workspaceFolder, "**/.vscode/bookmarks.json"),
                    "**/node_modules/**",
                );
                const sourceInfos = await getProjectBookmarkSourceUris(
                    controller.workspaceFolder,
                );
                const targets = buildProjectBookmarkTargets(
                    controller.workspaceFolder.uri,
                    bookmarkFiles,
                    sourceInfos.map((sourceInfo) => sourceInfo.uri),
                );
                const groupedFiles = groupFilesByProjectBookmarkTarget(
                    targets,
                    savedController.files,
                );

                // Write or delete each target file
                for (const target of targets) {
                    const targetUri = target.uri;
                    const filesForTarget = groupedFiles.get(targetUri.toString()) || [];

                    if (filesForTarget.length === 0) {
                        if (await uriExists(targetUri)) {
                            markProjectBookmarksInternalWrite(targetUri);
                            try {
                                await deleteFileUri(targetUri);
                            } finally {
                                unmarkProjectBookmarksInternalWriteSoon(targetUri);
                            }
                        }
                        continue;
                    }

                    // Create a temporary Controller structure to serialize
                    const tempController = new Controller(controller.workspaceFolder);
                    tempController.files = cloneFilesForProjectBookmarkTarget(
                        filesForTarget,
                        target,
                    );

                    const parentDir = Uri.file(path.dirname(targetUri.fsPath));
                    if (!(await uriExists(parentDir))) {
                        await createDirectoryUri(parentDir);
                    }

                    markProjectBookmarksInternalWrite(targetUri);
                    try {
                        await writeFileUri(
                            targetUri,
                            JSON.stringify(tempController, null, "\t"),
                        );
                    } finally {
                        unmarkProjectBookmarksInternalWriteSoon(targetUri);
                    }
                }
            } catch (error) {
                window.showErrorMessage(
                    l10n.t("Error saving Bookmarks: ") + error.toString(),
                );
            }
        })();
    } else {
        Container.context.workspaceState.update(
            "bookmarks",
            JSON.stringify(controller.zip()),
        );
    }
}
