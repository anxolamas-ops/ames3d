const REFERENCES = new Set(['8808620NH2580N', '8808621NH2580N', '8808622NH2580N']);

export function isVilarStone(building) {
  return building?.st?.m === 'G' && REFERENCES.has(building.ref);
}
