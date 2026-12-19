/**
 * PNG pictures for the check of a kit (check.h): a small writer and reader of our own, so that an
 * app needs no library for them. The reader takes 8-bit grey, grey with alpha, RGB and RGBA
 * without interlacing, which is what HmiCraft, browsers and most programs write; the writer
 * writes RGBA.
 */
#pragma once
#include <cstdint>
#include <string>
#include <vector>

namespace artz::player {

/** A PNG file of `width` × `height` RGBA pixels, the top row first. */
std::vector<uint8_t> encodePng(int width, int height, const uint8_t* rgba);

/** The pixels of a PNG file as RGBA, the top row first; false with the reason in `problem`. */
bool decodePng(const std::vector<uint8_t>& file, int& width, int& height,
               std::vector<uint8_t>& rgba, std::string& problem);

/** The bytes of a zlib stream (RFC 1950 and 1951); false with the reason in `problem`. */
bool inflateZlib(const uint8_t* data, size_t size, std::vector<uint8_t>& out,
                 std::string& problem);
/** A zlib stream of `data`: fixed codes and matches of earlier bytes. */
std::vector<uint8_t> deflateZlib(const uint8_t* data, size_t size);

}  // namespace artz::player
