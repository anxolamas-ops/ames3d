import {compilePhotoHouseBatches} from './photo-house-batches.mjs';

export function compilePhotoHouseBatchSet({batches, observationsSha256, buildings, observations, inventory, seedSpecs}) {
  const fail = message => {throw new Error(`photo house batch set: ${message}`);};
  if (!Array.isArray(batches) || !batches.length) fail('missing batches');
  const hamlets = new Set(), refs = new Set();
  for (const batch of batches) {
    if (!batch || typeof batch.hamlet !== 'string' || !batch.hamlet || hamlets.has(batch.hamlet)) fail('invalid or duplicate hamlet');
    if (!inventory.some(item => item.hamlet === batch.hamlet)) fail(`${batch.hamlet}: empty or unknown hamlet`);
    hamlets.add(batch.hamlet);
    if (!Array.isArray(batch.batches)) fail(`${batch.hamlet}: invalid batches`);
    for (const group of batch.batches) {
      if (!group || !Array.isArray(group.entries)) fail(`${batch.hamlet}: invalid entries`);
      for (const record of group.entries) {
        if (refs.has(record?.ref)) fail(`${record?.ref}: duplicate reference across batches`);
        refs.add(record?.ref);
      }
    }
  }
  let specs = seedSpecs;
  const retained = [], summaries = [];
  for (const batch of batches) {
    const compiled = compilePhotoHouseBatches({batch, observationsSha256, buildings, observations, inventory, seedSpecs: specs});
    specs = compiled.specs;
    retained.push(...compiled.retained);
    summaries.push(compiled.summary);
  }
  return {specs, retained, summaries};
}
