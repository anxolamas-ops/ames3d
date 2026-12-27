export function isPedrouzosPhotoRoof(building, roof) {
  return building.ref === '8611710NH2581S' && building.main === true && building.eave === 73.46
    && roof.length === 7 && roof[0] === -172.6 && roof[1] === -963.64
    && roof[2] === 4.35 && roof[3] === 3.36 && roof[4] === -1.4299
    && roof[5] === 'f' && roof[6] === 73.46;
}

export function pedrouzosPhotoRoof(building, roof) {
  return isPedrouzosPhotoRoof(building, roof) ? [...roof.slice(0, 5), 'g', 74.96] : roof;
}

export function isPedrouzosHippedRoof(building, roof) {
  return building.ref === '8710104NH2580N' && building.main === true && building.eave === 73.56
    && roof.length === 7 && roof[0] === -157.07 && roof[1] === -953.41
    && roof[2] === 4.34 && roof[3] === 6.41 && roof[4] === -1.5361
    && roof[5] === 's' && roof[6] === 75.84;
}

export function pedrouzosHippedRoof(building, roof) {
  return isPedrouzosHippedRoof(building, roof)
    ? [roof[0], roof[1], roof[3], roof[2], roof[4] + Math.PI / 2, 'h', roof[6]] : roof;
}

export function isPedrouzosGableTurnRoof(building, roof) {
  return building.ref === '8711812NH2581S' && building.main === true && building.eave === 65.56
    && roof.length === 7 && roof[0] === -61.92 && roof[1] === -974.66
    && roof[2] === 5.1 && roof[3] === 4.59 && roof[4] === 0
    && roof[5] === 'g' && roof[6] === 67.4;
}

export function pedrouzosGableTurnRoof(building, roof) {
  return isPedrouzosGableTurnRoof(building, roof)
    ? [roof[0], roof[1], roof[3], roof[2], Math.PI / 2, roof[5], roof[6]] : roof;
}
