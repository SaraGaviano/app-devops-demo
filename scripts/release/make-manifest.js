#!/usr/bin/env node
'use strict';
// Genera il manifest del pacchetto: parte da release/manifest.json (CHG e feature dichiarate nel repo)
// e aggiunge digest dell'artefatto, build e data. Il file prodotto e' immutabile (viaggia con l'artefatto).
const fs = require('node:fs');
const crypto = require('node:crypto');

function sha256File(p) { return `sha256:${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`; }

function buildManifest({ declared, digest, version, buildId, sourceSha = 'local', now = new Date() }) {
  if (!declared || !Array.isArray(declared.change_ids) || declared.change_ids.length === 0) {
    throw new Error('release/manifest.json: change_ids vuoto o mancante');
  }
  return {
    package_id: `pkg-${version}-${digest.replace('sha256:', '').slice(0, 12)}`,
    version,
    artifact_digest: digest,
    build_id: String(buildId),
    source_sha: String(sourceSha),
    feature_ids: declared.feature_ids || [],
    change_ids: declared.change_ids,
    created_at: now.toISOString(),
    test_evidence_refs: [],
  };
}

if (require.main === module) {
  const [declaredPath, artifactPath, version, outPath] = process.argv.slice(2);
  if (!declaredPath || !artifactPath || !version || !outPath) {
    console.error('uso: make-manifest.js <release/manifest.json> <artefatto.tgz> <versione> <out.json>');
    process.exit(13);
  }
  const m = buildManifest({
    declared: JSON.parse(fs.readFileSync(declaredPath, 'utf8')),
    digest: sha256File(artifactPath),
    version,
    buildId: process.env.GITHUB_RUN_ID || 'local',
    sourceSha: process.env.GITHUB_SHA || 'local',
  });
  fs.writeFileSync(outPath, `${JSON.stringify(m, null, 2)}\n`);
  console.log(`Manifest ${m.package_id} (${m.artifact_digest})`);
}

module.exports = { buildManifest, sha256File };
