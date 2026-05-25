/*---------------------------------------------------------------------------------------------
*  Copyright (c) Alessandro Fragnani. All rights reserved.
*  Licensed under the GPLv3 License. See License.md in the project root for license information.
*--------------------------------------------------------------------------------------------*/

import { Bookmark } from "../core/bookmark";
import { Controller } from "../core/controller";
import { File } from "../core/file";
import { Container } from "../core/container";

const SIDEBAR_TAG_FILTER_KEY = "bookmarks.sidebar.selectedTags";

function normalizeTags(tags: readonly string[] | undefined): string[] {
    if (!tags) {
        return [];
    }
    return [ ...new Set(tags.map(tag => tag.trim()).filter(tag => tag.length > 0)) ].sort();
}

function tagNamespace(tag: string): string {
    const index = tag.indexOf(":");
    return index > 0 ? tag.slice(0, index) : tag;
}

function bookmarkTags(bookmark: Bookmark): string[] {
    return normalizeTags(bookmark.effectiveTags ?? bookmark.tags);
}

export function getSidebarTagFilter(): string[] {
    return normalizeTags(Container.context.globalState.get<string[]>(SIDEBAR_TAG_FILTER_KEY, []));
}

export async function setSidebarTagFilter(tags: readonly string[]): Promise<void> {
    await Container.context.globalState.update(SIDEBAR_TAG_FILTER_KEY, normalizeTags(tags));
}

export function matchesSidebarTagFilter(bookmark: Bookmark, selectedTags: readonly string[]): boolean {
    const selected = normalizeTags(selectedTags);
    if (selected.length === 0) {
        return true;
    }

    const available = new Set(bookmarkTags(bookmark));
    const selectedByNamespace = new Map<string, string[]>();
    for (const tag of selected) {
        const namespace = tagNamespace(tag);
        selectedByNamespace.set(namespace, [ ...(selectedByNamespace.get(namespace) ?? []), tag ]);
    }

    for (const tagsInNamespace of selectedByNamespace.values()) {
        if (!tagsInNamespace.some(tag => available.has(tag))) {
            return false;
        }
    }

    return true;
}

export function filteredBookmarks(file: File, selectedTags: readonly string[]): Bookmark[] {
    return file.bookmarks.filter(bookmark => matchesSidebarTagFilter(bookmark, selectedTags));
}

export function withFilteredBookmarks(file: File, selectedTags: readonly string[]): File {
    return {
        ...file,
        bookmarks: filteredBookmarks(file, selectedTags)
    };
}

export function collectSidebarFilterTags(controllers: readonly Controller[]): string[] {
    const tags = new Set<string>();
    for (const controller of controllers) {
        for (const file of controller.files) {
            for (const bookmark of file.bookmarks) {
                for (const tag of bookmarkTags(bookmark)) {
                    tags.add(tag);
                }
            }
        }
    }
    return [ ...tags ].sort((left, right) => {
        const leftNamespace = tagNamespace(left);
        const rightNamespace = tagNamespace(right);
        if (leftNamespace === rightNamespace) {
            return left.localeCompare(right);
        }
        return leftNamespace.localeCompare(rightNamespace);
    });
}

export function countFilteredBookmarks(controllers: readonly Controller[], selectedTags: readonly string[]): number {
    let total = 0;
    for (const controller of controllers) {
        for (const file of controller.files) {
            total += filteredBookmarks(file, selectedTags).length;
        }
    }
    return total;
}

export function countFilteredFiles(controllers: readonly Controller[], selectedTags: readonly string[]): number {
    let total = 0;
    for (const controller of controllers) {
        for (const file of controller.files) {
            if (filteredBookmarks(file, selectedTags).length > 0) {
                total++;
            }
        }
    }
    return total;
}
