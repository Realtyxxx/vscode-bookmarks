import { Bookmark } from "../core/bookmark";
import { Controller } from "../core/controller";
import { createFile, File } from "../core/file";
import { AgentBookmarkSource } from "./types";

function normalizeTags(tags: string[] | undefined): string[] {
    if (!tags) {
        return [];
    }
    return [ ...new Set(tags.map(tag => tag.trim()).filter(tag => tag.length > 0)) ];
}

function findOrCreateFile(controller: Controller, filePath: string): File {
    let file = controller.files.find(item => item.path === filePath);
    if (!file) {
        file = createFile(filePath);
        controller.files.push(file);
    }
    return file;
}

export function mergeAgentBookmarkSource(controller: Controller, source: AgentBookmarkSource, sourceFilePath?: string): void {
    const defaultTags = normalizeTags(source.defaultTags);

    for (const sourceFile of source.files) {
        const file = findOrCreateFile(controller, sourceFile.path);

        for (const sourceBookmark of sourceFile.bookmarks) {
            const tags = normalizeTags(sourceBookmark.tags);
            const bookmark: Bookmark = {
                line: sourceBookmark.line,
                column: sourceBookmark.column ?? 0,
                label: sourceBookmark.label ?? "",
                sourceId: source.source,
                sourceFile: sourceFilePath,
                tags,
                effectiveTags: normalizeTags([ ...defaultTags, ...tags ])
            };
            file.bookmarks.push(bookmark);
        }
    }
}

export function isImportedBookmark(bookmark: Bookmark): boolean {
    return typeof bookmark.sourceId === "string" && bookmark.sourceId.length > 0;
}
