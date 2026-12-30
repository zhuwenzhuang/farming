import assert from 'node:assert/strict'
import test from 'node:test'
import type { Element, Root } from 'hast'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { hastContainsEmbeddedMedia, rehypeTranscriptImages } from '../src/components/code/transcript-images'
import { appendMediaRetryParam } from '../src/components/MediaPlayer'
import { transcriptMediaSource, transcriptImageFilePath } from '../src/lib/transcript-file-links'

function transformMarkdown(markdown: string): Root {
  const processor = unified()
    .use(remarkParse)
    .use(remarkRehype)
    .use(rehypeTranscriptImages, {
      resolve(source: string, embedded: boolean) {
        if (embedded && transcriptMediaSource(source)) return ''
        if (transcriptImageFilePath(source)) return `/raw/${source.replace(/^\.\//, '')}`
        return embedded ? source : ''
      },
      isPlayable: source => Boolean(transcriptMediaSource(source)),
      fallback: (source: string) => source,
    })
  const parsed = processor.parse(markdown)
  return processor.runSync(parsed) as Root
}

function elementsOf(tree: Root): Element[] {
  return tree.children.filter((node): node is Element => node.type === 'element')
}

test('appendMediaRetryParam preserves existing queries and media fragments', () => {
  assert.equal(appendMediaRetryParam('/api/files/raw?rootId=a&path=clip.mp4', 123), '/api/files/raw?rootId=a&path=clip.mp4&retry=123')
  assert.equal(appendMediaRetryParam('https://cdn.example.test/clip.mp4', 456), 'https://cdn.example.test/clip.mp4?retry=456')
  assert.equal(appendMediaRetryParam('https://cdn.example.test/clip.mp4#t=2', 789), 'https://cdn.example.test/clip.mp4?retry=789#t=2')
  assert.equal(appendMediaRetryParam('https://cdn.example.test/clip.mp4?sig=1#t=2', 999), 'https://cdn.example.test/clip.mp4?sig=1&retry=999#t=2')
})

test('a narration stays out of the gallery and ordinary audio links stay links', () => {
  const [player, links] = elementsOf(transformMarkdown(
    '![中文旁白](./voice.mp3)\n\n[WAV](./voice.wav) · [MP3](./voice.mp3)',
  ))
  assert.equal(player?.data?.transcriptBlockMedia, true)
  assert.equal(player?.data?.transcriptGallery, undefined)
  assert.equal(links?.data?.transcriptBlockMedia, undefined)
  assert.equal(links?.data?.transcriptGallery, undefined)
})

test('embedded videos mark block-media paragraphs without entering the image gallery', () => {
  const tree = transformMarkdown([
    '[正常速度](./clip.mp4) · [慢放](./slow.mp4)',
    '',
    '![修正后的低清样片](./clip.mp4)',
  ].join('\n'))
  const [linksParagraph, videoParagraph] = elementsOf(tree)
  assert.equal(linksParagraph?.tagName, 'p')
  assert.equal(linksParagraph?.data?.transcriptBlockMedia, undefined)
  assert.equal(linksParagraph?.data?.transcriptGallery, undefined)

  assert.equal(videoParagraph?.tagName, 'p')
  assert.equal(videoParagraph?.data?.transcriptBlockMedia, true)
  assert.equal(videoParagraph?.data?.transcriptGallery, undefined)
  assert.equal(hastContainsEmbeddedMedia(videoParagraph, source => Boolean(transcriptMediaSource(source))), true)
})

test('embedded videos split image groups in reading order and keep video-only lists intact', () => {
  const tree = transformMarkdown([
    '![Frame A](./a.png)',
    '',
    '![Clip](./clip.mp4)',
    '',
    '![Frame B](./b.png)',
    '',
    '- ![Clip 1](./one.mp4)',
    '- ![Clip 2](./two.mp4)',
  ].join('\n'))
  const [imgA, videoP, imgB, list] = elementsOf(tree)
  assert.deepEqual(imgA?.data?.transcriptGallery?.items?.map(item => item.label), ['Frame A'])
  assert.equal(videoP?.data?.transcriptBlockMedia, true)
  assert.equal(videoP?.data?.transcriptGallery, undefined)
  assert.deepEqual(imgB?.data?.transcriptGallery?.items?.map(item => item.label), ['Frame B'])
  assert.equal(list?.tagName, 'ul')
})

test('a paragraph mixing image references and an embedded video preserves both contracts', () => {
  const tree = transformMarkdown('先看[封面](./cover.png)，再看 ![样片](./clip.mp4)')
  const [paragraph] = elementsOf(tree)
  assert.equal(paragraph?.data?.transcriptBlockMedia, true)
  assert.equal(paragraph?.data?.transcriptGallery?.prose, true)
  assert.deepEqual(paragraph?.data?.transcriptGallery?.items?.map(item => item.label), ['封面'])
})
