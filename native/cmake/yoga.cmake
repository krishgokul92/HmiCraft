# Yoga 3.2.1 (MIT), the layout library of today's player, for stacks (05 § 5.4.2). It needs C++20.
file(GLOB_RECURSE ARTZ_YOGA_SOURCES CONFIGURE_DEPENDS ${ARTZ_DEPS}/yoga/yoga/*.cpp)
add_library(artz_yoga STATIC ${ARTZ_YOGA_SOURCES})
target_include_directories(artz_yoga SYSTEM PUBLIC ${ARTZ_DEPS}/yoga)
target_compile_features(artz_yoga PRIVATE cxx_std_20)
set_target_properties(artz_yoga PROPERTIES CXX_STANDARD 20)
if(NOT MSVC)
  target_compile_options(artz_yoga PRIVATE -ffp-contract=off -fno-fast-math)
endif()
