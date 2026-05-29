/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Alessandro Fragnani. All rights reserved.
 *  Licensed under the GPLv3 License. See License.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Bookmark } from "../core/bookmark";
import { Controller } from "../core/controller";
import { File } from "../core/file";
import { Container } from "../core/container";

const SIDEBAR_TAG_FILTER_KEY = "bookmarks.sidebar.selectedTags";
const SIDEBAR_TAG_FILTER_EXPRESSION_KEY = "bookmarks.sidebar.tagExpression";
const SIDEBAR_HIDDEN_SOURCES_KEY = "bookmarks.sidebar.hiddenSources";

type TagExpressionNode =
  | { type: "tag"; tag: string }
  | { type: "and"; left: TagExpressionNode; right: TagExpressionNode }
  | { type: "or"; left: TagExpressionNode; right: TagExpressionNode }
  | { type: "not"; node: TagExpressionNode };

type TagExpressionTokenType =
  | "tag"
  | "and"
  | "or"
  | "not"
  | "leftParen"
  | "rightParen";

interface TagExpressionToken {
  type: TagExpressionTokenType;
  value: string;
}

export interface TagFilterQuery {
  selectedTags?: readonly string[];
  expression?: string;
  hiddenSources?: readonly string[];
  disabledSources?: readonly string[];
  disabledSourceTags?: readonly string[];
}

function normalizeTags(tags: readonly string[] | undefined): string[] {
    if (!tags) {
        return [];
    }
    return [
        ...new Set(tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0)),
    ].sort();
}

function tagNamespace(tag: string): string {
    const index = tag.indexOf(":");
    return index > 0 ? tag.slice(0, index) : tag;
}

function bookmarkTags(bookmark: Bookmark): string[] {
    const tags = normalizeTags(bookmark.effectiveTags ?? bookmark.tags);
    const hasOwner = tags.some((tag) => tag.startsWith("owner:"));
    if (!hasOwner) {
        if (bookmark.sourceId && bookmark.sourceId !== "manual") {
            tags.push("owner:agent");
        } else {
            tags.push("owner:human");
        }
    }
    return tags.sort();
}

export function getSidebarTagFilter(): string[] {
    return normalizeTags(
        Container.context.workspaceState.get<string[]>(SIDEBAR_TAG_FILTER_KEY, []),
    );
}

export async function setSidebarTagFilter(
    tags: readonly string[],
): Promise<void> {
    await Promise.all([
        Container.context.workspaceState.update(
            SIDEBAR_TAG_FILTER_KEY,
            normalizeTags(tags),
        ),
        Container.context.workspaceState.update(
            SIDEBAR_TAG_FILTER_EXPRESSION_KEY,
            undefined,
        ),
        Container.context.workspaceState.update(
            "bookmarks.sidebar.disabledSources",
            [],
        ),
        Container.context.workspaceState.update(
            "bookmarks.sidebar.disabledSourceTags",
            [],
        )
    ]);
}

export function getSidebarTagFilterExpression(): string {
    return Container.context.workspaceState
        .get<string>(SIDEBAR_TAG_FILTER_EXPRESSION_KEY, "")
        .trim();
}

export async function setSidebarTagFilterExpression(
    expression: string,
): Promise<void> {
    await Promise.all([
        Container.context.workspaceState.update(
            SIDEBAR_TAG_FILTER_EXPRESSION_KEY,
            expression.trim(),
        ),
        Container.context.workspaceState.update(SIDEBAR_TAG_FILTER_KEY, []),
        Container.context.workspaceState.update(
            "bookmarks.sidebar.disabledSources",
            [],
        ),
        Container.context.workspaceState.update(
            "bookmarks.sidebar.disabledSourceTags",
            [],
        )
    ]);
}

export function getSidebarDisabledSources(): string[] {
    return [
        ...Container.context.workspaceState.get<string[]>(
            "bookmarks.sidebar.disabledSources",
            [],
        ),
    ];
}

