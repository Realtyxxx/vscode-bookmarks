/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Alessandro Fragnani. All rights reserved.
 *  Licensed under the GPLv3 License. See License.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from "vscode";
import { Controller } from "../core/controller";
import { BookmarksExplorer } from "./bookmarkProvider";
import {
    collectSidebarFilterTags,
    getSidebarTagFilter,
    setSidebarTagFilter,
    hasActiveSidebarTagFilter
} from "./tagFilter";

export type TagsSidebarNode = NamespaceNode | TagNode;

export class NamespaceNode extends vscode.TreeItem {
    public readonly kind = "namespace";
    constructor(public readonly namespace: string, public readonly children: TagNode[]) {
        super(namespace, vscode.TreeItemCollapsibleState.Expanded);
        this.contextValue = "BookmarkNamespaceNode";
    }
}

export class TagNode extends vscode.TreeItem {
    public readonly kind = "tag";
    constructor(
        public readonly tag: string,
        public readonly labelText: string,
        isChecked: boolean
    ) {
        super(labelText, vscode.TreeItemCollapsibleState.None);
        this.contextValue = "BookmarkTagNode";
        this.checkboxState = isChecked ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
    }
}

export class TagsProvider implements vscode.TreeDataProvider<TagsSidebarNode> {
    private _onDidChangeTreeData: vscode.EventEmitter<TagsSidebarNode | void> = new vscode.EventEmitter<TagsSidebarNode | void>();
    public readonly onDidChangeTreeData: vscode.Event<TagsSidebarNode | void> = this._onDidChangeTreeData.event;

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

    public getTreeItem(element: TagsSidebarNode): vscode.TreeItem {
        return element;
    }

    public getChildren(element?: TagsSidebarNode): Thenable<TagsSidebarNode[]> {
        if (element) {
            if (element.kind === "namespace") {
                return Promise.resolve(element.children);
            }
            return Promise.resolve([]);
        }

        // ROOT
        const allTags = collectSidebarFilterTags(this.controllers);
        if (allTags.length === 0) {
            return Promise.resolve([]);
        }

        const activeTags = getSidebarTagFilter();
        const groups = new Map<string, TagNode[]>();

        for (const tag of allTags) {
            const index = tag.indexOf(":");
            const ns = index > 0 ? tag.slice(0, index) : "general";
            const labelText = index > 0 ? tag.slice(index + 1) : tag;
            const isChecked = activeTags.includes(tag);

            if (!groups.has(ns)) {
                groups.set(ns, []);
            }
            groups.get(ns)!.push(new TagNode(tag, labelText, isChecked));
        }

        const namespaceNodes: NamespaceNode[] = [];
        for (const [ns, children] of groups.entries()) {
            namespaceNodes.push(new NamespaceNode(ns, children));
        }

        // Sort namespaces alphabetically
        namespaceNodes.sort((a, b) => a.namespace.localeCompare(b.namespace));

        return Promise.resolve(namespaceNodes);
    }
}

export class BookmarksTagsExplorer {
    private treeDataProvider: TagsProvider;
    private treeView: vscode.TreeView<TagsSidebarNode>;

    constructor(
        controllers: Controller[],
        bookmarkExplorer: BookmarksExplorer,
        onFilterChanged: () => void
    ) {
        this.treeDataProvider = new TagsProvider(controllers);
        this.treeView = vscode.window.createTreeView("bookmarksTags", {
            treeDataProvider: this.treeDataProvider,
            showCollapseAll: true,
            manageCheckboxStateManually: true
        });

        this.treeView.onDidChangeCheckboxState(async (e) => {
            let changed = false;
            const selectedTags = getSidebarTagFilter();

            for (const [node, state] of e.items) {
                if (node.kind === "tag") {
                    const tag = node.tag;
                    if (state === vscode.TreeItemCheckboxState.Checked) {
                        if (!selectedTags.includes(tag)) {
                            selectedTags.push(tag);
                            changed = true;
                        }
                    } else if (state === vscode.TreeItemCheckboxState.Unchecked) {
                        const idx = selectedTags.indexOf(tag);
                        if (idx !== -1) {
                            selectedTags.splice(idx, 1);
                            changed = true;
                        }
                    }
                }
            }

            if (changed) {
                await setSidebarTagFilter(selectedTags);
                await vscode.commands.executeCommand("setContext", "bookmarks.hasTagFilter", hasActiveSidebarTagFilter());
                bookmarkExplorer.getProvider().refresh();
                bookmarkExplorer.updateBadge();
                this.treeDataProvider.refresh();
                onFilterChanged();
            }
        });
    }

    public getProvider(): TagsProvider {
        return this.treeDataProvider;
    }

    public updateControllers(controllers: Controller[]): void {
        this.treeDataProvider.updateControllers(controllers);
    }
}
