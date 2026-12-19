/** Makes the `PICT` sections of a package (artz/picture.h). */
#include "artz/prepare/picture.h"

#include "artz/prepare/etc2.h"
#include "artz/prepare/exact.h"
#include "artz/prepare/harm.h"
#include "artz/prepare/resize.h"

namespace artz {
namespace prepare {
namespace {

/** Smaller pictures are never compressed by `kAuto`: they take at most 16 KB. */
constexpr uint32_t kFewPixels = 64 * 64;

void write32(uint8_t* out, uint32_t v) {
  for (int i = 0; i < 4; i++) out[i] = static_cast<uint8_t>(v >> (i * 8));
}

}  // namespace

PreparedPicture preparePicture(const Pixels& pixels, const PictureOptions& options) {
  ResizeOptions resize;
  resize.color = options.color && !options.multiplied;
  resize.normals = options.normals;
  resize.mipmaps = options.mipmaps;
  resize.maxSize = options.maxSize;
  resize.premultiply = options.premultiply && !options.multiplied;
  const bool multiplied = options.premultiply || options.multiplied;
  const std::vector<Pixels> levels = makeLevels(pixels, resize);
  const Pixels& first = levels[0];

  PreparedPicture out;
  out.width = first.width;
  out.height = first.height;
  out.levels = static_cast<uint32_t>(levels.size());
  // Averages of opaque pixels are opaque, so the first level speaks for all.
  out.opaque = isOpaque(first);
  const Etc2Options etc2 = {!out.opaque, options.color, multiplied};
  Bytes firstData;
  bool compress = options.compression == Compression::kEtc2;
  if (options.compression == Compression::kAuto && first.width * first.height >= kFewPixels) {
    firstData = encodeEtc2(first, etc2);
    const Pixels back = decodeEtc2(firstData, first.width, first.height, etc2.alpha);
    compress = !measureHarm(first, back, options.color, multiplied).visible();
    if (!compress) firstData.clear();
  }
  if (compress) out.format = out.opaque ? PictureFormat::kEtc2 : PictureFormat::kEtc2Alpha;

  Bytes& s = out.section;
  s.assign(32 + levels.size() * 8, 0);
  const uint8_t header[8] = {'H',
                             'C',
                             'P',
                             'I',
                             1,
                             static_cast<uint8_t>(out.format),
                             static_cast<uint8_t>((options.color ? 1 : 0) | (out.opaque ? 2 : 0) |
                                                  (multiplied ? 4 : 0)),
                             static_cast<uint8_t>(out.levels)};
  std::copy(header, header + 8, s.begin());
  write32(&s[8], first.width);
  write32(&s[12], first.height);
  write32(&s[16], pixels.width);
  write32(&s[20], pixels.height);
  for (size_t i = 0; i < levels.size(); i++) {
    const Bytes data = i == 0 && !firstData.empty() ? std::move(firstData)
                       : compress                   ? encodeEtc2(levels[i], etc2)
                                                    : encodeExact(levels[i], out.opaque);
    s.resize((s.size() + 15) / 16 * 16);
    write32(&s[32 + i * 8], static_cast<uint32_t>(s.size()));
    write32(&s[36 + i * 8], static_cast<uint32_t>(data.size()));
    s.insert(s.end(), data.begin(), data.end());
  }
  return out;
}

}  // namespace prepare
}  // namespace artz
