import { isCatalogView } from './view-catalog.mjs';

export function updateViewerParam(href, name, value) {
  const url = new URL(href);
  if (value === null || value === undefined) url.searchParams.delete(name);
  else url.searchParams.set(name, String(value));
  return url.href;
}

// Vistas nomeadas e validadas. Non se aceptan coordenadas nin identificadores libres.
export const STARTUP_VIEW = 'startup';
export const HOME_ACCESS_VIEW = 'home-access';

export function parseView(value) {
  return value === HOME_ACCESS_VIEW ? HOME_ACCESS_VIEW : STARTUP_VIEW;
}

export function viewFromSearch(search) {
  return parseView(new URLSearchParams(search).get('view'));
}

// Calquera id do catálogo pechado é válido; ausente ou descoñecido cae no inicio seguro.
export function goToView(search) {
  const raw = new URLSearchParams(search).get('view');
  return isCatalogView(raw) ? raw : STARTUP_VIEW;
}

// Contorno xenérico das vivendas: activo por defecto; ?houseSurroundings=off desactívao.
export function houseSurroundingsEnabled(search) {
  return new URLSearchParams(search).get('houseSurroundings') !== 'off';
}

export { groundContactOptions } from './ground-contact.mjs';
