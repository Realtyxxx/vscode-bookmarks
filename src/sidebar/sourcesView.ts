/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Alessandro Fragnani. All rights reserved.
 *  Licensed under the GPLv3 License. See License.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from "vscode";
import { Controller } from "../core/controller";
import { BookmarksExplorer } from "./bookmarkProvider";
import { bookmarkValidationResults } from "../storage/workspaceState";
import { getSidebarHiddenSources, setSidebarHiddenSources } from "./tagFilter";
import { ValidationFinding } from "../agentSource";

export type SourcesSidebarNode = SourceGroupNode | FindingNode;

export class SourceGroupNode extends vscode.TreeItem {
    public readonly kind = "source";
    constructor(
        public readonly sourceId: string,
        public readonly bookmarkCount: number,
        public readonly statusBadge: string,
        public readonly hasErrorsOrWarnings: boolean,
        isChecked: boolean
    ) {
        super(
            sourceId === "manual" ? vscode.l10n.t("Manual Bookmarks") : sourceId,
            hasErrorsOrWarnings ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None
        );

        this.contextValue = sourceId === "manual" ? "BookmarkSourceManual" : "BookmarkSourceImported";
        this.description = `${bookmarkCount} bookmarks — ${statusBadge}`;
        this.checkboxState = isChecked ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;

        if (sourceId === "manual") {
            this.iconPath = new vscode.ThemeIcon("bookmark");
        } else {
            this.iconPath = new vscode.ThemeIcon("file-json");
        }
    }
}

export class FindingNode extends vscode.TreeItem {
    public readonly kind = "finding";
    constructor(
        public readonly sourceId: string,
        public readonly finding: ValidationFinding
    ) {
        super(`[${finding.code}] ${finding.message}`, vscode.TreeItemCollapsibleState.None);
        this.contextValue = "BookmarkFindingNode";
        this.description = finding.path;

        if (finding.severity === "error") {
            this.iconPath = new vscode.ThemeIcon("error", new vscode.ThemeColor("testing.iconFailed"));
        } else if (finding.severity === "warning") {
            this.iconPath = new vscode.ThemeIcon("warning", new vscode.ThemeColor("testing.iconQueued"));
        } else {
            this.iconPath = new vscode.ThemeIcon("info");
        }
    }
}

export class SourcesProvider implements vscode.TreeDataProvider<SourcesSidebarNode> {
    private _onDidChangeTreeData: vscode.EventEmitter<SourcesSidebarNode | void> = new vscode.EventEmitter<SourcesSidebarNode | void>();
    public readonly onDidChangeTreeData: vscode.Event<SourcesSidebarNode | void> = this._onDidChangeTreeData.event;

    constructor(private controllers: Controller[]) {
        this.registerControllerListeners(controllers);
    }

    public updateControllers(controllers: Controller[]): void {
        this.controllers = controllers;
        this.registerControllerListeners(controllers);
        this.refresh();
    }

    private registerControllerListeners(controllers: Controller[]): void {
        for (const controller of controllers) {
            controller.onDidAddBookmark(() => this.refresh());
            controller.onDidRemoveBookmark(() => this.refresh());
            controller.onDidClearBookmarks(() => this.refresh());
            controller.onDidUpdateBookmark(() => this.refresh());
        }
    }

    public refresh(): void {
        this._onDidChangeTreeData.fire();
    }

    public getTreeItem(element: SourcesSidebarNode): vscode.TreeItem {
        return element;
    }

