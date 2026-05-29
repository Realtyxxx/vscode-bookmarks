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
): Promise<Uri[]> {
    const sourceDirectory = appendPath(
        appendPath(workspaceFolder.uri, ".vscode"),
        "bookmarks.d",
    );
    try {
        const entries = await workspace.fs.readDirectory(sourceDirectory);
        return entries
            .filter(
                ([name, type]) => type === FileType.File && name.endsWith(".json"),
            )
            .map(([name]) => appendPath(sourceDirectory, name));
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

    const sourceUris = await getProjectBookmarkSourceUris(workspaceFolder);
    for (const sourceUri of sourceUris) {
        let sourceId: string | undefined;
        try {
            const source = (await readFileUri(sourceUri)) as unknown;
            if (
                source &&
        typeof source === "object" &&
        typeof (source as any).source === "string"
            ) {
                sourceId = (source as any).source;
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
        const bookmarksFileInProject = getProjectBookmarksUri(workspaceFolder);
        if (!(await uriExists(bookmarksFileInProject))) {
            await loadAgentBookmarkSources(newController, workspaceFolder);
            return newController;
        }
        try {
            const contents = await readFileUri(bookmarksFileInProject);
            newController.loadFrom(contents, true);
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
        const bookmarksFileInProject = getProjectBookmarksUri(
            controller.workspaceFolder,
        );
        markProjectBookmarksInternalWrite(bookmarksFileInProject);

        void (async () => {
            try {
                const savedController = controller.zip();
                // avoid empty bookmarks.json file
                if (!savedController.hasAnyBookmark()) {
                    if (await uriExists(bookmarksFileInProject)) {
                        await deleteFileUri(bookmarksFileInProject);
                    }
                    return;
                }

                if (
                    !(await uriExists(
                        appendPath(controller.workspaceFolder.uri, ".vscode"),
                    ))
                ) {
                    await createDirectoryUri(
                        appendPath(controller.workspaceFolder.uri, ".vscode"),
                    );
                }
                await writeFileUri(
                    bookmarksFileInProject,
                    JSON.stringify(savedController, null, "\t"),
                );
            } finally {
                unmarkProjectBookmarksInternalWriteSoon(bookmarksFileInProject);
            }
        })();
    } else {
        Container.context.workspaceState.update(
            "bookmarks",
            JSON.stringify(controller.zip()),
        );
    }
}
