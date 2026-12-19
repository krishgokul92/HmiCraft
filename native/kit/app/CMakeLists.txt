# The app: the same on every system (app.cpp, main.cpp, signals.cpp, common/), with one file of
# the four places of a system (platform.h). HMI_APP, the program's name, comes from the kit's
# CMakeLists.txt.
set(HMI_PLATFORM "" CACHE STRING
  "The four places of the system: windows, template, or the path of your own file (empty: windows on Windows, else template)")
if(HMI_PLATFORM STREQUAL "")
  if(WIN32)
    set(HMI_PLATFORM windows)
  else()
    set(HMI_PLATFORM template)
  endif()
endif()
if(HMI_PLATFORM STREQUAL "windows")
  set(HMI_PLATFORM_FILE ${CMAKE_CURRENT_SOURCE_DIR}/windows/platform_windows.cpp)
elseif(HMI_PLATFORM STREQUAL "template")
  set(HMI_PLATFORM_FILE ${CMAKE_CURRENT_SOURCE_DIR}/platform_template.cpp)
else()
  get_filename_component(HMI_PLATFORM_FILE "${HMI_PLATFORM}" ABSOLUTE BASE_DIR ${CMAKE_SOURCE_DIR})
endif()

add_executable(${HMI_APP} app.cpp main.cpp signals.cpp contract_check.c common/settings.cpp
  common/check.cpp common/png.cpp ${HMI_PLATFORM_FILE})
target_include_directories(${HMI_APP} PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}
  ${CMAKE_CURRENT_SOURCE_DIR}/common ${CMAKE_CURRENT_SOURCE_DIR}/../include)
target_link_libraries(${HMI_APP} PRIVATE artz_engine artz_options)
if(HMI_PLATFORM STREQUAL "windows")
  target_link_libraries(${HMI_APP} PRIVATE opengl32 user32 gdi32)
endif()
