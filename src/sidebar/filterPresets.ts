/*---------------------------------------------------------------------------------------------
*  Copyright (c) Alessandro Fragnani. All rights reserved.
*  Licensed under the GPLv3 License. See License.md in the project root for license information.
*--------------------------------------------------------------------------------------------*/

import { FileType, Uri, workspace, WorkspaceFolder } from "vscode";

export const BOOKMARK_FILTER_PRESETS_VERSION = 1;
export const BOOKMARK_FILTER_PRESETS_PATH = ".vscode/bookmarks.filters.json";

export interface BookmarkFilterPreset {
    name: string;
    tags: string[];
    description?: string;
    workspaceFolder?: WorkspaceFolder;
}

export interface BookmarkFilterPresetLoadResult {
    presets: BookmarkFilterPreset[];
    warnings: string[];
}

function pathParts(filePath: string): string[] {
    return filePath.split(/[\\/]/).filter(part => part.length > 0);
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
    return Array.isArray(value) && value.every(item => typeof item === "string");
}

function normalizeTags(tags: readonly string[]): string[] {
    return [ ...new Set(tags.map(tag => tag.trim()).filter(tag => tag.length > 0)) ].sort();
}

function parsePreset(value: unknown, workspaceFolder: WorkspaceFolder, presetPath: string, index: number, warnings: string[]): BookmarkFilterPreset | undefined {
    if (!isObject(value)) {
        warnings.push(`${presetPath}: presets[${index}] must be an object.`);
        return undefined;
    }

    if (typeof value.name !== "string" || value.name.trim() === "") {
        warnings.push(`${presetPath}: presets[${index}].name must be a non-empty string.`);
        return undefined;
    }

    if (!isStringArray(value.tags)) {
        warnings.push(`${presetPath}: presets[${index}].tags must be an array of strings.`);
        return undefined;
    }

    const tags = normalizeTags(value.tags);
    if (tags.length === 0) {
        warnings.push(`${presetPath}: presets[${index}].tags must include at least one tag.`);
        return undefined;
    }

    return {
        name: value.name.trim(),
        tags,
        description: typeof value.description === "string" ? value.description.trim() : undefined,
        workspaceFolder
    };
}

async function loadPresetFile(workspaceFolder: WorkspaceFolder, warnings: string[]): Promise<BookmarkFilterPreset[]> {
    const uri = Uri.joinPath(workspaceFolder.uri, ...pathParts(BOOKMARK_FILTER_PRESETS_PATH));
    const relativePath = workspace.asRelativePath(uri, false);
    try {
        const stat = await workspace.fs.stat(uri);
        if (stat.type !== FileType.File) {
            warnings.push(`${relativePath}: preset path is not a file.`);
            return [];
        }

        const contents = new TextDecoder("utf-8").decode(await workspace.fs.readFile(uri));
        const parsed = JSON.parse(contents);
        if (!isObject(parsed)) {
            warnings.push(`${relativePath}: root must be an object.`);
            return [];
        }

        if (parsed.agentBookmarkFilterPresetsVersion !== BOOKMARK_FILTER_PRESETS_VERSION) {
            warnings.push(`${relativePath}: agentBookmarkFilterPresetsVersion must be ${BOOKMARK_FILTER_PRESETS_VERSION}.`);
            return [];
        }

        if (!Array.isArray(parsed.presets)) {
            warnings.push(`${relativePath}: presets must be an array.`);
            return [];
        }

        return parsed.presets
            .map((preset, index) => parsePreset(preset, workspaceFolder, relativePath, index, warnings))
            .filter((preset): preset is BookmarkFilterPreset => Boolean(preset));
    } catch (error) {
        if (error instanceof Error && error.name === "SyntaxError") {
            warnings.push(`${relativePath}: ${error.message}`);
        }
        return [];
    }
}

export async function loadSidebarFilterPresets(): Promise<BookmarkFilterPresetLoadResult> {
    const warnings: string[] = [];
    const presets: BookmarkFilterPreset[] = [];

    for (const workspaceFolder of workspace.workspaceFolders ?? []) {
        presets.push(...await loadPresetFile(workspaceFolder, warnings));
    }

    return { presets, warnings };
}