export function getSidebarDisabledSourceTags(): string[] {
    return [
        ...Container.context.workspaceState.get<string[]>(
            "bookmarks.sidebar.disabledSourceTags",
            [],
        ),
    ];
}

export async function setSidebarDisabledStates(
    sources: readonly string[],
    sourceTags: readonly string[],
): Promise<void> {
    await Promise.all([
        Container.context.workspaceState.update(
            "bookmarks.sidebar.disabledSources",
            [...sources],
        ),
        Container.context.workspaceState.update(
            "bookmarks.sidebar.disabledSourceTags",
            [...sourceTags],
        ),
        Container.context.workspaceState.update(
            SIDEBAR_TAG_FILTER_EXPRESSION_KEY,
            undefined,
        ),
        Container.context.workspaceState.update(
            SIDEBAR_TAG_FILTER_KEY,
            [],
        )
    ]);
}

export function getSidebarTagFilterQuery(): TagFilterQuery {
    return {
        selectedTags: getSidebarTagFilter(),
        expression: getSidebarTagFilterExpression(),
        hiddenSources: getSidebarHiddenSources(),
        disabledSources: getSidebarDisabledSources(),
        disabledSourceTags: getSidebarDisabledSourceTags(),
    };
}

export function hasActiveSidebarTagFilter(): boolean {
    return (
        getSidebarTagFilter().length > 0 ||
        getSidebarTagFilterExpression().length > 0 ||
        getSidebarDisabledSources().length > 0 ||
        getSidebarDisabledSourceTags().length > 0
    );
}

export function matchesSidebarTagFilter(
    bookmark: Bookmark,
    selectedTags: readonly string[],
): boolean {
    const selected = normalizeTags(selectedTags);
    if (selected.length === 0) {
        return true;
    }

    const available = new Set(bookmarkTags(bookmark));
    return selected.some((tag) => available.has(tag));
}

function tokenizeExpression(expression: string): TagExpressionToken[] {
    const tokens: TagExpressionToken[] = [];
    let index = 0;

    while (index < expression.length) {
        const current = expression[index];
        if (/\s/.test(current)) {
            index++;
            continue;
        }

        if (current === "(") {
            tokens.push({ type: "leftParen", value: current });
            index++;
            continue;
        }

        if (current === ")") {
            tokens.push({ type: "rightParen", value: current });
            index++;
            continue;
        }

        let end = index;
        while (end < expression.length && !/\s|\(|\)/.test(expression[end])) {
            end++;
        }

        const value = expression.slice(index, end);
        const upper = value.toUpperCase();
        if (upper === "AND" || value === "与") {
            tokens.push({ type: "and", value });
        } else if (upper === "OR" || value === "或") {
            tokens.push({ type: "or", value });
        } else if (upper === "NOT" || value === "非") {
            tokens.push({ type: "not", value });
        } else {
            tokens.push({ type: "tag", value: value.trim() });
        }
        index = end;
    }

    return tokens;
}

function parseTagExpression(expression: string): TagExpressionNode | undefined {
    const tokens = tokenizeExpression(expression);
    let index = 0;

    function peek(): TagExpressionToken | undefined {
        return tokens[index];
    }

    function consume(
        type?: TagExpressionTokenType,
    ): TagExpressionToken | undefined {
        const token = tokens[index];
        if (!token || (type && token.type !== type)) {
            return undefined;
        }
        index++;
        return token;
    }

    function parsePrimary(): TagExpressionNode | undefined {
        if (consume("leftParen")) {
            const node = parseOr();
            if (!node || !consume("rightParen")) {
                return undefined;
            }
            return node;
        }

        const token = consume("tag");
        if (!token || token.value.length === 0) {
            return undefined;
        }

        return { type: "tag", tag: token.value };
    }

    function parseNot(): TagExpressionNode | undefined {
        if (consume("not")) {
            const node = parseNot();
            return node ? { type: "not", node } : undefined;
        }

        return parsePrimary();
    }

    function parseAnd(): TagExpressionNode | undefined {
        let left = parseNot();
        while (left && peek()?.type === "and") {
            consume("and");
            const right = parseNot();
            if (!right) {
                return undefined;
            }
            left = { type: "and", left, right };
        }
        return left;
    }

    function parseOr(): TagExpressionNode | undefined {
        let left = parseAnd();
        while (left && peek()?.type === "or") {
            consume("or");
            const right = parseAnd();
            if (!right) {
                return undefined;
            }
            left = { type: "or", left, right };
        }
        return left;
    }

    const node = parseOr();
    return node && index === tokens.length ? node : undefined;
}

