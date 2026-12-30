/// <reference path="../src/types/monaco-link-computer.d.ts" />
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TRANSCRIPT_FILE_EXTENSIONS,
  TRANSCRIPT_SPECIAL_FILENAMES,
  fileReferenceDisplayText,
  hasQualifiedTranscriptFileReference,
  isBareDomainTranscriptHref,
  isExternalTranscriptHref,
  isTranscriptFileLineHref,
  transcriptMediaSource,
  normalizeTranscriptHref,
  stripCandidateLocationSuffix,
  transcriptFileTargetFromHref,
  transcriptFileTargetFromText,
  transcriptImageFilePath,
  transcriptVideoFilePath,
} from '../src/lib/transcript-file-links'

const WORKSPACE_ROOT = '/repo'

test('HTML fragments select a view without changing file identity or line navigation', () => {
  for (const href of ['index.html#wide', '/repo/index.html#wide', 'file:///repo/index.html#wide']) {
    assert.deepEqual(transcriptFileTargetFromHref(href, WORKSPACE_ROOT), {
      filePath: 'index.html', target: { htmlFragment: 'wide' },
    })
    assert.equal(normalizeTranscriptHref(href), href)
  }
  assert.deepEqual(transcriptFileTargetFromHref('site/clip%23v2.HTM#section-2', WORKSPACE_ROOT), {
    filePath: 'site/clip#v2.HTM', target: { htmlFragment: 'section-2' },
  })
  assert.equal(transcriptFileTargetFromHref('index.html#L9C3', WORKSPACE_ROOT)?.target.lineNumber, 9)
  assert.equal(transcriptFileTargetFromHref('example.org/index.html#wide', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromHref('https://example.org/index.html#wide', WORKSPACE_ROOT), null)
})

test('explicit directory hrefs preserve bare names, roots and encoded spaces without inferring prose', () => {
  for (const [href, filePath] of [['gluten', 'gluten'], ['目录', '目录'], ['my%20folder', 'my folder'], ['.', '.'], ['./', '.'], ['/repo', '.'], ['file:///repo', '.']]) {
    assert.deepEqual(transcriptFileTargetFromHref(href!, WORKSPACE_ROOT), { filePath, target: {} })
  }
  assert.equal(transcriptFileTargetFromText('gluten', WORKSPACE_ROOT), null)
  for (const href of ['#section', 'javascript:alert(1)', 'data:text/html,test', 'bad%00name']) {
    assert.equal(transcriptFileTargetFromHref(href, WORKSPACE_ROOT), null)
  }
})

test('file URLs and relative hrefs decode percent escapes exactly once', () => {
  for (const prefix of ['file:///repo/', '']) {
    for (const [encoded, name] of [['a%20b', 'a b'], ['a%2520b', 'a%20b'], ['%E4%B8%AD%2525', '中%25']]) {
      assert.deepEqual(transcriptFileTargetFromHref(`${prefix}src/${encoded}.txt#L2`, WORKSPACE_ROOT), {
        filePath: `src/${name}.txt`,
        target: { lineNumber: 2, column: undefined, endColumn: undefined },
      })
    }
  }
})

test('Markdown file URLs preserve source anchors before URL normalization', () => {
  for (const prefix of ['file:///repo/', '/repo/', '']) {
    for (const suffix of ['#L371', '#L371-L372', '#L371-372']) {
      assert.deepEqual(transcriptFileTargetFromHref(`${prefix}src/cache.cpp${suffix}`, WORKSPACE_ROOT), {
        filePath: 'src/cache.cpp',
        target: { lineNumber: 371, column: undefined, endColumn: undefined },
      })
    }
  }
  assert.deepEqual(transcriptFileTargetFromHref('file:///repo/src/cache.cpp#L2C3-L4C5', WORKSPACE_ROOT), {
    filePath: 'src/cache.cpp',
    target: { lineNumber: 2, column: 3, endColumn: undefined },
  })
  assert.equal(transcriptFileTargetFromHref('javascript:alert(1)', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromHref('javascript:1.cpp:2', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromHref('https://example.com/cache.cpp#L371', WORKSPACE_ROOT), null)
})

test('transcript file-link vocabulary keeps the pinned extension and filename sets', () => {
  for (const extension of ['ts', 'tsx', 'md', 'py', 'jsonl', 'csv', 'tsv', 'sql', 'webp']) {
    assert.equal(TRANSCRIPT_FILE_EXTENSIONS.has(extension), true)
  }
  assert.equal(TRANSCRIPT_FILE_EXTENSIONS.has('exe'), false)
  for (const name of ['BUILD', 'BUCK', 'Dockerfile', 'Makefile', 'WORKSPACE']) {
    assert.equal(TRANSCRIPT_SPECIAL_FILENAMES.has(name), true)
  }
  assert.equal(TRANSCRIPT_SPECIAL_FILENAMES.has('makefile'), false)
})

test('transcript file targets resolve workspace-relative paths with locations', () => {
  assert.deepEqual(transcriptFileTargetFromText('src/lib/foo.ts:12:3', WORKSPACE_ROOT), {
    filePath: 'src/lib/foo.ts',
    target: { lineNumber: 12, column: 3, endColumn: undefined },
  })
  assert.deepEqual(transcriptFileTargetFromText('src/lib/foo.ts:12', WORKSPACE_ROOT), {
    filePath: 'src/lib/foo.ts',
    target: { lineNumber: 12, column: undefined, endColumn: undefined },
  })
  assert.deepEqual(transcriptFileTargetFromText('src/lib/foo.ts', WORKSPACE_ROOT), {
    filePath: 'src/lib/foo.ts',
    target: {},
  })
  assert.deepEqual(transcriptFileTargetFromText('src/lib/foo.ts:5:1-8', WORKSPACE_ROOT), {
    filePath: 'src/lib/foo.ts',
    target: { lineNumber: 5, column: 1, endColumn: 8 },
  })
  assert.deepEqual(transcriptFileTargetFromText('notes.txt:41:7-9', WORKSPACE_ROOT), {
    filePath: 'notes.txt',
    target: { lineNumber: 41, column: 7, endColumn: 9 },
  })
  assert.deepEqual(transcriptFileTargetFromText('output/predicates.csv:1', WORKSPACE_ROOT), {
    filePath: 'output/predicates.csv',
    target: { lineNumber: 1, column: undefined, endColumn: undefined },
  })
  assert.deepEqual(transcriptFileTargetFromText('src\\win\\foo.ts', WORKSPACE_ROOT), {
    filePath: 'src/win/foo.ts',
    target: {},
  })
  assert.deepEqual(transcriptFileTargetFromText('./rel/file.py', WORKSPACE_ROOT), {
    filePath: 'rel/file.py',
    target: {},
  })
})

test('transcript file targets resolve absolute paths inside the workspace', () => {
  assert.deepEqual(transcriptFileTargetFromText('/repo/src/app.ts', WORKSPACE_ROOT), {
    filePath: 'src/app.ts',
    target: {},
  })
  assert.deepEqual(transcriptFileTargetFromText('/repo/io%20proxy%E5%8F%91%E5%B8%83/ue_projects_export.txt', WORKSPACE_ROOT), {
    filePath: 'io proxy发布/ue_projects_export.txt',
    target: {},
  })
  assert.deepEqual(transcriptFileTargetFromText('/repo/io proxy发布/ue_projects_export.txt', WORKSPACE_ROOT), {
    filePath: 'io proxy发布/ue_projects_export.txt',
    target: {},
  })
})

test('explicit Markdown file hrefs do not depend on a file-type whitelist', () => {
  assert.deepEqual(transcriptFileTargetFromHref('/apsarapangu/disk6/wenzhuang/test/regress/query.q:11', WORKSPACE_ROOT), {
    filePath: 'apsarapangu/disk6/wenzhuang/test/regress/query.q',
    target: { lineNumber: 11, column: undefined, endColumn: undefined, globalRoot: true },
  })
  assert.deepEqual(transcriptFileTargetFromHref('regress/query.q:11', WORKSPACE_ROOT), {
    filePath: 'regress/query.q',
    target: { lineNumber: 11, column: undefined, endColumn: undefined },
  })
  assert.deepEqual(transcriptFileTargetFromHref('/repo/bin/tool:3', WORKSPACE_ROOT), {
    filePath: 'bin/tool',
    target: { lineNumber: 3, column: undefined, endColumn: undefined },
  })
  assert.deepEqual(transcriptFileTargetFromHref('file:///repo/src/tool', WORKSPACE_ROOT), {
    filePath: 'src/tool',
    target: {},
  })
  assert.equal(transcriptFileTargetFromHref('https://example.com/query.q', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromHref('//example.com/query.q', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromHref('//example.com/query.ts:12', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromHref('#result', WORKSPACE_ROOT), null)
})

test('transcript file targets fall back to global workspace files outside the workspace', () => {
  assert.deepEqual(transcriptFileTargetFromText('/opt/external/app.ts:7', WORKSPACE_ROOT), {
    filePath: 'opt/external/app.ts',
    target: { lineNumber: 7, column: undefined, endColumn: undefined, globalRoot: true },
  })
  assert.deepEqual(transcriptFileTargetFromText('/opt/external/app.ts', WORKSPACE_ROOT), {
    filePath: 'opt/external/app.ts',
    target: { globalRoot: true },
  })
})

test('transcript file targets accept bare names and special filenames', () => {
  assert.deepEqual(transcriptFileTargetFromText('foo.ts', WORKSPACE_ROOT), {
    filePath: 'foo.ts',
    target: {},
  })
  assert.deepEqual(transcriptFileTargetFromText('README.md', WORKSPACE_ROOT), {
    filePath: 'README.md',
    target: {},
  })
  assert.deepEqual(transcriptFileTargetFromText('Makefile', WORKSPACE_ROOT), {
    filePath: 'Makefile',
    target: {},
  })
  assert.deepEqual(transcriptFileTargetFromText('src/Makefile', WORKSPACE_ROOT), {
    filePath: 'src/Makefile',
    target: {},
  })
  assert.deepEqual(transcriptFileTargetFromText('./Makefile', WORKSPACE_ROOT), {
    filePath: 'Makefile',
    target: {},
  })
  assert.deepEqual(transcriptFileTargetFromText('path/to/BUILD:5', WORKSPACE_ROOT), {
    filePath: 'path/to/BUILD',
    target: { lineNumber: 5, column: undefined, endColumn: undefined },
  })
})

test('inline file inference preserves extension-pair shorthand instead of linking its last extension', () => {
  for (const reference of [
    'metastore/meta_store_base.h/.cpp',
    'src/time_oracle_client.h/.cpp',
    'src/async_http_server.h/.cpp',
    'meta_store_base.h/.cpp',
    '/repo/src/header.hpp/.cc/.cpp:12',
    'src\\header.h\\.cpp',
    'src/header.h%2F.cpp',
  ]) {
    assert.equal(transcriptFileTargetFromText(reference, WORKSPACE_ROOT), null, reference)
    assert.equal(hasQualifiedTranscriptFileReference(reference), false, reference)
  }

  for (const reference of ['src/header.h', 'src/header.cpp', 'src.v2/header.cpp', '.config/.cpp']) {
    assert.deepEqual(transcriptFileTargetFromText(reference, WORKSPACE_ROOT), {
      filePath: reference,
      target: {},
    })
  }
  // Explicit Markdown links establish identity, even for unusual literal paths.
  assert.deepEqual(transcriptFileTargetFromHref('src/header.h/.cpp', WORKSPACE_ROOT), {
    filePath: 'src/header.h/.cpp',
    target: {},
  })
})

test('transcript file targets reject external, unknown, and unqualified references', () => {
  assert.equal(transcriptFileTargetFromText('https://example.com/x.ts', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromText('example.com/x.ts', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromText('sub.example.com:8080/page?q=1', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromText('/etc/hosts', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromText('../outside/x.ts', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromText('~/notes.md', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromText('foo.unknownext', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromText('regress/query.q:11', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromText('#anchor', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromText('', WORKSPACE_ROOT), null)
  assert.equal(transcriptFileTargetFromText('   ', WORKSPACE_ROOT), null)
})

test('stripCandidateLocationSuffix removes only recognized location suffixes', () => {
  assert.equal(stripCandidateLocationSuffix('src/foo.ts:12:3'), 'src/foo.ts')
  assert.equal(stripCandidateLocationSuffix('notes.txt:41:7-9'), 'notes.txt')
  assert.equal(stripCandidateLocationSuffix('a/b/c.rs:7'), 'a/b/c.rs')
  assert.equal(stripCandidateLocationSuffix('hello:12'), 'hello')
  assert.equal(stripCandidateLocationSuffix('plain'), 'plain')
})

test('fileReferenceDisplayText shows the basename with a location only after line 1', () => {
  assert.equal(fileReferenceDisplayText('src/a%20b.txt', 2), 'a%20b.txt:2')
  assert.equal(fileReferenceDisplayText('src/a%20b.datafile'), 'a%20b.datafile')
  assert.equal(fileReferenceDisplayText('src/lib/foo.ts', 12), 'foo.ts:12')
  assert.equal(fileReferenceDisplayText('src/lib/foo.ts', 1), 'foo.ts')
  assert.equal(fileReferenceDisplayText('src/lib/foo.ts'), 'foo.ts')
  assert.equal(fileReferenceDisplayText('src/lib/foo.ts:12:3'), 'foo.ts')
  assert.equal(fileReferenceDisplayText('src\\win\\foo.ts', 4), 'foo.ts:4')
})

test('qualified transcript file references require a path qualifier or location', () => {
  assert.equal(hasQualifiedTranscriptFileReference('src/foo.ts'), true)
  assert.equal(hasQualifiedTranscriptFileReference('foo.ts:12'), true)
  assert.equal(hasQualifiedTranscriptFileReference('/abs/foo.ts'), true)
  assert.equal(hasQualifiedTranscriptFileReference('~/foo.ts'), true)
  assert.equal(hasQualifiedTranscriptFileReference('../foo.ts'), true)
  assert.equal(hasQualifiedTranscriptFileReference('src/Makefile'), true)
  assert.equal(hasQualifiedTranscriptFileReference('foo.ts'), false)
  assert.equal(hasQualifiedTranscriptFileReference('./foo.ts'), false)
  assert.equal(hasQualifiedTranscriptFileReference('Makefile'), false)
  assert.equal(hasQualifiedTranscriptFileReference('foo.unknownext'), false)
  assert.equal(hasQualifiedTranscriptFileReference(''), false)
  assert.equal(hasQualifiedTranscriptFileReference('  '), false)
})

test('bare domain transcript hrefs require a host, tld, and location', () => {
  assert.equal(isBareDomainTranscriptHref('example.com/x'), true)
  assert.equal(isBareDomainTranscriptHref('example.com:8080/x?q'), true)
  assert.equal(isBareDomainTranscriptHref('sub.example.com/'), true)
  assert.equal(isBareDomainTranscriptHref('examplecom'), false)
  assert.equal(isBareDomainTranscriptHref('/path/file'), false)
  assert.equal(isBareDomainTranscriptHref('localhost:3000/x'), false)
  assert.equal(isBareDomainTranscriptHref('a.b'), false)
  assert.equal(isBareDomainTranscriptHref('example.com'), false)
})

test('normalizeTranscriptHref upgrades bare domain hrefs only', () => {
  assert.equal(normalizeTranscriptHref('example.com/page'), 'https://example.com/page')
  assert.equal(normalizeTranscriptHref('  example.com/x  '), 'https://example.com/x')
  assert.equal(normalizeTranscriptHref('https://example.com'), 'https://example.com')
  assert.equal(normalizeTranscriptHref('src/foo.ts'), 'src/foo.ts')
})

test('external transcript hrefs keep file-line references internal', () => {
  assert.equal(isExternalTranscriptHref('https://example.com'), true)
  assert.equal(isExternalTranscriptHref('example.com/page'), true)
  assert.equal(isExternalTranscriptHref('mailto:a@b.c'), true)
  assert.equal(isExternalTranscriptHref('ftp://x/y'), true)
  assert.equal(isExternalTranscriptHref('//example.com/query.q'), true)
  assert.equal(isExternalTranscriptHref('//example.com/query.ts:12'), true)
  assert.equal(isExternalTranscriptHref('file:///repo/src/foo.ts'), false)
  assert.equal(isExternalTranscriptHref('C:/repo/src/foo.ts'), false)
  assert.equal(isExternalTranscriptHref('C:\\repo\\src\\foo.ts'), false)
  assert.equal(isExternalTranscriptHref('src/foo.ts:12'), false)
  assert.equal(isExternalTranscriptHref('src/foo.ts'), false)
  assert.equal(isExternalTranscriptHref('example.com/x.ts:12'), false)
})

test('file-line transcript hrefs require a recognized path with a line number', () => {
  assert.equal(isTranscriptFileLineHref('src/foo.ts:12'), true)
  assert.equal(isTranscriptFileLineHref('notes.txt:1'), true)
  assert.equal(isTranscriptFileLineHref('/repo/io%20proxy%E5%8F%91%E5%B8%83/notes.txt:2'), true)
  assert.equal(isTranscriptFileLineHref('path/to/BUILD:5'), true)
  assert.equal(isTranscriptFileLineHref('src/foo.ts'), false)
  assert.equal(isTranscriptFileLineHref('example.com/x:12'), false)
})

test('transcript image detection covers rendered preview image formats including svg', () => {
  assert.equal(transcriptImageFilePath('a/b.png'), true)
  assert.equal(transcriptImageFilePath('x.JPG'), true)
  assert.equal(transcriptImageFilePath('y.jpeg'), true)
  assert.equal(transcriptImageFilePath('z.gif'), true)
  assert.equal(transcriptImageFilePath('w.webp'), true)
  assert.equal(transcriptImageFilePath('v.svg'), true)
  assert.equal(transcriptImageFilePath('icon.avif'), true)
  assert.equal(transcriptImageFilePath('icon.bmp'), true)
  assert.equal(transcriptImageFilePath('icon.ico'), true)
  assert.equal(transcriptImageFilePath('u.md'), false)
})

test('transcript video detection covers supported local and remote video sources and rejects unsafe schemes', () => {
  for (const extension of ['mp4', 'm4v', 'webm', 'mov', 'ogv']) {
    assert.equal(TRANSCRIPT_FILE_EXTENSIONS.has(extension), true)
    assert.equal(transcriptVideoFilePath(`clips/demo.${extension}`), true)
    assert.equal(transcriptVideoFilePath(`clips/demo.${extension.toUpperCase()}`), true)
  }
  assert.equal(transcriptVideoFilePath('clips/demo.png'), false)
  assert.equal(transcriptVideoFilePath('clips/demo.mp4.txt'), false)

  assert.deepEqual(transcriptMediaSource('https://cdn.example.com/path/bee.mp4?sig=1#t=2'), { kind: 'video', remote: true })
  assert.deepEqual(transcriptMediaSource('http://media.example.test/demo.webm'), { kind: 'video', remote: true })
  assert.deepEqual(transcriptMediaSource('file:///repo/demo.mp4'), { kind: 'video', remote: false })

  for (const source of [
    './output/preview.mp4',
    '访花 01.MP4',
    '/repo/output/clip.webm',
    'file:///repo/output/clip%2001.mov',
    '../outside/clip.mp4',
    'https://cdn.example.com/preview.ogv?v=2',
  ]) {
    assert.equal(transcriptMediaSource(source)?.kind, 'video', source)
  }

  for (const source of [
    '',
    '#section',
    './cover.png',
    'src/clip.mp4:12',
    'https://cdn.example.com/cover.png',
    'javascript:alert(1).mp4',
    'data:video/mp4;base64,AAAA',
    'mailto:test@example.com/clip.mp4',
  ]) {
    assert.equal(transcriptMediaSource(source), undefined, source)
  }
})

test('audio embeds accept local paths and HTTP media without treating them as video', () => {
  for (const extension of ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus']) {
    assert.equal(TRANSCRIPT_FILE_EXTENSIONS.has(extension), true)
    const file = `./旁白 01.${extension.toUpperCase()}`
    assert.deepEqual(transcriptMediaSource(file), { kind: 'audio', remote: false })
    assert.equal(transcriptVideoFilePath(file), false)
  }
  assert.deepEqual(transcriptMediaSource('file:///repo/voice%201.mp3'), { kind: 'audio', remote: false })
  assert.deepEqual(transcriptMediaSource('https://example.org/voice.mp3?v=2#t=4'), { kind: 'audio', remote: true })
  for (const source of ['voice.wav.txt', 'voice.wav:8', 'javascript:alert(1).mp3', 'data:audio/wav;base64,AAAA']) {
    assert.equal(transcriptMediaSource(source), undefined, source)
  }
})
