// Only remove empty outer margins in the visual rack elevation. The saved photo
// remains intact; no cropping is applied to the inventory or full-size photo.
export function rackPhotoInset(data: Uint8ClampedArray, width: number, height: number): string | undefined {
  if (width < 4 || height < 4 || data.length !== width * height * 4) return;
  const clear = (x: number, y: number) => data[(y * width + x) * 4 + 3] < 16;
  const white = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return data[i + 3] >= 245 && Math.min(data[i], data[i + 1], data[i + 2]) >= 248
      && Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) <= 4;
  };
  // Opaque white is treated as background only with four white corners.
  const corners = [[0,0],[width-1,0],[0,height-1],[width-1,height-1]];
  const whiteBackground = corners.every(([x,y]) => white(x,y));
  const empty = (x:number,y:number) => clear(x,y) || (whiteBackground && white(x,y));
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (empty(x,y)) continue;
    left = Math.min(left,x); right = Math.max(right,x);
    top = Math.min(top,y); bottom = Math.max(bottom,y);
  }
  // Ignore blank images, tiny marks in otherwise blank photos or negligible margins.
  if (right < left || bottom < top || (right-left+1) < width*.35 || (bottom-top+1) < height*.03) return;
  const edges = [top/height, (width-right-1)/width, (height-bottom-1)/height, left/width];
  if (Math.max(...edges) < .015) return;
  // Leave one sampled pixel for antialiasing; only change the presentation.
  const values = [Math.max(0,top-1)/height, Math.max(0,width-right-2)/width,
    Math.max(0,height-bottom-2)/height, Math.max(0,left-1)/width];
  return 'inset(' + values.map(n => (n*100).toFixed(3)+'%').join(' ') + ')';
}

export function fitRackPhoto(image: HTMLImageElement) {
  if (!CSS.supports('object-view-box', 'inset(10%)')) return;
  try {
    const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const inset = rackPhotoInset(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height);
    if (inset) image.style.setProperty('object-view-box',inset);
  } catch {
    // Preserve the original if the image cannot be measured (e.g. browser restriction).
  }
}