function evaluateTagExpression(
    node: TagExpressionNode,
    available: Set<string>,
): boolean {
    switch (node.type) {
        case "tag":
            return available.has(node.tag);
        case "and":
            return (
                evaluateTagExpression(node.left, available) &&
        evaluateTagExpression(node.right, available)
            );
        case "or":
            return (
                evaluateTagExpression(node.left, available) ||
        evaluateTagExpression(node.right, available)
            );
        case "not":
            return !evaluateTagExpression(node.node, available);
    }
}

export function matchesTagFilterExpression(
    bookmark: Bookmark,
    expression: string,
): boolean {
    const trimmedExpression = expression.trim();
    if (trimmedExpression.length === 0) {
        return true;
    }

    const parsed = parseTagExpression(trimmedExpression);
    if (!parsed) {
        return false;
    }

    return evaluateTagExpression(parsed, new Set(bookmarkTags(bookmark)));
}

export function isValidTagFilterExpression(expression: string): boolean {
    const trimmedExpression = expression.trim();
    return (
        trimmedExpression.length === 0 ||
    Boolean(parseTagExpression(trimmedExpression))
    );
}

export function getSidebarHiddenSources(): string[] {
    return [
        ...Container.context.workspaceState.get<string[]>(
            SIDEBAR_HIDDEN_SOURCES_KEY,
            [],
        ),
    ];
}

export async function setSidebarHiddenSources(
    sources: readonly string[],
): Promise<void> {
    await Container.context.workspaceState.update(SIDEBAR_HIDDEN_SOURCES_KEY, [
        ...sources,
    ]);
}

export function getBookmarkSourceFile(bookmark: Bookmark): string {
    if (bookmark.sourceFile && bookmark.sourceFile.length > 0) {
        return bookmark.sourceFile;
    }

    const sourceId = bookmark.sourceId ?? "manual";
    if (sourceId === "manual") {
        return ".vscode/bookmarks.json";
    }
    return `.vscode/bookmarks.d/${sourceId}.json`;
}

export function collectSourceFilesAndTags(
    controllers: readonly Controller[],
): Map<string, Map<string, { file: File; bookmark: Bookmark; controller: Controller }[]>> {
    const sourceGroups = new Map<string, Map<string, { file: File; bookmark: Bookmark; controller: Controller }[]>>();

    for (const controller of controllers) {
        for (const file of controller.files) {
            for (const bookmark of file.bookmarks) {
                const sourceFile = getBookmarkSourceFile(bookmark);
                let tagMap = sourceGroups.get(sourceFile);
                if (!tagMap) {
                    tagMap = new Map<string, { file: File; bookmark: Bookmark; controller: Controller }[]>();
                    sourceGroups.set(sourceFile, tagMap);
                }

                const tags = bookmarkTags(bookmark);
                for (const tag of tags) {
                    const bookmarks = tagMap.get(tag) ?? [];
                    bookmarks.push({ file, bookmark, controller });
                    tagMap.set(tag, bookmarks);
                }
            }
        }
    }
    return sourceGroups;
}

