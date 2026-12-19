# Third-party libraries, built from the pinned sources in .deps with only the parts we use.

# FreeType: TrueType, CFF and variable fonts, the gray rasterizer and the stroker.
set(FT ${ARTZ_DEPS}/freetype)
add_library(artz_freetype STATIC
  ${FT}/src/base/ftsystem.c ${FT}/src/base/ftinit.c ${FT}/src/base/ftdebug.c
  ${FT}/src/base/ftbase.c ${FT}/src/base/ftbbox.c ${FT}/src/base/ftbitmap.c
  ${FT}/src/base/ftglyph.c ${FT}/src/base/ftmm.c ${FT}/src/base/ftstroke.c
  ${FT}/src/truetype/truetype.c ${FT}/src/cff/cff.c ${FT}/src/sfnt/sfnt.c
  ${FT}/src/psaux/psaux.c ${FT}/src/psnames/psnames.c ${FT}/src/pshinter/pshinter.c
  ${FT}/src/smooth/smooth.c)
target_include_directories(artz_freetype BEFORE PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/third_party/freetype)
target_include_directories(artz_freetype SYSTEM PUBLIC ${FT}/include)
target_compile_definitions(artz_freetype PRIVATE FT2_BUILD_LIBRARY
  PUBLIC FT_CONFIG_MODULES_H=<hc-ftmodule.h> FT_CONFIG_OPTIONS_H=<hc-ftoption.h>)

# HarfBuzz: shaping, with its own OpenType functions.
add_library(artz_harfbuzz STATIC ${ARTZ_DEPS}/harfbuzz/src/harfbuzz.cc)
target_include_directories(artz_harfbuzz SYSTEM PUBLIC ${ARTZ_DEPS}/harfbuzz/src)
target_compile_features(artz_harfbuzz PUBLIC cxx_std_17)

# Brotli: only its decoder, which unpacks WOFF2 fonts in the editor (and in the deploy tool there).
set(BR ${ARTZ_DEPS}/brotli/c)
add_library(artz_brotli STATIC ${BR}/common/constants.c ${BR}/common/context.c
  ${BR}/common/dictionary.c ${BR}/common/platform.c ${BR}/common/shared_dictionary.c
  ${BR}/common/transform.c ${BR}/dec/bit_reader.c ${BR}/dec/decode.c ${BR}/dec/huffman.c
  ${BR}/dec/state.c)
target_include_directories(artz_brotli SYSTEM PUBLIC ${BR}/include)

foreach(lib artz_freetype artz_harfbuzz artz_brotli)
  if(MSVC)
    target_compile_options(${lib} PRIVATE /w /utf-8 /bigobj)
    target_compile_definitions(${lib} PRIVATE _CRT_SECURE_NO_WARNINGS)
  else()
    target_compile_options(${lib} PRIVATE -w -ffp-contract=off)
  endif()
endforeach()
