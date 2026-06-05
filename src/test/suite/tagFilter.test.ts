/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Alessandro Fragnani. All rights reserved.
 *  Licensed under the GPLv3 License. See License.md in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as assert from "assert";
import * as vscode from "vscode";
import { Bookmark } from "../../core/bookmark";
import { File } from "../../core/file";
import { Controller } from "../../core/controller";
import { Container } from "../../core/container";
import { TagsProvider } from "../../sidebar/tagFilterView";
import {
    filterBookmarkFiles,
    matchesSidebarTagFilter,
    matchesTagFilterExpression,
    matchesTagFilterQuery,
} from "../../sidebar/tagFilter";

suite("Tag Filter Suite", () => {
    const agentApiBookmark: Bookmark = {
        line: 0,
        column: 0,
        effectiveTags: ["owner:agent", "kind:api", "detail:deep"],
    };

    const manualSummaryBookmark: Bookmark = {
        line: 1,
        column: 0,
        effectiveTags: ["owner:human", "kind:risk", "detail:summary"],
    };

    test("matches selected sidebar tags with global OR semantics", () => {
        assert.equal(
            matchesSidebarTagFilter(agentApiBookmark, ["owner:human", "kind:api"]),
            true,
        );
        assert.equal(
            matchesSidebarTagFilter(agentApiBookmark, ["owner:human", "kind:risk"]),
            false,
        );
    });

    test("filters bookmark files for global commands with the sidebar tag query", () => {
        const files: File[] = [
            {
                path: "src/example.ts",
                bookmarks: [agentApiBookmark, manualSummaryBookmark],
            },
        ];

        const filtered = filterBookmarkFiles(files, {
            selectedTags: ["owner:agent"],
        });

        assert.equal(filtered.length, 1);
        assert.equal(filtered[0].path, "src/example.ts");
        assert.deepEqual(filtered[0].bookmarks, [agentApiBookmark]);
    });

    test("supports explicit AND OR NOT tag expressions", () => {
        assert.equal(
            matchesTagFilterExpression(
                agentApiBookmark,
                "owner:agent AND (kind:api OR kind:risk) AND NOT detail:summary",
            ),
            true,
        );

        assert.equal(
            matchesTagFilterExpression(
                manualSummaryBookmark,
                "owner:agent AND (kind:api OR kind:risk) AND NOT detail:summary",
            ),
            false,
        );

        assert.equal(
            matchesTagFilterExpression(
                agentApiBookmark,
                "owner:agent 与 (kind:api 或 kind:risk) 与 非 detail:summary",
            ),
            true,
        );
    });

    suite("Phase 8: Visual Activation Filter Semantics", () => {
        const explainCodeBookmark: Bookmark = {
            line: 0,
            column: 0,
            sourceId: "explain-code",
            effectiveTags: ["owner:agent", "kind:api"],
        };

        const manualBookmark: Bookmark = {
            line: 1,
            column: 0,
            effectiveTags: ["owner:agent"],
        };

        const untaggedExplainBookmark: Bookmark = {
            line: 2,
            column: 0,
            sourceId: "explain-code",
            effectiveTags: [],
        };

        test("Source disabled hides all bookmarks from that source", () => {
            const query = {
                disabledSources: [".vscode/bookmarks.d/explain-code.json"],
            };
            assert.equal(matchesTagFilterQuery(explainCodeBookmark, query), false);
            assert.equal(matchesTagFilterQuery(untaggedExplainBookmark, query), false);
            assert.equal(matchesTagFilterQuery(manualBookmark, query), true);
        });

        test("Disabled tag hides matching bookmarks even when another tag remains enabled", () => {
            const query = {
                disabledSourceTags: [".vscode/bookmarks.d/explain-code.json::owner:agent"],
            };
            // explainCodeBookmark has ["owner:agent", "kind:api"]. Since owner:agent is disabled under explain-code, it should be hidden
            assert.equal(matchesTagFilterQuery(explainCodeBookmark, query), false);
        });

        test("The same tag under another source remains visible", () => {
            const query = {
                disabledSourceTags: [".vscode/bookmarks.d/explain-code.json::owner:agent"],
            };
            // manualBookmark also has tag "owner:agent", but under source ".vscode/bookmarks.json", so it remains visible
            assert.equal(matchesTagFilterQuery(manualBookmark, query), true);
        });

        test("Untagged bookmarks remain visible under enabled sources when their default owner tag is not disabled", () => {
            const query = {
                disabledSourceTags: [".vscode/bookmarks.d/explain-code.json::kind:api"],
            };
            // untaggedExplainBookmark defaults to owner:agent, so it remains visible when kind:api is disabled
            assert.equal(matchesTagFilterQuery(untaggedExplainBookmark, query), true);
        });

        test("ToggleAllTagsNode is present as first child and reflects checked state of tags", async () => {
            const mockState: Record<string, unknown> = {};
            const mockWorkspaceState: vscode.Memento = {
                keys: () => Object.keys(mockState),
                get: <T>(key: string, defaultValue?: T): T | undefined =>
                    key in mockState ? (mockState[key] as T) : defaultValue,
                update: (key: string, value: unknown) => {
                    mockState[key] = value;
                    return Promise.resolve();
                },
            };
            const mockContext = {
                workspaceState: mockWorkspaceState,
            } as vscode.ExtensionContext;
            Container.context = mockContext;

            const controller = new Controller(undefined);
            controller.files = [
                {
                    path: "src/example.ts",
                    bookmarks: [
                        { line: 0, column: 0, label: "agent", sourceId: "explain-code", tags: ["owner:agent"] },
                        { line: 1, column: 0, label: "manual", tags: ["owner:human"] }
                    ]
                }
            ];

            const provider = new TagsProvider([controller]);
            const rootNodes = await provider.getChildren();
            assert.equal(rootNodes.length, 2);

            const explainCodeNode = rootNodes.find(n => n.label === ".vscode/bookmarks.d/explain-code.json");
            assert.ok(explainCodeNode);

            const children = await provider.getChildren(explainCodeNode);
            assert.equal(children.length, 2); // ToggleAllTagsNode + 1 TagNode ("owner:agent")
            assert.equal(children[0].kind, "toggleAllTags");
            assert.equal(children[0].checkboxState, vscode.TreeItemCheckboxState.Checked);
        });
    });
});
