# Expressions: the proof that they give the same results as @hmicraft/expr. It reads the cases
# that tools/expr-cases.mts writes.
add_executable(artz_expr_proof proofs/expr/main.cpp)
target_link_libraries(artz_expr_proof PRIVATE artz_core artz_options)
if(EMSCRIPTEN)
  # A test program for Node, which reads the file itself. The repository's scripts are ES modules,
  # so this one needs a name of its own kind.
  set_target_properties(artz_expr_proof PROPERTIES SUFFIX ".cjs")
  target_link_options(artz_expr_proof PRIVATE -sNODERAWFS=1 -sALLOW_MEMORY_GROWTH=1 -sEXIT_RUNTIME=1)
endif()
