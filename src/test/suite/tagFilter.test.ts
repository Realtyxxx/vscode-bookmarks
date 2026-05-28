/*---------------------------------------------------------------------------------------------
*  Copyright (c) Alessandro Fragnani. All rights reserved.
*  Licensed under the GPLv3 License. See License.md in the project root for license information.
*--------------------------------------------------------------------------------------------*/

import * as assert from 'assert';
import { Bookmark } from '../../core/bookmark';
import { File } from '../../core/file';
import { filterBookmarkFiles, matchesTagFilterExpression } from '../../sidebar/tagFilter';

suite('Tag Filter Suite', () => {
    const agentApiBookmark: Bookmark = {
        line: 0,
        column: 0,
        effectiveTags: [ 'owner:agent', 'kind:api', 'detail:deep' ]
    };

    const manualSummaryBookmark: Bookmark = {
        line: 1,
        column: 0,
        effectiveTags: [ 'owner:manual', 'kind:risk', 'detail:summary' ]
    };

    test('filters bookmark files for global commands with the sidebar tag query', () => {
        const files: File[] = [
            {
                path: 'src/example.ts',
                bookmarks: [ agentApiBookmark, manualSummaryBookmark ]
            }
        ];

        const filtered = filterBookmarkFiles(files, { selectedTags: [ 'owner:agent' ] });

        assert.equal(filtered.length, 1);
        assert.equal(filtered[ 0 ].path, 'src/example.ts');
        assert.deepEqual(filtered[ 0 ].bookmarks, [ agentApiBookmark ]);
    });

    test('supports explicit AND OR NOT tag expressions', () => {
        assert.equal(
            matchesTagFilterExpression(
                agentApiBookmark,
                'owner:agent AND (kind:api OR kind:risk) AND NOT detail:summary'
            ),
            true
        );

        assert.equal(
            matchesTagFilterExpression(
                manualSummaryBookmark,
                'owner:agent AND (kind:api OR kind:risk) AND NOT detail:summary'
            ),
            false
        );

        assert.equal(
            matchesTagFilterExpression(
                agentApiBookmark,
                'owner:agent 与 (kind:api 或 kind:risk) 与 非 detail:summary'
            ),
            true
        );
    });
});
