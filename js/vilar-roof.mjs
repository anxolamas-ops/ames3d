export function isVilarRoof(building, roof) {
  return building.ref === '8808621NH2580N' && building.main === false && building.eave === 52.89
    && roof.length === 7 && roof[0] === 6.5 && roof[1] === -777.85
    && roof[2] === 3.27 && roof[3] === 2.82 && roof[4] === -0.0169
    && roof[5] === 'f' && roof[6] === 52.89;
}

export function vilarRoof(building, roof) {
  return isVilarRoof(building, roof) ? [...roof.slice(0, 5), 's', 53.54] : roof;
}

export function isVilarFlatTileRoof(building, roof) {
  if (roof[5] !== 'f') return false;
  if (building.ref === '8808621NH2580N' && building.main === true && building.eave === 52.87) {
    return (roof[0] === 8.51 && roof[1] === -772.35) || (roof[0] === 6.47 && roof[1] === -772.66);
  }
  if (building.ref === '8808620NH2580N' && building.main === false && building.eave === 52.79) {
    return (roof[0] === 6.44 && roof[1] === -791.89) || (roof[0] === 4.44 && roof[1] === -788.89);
  }
  return building.ref === '8808620NH2580N' && building.main === true && building.eave === 52.83
    && roof[0] === 6.7 && roof[1] === -782.73;
}
