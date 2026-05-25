import path = require("path");
import {
    AgentBookmark,
    AgentBookmarkFile,
    AgentBookmarkSource,
    PLURAL_TAG_NAMESPACES,
    SINGULAR_TAG_NAMESPACES,
    SourceFileResolver,
    ValidationFinding,
    ValidationResult
} from "./types";

interface ParsedTag {
    namespace: string;
    value: string;
    raw: string;
}

function createResult(source?: string): ValidationResult {
    return {
        ok: true,
        errors: [],
        warnings: [],
        info: [],
        summary: {
            source,
            files: 0,
            bookmarks: 0,
            tags: []
        }
    };
}

function addFinding(result: ValidationResult, finding: ValidationFinding): void {
    if (finding.severity === "error") {
        result.errors.push(finding);
        result.ok = false;
        return;
    }

    if (finding.severity === "warning") {
        result.warnings.push(finding);
        return;
    }

    result.info.push(finding);
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
    return Array.isArray(value) && value.every(item => typeof item === "string");
}

function normalizeTags(tags: string[] | undefined): string[] {
    if (!tags) {
        return [];
    }
    return [ ...new Set(tags.map(tag => tag.trim()).filter(tag => tag.length > 0)) ];
}

function parseTag(tag: string): ParsedTag | undefined {
    const separatorIndex = tag.indexOf(":");
    if (separatorIndex <= 0 || separatorIndex === tag.length - 1) {
        return undefined;
    }

    return {
        namespace: tag.slice(0, separatorIndex),
        value: tag.slice(separatorIndex + 1),
        raw: tag
    };
}

function validateTags(result: ValidationResult, tags: string[], tagPath: string): ParsedTag[] {
    const parsedTags: ParsedTag[] = [];

    for (let index = 0; index < tags.length; index++) {
        const tag = tags[ index ];
        const parsed = parseTag(tag);
        if (!parsed) {
            addFinding(result, {
                severity: "error",
                code: "TAG_FORMAT",
                path: `${tagPath}[${index}]`,
                message: `Tag must use namespace:value format: ${tag}`
            });
            continue;
        }

        if (!SINGULAR_TAG_NAMESPACES.has(parsed.namespace) && !PLURAL_TAG_NAMESPACES.has(parsed.namespace)) {
            addFinding(result, {
                severity: "warning",
                code: "UNKNOWN_NAMESPACE",
                path: `${tagPath}[${index}]`,
                message: `Unknown tag namespace remains filterable but is not semantically checked: ${parsed.namespace}`
            });
        }

        parsedTags.push(parsed);
    }

    return parsedTags;
}

function validateSingularNamespaces(result: ValidationResult, parsedTags: ParsedTag[], bookmarkPath: string): void {
    const tagsByNamespace = new Map<string, string[]>();

    for (const parsedTag of parsedTags) {
        if (!SINGULAR_TAG_NAMESPACES.has(parsedTag.namespace)) {
            continue;
        }

        const values = tagsByNamespace.get(parsedTag.namespace) ?? [];
        values.push(parsedTag.raw);
        tagsByNamespace.set(parsedTag.namespace, values);
    }

    for (const [ namespace, tags ] of tagsByNamespace) {
        const uniqueTags = [ ...new Set(tags) ];
        if (uniqueTags.length > 1) {
            addFinding(result, {
                severity: "error",
                code: "TAG_CONFLICT",
                path: `${bookmarkPath}.effectiveTags`,
                message: `${namespace} has multiple values: ${uniqueTags.join(", ")}`
            });
        }
    }
}

function validateBookmarkShape(result: ValidationResult, bookmark: unknown, bookmarkPath: string): bookmark is AgentBookmark {
    if (!isObject(bookmark)) {
        addFinding(result, {
            severity: "error",
            code: "BOOKMARK_SHAPE",
            path: bookmarkPath,
            message: "Bookmark must be an object."
        });
        return false;
    }

    const line = bookmark.line;
    const column = bookmark.column;
    const label = bookmark.label;
    const tags = bookmark.tags;

    if (typeof line !== "number" || !Number.isInteger(line) || line < 0) {
        addFinding(result, {
            severity: "error",
            code: "BOOKMARK_LINE",
            path: `${bookmarkPath}.line`,
            message: "Bookmark line must be a non-negative integer."
        });
    }

    if (column !== undefined && (typeof column !== "number" || !Number.isInteger(column) || column < 0)) {
        addFinding(result, {
            severity: "error",
            code: "BOOKMARK_COLUMN",
            path: `${bookmarkPath}.column`,
            message: "Bookmark column must be a non-negative integer when present."
        });
    }

    if (label !== undefined && typeof label !== "string") {
        addFinding(result, {
            severity: "error",
            code: "BOOKMARK_LABEL",
            path: `${bookmarkPath}.label`,
            message: "Bookmark label must be a string when present."
        });
    }

    if (label === undefined || (typeof label === "string" && label.trim() === "")) {
        addFinding(result, {
            severity: "warning",
            code: "EMPTY_LABEL",
            path: `${bookmarkPath}.label`,
            message: "Agent-generated bookmarks should have a non-empty label."
        });
    }

    if (tags !== undefined && !isStringArray(tags)) {
        addFinding(result, {
            severity: "error",
            code: "BOOKMARK_TAGS",
            path: `${bookmarkPath}.tags`,
            message: "Bookmark tags must be an array of strings when present."
        });
    }

    return true;
}

