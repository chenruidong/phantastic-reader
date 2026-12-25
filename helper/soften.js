// Blurs a picture with what macOS already has: osascript -l JavaScript soften.js in.jpg /full/out.jpg '[[l,t,r,b],...]'
// The boxes are in thousandths of the width and height, from the top left. Without any, the whole picture is blurred.
ObjC.import('CoreImage'); ObjC.import('AppKit');
function run(a) {
  const im = $.CIImage.imageWithContentsOfURL($.NSURL.fileURLWithPath(a[0])), e = im.extent, W = e.size.width, H = e.size.height, boxes = JSON.parse(a[2] || '[]');
  const make = (name, o) => { const f = $.CIFilter.filterWithName(name); for (const k in o) f.setValueForKey(o[k], k); return f.valueForKey('outputImage'); };
  const soft = make('CIGaussianBlur', { inputImage: im.imageByClampingToExtent, inputRadius: $(W / 50) }).imageByCroppingToRect(e); let out = boxes.length ? im : soft;
  for (const [l, t, r, b] of boxes) {
    const x = (l + r) / 2000 * W, y = H - (t + b) / 2000 * H, w = (r - l) / 2000 * W * 1.2 + W * .012, h = (b - t) / 2000 * H * 1.2 + W * .012;   // an oval over the box, no larger than it needs to be
    const mask = make('CIRadialGradient', { inputCenter: $.CIVector.vectorWithXY(0, 0), inputRadius0: $(100), inputRadius1: $(130), inputColor0: $.CIColor.colorWithRedGreenBlueAlpha(1, 1, 1, 1), inputColor1: $.CIColor.colorWithRedGreenBlueAlpha(0, 0, 0, 1) }).imageByApplyingTransform($.CGAffineTransformMake(w / 100, 0, 0, h / 100, x, y)).imageByCroppingToRect(e);
    out = make('CIBlendWithMask', { inputImage: soft, inputBackgroundImage: out, inputMaskImage: mask }).imageByCroppingToRect(e);
  }
  const d = $.NSBitmapImageRep.alloc.initWithCIImage(out).representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, $({ NSImageCompressionFactor: $(.88) }));
  if (!d.writeToFileAtomically(a[1], true)) throw 'not written'; return W + 'x' + H;
}
