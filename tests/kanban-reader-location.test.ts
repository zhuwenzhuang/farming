import assert from 'node:assert/strict'
import test from 'node:test'
import { kanbanReaderQuery } from '../shared/kanban-reader-location'

test('Kanban sharing retains board and source identity and omits unrelated parameters', () => {
  for (const query of ['id=shot', 'board=studio&id=shot', 'kanbanSource=native&id=shot',
    'kanbanSource=%2Fservice%2Fapi%2Fv1%2Fkanban&id=shot']) {
    assert.equal(kanbanReaderQuery(query + '&token=ignored'), query)
  }
})

test('an invalid Kanban board or source never becomes a default-board card link', () => {
  for (const invalid of ['board=', 'board=default', 'board=A', 'board=%00', 'board=' + 'a'.repeat(257),
    'kanbanSource=', 'kanbanSource=https://example.org/kanban', 'kanbanSource=//other/kanban']) {
    assert.equal(kanbanReaderQuery('id=shot&' + invalid), '')
  }
})
