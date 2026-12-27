import { FACADE_TYPES } from './facade-select.mjs';

const REF = /^[A-Z0-9]+$/;
const HASH = /^[a-f0-9]{64}$/;
const CONFIDENCES = ['high', 'medium', 'low'];
const bool = value => typeof value === 'boolean';
const oneOf = values => value => values.includes(value);
const integer = (min, max) => value => Number.isInteger(value) && value >= min && value <= max;
const validators = {
  facade: oneOf(FACADE_TYPES),
  facadeColor: value => typeof value === 'string' && /^#[a-f0-9]{6}$/.test(value),
  floors: integer(1, 8),
  galeria: bool, parra: bool, pozo: bool, horreo: bool, stoneWall: bool,
  hedge: bool, potsFlowers: bool, firewood: bool, huerta: bool,
  entryStairs: oneOf(['none', 'front', 'side']),
  gate: oneOf(['none', 'metal', 'wood', 'stone_pillars']),
  shrubs: oneOf(['none', 'few', 'many']),
  roofType: oneOf(['gable', 'hipped', 'shed', 'flat']),
  roofCover: oneOf(['tile', 'slate', 'sheet']),
  chimneyCount: integer(0, 12),
  windowFrames: oneOf(['white', 'dark', 'wood']),
  windowLayout: oneOf(['regular', 'irregular', 'gallery', 'arcade']),
};
const keys = Object.keys(validators);
const own = (obj, key) => Object.hasOwn(obj, key);
const absentLegacy = (key, value) => value === false || value === 'none' || (key === 'floors' && value === 0);

function object(value, where) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new TypeError(`${where}: expected object`);
  }
}

function shape(value, required, optional, where) {
  object(value, where);
  for (const key of required) if (!own(value, key)) throw new TypeError(`${where}: missing ${key}`);
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) throw new TypeError(`${where}: unknown ${key}`);
  }
}

function reference(ref, where) {
  if (typeof ref !== 'string' || !REF.test(ref)) throw new TypeError(`${where}: invalid reference ${ref}`);
}

function source(ref, src, sha256) {
  if (src !== `fotos_catastro/${ref}.jpg`) throw new TypeError(`${ref}: invalid src`);
  if (typeof sha256 !== 'string' || !HASH.test(sha256)) throw new TypeError(`${ref}: invalid sha256`);
}

function confidence(value, where) {
  if (!CONFIDENCES.includes(value)) throw new TypeError(`${where}: invalid confidence`);
}

function attributeValue(key, value, where, legacy = false) {
  if (!own(validators, key)) throw new TypeError(`${where}: unknown attribute`);
  if (!(legacy && key === 'floors' && value === 0) && !validators[key](value)) {
    throw new TypeError(`${where}: invalid value`);
  }
}

function metadata(entry, where) {
  if (entry.dateLabel !== null && typeof entry.dateLabel !== 'string') throw new TypeError(`${where}: invalid dateLabel`);
  if (typeof entry.notes !== 'string') throw new TypeError(`${where}: invalid notes`);
}

function reviewAttribute(key, attr, where) {
  shape(attr, ['status', 'value', 'confidence'], [], where);
  if (!own(validators, key)) throw new TypeError(`${where}: unknown attribute`);
  if (attr.status === 'observed') {
    attributeValue(key, attr.value, where);
    confidence(attr.confidence, where);
  } else if (attr.status === 'unknown' || attr.status === 'occluded') {
    if (attr.value !== null || attr.confidence !== null) throw new TypeError(`${where}: unobserved value and confidence must be null`);
  } else {
    throw new TypeError(`${where}: invalid status`);
  }
}

function document(doc, where) {
  shape(doc, ['schemaVersion', 'entries'], [], where);
  if (doc.schemaVersion !== 1) throw new TypeError(`${where}: invalid schemaVersion`);
  object(doc.entries, `${where}.entries`);
  for (const ref of Object.keys(doc.entries)) reference(ref, where);
}

