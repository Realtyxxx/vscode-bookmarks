/*---------------------------------------------------------------------------------------------
*  Copyright (c) Alessandro Fragnani. All rights reserved.
*  Licensed under the GPLv3 License. See License.md in the project root for license information.
*--------------------------------------------------------------------------------------------*/

import * as assert from 'assert';
import { Controller } from '../../core/controller';
import { File } from '../../core/file';
import { indexOfBookmarkByIdentity, indexOfManualBookmark, isImportedBookmark } from '../../core/operations';

suite('Bookmark Identity Suite', () => {
    test('finds manual bookmarks separately from imported bookmarks on the same line', () => {
        const file: File = {
            path: 'src/example.ts',
            bookmarks: [
                { line: 3, column: 0, label: 'agent', sourceId: 'explain-code' },
                { line: 3, column: 0, label: 'manual' }
            ]
        };

        assert.equal(indexOfManualBookmark(file, 3), 1);
        assert.equal(indexOfBookmarkByIdentity(file, {
            line: 3,
            column: 0,
            label: 'agent',
            sourceId: 'explain-code'
        }), 0);
        assert.equal(indexOfBookmarkByIdentity(file, {
            line: 3,
            column: 0,
            label: 'manual'
        }), 1);
    });

    test('manual lookup ignores imported bookmark metadata when imported appears first', () => {
        const file: File = {
            path: 'src/example.ts',
            bookmarks: [
                { line: 8, column: 0, label: 'imported label', sourceId: 'explain-code', tags: [ 'owner:agent' ] },
                { line: 8, column: 0, label: 'manual label', tags: [ 'owner:manual' ] }
            ]
        };

        const index = indexOfManualBookmark(file, 8);

        assert.equal(index, 1);
        assert.equal(file.bookmarks[ index ].label, 'manual label');
        assert.deepEqual(file.bookmarks[ index ].tags, [ 'owner:manual' ]);
    });

    test('controller removal ignores imported bookmarks and invalid indexes', () => {
        const controller = new Controller(undefined);
        const file: File = {
            path: 'src/example.ts',
            bookmarks: [
                { line: 1, column: 0, label: 'agent', sourceId: 'explain-code' },
                { line: 2, column: 0, label: 'manual' }
            ]
        };

        controller.removeBookmark(-1, 0, file);
        controller.removeBookmark(0, 1, file);

        assert.equal(file.bookmarks.length, 2);
        assert.equal(isImportedBookmark(file.bookmarks[ 0 ]), true);

        controller.removeBookmark(1, 2, file);

        assert.deepEqual(file.bookmarks, [
            { line: 1, column: 0, label: 'agent', sourceId: 'explain-code' }
        ]);
    });

    test('controller zip excludes imported bookmarks and preserves manual tags', () => {
        const controller = new Controller(undefined);
        controller.files = [
            {
                path: '/tmp/example.ts',
                bookmarks: [
                    { line: 0, column: 0, label: 'agent', sourceId: 'explain-code', tags: [ 'owner:agent' ] },
                    { line: 1, column: 0, label: 'manual', tags: [ 'owner:manual' ] }
                ]
            }
        ];

        const zipped = controller.zip();

        assert.equal(zipped.files.length, 1);
        assert.deepEqual(zipped.files[ 0 ].bookmarks, [
            { line: 1, column: 0, label: 'manual', tags: [ 'owner:manual' ] }
        ]);
    });
});
