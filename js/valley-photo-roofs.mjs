const photoRoofs = [
  { ref: '8302501NH2580S', eave: 40.87, roof: [-452.28, -343.76, 6.96, 1.51, 4.7124, 'f', 40.87], ridge: 41.62 },
  { ref: '8408103NH2580N', eave: 55.73, roof: [-433.65, -769.39, 4.03, 2.66, -1.683, 'f', 55.73], ridge: 56.98 },
];

function photoRoof(building, roof) {
  if (building?.main !== true || !Array.isArray(building.roofs) || building.roofs.length !== 1 || !Array.isArray(roof)) return undefined;
  return photoRoofs.find(entry => {
    const matches = candidate => Array.isArray(candidate) && candidate.length === entry.roof.length
      && entry.roof.every((value, index) => candidate[index] === value);
    return building.ref === entry.ref && building.eave === entry.eave && matches(building.roofs[0]) && matches(roof);
  });
}

export function isValleyPhotoRoof(building, roof) {
  return photoRoof(building, roof) !== undefined;
}

export function valleyPhotoRoof(building, roof) {
  const entry = photoRoof(building, roof);
  return entry ? [...roof.slice(0, 5), 'g', entry.ridge] : roof;
}
