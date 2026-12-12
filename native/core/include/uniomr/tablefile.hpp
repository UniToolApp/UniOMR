// Reads the first sheet of an .xlsx/.xlsm, or a .csv/.txt, as rows of strings.
#pragma once
#include <string>
#include <vector>

namespace uniomr {
using Table = std::vector<std::vector<std::string>>;
/// Throws ServiceError("invalid_file").
Table read_table(const std::vector<unsigned char>& data, const std::string& filename);
Table read_table_file(const std::string& path);
}  // namespace uniomr
