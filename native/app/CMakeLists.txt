find_package(Qt6 6.4 REQUIRED COMPONENTS Widgets Concurrent)
qt_standard_project_setup()
qt_add_executable(UniOMR WIN32 main.cpp theme.hpp mainwindow.hpp mainwindow.cpp pages.hpp pages.cpp)
target_link_libraries(UniOMR PRIVATE Qt6::Widgets Qt6::Concurrent uniomr_core)
