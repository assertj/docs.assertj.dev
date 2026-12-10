// Modified version of https://github.com/spring-io/antora-extensions/blob/main/lib/latest-version-extension.js
// SPDX-License-Identifier: Apache-2.0

'use strict'

const RefRx = /(\d+)\.(\d+)\.(\d+)(?:-(M|RC)(\d+))?$/
const VersionRx = /^(\d+\.\d+)\.\d+(?:-(?:M|RC)\d+)?$/

/**
 * Publishes only the newest release (milestone, RC or patch) of each major.minor line of a component,
 * under /<major>.<minor>. A release is a tag or branch whose name ends in its version.
 * The pages of the latest release of a component are also reachable under /current.
 * Must be registered before the collector extension so that dropped refs are never built.
 */
module.exports.register = function () {
  const logger = this.getLogger('latest-patch')
  this.once('contentAggregated', ({ contentAggregate }) => {
    for (const { bucket, origin } of outdated(contentAggregate)) {
      logger.info(`Skipping ${bucket.name} ${origin.refname}: not the newest release of its line`)
      // refs that declare the same version share a bucket, so remove this ref's part of it
      bucket.origins.splice(bucket.origins.indexOf(origin), 1)
      bucket.files = bucket.files.filter((file) => file.src.origin !== origin)
      if (!bucket.origins.length) contentAggregate.splice(contentAggregate.indexOf(bucket), 1)
    }
  })
  this.once('componentsRegistered', ({ contentCatalog }) => {
    for (const component of contentCatalog.getComponents()) {
      const released = releasedLines(component.versions)
      for (const componentVersion of component.versions) {
        const segment = versionSegment(componentVersion, released)
        if (segment) componentVersion.versionSegment = segment
      }
    }
  })
  this.once('contentClassified', ({ contentCatalog }) => addCurrentAliases(contentCatalog))
}

// Redirects /<component>/current/<page> to that page of the component's latest release, for links that should not
// name a version. Antora's urls.latest_version_segment only redirects the start page when redirect_facility is static.
// The start page of the Javadoc is redirected as well: /<component>/current/api/
function addCurrentAliases (contentCatalog) {
  for (const { name: component, latest } of contentCatalog.getComponents()) {
    if (!latest.version || latest.prerelease) continue
    for (const page of contentCatalog.findBy({ component, version: latest.version, family: 'page' })) {
      if (!page.out) continue
      const { module, relative } = page.src
      contentCatalog.addFile({ src: { component, version: 'current', module, family: 'alias', relative }, rel: page })
    }
    const id = { component, version: latest.version, module: 'ROOT', family: 'attachment', relative: 'api/index.html' }
    const javadoc = contentCatalog.getById(id)
    if (javadoc) contentCatalog.addFile({ src: { ...id, version: 'current', family: 'alias', relative: 'api/index.adoc' }, rel: javadoc })
  }
}

// 3.27.8 and 4.0.0-M1 => 3.27 and 4.0, so a line keeps its URL from the first milestone on.
// 4.0.0 with prerelease -SNAPSHOT => 4.0 too, so links to a line work before its first release (released Javadoc
// links to its own line), unless a release of that line is published: then 4.0-SNAPSHOT, so they cannot collide.
function versionSegment ({ version, prerelease }, released = new Set()) {
  const line = version.match(VersionRx)?.[1]
  return line && (isSnapshot({ prerelease }) && released.has(line) ? line + prerelease : line)
}

// the major.minor lines of a component that a release, milestone or release candidate is published for
function releasedLines (versions) {
  return new Set(versions.filter((it) => !isSnapshot(it)).map((it) => versionSegment(it)))
}

function isSnapshot ({ prerelease }) {
  return typeof prerelease === 'string'
}

// Returns the refs (a bucket and one of its origins) that are not the newest release of their component's major.minor line.
// Only refs whose name ends in a version take part: tags like assertj-build-3.27.8 and branches like
// antora/3.27.8, but not main, 3.x or 4.0.x.
function outdated (buckets) {
  const latest = new Map()
  const result = []
  for (const bucket of buckets) {
    for (const origin of bucket.origins) {
      const match = origin.refname.match(RefRx)
      if (!match) continue
      const key = `${bucket.name}@${match[1]}.${match[2]}`
      const ref = { bucket, origin, rank: rankOf(match, origin.tag) }
      const previous = latest.get(key)
      if (previous && compare(previous.rank, ref.rank) > 0) {
        result.push(ref)
        continue
      }
      if (previous) result.push(previous)
      latest.set(key, ref)
    }
  }
  return result
}

// orders 4.0.0-M1 < 4.0.0-M2 < 4.0.0-RC1 < 4.0.0 < 4.0.1; for the same version, a branch beats a tag
// because a branch like antora/3.27.9 exists to add or fix the docs of that release
function rankOf ([, , , patch, type, number = 0], tag) {
  return [Number(patch), ['M', 'RC', undefined].indexOf(type), Number(number), tag ? 0 : 1]
}

function compare (a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]
}

module.exports.outdated = outdated
module.exports.addCurrentAliases = addCurrentAliases
module.exports.versionSegment = versionSegment
module.exports.releasedLines = releasedLines
