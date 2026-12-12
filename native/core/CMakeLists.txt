add_library(uniomr_core STATIC src/omr.cpp)
target_include_directories(uniomr_core PUBLIC include ${OpenCV_INCLUDE_DIRS})
target_link_libraries(uniomr_core PUBLIC ${OpenCV_LIBS} nlohmann_json::nlohmann_json)
