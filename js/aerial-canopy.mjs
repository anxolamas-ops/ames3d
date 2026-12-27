// Append a crown to the same interleaved buffer as the preceding billboard.
// aR.x = -1 distinguishes it from the non-negative atlas row of a tree.
export function appendAerialCrown(far, radius, height) {
  const i = far.length - 12;
  far.push(far[i], far[i + 1], far[i + 2], 2 * radius, height, height, height,
    -1, far[i + 8], far[i + 9], far[i + 10], far[i + 11]);
}