export function buildPhotoObservations({ photos, legacy, reviews }) {
  if (!Array.isArray(photos)) throw new TypeError('photos: expected array');
  document(legacy, 'legacy');
  document(reviews, 'reviews');
  const photoMap = new Map();
  for (const photo of photos) {
    shape(photo, ['ref', 'src', 'sha256'], [], 'photo');
    reference(photo.ref, 'photo');
    source(photo.ref, photo.src, photo.sha256);
    if (photoMap.has(photo.ref)) throw new TypeError(`${photo.ref}: duplicate photo`);
    photoMap.set(photo.ref, photo);
  }
  for (const ref of Object.keys(legacy.entries)) {
    if (!photoMap.has(ref)) throw new TypeError(`${ref}: legacy has no photo`);
  }
  for (const ref of Object.keys(reviews.entries)) {
    if (!photoMap.has(ref)) throw new TypeError(`${ref}: review has no photo`);
  }
  const entries = {};
  for (const ref of [...photoMap.keys()].sort()) {
    if (!own(legacy.entries, ref)) throw new TypeError(`${ref}: missing legacy entry`);
    const old = legacy.entries[ref];
    object(old, `${ref} legacy`);
    if (!own(old, 'confidence')) throw new TypeError(`${ref}: missing legacy confidence`);
    confidence(old.confidence, `${ref} legacy`);
    const attributes = {};
    for (const key of Object.keys(old)) {
      if (key !== 'confidence') attributeValue(key, old[key], `${ref}.${key}`, true);
    }
    for (const key of keys) {
      if (!own(old, key)) attributes[key] = { status: 'unknown', value: null, confidence: null };
      else if (absentLegacy(key, old[key])) {
        attributes[key] = { status: 'unknown', value: null, confidence: null, legacyValue: old[key], legacyConfidence: old.confidence };
      } else {
        attributes[key] = { status: 'inherited', value: old[key], confidence: null, legacyConfidence: old.confidence };
      }
    }
    const photo = photoMap.get(ref);
    let dateLabel = null, notes = '';
    if (own(reviews.entries, ref)) {
      const review = reviews.entries[ref];
      shape(review, ['sha256', 'dateLabel', 'notes', 'attributes'], [], `${ref} review`);
      metadata(review, `${ref} review`);
      if (review.sha256 !== photo.sha256) throw new TypeError(`${ref}: review sha256 mismatch`);
      object(review.attributes, `${ref} review attributes`);
      for (const [key, attr] of Object.entries(review.attributes)) {
        reviewAttribute(key, attr, `${ref}.${key}`);
        attributes[key] = { status: attr.status, value: attr.value, confidence: attr.confidence };
      }
      dateLabel = review.dateLabel;
      notes = review.notes;
    }
    entries[ref] = { source: { src: photo.src, sha256: photo.sha256 }, dateLabel, notes, attributes };
  }
  return validatePhotoObservations({ schemaVersion: 1, entries });
}

export function validatePhotoObservations(catalog) {
  document(catalog, 'catalog');
  for (const [ref, entry] of Object.entries(catalog.entries)) {
    shape(entry, ['source', 'dateLabel', 'notes', 'attributes'], [], ref);
    shape(entry.source, ['src', 'sha256'], [], `${ref}.source`);
    source(ref, entry.source.src, entry.source.sha256);
    metadata(entry, ref);
    shape(entry.attributes, keys, [], `${ref}.attributes`);
    for (const [key, attr] of Object.entries(entry.attributes)) {
      const where = `${ref}.${key}`;
      object(attr, where);
      if (attr.status === 'observed' || attr.status === 'occluded') {
        reviewAttribute(key, attr, where);
      } else if (attr.status === 'inherited') {
        shape(attr, ['status', 'value', 'confidence', 'legacyConfidence'], [], where);
        attributeValue(key, attr.value, where);
        if (absentLegacy(key, attr.value) || attr.confidence !== null) throw new TypeError(`${where}: invalid inherited value or confidence`);
        confidence(attr.legacyConfidence, where);
      } else if (attr.status === 'unknown') {
        shape(attr, ['status', 'value', 'confidence'], ['legacyValue', 'legacyConfidence'], where);
        if (attr.value !== null || attr.confidence !== null) throw new TypeError(`${where}: unknown value and confidence must be null`);
        if (own(attr, 'legacyValue') !== own(attr, 'legacyConfidence')) throw new TypeError(`${where}: incomplete legacy provenance`);
        if (own(attr, 'legacyValue')) {
          attributeValue(key, attr.legacyValue, where, true);
          if (!absentLegacy(key, attr.legacyValue)) throw new TypeError(`${where}: invalid legacyValue`);
          confidence(attr.legacyConfidence, where);
        }
      } else {
        throw new TypeError(`${where}: invalid status`);
      }
    }
  }
  return catalog;
}

export function compilePhotoBuildingParameters(catalog) {
  validatePhotoObservations(catalog);
  const result = {};
  for (const [ref, entry] of Object.entries(catalog.entries)) {
    const params = {};
    for (const key of ['floors', 'facade', 'facadeColor', 'windowFrames']) {
      const attr = entry.attributes[key];
      if (attr.status === 'observed' && ['high', 'medium'].includes(attr.confidence)) params[key] = attr.value;
    }
    for (const key of ['roofType', 'roofCover']) {
      const attr = entry.attributes[key];
      if (attr.status === 'observed' && attr.confidence === 'high') params[key] = attr.value;
    }
    result[ref] = params;
  }
  return result;
}