    public getChildren(element?: SourcesSidebarNode): Thenable<SourcesSidebarNode[]> {
        if (element) {
            if (element.kind === "source") {
                const results = bookmarkValidationResults.get(element.sourceId);
                if (results) {
                    const children: FindingNode[] = [];
                    for (const err of results.errors) {
                        children.push(new FindingNode(element.sourceId, err));
                    }
                    for (const warn of results.warnings) {
                        children.push(new FindingNode(element.sourceId, warn));
                    }
                    return Promise.resolve(children);
                }
            }
            return Promise.resolve([]);
        }

        // ROOT
        const activeSources = new Set<string>();
        activeSources.add("manual");

        for (const controller of this.controllers) {
            for (const file of controller.files) {
                for (const bookmark of file.bookmarks) {
                    if (bookmark.sourceId) {
                        activeSources.add(bookmark.sourceId);
                    }
                }
            }
        }

        for (const key of bookmarkValidationResults.keys()) {
            activeSources.add(key);
        }

        const hiddenSources = getSidebarHiddenSources();
        const nodes: SourceGroupNode[] = [];

        for (const sourceId of activeSources) {
            let count = 0;
            for (const controller of this.controllers) {
                for (const file of controller.files) {
                    for (const bookmark of file.bookmarks) {
                        const targetId = bookmark.sourceId ?? "manual";
                        if (targetId === sourceId) {
                            count++;
                        }
                    }
                }
            }

            let statusBadge = "Verified";
            let hasErrorsOrWarnings = false;

            if (sourceId === "manual") {
                statusBadge = "Verified";
            } else {
                const validation = bookmarkValidationResults.get(sourceId);
                if (validation) {
                    if (validation.errors.length > 0) {
                        statusBadge = `${validation.errors.length} error(s)`;
                        hasErrorsOrWarnings = true;
                    } else if (validation.warnings.length > 0) {
                        statusBadge = `${validation.warnings.length} warning(s)`;
                        hasErrorsOrWarnings = true;
                    } else {
                        statusBadge = "Verified";
                    }
                } else {
                    statusBadge = "Not Verified";
                }
            }

            const isChecked = !hiddenSources.includes(sourceId);
            nodes.push(new SourceGroupNode(sourceId, count, statusBadge, hasErrorsOrWarnings, isChecked));
        }

        // Sort alphabetically, keep 'manual' at top
        nodes.sort((a, b) => {
            if (a.sourceId === "manual") { return -1; }
            if (b.sourceId === "manual") { return 1; }
            return a.sourceId.localeCompare(b.sourceId);
        });

        return Promise.resolve(nodes);
    }
}

export class BookmarksSourcesExplorer {
    private treeDataProvider: SourcesProvider;
    private treeView: vscode.TreeView<SourcesSidebarNode>;

    constructor(
        controllers: Controller[],
        bookmarkExplorer: BookmarksExplorer,
        onSourcesChanged: () => void
    ) {
        this.treeDataProvider = new SourcesProvider(controllers);
        this.treeView = vscode.window.createTreeView("bookmarksSources", {
            treeDataProvider: this.treeDataProvider,
            showCollapseAll: true,
            manageCheckboxStateManually: true
        });

        this.treeView.onDidChangeCheckboxState(async (e) => {
            let changed = false;
            const hiddenSources = getSidebarHiddenSources();

            for (const [node, state] of e.items) {
                if (node.kind === "source") {
                    const sourceId = node.sourceId;
                    if (state === vscode.TreeItemCheckboxState.Checked) {
                        const idx = hiddenSources.indexOf(sourceId);
                        if (idx !== -1) {
                            hiddenSources.splice(idx, 1);
                            changed = true;
                        }
                    } else if (state === vscode.TreeItemCheckboxState.Unchecked) {
                        if (!hiddenSources.includes(sourceId)) {
                            hiddenSources.push(sourceId);
                            changed = true;
                        }
                    }
                }
            }

            if (changed) {
                await setSidebarHiddenSources(hiddenSources);
                bookmarkExplorer.getProvider().refresh();
                bookmarkExplorer.updateBadge();
                this.treeDataProvider.refresh();
                onSourcesChanged();
            }
        });
    }

    public getProvider(): SourcesProvider {
        return this.treeDataProvider;
    }

    public updateControllers(controllers: Controller[]): void {
        this.treeDataProvider.updateControllers(controllers);
    }
}
