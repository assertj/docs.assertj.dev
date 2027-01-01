'use strict'

const assert = require('node:assert')
const { test } = require('node:test')
const ContentCatalog = require('@antora/content-classifier/content-catalog')
const produceRedirects = require('@antora/redirect-producer')
const { addVersionlessAliases, outdated, releasedLines, versionSegment } = require('./latest-patch')

const bucket = (name, refname, tag = refname) => ({ name, origins: [{ refname, tag }] })
const branch = (name, refname) => ({ name, origins: [{ refname, branch: refname }] })
const dropped = (buckets) => outdated(buckets).map(({ origin }) => origin.refname).sort()

test('drops all but the highest patch of a line', () => {
  const tags = [8, 0, 10, 2].map((patch) => bucket('core', `assertj-build-3.27.${patch}`))
  assert.deepStrictEqual(dropped(tags), ['assertj-build-3.27.0', 'assertj-build-3.27.2', 'assertj-build-3.27.8'])
})

test('keeps the latest patch of each line and of each component', () => {
  const tags = [
    bucket('core', 'assertj-build-3.27.8'),
    bucket('core', 'assertj-build-4.0.0'),
    bucket('guava', 'assertj-build-3.27.1'),
  ]
  assert.deepStrictEqual(dropped(tags), [])
})

test('drops milestones and release candidates once something newer is tagged', () => {
  const tag = (version) => bucket('core', `assertj-build-${version}`)
  assert.deepStrictEqual(dropped([tag('4.0.0-M2'), tag('4.0.0-M10'), tag('4.0.0-M1')]), [
    'assertj-build-4.0.0-M1',
    'assertj-build-4.0.0-M2',
  ])
  assert.deepStrictEqual(dropped([tag('4.0.0-RC1'), tag('4.0.0-M2')]), ['assertj-build-4.0.0-M2'])
  assert.deepStrictEqual(dropped([tag('4.0.0'), tag('4.0.0-RC1')]), ['assertj-build-4.0.0-RC1'])
  assert.deepStrictEqual(dropped([tag('4.0.1-M1'), tag('4.0.0')]), ['assertj-build-4.0.0'])
})

test('leaves refs that do not end in a version alone', () => {
  const refs = [
    bucket('core', 'assertj-build-4.0.1'),
    bucket('core', 'assertj-build-4.0.2-beta'),
    branch('core', 'main'),
    branch('core', '4.0.x'),
    branch('core', '3.x'),
  ]
  assert.deepStrictEqual(dropped(refs), [])
})

test('treats a branch that ends in a version like a tag', () => {
  const refs = [branch('core', 'antora/3.27.8'), branch('core', 'antora/3.27.9'), bucket('core', 'assertj-build-3.27.7')]
  assert.deepStrictEqual(dropped(refs), ['antora/3.27.8', 'assertj-build-3.27.7'])
  assert.deepStrictEqual(dropped([branch('core', 'antora/3.27.9'), bucket('core', 'assertj-build-3.27.10')]), [
    'antora/3.27.9',
  ])
})

test('prefers the branch over the tag of the same version', () => {
  const tag = bucket('core', 'assertj-build-3.27.9')
  const backport = branch('core', 'antora/3.27.9')
  assert.deepStrictEqual(dropped([tag, backport]), ['assertj-build-3.27.9'])
  assert.deepStrictEqual(dropped([backport, tag]), ['assertj-build-3.27.9'])
})

test('handles refs that share a bucket because they declare the same version', () => {
  const tag = { refname: 'assertj-build-3.27.9', tag: 'assertj-build-3.27.9' }
  const backport = { refname: 'antora/3.27.9', branch: 'antora/3.27.9' }
  const shared = { name: 'core', origins: [tag, backport] }
  assert.deepStrictEqual(outdated([shared]), [{ bucket: shared, origin: tag, rank: [9, 2, 0, 0] }])
})

test('publishes a release under major.minor', () => {
  assert.strictEqual(versionSegment({ version: '3.27.8' }), '3.27')
})

test('publishes a milestone or release candidate under major.minor', () => {
  assert.strictEqual(versionSegment({ version: '4.0.0-M1', prerelease: true }), '4.0')
  assert.strictEqual(versionSegment({ version: '4.0.0-RC2', prerelease: true }), '4.0')
})

const segments = (versions) => versions.map((it) => versionSegment(it, releasedLines(versions)))

