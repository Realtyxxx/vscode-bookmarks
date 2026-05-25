export const AGENT_BOOKMARKS_VERSION = 1;

export const SINGULAR_TAG_NAMESPACES = new Set([
    "owner",
    "agent",
    "scope",
    "detail"
]);

export const PLURAL_TAG_NAMESPACES = new Set([
    "kind",
    "topic"
]);

export type ValidationSeverity = "error" | "warning" | "info";

export interface AgentBookmarkSource {
    agentBookmarksVersion: 1;
    source: string;
    defaultTags?: string[];
    files: AgentBookmarkFile[];
}

export interface AgentBookmarkFile {
    path: string;
    bookmarks: AgentBookmark[];
}

export interface AgentBookmark {
    line: number;
    column?: number;
    label?: string;
    tags?: string[];
}

export interface ValidationFinding {
    severity: ValidationSeverity;
    code: string;
    path: string;
    message: string;
}

export interface ValidationSummary {
    source?: string;
    files: number;
    bookmarks: number;
    tags: string[];
}

export interface ValidationResult {
    ok: boolean;
    errors: ValidationFinding[];
    warnings: ValidationFinding[];
    info: ValidationFinding[];
    summary: ValidationSummary;
}

export interface SourceFileSnapshot {
    exists: boolean;
    lineCount?: number;
}

export interface SourceFileResolver {
    resolve(filePath: string): SourceFileSnapshot;
}
