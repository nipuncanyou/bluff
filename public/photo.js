/* Seat photo: cut to a small square here, so the original and its location data never leave the phone. */
export async function shrink(file) {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const c = document.createElement("canvas");
  c.width = c.height = 112;
  // Faces sit high in portrait pictures.
  c.getContext("2d").drawImage(img, (img.width - side) / 2, (img.height - side) * 0.15, side, side, 0, 0, 112, 112);
  img.close();
  for (let q = 0.86; q > 0.2; q -= 0.08) {
    const data = c.toDataURL("image/jpeg", q).split(",")[1];
    if (data.length < 7600) return data;
  }
  throw new Error("too big");
}