export function matchesTagFilterQuery(
    bookmark: Bookmark,
    query: TagFilterQuery,
): boolean {
    const sourceId = bookmark.sourceId ?? "manual";
    if ((query.hiddenSources ?? []).includes(sourceId)) {
        return false;
    }

    const sourceFile = getBookmarkSourceFile(bookmark);

    // Phase 8: disabled sources
    if ((query.disabledSources ?? []).includes(sourceFile)) {
        return false;
    }

    // Phase 8: disabled source tags
    const disabledTags = query.disabledSourceTags ?? [];
    const bTags = bookmarkTags(bookmark);
    if (bTags.length > 0) {
        const hasDisabledTag = bTags.some(tag => disabledTags.includes(`${sourceFile}::${tag}`));
        if (hasDisabledTag) {
            return false;
        }
    }

    const selectedTags = query.selectedTags ?? [];
    const expression = query.expression?.trim() ?? "";
    return (
        matchesSidebarTagFilter(bookmark, selectedTags) &&
    matchesTagFilterExpression(bookmark, expression)
    );
}

export function filteredBookmarksForQuery(
    file: File,
    query: TagFilterQuery,
): Bookmark[] {
    return file.bookmarks.filter((bookmark) =>
        matchesTagFilterQuery(bookmark, query),
    );
}

export function filterBookmarkFiles(
    files: readonly File[],
    query: TagFilterQuery,
): File[] {
    const selectedTags = normalizeTags(query.selectedTags);
    const expression = query.expression?.trim() ?? "";
    const disabledSources = query.disabledSources ?? [];
    const disabledSourceTags = query.disabledSourceTags ?? [];
    const hiddenSources = query.hiddenSources ?? [];

    if (
        selectedTags.length === 0 &&
        expression.length === 0 &&
        disabledSources.length === 0 &&
        disabledSourceTags.length === 0 &&
        hiddenSources.length === 0
    ) {
        return [...files];
    }

    return files
        .map((file) => ({
            ...file,
            bookmarks: filteredBookmarksForQuery(file, query),
        }))
        .filter((file) => file.bookmarks.length > 0);
}

export function withFilteredBookmarksForQuery(
    file: File,
    query: TagFilterQuery,
): File {
    return {
        ...file,
        bookmarks: filteredBookmarksForQuery(file, query),
    };
}

export function filteredBookmarks(
    file: File,
    selectedTags: readonly string[],
): Bookmark[] {
    return file.bookmarks.filter((bookmark) =>
        matchesSidebarTagFilter(bookmark, selectedTags),
    );
}

export function withFilteredBookmarks(
    file: File,
    selectedTags: readonly string[],
): File {
    return {
        ...file,
        bookmarks: filteredBookmarks(file, selectedTags),
    };
}

export function collectSidebarFilterTags(
    controllers: readonly Controller[],
): string[] {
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
    return [...tags].sort((left, right) => {
        const leftNamespace = tagNamespace(left);
        const rightNamespace = tagNamespace(right);
        if (leftNamespace === rightNamespace) {
            return left.localeCompare(right);
        }
        return leftNamespace.localeCompare(rightNamespace);
    });
}

export function countFilteredBookmarks(
    controllers: readonly Controller[],
    query: TagFilterQuery,
): number {
    let total = 0;
    for (const controller of controllers) {
        for (const file of controller.files) {
            total += filteredBookmarksForQuery(file, query).length;
        }
    }
    return total;
}

export function countFilteredFiles(
    controllers: readonly Controller[],
    query: TagFilterQuery,
): number {
    let total = 0;
    for (const controller of controllers) {
        for (const file of controller.files) {
            if (filteredBookmarksForQuery(file, query).length > 0) {
                total++;
            }
        }
    }
    return total;
}

export async function selectAllTagsAction(): Promise<void> {
    await setSidebarDisabledStates([], []);
}

export async function deselectAllTagsAction(controllers: readonly Controller[]): Promise<void> {
    const sourceGroups = collectSourceFilesAndTags(controllers);
    const disabledSources: string[] = [];
    const disabledSourceTags: string[] = [];

    for (const [sourceFile, tagMap] of sourceGroups.entries()) {
        disabledSources.push(sourceFile);
        for (const tag of tagMap.keys()) {
            disabledSourceTags.push(`${sourceFile}::${tag}`);
        }
    }

    await setSidebarDisabledStates(disabledSources, disabledSourceTags);
}

