/**
 * A photo picked from the device, made ready to be a duelist's picture: cut to the square at its
 * middle, shrunk to `size` pixels a side, and packed as a data: URL (WebP, or JPEG where the
 * browser can't write WebP). About 20KB, whatever the camera took.
 */
export async function shrinkPhoto(file: File, size = 256): Promise<string> {
    const picture = await createImageBitmap(file, { imageOrientation: "from-image" });
    const side = Math.min(picture.width, picture.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const pen = canvas.getContext("2d");
    if (!pen) throw new Error("no canvas");
    // (a see-through picture gets the bar's dark behind it)
    pen.fillStyle = "#1b1426";
    pen.fillRect(0, 0, size, size);
    pen.imageSmoothingQuality = "high";
    pen.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, size, size);
    picture.close();
    const webp = canvas.toDataURL("image/webp", 0.85);
    return webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.85);
}