test('publishes a snapshot under major.minor while its line has no release', () => {
  const versions = [{ version: '4.0.0', prerelease: '-SNAPSHOT' }, { version: '3.27.8' }]
  assert.deepStrictEqual(segments(versions), ['4.0', '3.27'])
})

test('publishes a snapshot next to its line once that has a release, milestone or release candidate', () => {
  const snapshot = (version) => ({ version, prerelease: '-SNAPSHOT' })
  assert.deepStrictEqual(segments([snapshot('3.27.9'), { version: '3.27.8' }]), ['3.27-SNAPSHOT', '3.27'])
  assert.deepStrictEqual(segments([{ version: '4.0.0-M2', prerelease: true }, snapshot('4.0.0')]), [
    '4.0',
    '4.0-SNAPSHOT',
  ])
})

test('leaves unversioned components alone', () => {
  assert.strictEqual(versionSegment({ version: '' }), undefined)
})

test('adds versionless aliases for the pages of the latest release only', () => {
  const page = (component, version, relative, out = {}) => ({ src: { component, version, module: 'ROOT', relative }, out })
  const pages = [
    page('core', '3.27.8', 'index.adoc'),
    page('core', '3.27.8', 'guide/soft.adoc'),
    page('core', '3.27.8', 'unpublished.adoc', null),
    page('core', '4.0.0', 'index.adoc'),
    page('swing', '', 'index.adoc'),
    page('next', '1.0.0', 'index.adoc'),
    page('milestone', '2.0.0-M1', 'index.adoc'),
  ]
  const javadoc = { src: { component: 'core', version: '3.27.8', family: 'attachment', relative: 'api/index.html' } }
  const added = []
  addVersionlessAliases({
    getComponents: () => [
      { name: 'core', latest: { version: '3.27.8' } },
      { name: 'swing', latest: { version: '' } },
      { name: 'next', latest: { version: '1.0.0', prerelease: '-SNAPSHOT' } },
      { name: 'milestone', latest: { version: '2.0.0-M1', prerelease: true } },
    ],
    findBy: ({ component, version }) => pages.filter(({ src }) => src.component === component && src.version === version),
    getById: ({ component, version, family, relative }) =>
      family === 'attachment' && relative === 'api/index.html' && component === 'core' && version === '3.27.8'
        ? javadoc
        : undefined,
    addFile: (file) => added.push(file),
  })
  const alias = (relative) => ({ component: 'core', version: '', module: 'ROOT', family: 'alias', relative })
  assert.deepStrictEqual(added, [
    { src: alias('index.adoc'), rel: pages[0] },
    { src: alias('guide/soft.adoc'), rel: pages[1] },
    { src: alias('api/index.adoc'), rel: javadoc },
  ])
})

test('publishes versionless static redirects to the latest versioned pages and Javadoc entry point', () => {
  const catalog = new ContentCatalog({ urls: { htmlExtensionStyle: 'indexify' } })
  catalog.registerComponentVersion('core', '3.27.8', { versionSegment: '3.27' })
  catalog.registerComponentVersion('core', '4.0.0', { versionSegment: '4.0', prerelease: '-SNAPSHOT' })
  const page = (module, relative) => catalog.addFile({
    src: { component: 'core', version: '3.27.8', module, family: 'page', relative },
  })
  page('ROOT', 'index.adoc')
  page('guide', 'soft.adoc')
  catalog.addFile({
    src: { component: 'core', version: '3.27.8', module: 'ROOT', family: 'attachment', relative: 'api/index.html' },
    out: { path: 'core/3.27/api/index.html' },
    pub: { url: '/core/3.27/api/' },
  })

  addVersionlessAliases(catalog)
  const aliases = catalog.findBy({ family: 'alias' })
  produceRedirects({ site: { url: 'https://docs.example.com' }, urls: { redirectFacility: 'static', htmlExtensionStyle: 'indexify' } }, aliases)

  assert.deepStrictEqual(aliases.map(({ pub, rel }) => [pub.url, rel.pub.url]), [
    ['/core/', '/core/3.27/'],
    ['/core/guide/soft/', '/core/3.27/guide/soft/'],
    ['/core/api/', '/core/3.27/api/'],
  ])
  for (const alias of aliases) {
    assert.match(alias.contents.toString(), /<meta http-equiv="refresh"/)
  }
})