function validateFileShape(result: ValidationResult, file: unknown, filePath: string): file is AgentBookmarkFile {
    if (!isObject(file)) {
        addFinding(result, {
            severity: "error",
            code: "FILE_SHAPE",
            path: filePath,
            message: "File entry must be an object."
        });
        return false;
    }

    if (typeof file.path !== "string" || file.path.trim() === "") {
        addFinding(result, {
            severity: "error",
            code: "FILE_PATH",
            path: `${filePath}.path`,
            message: "File path must be a non-empty string."
        });
    } else if (path.isAbsolute(file.path) || file.path.split(/[\\/]/).includes("..")) {
        addFinding(result, {
            severity: "error",
            code: "FILE_PATH_SCOPE",
            path: `${filePath}.path`,
            message: "File path must be relative to the workspace root and must not escape it."
        });
    }

    if (!Array.isArray(file.bookmarks)) {
        addFinding(result, {
            severity: "error",
            code: "FILE_BOOKMARKS",
            path: `${filePath}.bookmarks`,
            message: "File bookmarks must be an array."
        });
    }

    return true;
}

function validateSourceShape(result: ValidationResult, source: unknown): source is AgentBookmarkSource {
    if (!isObject(source)) {
        addFinding(result, {
            severity: "error",
            code: "SOURCE_SHAPE",
            path: "$",
            message: "Bookmark source must be a JSON object."
        });
        return false;
    }

    if (source.agentBookmarksVersion !== 1) {
        addFinding(result, {
            severity: "error",
            code: "SOURCE_VERSION",
            path: "agentBookmarksVersion",
            message: "agentBookmarksVersion must be 1."
        });
    }

    if (typeof source.source !== "string" || source.source.trim() === "") {
        addFinding(result, {
            severity: "error",
            code: "SOURCE_ID",
            path: "source",
            message: "Source must be a non-empty string."
        });
    } else {
        result.summary.source = source.source;
    }

    if (source.defaultTags !== undefined && !isStringArray(source.defaultTags)) {
        addFinding(result, {
            severity: "error",
            code: "SOURCE_DEFAULT_TAGS",
            path: "defaultTags",
            message: "defaultTags must be an array of strings when present."
        });
    }

    if (!Array.isArray(source.files)) {
        addFinding(result, {
            severity: "error",
            code: "SOURCE_FILES",
            path: "files",
            message: "files must be an array."
        });
    }

    return true;
}

function addDuplicateWarnings(result: ValidationResult, seenBookmarks: Map<string, string>, key: string, bookmarkPath: string): void {
    const previousPath = seenBookmarks.get(key);
    if (!previousPath) {
        seenBookmarks.set(key, bookmarkPath);
        return;
    }

    addFinding(result, {
        severity: "warning",
        code: "DUPLICATE_BOOKMARK",
        path: bookmarkPath,
        message: `Duplicate bookmark also appears at ${previousPath}.`
    });
}

export function validateAgentBookmarkSource(source: unknown, resolver: SourceFileResolver): ValidationResult {
    const result = createResult();

    if (!validateSourceShape(result, source)) {
        return result;
    }

    const defaultTags = normalizeTags(source.defaultTags);
    const parsedDefaultTags = validateTags(result, defaultTags, "defaultTags");
    const allTagSet = new Set(defaultTags);
    const seenBookmarks = new Map<string, string>();

    if (!Array.isArray(source.files)) {
        return result;
    }

    result.summary.files = source.files.length;

    for (let fileIndex = 0; fileIndex < source.files.length; fileIndex++) {
        const filePath = `files[${fileIndex}]`;
        const file = source.files[ fileIndex ];
        if (!validateFileShape(result, file, filePath) || !Array.isArray(file.bookmarks)) {
            continue;
        }

        const snapshot = typeof file.path === "string"
            ? resolver.resolve(file.path)
            : { exists: false };

        if (!snapshot.exists) {
            addFinding(result, {
                severity: "error",
                code: "FILE_MISSING",
                path: `${filePath}.path`,
                message: `File does not exist: ${file.path}`
            });
        }

        for (let bookmarkIndex = 0; bookmarkIndex < file.bookmarks.length; bookmarkIndex++) {
            const bookmarkPath = `${filePath}.bookmarks[${bookmarkIndex}]`;
            const bookmark = file.bookmarks[ bookmarkIndex ];
            result.summary.bookmarks++;

            if (!validateBookmarkShape(result, bookmark, bookmarkPath)) {
                continue;
            }

            const bookmarkTags = normalizeTags(bookmark.tags);
            const parsedBookmarkTags = validateTags(result, bookmarkTags, `${bookmarkPath}.tags`);
            const effectiveTags = normalizeTags([ ...defaultTags, ...bookmarkTags ]);
            for (const tag of effectiveTags) {
                allTagSet.add(tag);
            }

            validateSingularNamespaces(result, [ ...parsedDefaultTags, ...parsedBookmarkTags ], bookmarkPath);

            if (snapshot.exists && snapshot.lineCount !== undefined && bookmark.line >= snapshot.lineCount) {
                addFinding(result, {
                    severity: "error",
                    code: "LINE_OUT_OF_RANGE",
                    path: `${bookmarkPath}.line`,
                    message: `Line ${bookmark.line} is outside ${file.path}, which has ${snapshot.lineCount} lines.`
                });
            }

            const duplicateKey = JSON.stringify({
                path: file.path,
                line: bookmark.line,
                column: bookmark.column ?? 0,
                label: bookmark.label ?? "",
                effectiveTags: effectiveTags.sort()
            });
            addDuplicateWarnings(result, seenBookmarks, duplicateKey, bookmarkPath);
        }
    }

    result.summary.tags = [ ...allTagSet ].sort();
    addFinding(result, {
        severity: "info",
        code: "SUMMARY",
        path: "$",
        message: `Validated ${result.summary.bookmarks} bookmarks across ${result.summary.files} files.`
    });

    return result;
}

export function createNoopResolver(): SourceFileResolver {
    return {
        resolve: () => ({ exists: true })
    };
}
