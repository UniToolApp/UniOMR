add_executable(uniomr_tests test_services.cpp)
target_link_libraries(uniomr_tests PRIVATE uniomr_core)
add_test(NAME services COMMAND uniomr_tests WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR})
