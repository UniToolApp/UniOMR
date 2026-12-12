find_package(SQLite3 REQUIRED)
find_package(ZLIB REQUIRED)

set(MIG_DIR ${CMAKE_SOURCE_DIR}/../engine/uniomr/db)
file(GLOB MIG_SQL ${MIG_DIR}/*.sql)
set(MIG_CPP ${CMAKE_CURRENT_BINARY_DIR}/migrations.cpp)
add_custom_command(OUTPUT ${MIG_CPP}
  COMMAND ${CMAKE_COMMAND} -DMIG_DIR=${MIG_DIR} -DOUT=${MIG_CPP} -P ${CMAKE_CURRENT_SOURCE_DIR}/migrations.cmake
  DEPENDS ${MIG_SQL} ${CMAKE_CURRENT_SOURCE_DIR}/migrations.cmake)

add_library(uniomr_core STATIC src/omr.cpp src/db.cpp src/tablefile.cpp src/students.cpp src/exams.cpp src/grading.cpp src/scanning.cpp src/sha256.cpp ${MIG_CPP})
target_include_directories(uniomr_core PUBLIC include ${OpenCV_INCLUDE_DIRS})
target_link_libraries(uniomr_core PUBLIC ${OpenCV_LIBS} nlohmann_json::nlohmann_json SQLite::SQLite3 ZLIB::ZLIB)
