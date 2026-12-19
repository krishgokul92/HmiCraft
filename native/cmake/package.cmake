# The proof of stage 1: packages hold exactly what the project says.
add_executable(artz_package_proof proofs/package/main.cpp proofs/package/deep.cpp)
target_include_directories(artz_package_proof PRIVATE proofs/package)
target_link_libraries(artz_package_proof PRIVATE artz_core artz_text artz_options)
if(EMSCRIPTEN)
  set_target_properties(artz_package_proof PROPERTIES SUFFIX ".cjs")
  target_link_options(artz_package_proof PRIVATE -sNODERAWFS=1 -sALLOW_MEMORY_GROWTH=1
    -sDYNAMIC_EXECUTION=0 -sSTACK_SIZE=1048576)
endif()
